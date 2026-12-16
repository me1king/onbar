import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { isValidMerchantOperatingHours } from '@/lib/merchantAvailability';
import { isBeverageInventoryProduct, isKitchenFoodProduct } from '@/lib/productDepartment';
import { alertAllocatedMerchants, sendMerchantLowStockAlert } from '@/lib/merchantOrderAlerts.server';
import { findMerchantStaffMembership, verifyMerchantStaffPin } from '@/lib/merchantStaff.server';
import { describeMerchantResolutionRequest, validateMerchantResolutionRequest } from '@/lib/merchantResolutionRequests.mjs';

export const dynamic = 'force-dynamic';

type Clients = {
  auth: SupabaseClient;
  database: SupabaseClient;
};

type MerchantContext = {
  userId: string;
  email: string | null;
  actor: string;
  database: SupabaseClient;
};

const fulfillmentEvents = new Set([
  'accepted',
  'rejected',
  'preparing',
  'ready',
  'handed_to_rider',
  'collected',
  'delivered',
  'cancelled',
  'exception'
]);
const incidentCategories = new Set([
  'product_quality', 'food_safety', 'missing_item', 'wrong_item', 'customer_dispute', 'delivery', 'conduct', 'other',
  'age_check_failed', 'suspected_counterfeit'
]);

type MerchantCatalogProduct = {
  category: string | null;
  sub_category: string | null;
  is_bite: boolean | null;
  is_snack: boolean | null;
  is_souvenir: boolean | null;
};

function isAllowedMerchantProduct(
  application: { business_type: string; vendor_type: string | null },
  product: MerchantCatalogProduct
) {
  if (['kitchen', 'restaurant', 'food_vendor'].includes(application.business_type)
    || application.vendor_type === 'street_food') {
    return isKitchenFoodProduct(product);
  }
  if ((application.business_type === 'bar' && application.vendor_type === 'retailer')
    || application.business_type === 'supplier'
    || application.vendor_type === 'wholesaler') {
    return isBeverageInventoryProduct(product);
  }
  return true;
}

function getClients(): Clients | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  const publicKey = (
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
    || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  )?.trim();
  if (!url || !serviceKey || !publicKey) return null;

  const options = { auth: { autoRefreshToken: false, persistSession: false } };
  return {
    auth: createClient(url, publicKey, options),
    database: createClient(url, serviceKey, options)
  };
}

async function getMerchantContext(request: Request, clients: Clients): Promise<MerchantContext | null> {
  const token = request.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) return null;

  const { data, error } = await clients.auth.auth.getUser(token);
  const user = data.user;
  const email = user?.email && user.email_confirmed_at
    ? user.email.trim().toLowerCase()
    : null;
  if (error || !user || (!email && !user.phone_confirmed_at)) return null;

  return {
    userId: user.id,
    email,
    actor: email || `account:${user.id}`,
    database: clients.database
  };
}

function isUuid(value: unknown): value is string {
  return typeof value === 'string'
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function validDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

async function attemptLowStockAlert(
  database: SupabaseClient,
  applicationId: string,
  productId: number,
  productName: string
) {
  const { data: stock, error } = await database.from('merchant_product_stock_summary')
    .select('available_quantity')
    .eq('application_id', applicationId)
    .eq('product_id', productId)
    .maybeSingle();
  if (error) {
    console.error('[MerchantNetwork] Could not check stock for low-stock alert:', error);
    return 'The stock update was saved, but its low-stock reminder could not be checked.';
  }
  const result = await sendMerchantLowStockAlert(database, {
    applicationId,
    productId,
    productName,
    available: Math.max(0, Number(stock?.available_quantity) || 0)
  });
  return result.warning;
}

async function findApplication(database: SupabaseClient, id: unknown, context: MerchantContext) {
  if (!isUuid(id)) return { application: null, role: null, membership: null, error: null };
  const fields = 'id, status, email, business_type, vendor_type, offered_goods_pricing, alcohol_onboarding';
  const { data: linkedApplication, error: linkedError } = await database
    .from('merchant_applications')
    .select(fields)
    .eq('id', id)
    .eq('account_user_id', context.userId)
    .maybeSingle();
  if (linkedError) return { application: null, role: null, membership: null, error: linkedError };
  if (linkedApplication) return { application: linkedApplication, role: 'owner' as const, membership: null, error: null };
  if (context.email) {
    const { data, error } = await database
      .from('merchant_applications')
      .select(fields)
      .eq('id', id)
      .eq('email', context.email)
      .maybeSingle();
    if (error) return { application: null, role: null, membership: null, error };
    if (data) return { application: data, role: 'owner' as const, membership: null, error: null };
  }
  try {
    const membership = await findMerchantStaffMembership(database, id, context.userId, context.email);
    if (!membership) return { application: null, role: null, membership: null, error: null };
    const { data, error } = await database.from('merchant_applications')
      .select(fields)
      .eq('id', id)
      .maybeSingle();
    return { application: data, role: membership.role, membership, error };
  } catch (error) {
    return { application: null, role: null, membership: null, error };
  }
}

async function getPagedBatchRows<T>(
  batchIds: string[],
  fetchPage: (ids: string[], from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>
): Promise<T[]> {
  const rows: T[] = [];
  for (let start = 0; start < batchIds.length; start += 100) {
    const ids = batchIds.slice(start, start + 100);
    for (let offset = 0; ; offset += 1000) {
      const { data, error } = await fetchPage(ids, offset, offset + 999);
      if (error) throw error;
      const page = data || [];
      rows.push(...page);
      if (page.length < 1000) break;
    }
  }
  return rows;
}

async function getApplicationWorkspace(database: SupabaseClient, application: Record<string, unknown>) {
  const applicationId = String(application.id);
  const [
    { data: events, error: eventsError },
    { data: batches, error: batchesError },
    { data: fulfillment, error: fulfillmentError },
    { data: incidents, error: incidentsError },
    { data: stockAlerts, error: stockAlertsError }
  ] = await Promise.all([
    database.from('merchant_application_events')
      .select('event_type, details, created_at')
      .eq('application_id', applicationId)
      .in('event_type', [
        'submitted', 'under_review', 'information_requested', 'approved', 'rejected', 'suspended', 'expired',
        'availability_updated', 'food_campaign_requested', 'alcohol_campaign_requested', 'alcohol_rules_updated',
        'offer_price_updated', 'offer_price_approved', 'offer_price_rejected', 'stock_confirmed',
        'payment_statement_requested', 'merchant_payout_pending_review', 'merchant_payout_approved',
        'merchant_payout_processing', 'merchant_payout_paid', 'merchant_payout_failed', 'merchant_payout_rejected'
      ])
      .order('created_at', { ascending: false })
      .limit(100),
    database.from('merchant_product_batches')
      .select('id, product_id, lot_code, supplier_name, received_at, expiry_at, quantity_received, excise_stamp_confirmed')
      .eq('application_id', applicationId)
      .order('received_at', { ascending: false })
      .order('id', { ascending: true })
      .range(0, 499),
    database.from('merchant_fulfillment_events')
      .select('id, order_id, event_type, details, occurred_at')
      .eq('application_id', applicationId)
      .order('occurred_at', { ascending: false })
      .limit(500),
    database.from('merchant_incidents')
      .select('id, incident_code, order_id, batch_id, category, description, status, severity, assigned_to, resolution_note, created_at')
      .eq('application_id', applicationId)
      .order('created_at', { ascending: false })
      .limit(200),
    database.from('merchant_stock_alert_settings')
      .select('product_id, threshold, low_stock_alerted, last_sent_at, last_error')
      .eq('application_id', applicationId)
  ]);
  const queryError = eventsError || batchesError || fulfillmentError || incidentsError || stockAlertsError;
  if (queryError) throw queryError;

  const batchRows = [...(batches || [])];
  for (let offset = 500; batchRows.length === offset; offset += 500) {
    const { data: nextBatches, error: nextBatchesError } = await database.from('merchant_product_batches')
      .select('id, product_id, lot_code, supplier_name, received_at, expiry_at, quantity_received, excise_stamp_confirmed')
      .eq('application_id', applicationId)
      .order('received_at', { ascending: false })
      .order('id', { ascending: true })
      .range(offset, offset + 499);
    if (nextBatchesError) throw nextBatchesError;
    batchRows.push(...(nextBatches || []));
    if ((nextBatches || []).length < 500) break;
  }
  const batchIds = batchRows.map(batch => batch.id);
  const applicationOffers = Array.isArray(application.offered_goods_pricing)
    ? application.offered_goods_pricing as Array<Record<string, unknown>>
    : [];
  const offeredProductIds = applicationOffers
    .map(offer => Number(offer.product_id))
    .filter(Number.isSafeInteger);
  const productIds = [...new Set([...batchRows.map(batch => batch.product_id), ...offeredProductIds])];
  const [
    { data: products, error: productsError },
    movementRows,
    holdRows,
    traceRows
  ] = await Promise.all([
    productIds.length
      ? database.from('products').select('id, name, sku, category, sub_category, is_bite, is_snack, is_souvenir, price, image_url, sizes, variant_prices, beverage_specs').in('id', productIds)
      : Promise.resolve({ data: [], error: null }),
    getPagedBatchRows(batchIds, (ids, from, to) => database.from('merchant_inventory_movements')
        .select('id, batch_id, movement_type, quantity_delta, order_item_id, note, created_at')
        .in('batch_id', ids)
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .range(from, to)),
    getPagedBatchRows(batchIds, (ids, from, to) => database.from('merchant_batch_holds')
        .select('id, batch_id, reason, placed_at, released_at, release_note')
        .in('batch_id', ids)
        .order('placed_at', { ascending: false })
        .order('id', { ascending: false })
        .range(from, to)),
    getPagedBatchRows(batchIds, (ids, from, to) => database.from('merchant_order_item_trace')
        .select('id, order_item_id, batch_id, quantity, created_at')
        .in('batch_id', ids)
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .range(from, to))
  ]);
  if (productsError) throw productsError;

  const itemIds = [...new Set(traceRows.map(trace => trace.order_item_id))];
  const { data: orderItems, error: itemsError } = itemIds.length
    ? await database.from('order_items')
      .select('id, order_id, product_id, quantity, unit_price, unit_cost, size, status')
      .in('id', itemIds)
    : { data: [], error: null };
  if (itemsError) throw itemsError;

  const itemRows = orderItems || [];
  const orderIds = [...new Set([
    ...itemRows.map(item => Number(item.order_id)),
    ...(fulfillment || []).map(event => Number(event.order_id)),
    ...(incidents || [])
      .filter(incident => incident.order_id !== null)
      .map(incident => Number(incident.order_id))
  ].filter(Number.isSafeInteger))];
  const { data: orders, error: ordersError } = orderIds.length
    ? await database.from('orders')
      .select('id, status, customer_name, customer_phone, customer_email, created_at')
      .in('id', orderIds)
    : { data: [], error: null };
  if (ordersError) throw ordersError;

  const productRows = products || [];
  const merchantCategory = {
    business_type: String(application.business_type || ''),
    vendor_type: typeof application.vendor_type === 'string' ? application.vendor_type : null
  };
  const allowedProductIds = new Set(productRows
    .filter(product => isAllowedMerchantProduct(merchantCategory, product))
    .map(product => Number(product.id)));
  const today = new Date().toISOString().slice(0, 10);
  const batchData = batchRows.filter(batch => allowedProductIds.has(Number(batch.product_id))).map(batch => {
    const batchMovements = movementRows.filter(movement => movement.batch_id === batch.id);
    const batchHolds = holdRows.filter(hold => hold.batch_id === batch.id);
    const available = batchMovements.reduce((total, movement) => total + Number(movement.quantity_delta || 0), 0);
    const onHold = batchHolds.some(hold => hold.released_at === null);
    const expired = Boolean(batch.expiry_at && batch.expiry_at < today);
    return {
      ...batch,
      product: productRows.find(product => product.id === batch.product_id) || null,
      available_quantity: onHold || expired ? 0 : Math.max(0, available),
      on_hold: onHold,
      expired,
      movements: batchMovements,
      holds: batchHolds
    };
  });

  const orderRows = orders || [];
  const allowedOrderIds = new Set(itemRows
    .filter(item => allowedProductIds.has(Number(item.product_id)))
    .map(item => Number(item.order_id)));
  const orderData = orderRows.map(order => {
    const items = itemRows
      .filter(item => Number(item.order_id) === Number(order.id)
        && allowedProductIds.has(Number(item.product_id)))
      .map(item => ({
        ...item,
        product_name: productRows.find(product => product.id === item.product_id)?.name || 'Product',
        unit_cost: Math.max(0, Number(item.unit_cost) || 0),
        listed_price: Number(productRows.find(product => product.id === item.product_id)?.price || 0),
        selling_price: Number(item.unit_price || 0),
        spread: Number(item.unit_price || 0) - Number(productRows.find(product => product.id === item.product_id)?.price || 0),
        merchant_quantity: Math.max(0,
          traceRows
            .filter(trace => Number(trace.order_item_id) === Number(item.id))
            .reduce((total, trace) => total + Number(trace.quantity), 0)
          - movementRows
            .filter(movement => Number(movement.order_item_id) === Number(item.id)
              && movement.movement_type === 'returned'
              && movement.note === 'Returned for offline merchant redistribution')
            .reduce((total, movement) => total + Number(movement.quantity_delta), 0)
        )
      }))
      .filter(item => item.merchant_quantity > 0);
    const orderEvents = (fulfillment || []).filter(event => Number(event.order_id) === Number(order.id));
    return {
      id: order.id,
      status: order.status,
      customer_name: order.customer_name,
      customer_phone: order.customer_phone,
      customer_email: order.customer_email,
      created_at: order.created_at,
      items,
      fulfillment: orderEvents
    };
  }).filter(order => order.items.length > 0
    || (allowedOrderIds.has(Number(order.id))
      && (fulfillment || []).some(event => Number(event.order_id) === Number(order.id))));

  return {
    application: {
      ...application,
      offered_goods_pricing: applicationOffers.filter(offer => {
        const product = productRows.find(row => Number(row.id) === Number(offer.product_id));
        return product && isAllowedMerchantProduct(merchantCategory, product);
      }).map(offer => {
        const product = productRows.find(row => Number(row.id) === Number(offer.product_id));
        const sellingPrice = Number(offer.price || 0);
        const listedPrice = Number(product?.price || 0);
        return {
          ...offer,
          category: product?.category || null,
          sub_category: product?.sub_category || null,
          is_bite: product?.is_bite || false,
          is_snack: product?.is_snack || false,
          is_souvenir: product?.is_souvenir || false,
          image_url: typeof product?.image_url === 'string' ? product.image_url : null,
          listed_price: listedPrice,
          sizes: Array.isArray(product?.sizes) ? product.sizes : [],
          variant_prices: product?.variant_prices || product?.beverage_specs?.variant_prices || {},
          selling_price: sellingPrice,
          spread: sellingPrice - listedPrice,
          margin_percent: listedPrice > 0 ? ((sellingPrice - listedPrice) / listedPrice) * 100 : null,
          pending_price: offer.pending_price == null ? null : Number(offer.pending_price),
          pending_base_price: offer.pending_base_price == null ? null : Number(offer.pending_base_price),
          pending_variant: typeof offer.pending_variant === 'string' ? offer.pending_variant : null
        };
      }),
      documents: Array.isArray(application.documents)
        ? (application.documents as Array<Record<string, unknown>>).map(document => ({
          id: document.id,
          type: document.type,
          name: document.name,
          uploadedAt: document.uploadedAt,
          expiresAt: document.expiresAt
        }))
        : []
    },
    events: events || [],
    batches: batchData,
    stockAlerts: stockAlerts || [],
    orders: orderData,
    incidents: incidents || []
  };
}

export async function GET(request: Request) {
  const clients = getClients();
  if (!clients) return NextResponse.json({ error: 'Merchant access is not configured on this server.' }, { status: 503 });
  const context = await getMerchantContext(request, clients);
  if (!context) return NextResponse.json({ error: 'Sign in with a verified OnBar account to access the Partner Workspace.' }, { status: 401 });

  try {
    const fields = 'id, merchant_code, business_name, trading_name, business_type, vendor_type, prep_target_minutes, email, phone, owner_name, owner_role, address, country, county, town, latitude, longitude, operating_areas, operating_hours, accepting_orders, availability_updated_at, cuisine_or_category, preparation_capacity, delivery_radius_km, collection_available, offered_goods, offered_goods_pricing, documents, alcohol_onboarding, status, review_note, submitted_at, reviewed_at, updated_at';
    const { data: linkedApplications, error: linkedError } = await context.database
      .from('merchant_applications')
      .select(fields)
      .eq('account_user_id', context.userId)
      .eq('status', 'approved')
      .order('submitted_at', { ascending: false })
      .limit(25);
    if (linkedError) throw linkedError;
    let applications = linkedApplications || [];
    if (context.email) {
      const { data: legacyApplications, error: legacyError } = await context.database
        .from('merchant_applications')
        .select(fields)
        .eq('email', context.email)
        .eq('status', 'approved')
        .order('submitted_at', { ascending: false })
        .limit(25);
      if (legacyError) throw legacyError;
      applications = legacyApplications || [];
    }
    const staffDetails = new Map<string, { role: string; pinConfigured: boolean }>();
    if (!applications.length && context.email) {
      const { data: userMemberships, error: userMembershipError } = await context.database
        .from('merchant_staff_memberships')
        .select('application_id, user_id, role')
        .eq('user_id', context.userId)
        .eq('status', 'active');
      if (userMembershipError) throw userMembershipError;
      const { data: emailMemberships, error: emailMembershipError } = await context.database
        .from('merchant_staff_memberships')
        .select('application_id, user_id, role')
        .eq('email', context.email)
        .eq('status', 'active');
      if (emailMembershipError) throw emailMembershipError;
      const membershipIds = [...new Set([...(userMemberships || []), ...(emailMemberships || [])]
        .filter(row => !row.user_id || row.user_id === context.userId)
        .map(row => row.application_id))];
      if (membershipIds.length) {
        const { data: assignedApplications, error: assignedError } = await context.database
          .from('merchant_applications')
          .select(fields)
          .in('id', membershipIds)
          .eq('status', 'approved')
          .order('submitted_at', { ascending: false });
        if (assignedError) throw assignedError;
        applications = [...new Map(
          [...applications, ...(assignedApplications || [])].map(application => [application.id, application])
        ).values()];
        for (const application of applications) {
          const membership = await findMerchantStaffMembership(
            context.database,
            application.id,
            context.userId,
            context.email
          );
          if (membership) staffDetails.set(application.id, {
            role: membership.role,
            pinConfigured: Boolean(membership.pin_hash)
          });
        }
      }
    }
    if (!applications.length) {
      return NextResponse.json({
        applications: [],
        error: 'Merchant terminal access is available only after admin approval.'
      }, {
        status: 403,
        headers: { 'Cache-Control': 'private, no-store, max-age=0' }
      });
    }

    const backgroundRefresh = new URL(request.url).searchParams.get('refresh') === '1';
    if (applications.length && !backgroundRefresh) {
      const { error: auditError } = await context.database.from('merchant_application_events').insert(
        applications.map(application => ({
          application_id: application.id,
          event_type: 'partner_workspace_viewed',
          actor: context.actor,
          details: { view: 'onbar_partner_workspace' }
        }))
      );
      if (auditError) throw auditError;
    }

    const rawWorkspaces = await Promise.all(applications.map(application => {
      const staff = staffDetails.get(application.id);
      return getApplicationWorkspace(context.database, {
        ...application,
        staffRole: staff?.role || 'owner',
        pinConfigured: staff?.pinConfigured ?? false
      } as unknown as Record<string, unknown>);
    }));
    const workspaces = rawWorkspaces.map((workspace, index) => {
      if (staffDetails.get(applications[index].id)?.role !== 'cashier') return workspace;
      return {
        ...workspace,
        application: {
          ...workspace.application,
          offered_goods_pricing: [],
          documents: [],
          alcohol_onboarding: null
        },
        events: [],
        batches: [],
        stockAlerts: [],
        incidents: [],
        orders: workspace.orders.map(order => ({
          ...order,
          items: order.items.map(item => ({
              id: item.id,
              product_id: item.product_id,
            product_name: item.product_name,
            quantity: item.merchant_quantity,
            merchant_quantity: item.merchant_quantity,
            unit_price: item.unit_price,
            unit_cost: item.unit_cost,
            listed_price: item.listed_price,
            selling_price: item.selling_price,
            spread: item.spread,
            size: item.size
          }))
        }))
      };
    });
    return NextResponse.json({ applications: workspaces }, {
      headers: { 'Cache-Control': 'private, no-store, max-age=0' }
    });
  } catch (error) {
    console.error('[MerchantNetwork] Could not load partner workspace:', error);
    const message = error instanceof Error && /merchant_staff_memberships/i.test(error.message)
      ? 'Staff roles are not installed. Apply supabase/MERCHANT_STAFF_ROLES_MIGRATION.sql.'
      : error instanceof Error && /merchant_stock_alert_settings/i.test(error.message)
      ? 'Smart stock alerts are not installed. Apply supabase/MERCHANT_SMART_STOCK_ALERTS_MIGRATION.sql.'
      : error instanceof Error && /alcohol_onboarding|excise_stamp_confirmed/i.test(error.message)
      ? 'Alcohol retailer workspace is not installed. Run supabase/MERCHANT_LIQUOR_ONBOARDING_MIGRATION.sql after merchant operations.'
      : error instanceof Error && /merchant_|does not exist|schema cache/i.test(error.message)
        ? 'Merchant operations data is unavailable. Confirm supabase/MERCHANT_OPERATIONS_MIGRATION.sql and supabase/DISPATCH_MIGRATION.sql are installed.'
      : 'Your merchant workspace could not be loaded. Please try again.';
    return NextResponse.json({ error: message }, { status: 503 });
  }
}

export async function POST(request: Request) {
  const clients = getClients();
  if (!clients) return NextResponse.json({ error: 'Merchant access is not configured on this server.' }, { status: 503 });
  const context = await getMerchantContext(request, clients);
  if (!context) return NextResponse.json({ error: 'Sign in with a verified OnBar account to manage your business.' }, { status: 401 });

  let body: Record<string, unknown>;
  try {
    body = await request.json() as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'A valid request body is required.' }, { status: 400 });
  }

  const { application, role, membership, error: applicationError } = await findApplication(context.database, body.applicationId, context);
  if (applicationError) {
    console.error('[MerchantNetwork] Could not verify partner ownership:', applicationError);
    const applicationErrorMessage = applicationError instanceof Error ? applicationError.message : '';
    return NextResponse.json({
      error: /merchant_staff_memberships|schema cache/i.test(applicationErrorMessage)
        ? 'Staff roles are not installed. Apply supabase/MERCHANT_STAFF_ROLES_MIGRATION.sql.'
        : /alcohol_onboarding|schema cache/i.test(applicationErrorMessage)
        ? 'Alcohol retailer workspace is not installed. Run supabase/MERCHANT_LIQUOR_ONBOARDING_MIGRATION.sql after merchant operations.'
        : 'Your business access could not be verified.'
    }, { status: 503 });
  }
  if (!application) return NextResponse.json({ error: 'That business is not linked to your verified account.' }, { status: 404 });
  if (application.status !== 'approved') {
    return NextResponse.json({ error: 'Only currently approved partners can make operational updates.' }, { status: 403 });
  }
  const staffRole = role || 'owner';
  if (staffRole !== 'owner') context.actor = `${context.actor} (${staffRole})`;
  if (staffRole === 'manager' && body.operation === 'request_payment_statement') {
    return NextResponse.json({ error: 'Only the owner can submit a merchant finance statement request.' }, { status: 403 });
  }
  if (staffRole === 'cashier') {
    const operation = body.operation;
    const eventType = body.eventType;
    const permittedFulfillment = new Set(['accepted', 'preparing', 'ready', 'handed_to_rider', 'collected']);
    if ((operation !== 'fulfillment' && operation !== 'report_incident')
      || (operation === 'fulfillment' && (typeof eventType !== 'string' || !permittedFulfillment.has(eventType)))
      || (operation === 'report_incident' && body.category === 'suspected_counterfeit')) {
      return NextResponse.json({ error: 'Cashier access is limited to order fulfillment and routine incident reporting.' }, { status: 403 });
    }
  }
  if (staffRole === 'manager' || staffRole === 'cashier') {
    if (!membership?.pin_hash) {
      return NextResponse.json({ error: 'Set your six-digit staff PIN in Merchant → Team before performing this action.' }, { status: 428 });
    }
    try {
      const verification = await verifyMerchantStaffPin(context.database, application.id, context.userId, body.staffPin);
      if (!verification.ok) {
        return NextResponse.json({
          error: verification.lockedUntil
            ? 'Staff PIN entry is locked for 15 minutes after repeated failed attempts.'
            : 'Enter your correct six-digit staff PIN to confirm this action.'
        }, { status: verification.lockedUntil ? 429 : 401 });
      }
    } catch (pinError) {
      console.error('[MerchantNetwork] Staff PIN verification failed:', pinError);
      return NextResponse.json({
        error: /verify_merchant_staff_pin|schema cache|does not exist/i.test(pinError instanceof Error ? pinError.message : '')
          ? 'Staff PIN security is not installed. Apply supabase/MERCHANT_STAFF_ROLES_MIGRATION.sql.'
          : 'Staff authorization could not be verified.'
      }, { status: 503 });
    }
  }

  if (body.operation === 'request_product_photo') {
    const productId = Number(body.productId);
    if (!Number.isSafeInteger(productId) || productId < 1) {
      return NextResponse.json({ error: 'Choose a valid catalog product.' }, { status: 400 });
    }

    const offers = Array.isArray(application.offered_goods_pricing)
      ? application.offered_goods_pricing as Array<{ product_id?: unknown }>
      : [];
    if (!offers.some(offer => Number(offer.product_id) === productId)) {
      return NextResponse.json({ error: 'Photo requests are limited to products in your approved catalog.' }, { status: 403 });
    }

    const { data: product, error: productError } = await context.database
      .from('products')
      .select('category, sub_category, is_bite, is_snack, is_souvenir, image_url')
      .eq('id', productId)
      .maybeSingle();
    if (productError) {
      console.error('[MerchantNetwork] Could not verify product photo request:', productError);
      return NextResponse.json({ error: 'The catalog product could not be verified.' }, { status: 503 });
    }
    if (!product || !isAllowedMerchantProduct(application, product)) {
      return NextResponse.json({ error: 'This product is not available to your merchant category.' }, { status: 403 });
    }
    if (typeof product.image_url === 'string' && product.image_url.trim()) {
      return NextResponse.json({ error: 'This product already has a catalog photo. Contact OnBar if it needs replacing.' }, { status: 409 });
    }

    const { data: existingRequest, error: existingError } = await context.database
      .from('photo_requests')
      .select('id')
      .eq('application_id', application.id)
      .eq('product_id', productId)
      .eq('status', 'pending')
      .maybeSingle();
    if (existingError) {
      console.error('[MerchantNetwork] Could not check pending product photo requests:', existingError);
      return NextResponse.json({
        error: /photo_requests|schema cache|does not exist/i.test(existingError.message)
          ? 'Product photo requests are not installed yet. Run supabase/MERCHANT_PRODUCT_PHOTO_REQUESTS_MIGRATION.sql in the Supabase SQL Editor.'
          : 'The existing photo request could not be checked.'
      }, { status: 503 });
    }
    if (existingRequest) return NextResponse.json({ pending: true, existing: true });

    const { error: insertError } = await context.database.from('photo_requests').insert({
      application_id: application.id,
      product_id: productId,
      kind: 'missing'
    });
    if (insertError) {
      if (insertError.code === '23505') {
        return NextResponse.json({ pending: true, existing: true });
      }
      console.error('[MerchantNetwork] Could not save product photo request:', insertError);
      return NextResponse.json({
        error: /photo_requests|schema cache|does not exist/i.test(insertError.message)
          ? 'Product photo requests are not installed yet. Run supabase/MERCHANT_PRODUCT_PHOTO_REQUESTS_MIGRATION.sql in the Supabase SQL Editor.'
          : 'The product photo request could not be saved.'
      }, { status: 503 });
    }
    return NextResponse.json({ pending: true, existing: false }, { status: 201 });
  }

  if (body.operation === 'set_offer_price') {
    const productId = Number(body.productId);
    const price = Number(body.price);
    const expectedPrice = Number(body.expectedPrice);
    const variant = typeof body.variant === 'string' && body.variant.trim() ? body.variant.trim() : null;
    if (!Number.isSafeInteger(productId) || productId < 1
      || !Number.isFinite(price) || price <= 0 || price > 10_000_000
      || Math.round(price * 100) !== price * 100
      || !Number.isFinite(expectedPrice) || expectedPrice < 0 || expectedPrice > 10_000_000
      || Math.round(expectedPrice * 100) !== expectedPrice * 100) {
      return NextResponse.json({ error: 'Enter a valid KES price with no more than two decimal places.' }, { status: 400 });
    }

    const offers = Array.isArray(application.offered_goods_pricing)
      ? application.offered_goods_pricing as Array<{ product_id?: unknown }>
      : [];
    if (!offers.some(offer => Number(offer.product_id) === productId)) {
      return NextResponse.json({ error: 'Prices can only be updated for products in your approved catalog.' }, { status: 403 });
    }

    const { data: product, error: productError } = await context.database
      .from('products')
      .select('category, sub_category, is_bite, is_snack, is_souvenir, sizes')
      .eq('id', productId)
      .maybeSingle();
    if (productError) {
      console.error('[MerchantNetwork] Could not verify product department for price update:', productError);
      return NextResponse.json({ error: 'The catalog product could not be verified.' }, { status: 503 });
    }
    if (!product || !isAllowedMerchantProduct(application, product)) {
      return NextResponse.json({ error: 'This product is not available to your merchant category.' }, { status: 403 });
    }
    if (variant && (!Array.isArray(product.sizes) || !product.sizes.includes(variant))) {
      return NextResponse.json({ error: 'Choose a valid product size before requesting a price change.' }, { status: 400 });
    }

    const { data, error } = await context.database.rpc('request_merchant_catalog_price', {
      p_application_id: application.id,
      p_product_id: productId,
      p_price: price,
      p_expected_price: expectedPrice,
      p_variant: variant,
      p_actor: context.actor
    });
    if (error) {
      console.error('[MerchantNetwork] Could not save merchant offer price:', error);
      if (/request_merchant_catalog_price|schema cache/i.test(error.message)) {
        return NextResponse.json({
          error: 'Catalog price review is not installed yet. Run supabase/MERCHANT_CATALOG_PRICE_REVIEW_MIGRATION.sql in the Supabase SQL Editor.'
        }, { status: 503 });
      }
      const stalePrice = /price changed since|catalog price changed/i.test(error.message);
      return NextResponse.json({
        error: /already waiting for OnBar review/i.test(error.message)
          ? error.message
          : stalePrice ? error.message : 'The price proposal could not be saved. Refresh the catalog and try again.'
      }, { status: stalePrice ? 409 : 400 });
    }
    return NextResponse.json({ offer: data }, { status: 200 });
  }

  if (body.operation === 'update_availability') {
    if (!isValidMerchantOperatingHours(body.operatingHours) || typeof body.acceptingOrders !== 'boolean') {
      return NextResponse.json({ error: 'Set valid opening and closing times for every day and choose whether you are accepting new orders.' }, { status: 400 });
    }
    const { data, error } = await context.database.rpc('update_merchant_availability', {
      p_application_id: application.id,
      p_operating_hours: body.operatingHours,
      p_accepting_orders: body.acceptingOrders,
      p_actor: context.actor
    });
    if (error) {
      console.error('[MerchantNetwork] Could not update partner availability:', error);
      return NextResponse.json({
        error: /approved merchant application/i.test(error.message)
          ? 'Only an approved business can change order availability.'
          : /current alcohol licence with an expiry date is required/i.test(error.message)
            ? 'A current alcohol licence with an expiry date is required before accepting orders.'
          : 'Business hours could not be saved. Confirm the merchant availability migration is installed.'
      }, { status: 503 });
    }
    return NextResponse.json({ application: data });
  }

  if (body.operation === 'request_food_campaign') {
    if (!['kitchen', 'restaurant', 'food_vendor'].includes(String(application.business_type))
      && application.vendor_type !== 'street_food') {
      return NextResponse.json({ error: 'The Black November offer page is only available to food businesses.' }, { status: 403 });
    }

    const campaignName = typeof body.campaignName === 'string' ? body.campaignName.trim() : '';
    const offerDescription = typeof body.offerDescription === 'string' ? body.offerDescription.trim() : '';
    const startDate = body.startDate;
    const endDate = body.endDate;
    const discountPercent = body.discountPercent === null || body.discountPercent === ''
      ? null
      : Number(body.discountPercent);
    const today = new Date().toISOString().slice(0, 10);
    if (campaignName.length < 3 || campaignName.length > 100
      || offerDescription.length < 10 || offerDescription.length > 1000
      || !validDate(startDate) || !validDate(endDate)
      || startDate < today || endDate < startDate
      || (discountPercent !== null && (!Number.isInteger(discountPercent) || discountPercent < 1 || discountPercent > 90))) {
      return NextResponse.json({ error: 'Enter a campaign name, clear offer details, valid future dates, and an optional whole-number discount between 1% and 90%.' }, { status: 400 });
    }

    const { error } = await context.database.from('merchant_application_events').insert({
      application_id: application.id,
      event_type: 'food_campaign_requested',
      actor: context.actor,
      details: {
        campaign_name: campaignName,
        offer_description: offerDescription,
        requested_start_date: startDate,
        requested_end_date: endDate,
        requested_discount_percent: discountPercent,
        status: 'pending_review'
      }
    });
    if (error) {
      console.error('[MerchantNetwork] Could not record food campaign request:', error);
      return NextResponse.json({ error: 'The offer request could not be saved. Please try again or contact OnBar support.' }, { status: 503 });
    }
    return NextResponse.json({ requested: true }, { status: 201 });
  }

  if (body.operation === 'request_alcohol_campaign') {
    if (application.business_type !== 'bar' || application.vendor_type !== 'retailer') {
      return NextResponse.json({ error: 'Alcohol promotions are only available to approved alcohol retailers.' }, { status: 403 });
    }

    const campaignName = typeof body.campaignName === 'string' ? body.campaignName.trim() : '';
    const offerDescription = typeof body.offerDescription === 'string' ? body.offerDescription.trim() : '';
    const startDate = body.startDate;
    const endDate = body.endDate;
    const discountPercent = body.discountPercent === null || body.discountPercent === ''
      ? null
      : Number(body.discountPercent);
    const today = new Date().toISOString().slice(0, 10);
    if (campaignName.length < 3 || campaignName.length > 100
      || offerDescription.length < 10 || offerDescription.length > 1000
      || !validDate(startDate) || !validDate(endDate)
      || startDate < today || endDate < startDate
      || (discountPercent !== null && (!Number.isInteger(discountPercent) || discountPercent < 1 || discountPercent > 90))) {
      return NextResponse.json({ error: 'Enter a campaign name, clear offer details, valid future dates, and an optional whole-number discount between 1% and 90%.' }, { status: 400 });
    }

    const { error } = await context.database.from('merchant_application_events').insert({
      application_id: application.id,
      event_type: 'alcohol_campaign_requested',
      actor: context.actor,
      details: {
        campaign_name: campaignName,
        offer_description: offerDescription,
        requested_start_date: startDate,
        requested_end_date: endDate,
        requested_discount_percent: discountPercent,
        status: 'pending_review'
      }
    });
    if (error) {
      console.error('[MerchantNetwork] Could not record alcohol campaign request:', error);
      return NextResponse.json({ error: 'The alcohol offer request could not be saved.' }, { status: 503 });
    }
    return NextResponse.json({ requested: true }, { status: 201 });
  }

  if (body.operation === 'update_alcohol_rules') {
    if (application.business_type !== 'bar' || application.vendor_type !== 'retailer') {
      return NextResponse.json({ error: 'Compliance rules can only be updated by an alcohol retailer.' }, { status: 403 });
    }
    const minimumAge = Number(body.minimumAge);
    const maximumBottlesPerOrder = Number(body.maximumBottlesPerOrder);
    const schoolBufferMeters = Number(body.schoolBufferMeters);
    if (![18, 21].includes(minimumAge)
      || !Number.isInteger(maximumBottlesPerOrder) || maximumBottlesPerOrder < 1 || maximumBottlesPerOrder > 100
      || !Number.isInteger(schoolBufferMeters) || schoolBufferMeters < 0 || schoolBufferMeters > 5000) {
      return NextResponse.json({ error: 'Choose a minimum age of 18 or 21, up to 100 bottles, and a school buffer from 0 to 5000 metres.' }, { status: 400 });
    }
    const { data: saved, error: updateError } = await context.database.rpc('update_merchant_alcohol_rules', {
      p_application_id: application.id,
      p_actor: context.actor,
      p_minimum_age: minimumAge,
      p_maximum_bottles: maximumBottlesPerOrder,
      p_school_buffer_meters: schoolBufferMeters
    });
    if (updateError || saved !== true) {
      console.error('[MerchantNetwork] Could not save alcohol compliance rules:', updateError || 'RPC did not confirm the update.');
      return NextResponse.json({ error: 'Alcohol compliance settings could not be saved. Confirm the liquor onboarding migration is installed.' }, { status: 503 });
    }
    return NextResponse.json({ saved: true });
  }

  if (body.operation === 'set_stock_alert') {
    const productId = Number(body.productId);
    const threshold = Number(body.threshold);
    if (!Number.isSafeInteger(productId) || productId < 1
      || !Number.isSafeInteger(threshold) || threshold < 0 || threshold > 1_000_000) {
      return NextResponse.json({ error: 'Choose a catalog product and a whole-number stock threshold from 0 to 1,000,000. Use 0 to turn the alert off.' }, { status: 400 });
    }

    const offers = Array.isArray(application.offered_goods_pricing)
      ? application.offered_goods_pricing as Array<{ product_id?: unknown }>
      : [];
    if (!offers.some(offer => Number(offer.product_id) === productId)) {
      return NextResponse.json({ error: 'Stock alerts are limited to products in your approved business catalogue.' }, { status: 403 });
    }
    const { data: product, error: productError } = await context.database.from('products')
      .select('name, category, sub_category, is_bite, is_snack, is_souvenir')
      .eq('id', productId)
      .maybeSingle();
    if (productError) {
      console.error('[MerchantNetwork] Could not verify stock alert product:', productError);
      return NextResponse.json({ error: 'The stock alert product could not be verified.' }, { status: 503 });
    }
    if (!product || !isAllowedMerchantProduct(application, product)) {
      return NextResponse.json({ error: 'This product is not available to your merchant category.' }, { status: 403 });
    }

    const { error } = await context.database.from('merchant_stock_alert_settings').upsert({
      application_id: application.id,
      product_id: productId,
      threshold,
      updated_by: context.actor,
      updated_at: new Date().toISOString()
    }, { onConflict: 'application_id,product_id' });
    if (error) {
      console.error('[MerchantNetwork] Could not save low-stock threshold:', error);
      return NextResponse.json({
        error: /merchant_stock_alert_settings|schema cache/i.test(error.message)
          ? 'Smart stock alerts are not installed. Apply supabase/MERCHANT_SMART_STOCK_ALERTS_MIGRATION.sql.'
          : 'The low-stock threshold could not be saved.'
      }, { status: 503 });
    }
    const warning = threshold > 0
      ? await attemptLowStockAlert(context.database, application.id, productId, product.name)
      : null;
    return NextResponse.json({ saved: true, warning });
  }

  if (body.operation === 'set_stock_count') {
    const productId = Number(body.productId);
    const quantity = Number(body.quantity);
    const expectedQuantity = Number(body.expectedQuantity);
    const lotCode = typeof body.lotCode === 'string' ? body.lotCode.trim() : '';
    const supplierName = typeof body.supplierName === 'string' ? body.supplierName.trim().slice(0, 160) : '';
    const expiryAt: string | null = body.expiryAt === '' || body.expiryAt === null || body.expiryAt === undefined
      ? null
      : typeof body.expiryAt === 'string' ? body.expiryAt : null;
    if (!Number.isSafeInteger(productId) || productId < 1
      || !Number.isSafeInteger(quantity) || quantity < 0 || quantity > 1_000_000
      || !Number.isSafeInteger(expectedQuantity) || expectedQuantity < 0 || expectedQuantity > 1_000_000
      || (lotCode && lotCode.length > 120)
      || (body.expiryAt !== undefined && body.expiryAt !== null && body.expiryAt !== '' && typeof body.expiryAt !== 'string')
      || (expiryAt !== null && !validDate(expiryAt))
      || (typeof expiryAt === 'string' && expiryAt < new Date().toISOString().slice(0, 10))
      || (body.exciseStampConfirmed !== undefined && typeof body.exciseStampConfirmed !== 'boolean')) {
      return NextResponse.json({ error: 'Enter a valid product, available stock count, lot details, and optional expiry date.' }, { status: 400 });
    }

    const { data: stockProduct, error: stockProductError } = await context.database
      .from('products')
      .select('name, category, sub_category, is_bite, is_snack, is_souvenir')
      .eq('id', productId)
      .maybeSingle();
    if (stockProductError) {
      console.error('[MerchantNetwork] Could not verify stock product department:', stockProductError);
      return NextResponse.json({ error: 'The stock product could not be verified.' }, { status: 503 });
    }
    if (!stockProduct || !isAllowedMerchantProduct(application, stockProduct)) {
      return NextResponse.json({ error: 'This product is not available to your merchant category.' }, { status: 403 });
    }

    const { data, error } = await context.database.rpc('set_merchant_product_stock', {
      p_application_id: application.id,
      p_product_id: productId,
      p_quantity: quantity,
      p_expected_quantity: expectedQuantity,
      p_lot_code: lotCode || null,
      p_supplier_name: supplierName || null,
      p_expiry_at: expiryAt,
      p_excise_stamp_confirmed: body.exciseStampConfirmed === true,
      p_actor: context.actor
    });
    if (error) {
      console.error('[MerchantNetwork] Could not update merchant stock count:', error);
      if (/set_merchant_product_stock|schema cache/i.test(error.message)) {
        return NextResponse.json({
          error: 'Live stock counts are not installed yet. Run supabase/MERCHANT_STOCK_COUNTS_MIGRATION.sql after MERCHANT_OPERATIONS_MIGRATION.sql.'
        }, { status: 503 });
      }
      const staleCount = /stock changed since|available stock changed while saving/i.test(error.message);
      const validationError = /approved merchant|approved catalog|catalog product|actual lot|excise[- ]stamp|expiry date|different expiry|held, or/i.test(error.message);
      return NextResponse.json({
        error: staleCount
          ? error.message
          : validationError
          ? error.message
          : 'The stock count could not be saved. Refresh the catalog and try again.'
      }, { status: staleCount ? 409 : validationError ? 400 : 409 });
    }
    const warning = await attemptLowStockAlert(context.database, application.id, productId, stockProduct.name);
    return NextResponse.json({ stock: data, warning }, { status: 200 });
  }

  if (body.operation === 'request_payment_statement') {
    if (!Array.isArray(body.orderIds) || body.orderIds.length < 1 || body.orderIds.length > 100) {
      return NextResponse.json({ error: 'Choose between 1 and 100 delivered orders for the statement request.' }, { status: 400 });
    }
    const orderIds = [...new Set(body.orderIds.map(Number))];
    if (orderIds.some(orderId => !Number.isSafeInteger(orderId) || orderId < 1)) {
      return NextResponse.json({ error: 'The statement request contains an invalid order reference.' }, { status: 400 });
    }

    let workspace: Awaited<ReturnType<typeof getApplicationWorkspace>>;
    try {
      workspace = await getApplicationWorkspace(context.database, application as unknown as Record<string, unknown>);
    } catch (workspaceError) {
      console.error('[MerchantNetwork] Could not verify delivered orders for statement request:', workspaceError);
      return NextResponse.json({ error: 'Delivered merchant orders could not be verified. Refresh the workspace and try again.' }, { status: 503 });
    }

    const selectedOrders = orderIds.map(orderId => workspace.orders.find(order => Number(order.id) === orderId));
    if (selectedOrders.some(order => !order)) {
      return NextResponse.json({ error: 'One or more selected orders are not linked to this merchant.' }, { status: 403 });
    }
    const deliveredOrders = selectedOrders.filter((order): order is NonNullable<typeof order> => {
      if (!order) return false;
      const status = String(order.status || '').toLowerCase();
      const hasDeliveredEvent = order.fulfillment.some(event => event.event_type === 'delivered');
      return ['delivered', 'completed'].includes(status) || hasDeliveredEvent;
    });
    if (deliveredOrders.length !== orderIds.length) {
      return NextResponse.json({ error: 'A statement can only be requested for orders confirmed as delivered.' }, { status: 400 });
    }

    const recordedItemValue = deliveredOrders.reduce((total, order) => total + order.items.reduce(
      (orderTotal, item) => orderTotal
        + Math.max(0, Number(item.selling_price) || 0) * Math.max(0, Number(item.merchant_quantity) || 0),
      0
    ), 0);
    const { data, error } = await context.database.from('merchant_application_events').insert({
      application_id: application.id,
      event_type: 'payment_statement_requested',
      actor: context.actor,
      details: {
        order_ids: orderIds,
        delivered_order_count: deliveredOrders.length,
        recorded_item_value_kes: Math.round(recordedItemValue * 100) / 100,
        note: 'Statement request only. Recorded item value is not a verified payout or withdrawable balance.'
      }
    }).select('id, created_at').single();
    if (error) {
      console.error('[MerchantNetwork] Could not record merchant payment statement request:', error);
      return NextResponse.json({ error: 'The statement request could not be sent to OnBar Finance.' }, { status: 503 });
    }
    return NextResponse.json({ requestId: data.id, requestedAt: data.created_at }, { status: 201 });
  }

  if (body.operation === 'confirm_stock') {
    const offers = Array.isArray(application.offered_goods_pricing)
      ? application.offered_goods_pricing as Array<{ product_id?: unknown }>
      : [];
    const offeredProductIds = [...new Set(offers.map(offer => Number(offer.product_id)).filter(Number.isSafeInteger))];
    const { data: catalogProducts, error: catalogError } = offeredProductIds.length
      ? await context.database
        .from('products')
        .select('id, category, sub_category, is_bite, is_snack, is_souvenir')
        .in('id', offeredProductIds)
      : { data: [], error: null };
    if (catalogError) {
      console.error('[merchant-network] Stock confirmation could not verify approved catalog products:', catalogError);
      return NextResponse.json({ error: 'Your approved catalog could not be verified. Please refresh and try again.' }, { status: 503 });
    }
    const productIds = [...new Set((catalogProducts || [])
      .filter(product => isAllowedMerchantProduct(application, product))
      .map(product => Number(product.id))
      .filter(Number.isSafeInteger))];
    if (productIds.length === 0) {
      return NextResponse.json({ error: 'There are no approved catalog items to confirm.' }, { status: 400 });
    }

    const { data: stockRows, error: stockError } = await context.database
      .from('merchant_product_stock_summary')
      .select('product_id, available_quantity')
      .eq('application_id', application.id)
      .in('product_id', productIds);
    if (stockError) {
      console.error('[merchant-network] Stock confirmation could not read the stock ledger:', stockError);
      return NextResponse.json({ error: 'Stock confirmation is unavailable until the merchant stock ledger is installed.' }, { status: 503 });
    }

    const availableByProduct = new Map((stockRows || []).map(row => [Number(row.product_id), Math.max(0, Number(row.available_quantity) || 0)]));
    const availableUnits = productIds.reduce((total, productId) => total + (availableByProduct.get(productId) || 0), 0);
    const outOfStockCount = productIds.filter(productId => (availableByProduct.get(productId) || 0) === 0).length;
    const { data, error } = await context.database.from('merchant_application_events').insert({
      application_id: application.id,
      event_type: 'stock_confirmed',
      actor: context.actor,
      details: {
        product_count: productIds.length,
        available_units: availableUnits,
        out_of_stock_count: outOfStockCount
      }
    }).select('created_at').single();
    if (error) {
      console.error('[merchant-network] Stock confirmation audit event could not be saved:', error);
      return NextResponse.json({ error: 'Stock confirmation could not be recorded. Please try again.' }, { status: 500 });
    }
    return NextResponse.json({
      confirmation: {
        confirmedAt: data.created_at,
        productCount: productIds.length,
        availableUnits,
        outOfStockCount
      }
    }, { status: 201 });
  }

  if (body.operation === 'receive_batch') {
    const productId = Number(body.productId);
    const quantity = Number(body.quantity);
    const lotCode = typeof body.lotCode === 'string' ? body.lotCode.trim() : '';
    const supplierName = typeof body.supplierName === 'string' ? body.supplierName.trim().slice(0, 160) : '';
    const notes = typeof body.notes === 'string' ? body.notes.trim().slice(0, 1000) : '';
    const expiryAt = body.expiryAt === '' || body.expiryAt === null ? null : body.expiryAt;
    if (
      !Number.isSafeInteger(productId) || productId < 1
      || !Number.isInteger(quantity) || quantity < 1 || quantity > 1_000_000
      || lotCode.length < 1 || lotCode.length > 120
      || (expiryAt !== null && !validDate(expiryAt))
      || (typeof expiryAt === 'string' && expiryAt < new Date().toISOString().slice(0, 10))
    ) {
      return NextResponse.json({ error: 'Enter a valid linked product, lot code, quantity and optional expiry date that is not in the past.' }, { status: 400 });
    }

    const offers = Array.isArray(application.offered_goods_pricing)
      ? application.offered_goods_pricing as Array<{ product_id?: unknown }>
      : [];
    if (!offers.some(offer => Number(offer.product_id) === productId)) {
      return NextResponse.json({ error: 'Choose a product listed in your approved business catalogue.' }, { status: 403 });
    }

    const { data: linkedProduct, error: productError } = await context.database
      .from('products')
      .select('id, name, category, sub_category, is_bite, is_snack, is_souvenir')
      .eq('id', productId)
      .maybeSingle();
    if (productError) {
      console.error('[MerchantNetwork] Could not verify merchant product:', productError);
      return NextResponse.json({ error: 'The linked product could not be verified.' }, { status: 503 });
    }
    if (!linkedProduct) return NextResponse.json({ error: 'This catalogue product is no longer available. Contact OnBar to update your approved catalogue.' }, { status: 404 });
    if (!isAllowedMerchantProduct(application, linkedProduct)) {
      return NextResponse.json({ error: 'This product is not available to your merchant category.' }, { status: 403 });
    }

    const isAlcoholRetailer = application.business_type === 'bar' && application.vendor_type === 'retailer';
    if (isAlcoholRetailer && body.exciseStampConfirmed !== true) {
      return NextResponse.json({ error: 'Confirm the excise stamp for this specific received batch before recording alcohol stock.' }, { status: 400 });
    }

    const rpcArguments = {
      p_application_id: application.id,
      p_product_id: productId,
      p_lot_code: lotCode,
      p_supplier_name: supplierName || null,
      p_expiry_at: expiryAt,
      p_quantity: quantity,
      p_storage_notes: notes || null,
      p_actor: context.actor
    };
    const { data, error } = isAlcoholRetailer
      ? await context.database.rpc('receive_merchant_product_batch_with_excise', {
        ...rpcArguments,
        p_excise_stamp_confirmed: true
      })
      : await context.database.rpc('receive_merchant_product_batch', rpcArguments);
    if (error) {
      console.error('[MerchantNetwork] Could not receive inventory batch:', error);
      return NextResponse.json({
        error: /duplicate key|merchant_product_batches_application_id_product_id_lot_code_key/i.test(error.message)
          ? 'That lot code is already recorded for this product. Use a unique lot code.'
            : /receive_merchant_product_batch_with_excise|excise_stamp_confirmed|schema cache/i.test(error.message)
              ? 'Excise-stamp stock recording is not installed. Run supabase/MERCHANT_LIQUOR_ONBOARDING_MIGRATION.sql.'
              : 'The inventory batch could not be recorded. Confirm merchant operations are installed.'
      }, { status: 503 });
    }
    const warning = await attemptLowStockAlert(context.database, application.id, productId, linkedProduct.name);
    return NextResponse.json({ batch: data, warning }, { status: 201 });
  }

  if (body.operation === 'fulfillment') {
    const orderId = Number(body.orderId);
    const eventType = typeof body.eventType === 'string' ? body.eventType : '';
    const note = typeof body.note === 'string' ? body.note.trim().slice(0, 1000) : '';
    if (!Number.isSafeInteger(orderId) || orderId < 1 || !fulfillmentEvents.has(eventType)) {
      return NextResponse.json({ error: 'Choose a valid order and fulfillment update.' }, { status: 400 });
    }

    const { data: batches, error: batchesError } = await context.database
      .from('merchant_product_batches').select('id')
      .eq('application_id', application.id);
    if (batchesError) {
      console.error('[MerchantNetwork] Could not verify fulfillment order:', batchesError);
      return NextResponse.json({ error: 'The order could not be verified.' }, { status: 503 });
    }
    const batchIds = (batches || []).map(batch => batch.id);
    const { data: traces, error: tracesError } = batchIds.length
      ? await context.database.from('merchant_order_item_trace')
        .select('order_item_id, batch_id, quantity').in('batch_id', batchIds)
      : { data: [], error: null };
    if (tracesError) {
      console.error('[MerchantNetwork] Could not verify fulfillment order trace:', tracesError);
      return NextResponse.json({ error: 'The order could not be verified.' }, { status: 503 });
    }
    const { data: returnedMovements, error: returnError } = batchIds.length
      ? await context.database.from('merchant_inventory_movements')
        .select('order_item_id, batch_id, quantity_delta')
        .eq('movement_type', 'returned')
        .eq('note', 'Returned for offline merchant redistribution')
        .in('batch_id', batchIds)
      : { data: [], error: null };
    if (returnError) {
      console.error('[MerchantNetwork] Could not verify returned inventory:', returnError);
      return NextResponse.json({ error: 'The order allocation could not be verified.' }, { status: 503 });
    }
    const activeTraces = (traces || []).filter(trace => {
      const returnedQuantity = (returnedMovements || [])
        .filter(movement => movement.batch_id === trace.batch_id
          && Number(movement.order_item_id) === Number(trace.order_item_id))
        .reduce((total, movement) => total + Number(movement.quantity_delta), 0);
      return Number(trace.quantity) > returnedQuantity;
    });
    const itemIds = [...new Set(activeTraces.map(trace => trace.order_item_id))];
    const { data: linkedItem, error: itemError } = itemIds.length
      ? await context.database.from('order_items')
        .select('id').eq('order_id', orderId).in('id', itemIds).limit(1).maybeSingle()
      : { data: null, error: null };
    if (itemError) {
      console.error('[MerchantNetwork] Could not verify order ownership:', itemError);
      return NextResponse.json({ error: 'The order could not be verified.' }, { status: 503 });
    }
    if (!linkedItem) return NextResponse.json({ error: 'This order is not assigned to your business.' }, { status: 403 });

    if (eventType === 'accepted' || eventType === 'rejected') {
      const { data: recorded, error } = await context.database.rpc('respond_merchant_order_alert', {
        p_order_id: orderId,
        p_application_id: application.id,
        p_actor: context.actor,
        p_response: eventType
      });
      if (error) {
        console.error('[MerchantNetwork] Could not record merchant order response:', error);
        return NextResponse.json({
          error: /transition is not permitted|first fulfilment event|must be assigned|only an approved merchant|accept_merchant_order_alert|respond_merchant_order_alert/i.test(error.message)
            ? 'That order has already been answered or is no longer available.'
            : 'The order response could not be saved.'
        }, { status: 409 });
      }
      if (recorded !== true) {
        return NextResponse.json({ error: 'This order has already been accepted, declined, or reassigned.' }, { status: 409 });
      }
      if (eventType === 'rejected') {
        try {
          const alerts = await alertAllocatedMerchants(context.database, orderId);
          if (alerts.applications > 0 && !alerts.escalationQueued) {
            return NextResponse.json({ error: 'The order was declined, but the next merchant alert could not be scheduled. Contact OnBar support.' }, { status: 503 });
          }
        } catch (alertError) {
          console.error('[MerchantNetwork] Could not alert newly allocated merchants:', alertError);
          return NextResponse.json({ error: 'The order was declined, but the next merchant alert could not be sent.' }, { status: 503 });
        }
      }
      return NextResponse.json({ accepted: eventType === 'accepted' }, { status: 201 });
    }

    const { data, error } = await context.database.from('merchant_fulfillment_events').insert({
      order_id: orderId,
      application_id: application.id,
      event_type: eventType,
      actor: context.actor,
      details: note ? { note } : {}
    }).select('id, order_id, event_type, details, occurred_at').single();
    if (error) {
      console.error('[MerchantNetwork] Could not record fulfillment update:', error);
      return NextResponse.json({
        error: /transition is not permitted|first fulfilment event|must be assigned|only an approved merchant/i.test(error.message)
          ? 'That update is not allowed for the current order stage. Refresh and try the next available step.'
          : 'The fulfillment update could not be saved.'
      }, { status: 409 });
    }
    let warning: string | undefined;
    if (eventType === 'ready') {
      const { data: dispatchJob, error: dispatchJobError } = await context.database
        .from('order_dispatch_automation_jobs')
        .select('status')
        .eq('order_id', orderId)
        .maybeSingle();
      if (dispatchJobError || !dispatchJob) {
        if (dispatchJobError) {
          console.error('[MerchantNetwork] Ready event saved, but dispatch automation could not be checked:', dispatchJobError);
        }
        warning = 'The order is marked ready, but automatic rider dispatch is not installed or available. Admin dispatch remains available.';
      } else {
        const { data: worker, error: workerError } = await context.database
          .from('merchant_alert_worker_heartbeats')
          .select('last_seen_at')
          .eq('worker_key', 'order-dispatch')
          .maybeSingle();
        const workerIsFresh = worker?.last_seen_at
          && Date.now() - new Date(worker.last_seen_at).getTime() <= 90_000;
        if (workerError || !workerIsFresh) {
          if (workerError) {
            console.error('[MerchantNetwork] Could not verify the order dispatch worker:', workerError);
          }
          warning = 'The order is marked ready and queued, but the automatic dispatch worker is offline. Admin dispatch remains available.';
        } else if (dispatchJob.status === 'manual_review') {
          warning = 'The order is marked ready, but automatic dispatch needs admin review.';
        }
      }
    }
    return NextResponse.json({ event: data, ...(warning ? { warning } : {}) }, { status: 201 });
  }

  if (body.operation === 'report_incident') {
    const category = typeof body.category === 'string' ? body.category : '';
    const description = typeof body.description === 'string' ? body.description.trim() : '';
    const batchId = body.batchId === '' || body.batchId === null ? null : body.batchId;
    const orderId = body.orderId === '' || body.orderId === null ? null : Number(body.orderId);
    const requestedResolution = typeof body.requestedResolution === 'string' ? body.requestedResolution : '';
    const orderItemId = body.orderItemId === '' || body.orderItemId === null || body.orderItemId === undefined
      ? null
      : Number(body.orderItemId);
    const replacementProductId = body.replacementProductId === '' || body.replacementProductId === null || body.replacementProductId === undefined
      ? null
      : Number(body.replacementProductId);
    const hasResolutionRequest = requestedResolution !== '';
    const resolutionValidationError = validateMerchantResolutionRequest({
      category,
      requestedResolution,
      orderId: Number.isSafeInteger(orderId) ? orderId : null,
      orderItemId: Number.isSafeInteger(orderItemId) ? orderItemId : null,
      replacementProductId: Number.isSafeInteger(replacementProductId) ? replacementProductId : null,
      batchId: typeof batchId === 'string' ? batchId : null
    });
    if (
      !incidentCategories.has(category)
      || description.length < 10 || description.length > 5000
      || (batchId !== null && !isUuid(batchId))
      || (orderId !== null && (!Number.isSafeInteger(orderId) || orderId < 1))
      || (orderItemId !== null && (!Number.isSafeInteger(orderItemId) || orderItemId < 1))
      || (replacementProductId !== null && (!Number.isSafeInteger(replacementProductId) || replacementProductId < 1))
      || (batchId === null && orderId === null)
      || (['missing_item', 'wrong_item', 'customer_dispute'].includes(category) && orderId === null)
      || Boolean(resolutionValidationError)
    ) {
      return NextResponse.json({
        error: resolutionValidationError || 'Choose a linked order or batch, an incident category and a description of at least 10 characters.'
      }, { status: 400 });
    }
    let incidentDescription = description;
    if (hasResolutionRequest) {
      if (orderItemId === null || orderId === null) {
        return NextResponse.json({ error: 'Choose a specific item from the linked order before requesting a resolution.' }, { status: 400 });
      }
      const { data: orderItem, error: orderItemError } = await context.database.from('order_items')
        .select('id, order_id, product_id')
        .eq('id', orderItemId)
        .eq('order_id', orderId)
        .maybeSingle();
      if (orderItemError) {
        console.error('[MerchantNetwork] Could not verify the affected order item:', orderItemError);
        return NextResponse.json({ error: 'The affected order item could not be verified.' }, { status: 503 });
      }
      if (!orderItem) return NextResponse.json({ error: 'Choose an item from this merchant order.' }, { status: 400 });

      const { data: traces, error: traceError } = await context.database.from('merchant_order_item_trace')
        .select('batch_id, quantity')
        .eq('order_item_id', orderItemId);
      if (traceError) {
        console.error('[MerchantNetwork] Could not verify item ownership for resolution request:', traceError);
        return NextResponse.json({ error: 'Merchant stock trace could not be checked.' }, { status: 503 });
      }
      const tracedBatchIds = [...new Set((traces || []).map(trace => trace.batch_id))];
      if (!tracedBatchIds.length) return NextResponse.json({ error: 'That item is not traced to this merchant.' }, { status: 403 });
      const { data: merchantBatches, error: merchantBatchError } = await context.database.from('merchant_product_batches')
        .select('id')
        .eq('application_id', application.id)
        .in('id', tracedBatchIds);
      if (merchantBatchError) {
        console.error('[MerchantNetwork] Could not verify merchant item trace:', merchantBatchError);
        return NextResponse.json({ error: 'Merchant stock trace could not be checked.' }, { status: 503 });
      }
      if (!merchantBatches?.length) return NextResponse.json({ error: 'That item is not traced to this merchant.' }, { status: 403 });
      const merchantBatchIds = new Set(merchantBatches.map(batch => batch.id));
      const merchantItemQuantity = (traces || [])
        .filter(trace => merchantBatchIds.has(trace.batch_id))
        .reduce((total, trace) => total + Math.max(0, Number(trace.quantity) || 0), 0);

      const { data: order, error: orderError } = await context.database.from('orders')
        .select('id, status')
        .eq('id', orderId)
        .maybeSingle();
      if (orderError) {
        console.error('[MerchantNetwork] Could not check order status for resolution request:', orderError);
        return NextResponse.json({ error: 'The order status could not be checked.' }, { status: 503 });
      }
      if (!order || ['cancelled', 'refunded'].includes(String(order.status || '').toLowerCase())) {
        return NextResponse.json({ error: 'Resolution requests are not available for a cancelled or refunded order.' }, { status: 409 });
      }

      let replacementName = '';
      if (requestedResolution === 'replacement' && replacementProductId !== null) {
        const { data: replacementStock, error: replacementStockError } = await context.database
          .from('merchant_product_stock_summary')
          .select('available_quantity')
          .eq('application_id', application.id)
          .eq('product_id', replacementProductId)
          .maybeSingle();
        if (replacementStockError) {
          console.error('[MerchantNetwork] Could not verify replacement stock:', replacementStockError);
          return NextResponse.json({ error: 'Replacement availability could not be checked.' }, { status: 503 });
        }
        if (!replacementStock || Number(replacementStock.available_quantity) < Math.max(1, merchantItemQuantity)) {
          return NextResponse.json({ error: 'The suggested replacement is not available in enough stock for this order item.' }, { status: 409 });
        }
        const { data: replacementBatches, error: replacementBatchError } = await context.database
          .from('merchant_product_batches')
          .select('id')
          .eq('application_id', application.id)
          .eq('product_id', replacementProductId)
          .limit(1);
        if (replacementBatchError) {
          console.error('[MerchantNetwork] Could not verify replacement ownership:', replacementBatchError);
          return NextResponse.json({ error: 'Replacement ownership could not be checked.' }, { status: 503 });
        }
        if (!replacementBatches?.length) return NextResponse.json({ error: 'Choose a replacement product stocked by this business.' }, { status: 400 });
        const { data: replacementProduct, error: replacementProductError } = await context.database.from('products')
          .select('name, category, sub_category, is_bite, is_snack, is_souvenir')
          .eq('id', replacementProductId)
          .maybeSingle();
        if (replacementProductError || !replacementProduct) {
          if (replacementProductError) console.error('[MerchantNetwork] Could not load replacement product:', replacementProductError);
          return NextResponse.json({ error: 'Replacement product details could not be loaded.' }, { status: 503 });
        }
        if (!isAllowedMerchantProduct({
          business_type: String(application.business_type || ''),
          vendor_type: typeof application.vendor_type === 'string' ? application.vendor_type : null
        }, replacementProduct)) {
          return NextResponse.json({ error: 'Choose a replacement from the product types supported by this business.' }, { status: 400 });
        }
        if (Number(orderItem.product_id) === replacementProductId) {
          return NextResponse.json({ error: 'Choose a different product as the replacement.' }, { status: 400 });
        }
        replacementName = String(replacementProduct.name || `Product #${replacementProductId}`);
      }

      const resolutionNote = describeMerchantResolutionRequest({
        itemId: orderItemId,
        resolution: requestedResolution,
        replacementProductId,
        replacementName
      });
      incidentDescription = `${description}\n\n${resolutionNote}`;
      if (incidentDescription.length > 5000) {
        return NextResponse.json({ error: 'Shorten the report so it stays under 5,000 characters.' }, { status: 400 });
      }
    }
    const isAlcoholRetailer = application.business_type === 'bar' && application.vendor_type === 'retailer';
    if ((category === 'age_check_failed' || category === 'suspected_counterfeit') && !isAlcoholRetailer) {
      return NextResponse.json({ error: 'Alcohol compliance incident categories are only available to alcohol retailers.' }, { status: 403 });
    }
    if (category === 'suspected_counterfeit') {
      if (!batchId || orderId !== null) {
        return NextResponse.json({ error: 'A suspected counterfeit report must be linked to the affected product batch.' }, { status: 400 });
      }
      const { data: report, error } = await context.database.rpc('report_merchant_counterfeit_incident', {
        p_application_id: application.id,
        p_batch_id: batchId,
        p_description: description,
        p_actor: context.actor
      });
      if (error) {
        console.error('[MerchantNetwork] Could not place the counterfeit batch on hold:', error);
        return NextResponse.json({
          error: /already on hold/i.test(error.message)
            ? 'This batch is already on hold. Review the existing incident with OnBar.'
            : 'The counterfeit report and batch hold could not be saved.'
        }, { status: 409 });
      }
      return NextResponse.json({ incident: report }, { status: 201 });
    }
    const incident = {
      application_id: application.id,
      category,
      description: incidentDescription,
      batch_id: batchId,
      order_id: orderId,
      reporter_contact: context.actor,
      created_by: context.actor
    };
    const { data, error } = await context.database.from('merchant_incidents')
      .insert(incident)
      .select('id, incident_code, category, description, status, severity, created_at')
      .single();
    if (error) {
      console.error('[MerchantNetwork] Could not report merchant incident:', error);
      return NextResponse.json({ error: 'The report could not be saved. Confirm the selected batch or order belongs to your business.' }, { status: 409 });
    }
    return NextResponse.json({ incident: data }, { status: 201 });
  }

  return NextResponse.json({ error: 'Choose a supported partner operation.' }, { status: 400 });
}
