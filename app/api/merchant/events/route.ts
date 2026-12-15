import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { isSameOriginRequest } from '@/lib/adminAccess.server';
import { getMerchantPlanAccess } from '@/lib/merchantPlanAccess.server';

export const dynamic = 'force-dynamic';

function getConfiguration() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  const publicKey = (
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
    || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  )?.trim();
  return url && serviceKey && publicKey ? { url, serviceKey, publicKey } : null;
}

async function getAccount(request: Request) {
  const configuration = getConfiguration();
  if (!configuration) return { response: NextResponse.json({ error: 'Merchant event tools are not configured.' }, { status: 503 }) };
  const token = request.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) return { response: NextResponse.json({ error: 'Sign in to manage merchant events.' }, { status: 401 }) };
  const auth = createClient(configuration.url, configuration.publicKey, {
    auth: { autoRefreshToken: false, persistSession: false }
  });
  const { data, error } = await auth.auth.getUser(token);
  if (error || !data.user?.email || !(data.user.email_confirmed_at || data.user.confirmed_at)) {
    return { response: NextResponse.json({ error: 'A verified merchant account is required.' }, { status: 401 }) };
  }
  return {
    database: createClient(configuration.url, configuration.serviceKey, {
      auth: { autoRefreshToken: false, persistSession: false }
    }),
    user: data.user,
    email: data.user.email.trim().toLowerCase()
  };
}

function errorMessage(error: unknown) {
  return typeof error === 'object' && error !== null && 'message' in error && typeof error.message === 'string'
    ? error.message
    : '';
}

function missingMigration(error: unknown) {
  return /merchant_customer_groups|merchant_promoted_events|merchant_promoted_offers|merchant_promoted_offer_deliveries|merchant_offer_code_redemptions|merchant_offer_code_attribution_snapshot|email_subject|email_message|whatsapp_message|creative_image_url|count_merchant_event_audience|publish_merchant_promoted_event|publish_merchant_promoted_offer|merchant_customer_behavior_snapshot|merchant_offer_post_outreach_snapshot|cohort_type|merchant_pilot_enrollments|merchant_pilot_invoices|schema cache|does not exist/i
    .test(errorMessage(error));
}

function unavailable(error?: unknown) {
  if (error) console.error('[MerchantEvents] Merchant event request failed:', error);
  return NextResponse.json({
    error: !error || missingMigration(error)
      ? 'Merchant event, offer, and retention tools are not installed. Apply the merchant and CRM consent prerequisites, then MERCHANT_EVENTS_AUDIENCES_MIGRATION.sql, MERCHANT_PILOT_BILLING_MIGRATION.sql, MERCHANT_PROMOTED_OFFERS_MIGRATION.sql, MERCHANT_PROMOTED_OFFER_CREATIVE_MIGRATION.sql, and MERCHANT_RETENTION_ACTIONS_MIGRATION.sql.'
      : 'Merchant events could not be loaded or saved.'
  }, { status: 503 });
}

function isUuid(value: unknown): value is string {
  return typeof value === 'string'
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

async function getVerifiedLocation(database: SupabaseClient, applicationId: string, email: string) {
  return database.from('merchant_applications')
    .select('id,business_name,trading_name')
    .eq('id', applicationId)
    .eq('email', email)
    .eq('status', 'approved')
    .maybeSingle();
}

export async function GET(request: Request) {
  const account = await getAccount(request);
  if ('response' in account) return account.response;
  const { data: locations, error: locationsError } = await account.database
    .from('merchant_applications')
    .select('id,business_name,trading_name')
    .eq('email', account.email)
    .eq('status', 'approved')
    .order('business_name');
  if (locationsError) return unavailable(locationsError);

  const applicationId = new URL(request.url).searchParams.get('applicationId');
  if (applicationId && !isUuid(applicationId)) {
    return NextResponse.json({ error: 'Choose a valid business location.' }, { status: 400 });
  }
  const selectedLocation = applicationId
    ? (locations || []).find(location => location.id === applicationId)
    : locations?.[0];
  if (!selectedLocation) {
    if (applicationId) return NextResponse.json({ error: 'That approved business location is not linked to your account.' }, { status: 403 });
    return NextResponse.json({ locations: locations || [], groups: [], events: [] }, {
      headers: { 'Cache-Control': 'private, no-store, max-age=0' }
    });
  }

  let planAccess: Awaited<ReturnType<typeof getMerchantPlanAccess>>;
  try {
    planAccess = await getMerchantPlanAccess(account.database, selectedLocation.id);
  } catch (error) {
    return unavailable(error);
  }
  if (!planAccess.marketingToolsEnabled || !planAccess.accessActive) {
    return NextResponse.json({
      locations: locations || [],
      selectedLocation,
      groups: [],
      events: [],
      offers: [],
      optedInCustomerCount: 0,
      planAccess
    }, { headers: { 'Cache-Control': 'private, no-store, max-age=0' } });
  }

  const [groupsResult, eventsResult, offersResult] = await Promise.all([
    account.database.from('merchant_customer_groups')
      .select('id,application_id,name,spend_min_ksh,orders_min,last_order_days,cohort_type,created_at')
      .eq('application_id', selectedLocation.id)
      .order('created_at', { ascending: false }),
    account.database.from('merchant_promoted_events')
      .select('id,application_id,audience_group_id,title,description,venue_name,starts_at,status,published_at,recipient_count,created_at')
      .eq('application_id', selectedLocation.id)
      .order('starts_at', { ascending: true })
      .limit(100),
    account.database.from('merchant_promoted_offers')
      .select('id,application_id,audience_group_id,title,message,offer_code,terms,expires_at,status,published_at,recipient_count,created_at,email_subject,email_message,whatsapp_message,creative_image_url')
      .eq('application_id', selectedLocation.id)
      .order('expires_at', { ascending: true })
      .limit(100)
  ]);
  if (groupsResult.error || eventsResult.error || offersResult.error) return unavailable(groupsResult.error || eventsResult.error || offersResult.error!);
  const audienceResults = await Promise.all((groupsResult.data || []).map(async group => {
    const { data, error } = await account.database.rpc('count_merchant_event_audience', {
      p_application_id: selectedLocation.id,
      p_group_id: group.id
    });
    return { group, count: data, error };
  }));
  const audienceError = audienceResults.find(result => result.error)?.error;
  if (audienceError) return unavailable(audienceError);
  const groups = audienceResults.map(({ group, count }) => ({
    ...group,
    eligible_customers: Number(count || 0) >= 5 ? Number(count) : null
  }));
  const { data: everyoneCount, error: countError } = await account.database.rpc('count_merchant_event_audience', {
    p_application_id: selectedLocation.id,
    p_group_id: null
  });
  if (countError) return unavailable(countError);
  const { data: customerBehavior, error: behaviorError } = await account.database.rpc('merchant_customer_behavior_snapshot', {
    p_application_id: selectedLocation.id
  });
  if (behaviorError) return unavailable(behaviorError);
  const { data: offerOutcomes, error: outcomesError } = await account.database.rpc('merchant_offer_post_outreach_snapshot', {
    p_application_id: selectedLocation.id
  });
  if (outcomesError) return unavailable(outcomesError);
  const { data: codeAttribution, error: attributionError } = await account.database.rpc(
    'merchant_offer_code_attribution_snapshot',
    { p_application_id: selectedLocation.id }
  );
  const codeAttributionUnavailable = Boolean(attributionError && /merchant_offer_code_redemptions|merchant_offer_code_attribution_snapshot|schema cache|does not exist/i.test(attributionError.message || ''));
  if (attributionError && !codeAttributionUnavailable) return unavailable(attributionError);
  const codeAttributionByOfferId = new Map<string, {
    deliveredAttributedOrders: number | null;
    suppressedForPrivacy: boolean;
  }>((codeAttribution || []).map((attribution: {
    offer_id: string;
    delivered_attributed_orders: number | null;
    suppressed_for_privacy: boolean;
  }) => [attribution.offer_id, {
    deliveredAttributedOrders: attribution.delivered_attributed_orders,
    suppressedForPrivacy: attribution.suppressed_for_privacy
  }] as const));
  const outcomeByOfferId = new Map((offerOutcomes || []).map((outcome: {
    offer_id: string;
    eligible_recipients: number | null;
    post_outreach_customers: number | null;
    post_outreach_orders: number | null;
    suppressed_for_privacy: boolean;
  }) => [outcome.offer_id, {
    eligibleRecipients: outcome.eligible_recipients,
    postOutreachCustomers: outcome.post_outreach_customers,
    postOutreachOrders: outcome.post_outreach_orders,
    suppressedForPrivacy: outcome.suppressed_for_privacy
  }]));
  const offers = (offersResult.data || []).map(offer => ({
    ...offer,
    recipient_count: Number(offer.recipient_count || 0) >= 5 ? Number(offer.recipient_count) : null,
    postOutreach: {
      ...(outcomeByOfferId.get(offer.id) || {
        eligibleRecipients: null,
        postOutreachCustomers: null,
        postOutreachOrders: null,
        suppressedForPrivacy: true
      }),
      codeAttributedOrders: codeAttributionByOfferId.get(offer.id)?.deliveredAttributedOrders ?? null,
      codeAttributionSuppressed: codeAttributionByOfferId.get(offer.id)?.suppressedForPrivacy ?? true,
      codeAttributionAvailable: !codeAttributionUnavailable
    }
  }));
  const events = (eventsResult.data || []).map(event => ({
    ...event,
    recipient_count: Number(event.recipient_count || 0) >= 5 ? Number(event.recipient_count) : null
  }));
  const safeBehavior = customerBehavior && typeof customerBehavior === 'object'
    ? {
      ...customerBehavior,
      eligibleCustomers: customerBehavior.suppressedForPrivacy ? null : customerBehavior.eligibleCustomers,
      completedOrders: customerBehavior.suppressedForPrivacy ? null : customerBehavior.completedOrders
    }
    : customerBehavior;
  return NextResponse.json({
    locations: locations || [],
    selectedLocation,
    groups,
    events,
    offers,
    codeAttributionAvailable: !codeAttributionUnavailable,
    optedInCustomerCount: Number(everyoneCount || 0) >= 5 ? Number(everyoneCount) : null,
    customerBehavior: safeBehavior,
    planAccess
  }, { headers: { 'Cache-Control': 'private, no-store, max-age=0' } });
}

export async function POST(request: Request) {
  if (!isSameOriginRequest(request)) return NextResponse.json({ error: 'Same-origin request required.' }, { status: 403 });
  const account = await getAccount(request);
  if ('response' in account) return account.response;
  let body: Record<string, unknown>;
  try {
    const parsed: unknown = await request.json();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error();
    body = parsed as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Send a valid merchant event action.' }, { status: 400 });
  }
  if (!isUuid(body.applicationId)) return NextResponse.json({ error: 'Choose a valid business location.' }, { status: 400 });
  const { data: location, error: locationError } = await getVerifiedLocation(account.database, body.applicationId, account.email);
  if (locationError) return unavailable(locationError);
  if (!location) return NextResponse.json({ error: 'That approved business location is not linked to your account.' }, { status: 403 });
  let planAccess: Awaited<ReturnType<typeof getMerchantPlanAccess>>;
  try {
    planAccess = await getMerchantPlanAccess(account.database, location.id);
  } catch (error) {
    return unavailable(error);
  }
  if (!planAccess.marketingToolsEnabled || !planAccess.accessActive) {
    return NextResponse.json({
      error: `Customer groups and in-app promotions require an active Growth or Multi-location plan. Your current plan is ${planAccess.planName}.`
    }, { status: 403 });
  }

  if (body.action === 'create-group') {
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const cohortType = body.cohortType == null ? 'standard' : body.cohortType;
    const spendMinKsh = cohortType === 'standard' ? Number(body.spendMinKsh) : 0;
    const ordersMin = cohortType === 'standard' ? Number(body.ordersMin) : 1;
    const lastOrderDays = cohortType === 'standard'
      ? body.lastOrderDays === '' || body.lastOrderDays == null ? null : Number(body.lastOrderDays)
      : null;
    if (name.length < 2 || name.length > 100
      || !['standard', 'lapsed', 'repeat_buyer'].includes(String(cohortType))
      || !Number.isFinite(spendMinKsh) || spendMinKsh < 0 || spendMinKsh > 1000000000
      || !Number.isInteger(ordersMin) || ordersMin < 0 || ordersMin > 100000
      || (lastOrderDays !== null && (!Number.isInteger(lastOrderDays) || lastOrderDays < 1 || lastOrderDays > 3650))) {
      return NextResponse.json({ error: 'Check the group name and customer activity thresholds.' }, { status: 400 });
    }
    const { data, error } = await account.database.from('merchant_customer_groups')
      .insert({
        application_id: location.id,
        name,
        spend_min_ksh: Math.round(spendMinKsh * 100) / 100,
        orders_min: ordersMin,
        last_order_days: lastOrderDays,
        cohort_type: cohortType,
        created_by: account.user.id
      })
      .select('id')
      .single();
    if (error) {
      if (error.code === '23505') return NextResponse.json({ error: 'A customer group with that name already exists at this location.' }, { status: 409 });
      return unavailable(error);
    }
    return NextResponse.json({ groupId: data.id }, { status: 201, headers: { 'Cache-Control': 'no-store' } });
  }

  if (body.action === 'create-event') {
    const title = typeof body.title === 'string' ? body.title.trim() : '';
    const description = typeof body.description === 'string' ? body.description.trim() : '';
    const venueName = typeof body.venueName === 'string' ? body.venueName.trim() : '';
    const startsAt = typeof body.startsAt === 'string' ? new Date(body.startsAt) : null;
    const audienceGroupId = body.audienceGroupId ? body.audienceGroupId : null;
    if (title.length < 3 || title.length > 160 || description.length > 2000
      || venueName.length < 2 || venueName.length > 180
      || !startsAt || Number.isNaN(startsAt.getTime()) || startsAt.getTime() <= Date.now()
      || (audienceGroupId !== null && !isUuid(audienceGroupId))) {
      return NextResponse.json({ error: 'Add a valid title, venue, future start time, description, and customer group.' }, { status: 400 });
    }
    if (audienceGroupId) {
      const { data: group, error } = await account.database.from('merchant_customer_groups')
        .select('id')
        .eq('id', audienceGroupId)
        .eq('application_id', location.id)
        .maybeSingle();
      if (error) return unavailable(error);
      if (!group) return NextResponse.json({ error: 'Choose a customer group belonging to this location.' }, { status: 400 });
    }
    const { data, error } = await account.database.from('merchant_promoted_events')
      .insert({
        application_id: location.id,
        audience_group_id: audienceGroupId,
        title,
        description,
        venue_name: venueName,
        starts_at: startsAt.toISOString(),
        created_by: account.user.id
      })
      .select('id')
      .single();
    if (error) return unavailable(error);
    return NextResponse.json({ eventId: data.id }, { status: 201, headers: { 'Cache-Control': 'no-store' } });
  }

  if (body.action === 'create-offer' || body.action === 'update-offer') {
    const title = typeof body.title === 'string' ? body.title.trim() : '';
    const message = typeof body.message === 'string' ? body.message.trim() : '';
    const offerCode = typeof body.offerCode === 'string' ? body.offerCode.trim() : '';
    const terms = typeof body.terms === 'string' ? body.terms.trim() : '';
    const emailSubjectInput = typeof body.emailSubject === 'string' ? body.emailSubject.trim() : '';
    const emailMessageInput = typeof body.emailMessage === 'string' ? body.emailMessage.trim() : '';
    const whatsappMessageInput = typeof body.whatsappMessage === 'string' ? body.whatsappMessage.trim() : '';
    const imageUrlInput = typeof body.imageUrl === 'string' ? body.imageUrl.trim() : '';
    const expiresAt = typeof body.expiresAt === 'string' ? new Date(body.expiresAt) : null;
    const audienceGroupId = body.audienceGroupId ? body.audienceGroupId : null;
    if (body.action === 'update-offer' && !isUuid(body.offerId)) {
      return NextResponse.json({ error: 'Choose a valid offer draft to update.' }, { status: 400 });
    }
    let imageUrl: string | null = null;
    if (imageUrlInput) {
      try {
        const parsedImageUrl = new URL(imageUrlInput);
        if (parsedImageUrl.protocol !== 'https:' || parsedImageUrl.username || parsedImageUrl.password
          || imageUrlInput.length > 2048) throw new Error();
        imageUrl = parsedImageUrl.toString();
      } catch {
        return NextResponse.json({ error: 'The campaign image must use a valid HTTPS URL with no embedded credentials.' }, { status: 400 });
      }
    }
    if (title.length < 3 || title.length > 120 || message.length < 10 || message.length > 500
      || offerCode.length > 40 || terms.length > 500
      || emailSubjectInput.length > 120 || emailMessageInput.length > 5000
      || whatsappMessageInput.length > 1024
      || !expiresAt || Number.isNaN(expiresAt.getTime()) || expiresAt.getTime() <= Date.now()
      || (audienceGroupId !== null && !isUuid(audienceGroupId))) {
      return NextResponse.json({ error: 'Check the offer title, message, channel previews, future expiry, image URL, and customer group.' }, { status: 400 });
    }
    if (audienceGroupId) {
      const { data: group, error } = await account.database.from('merchant_customer_groups')
        .select('id')
        .eq('id', audienceGroupId)
        .eq('application_id', location.id)
        .maybeSingle();
      if (error) return unavailable(error);
      if (!group) return NextResponse.json({ error: 'Choose a customer group belonging to this location.' }, { status: 400 });
    }
    const normalizedOfferCode = offerCode.toUpperCase();
    if (normalizedOfferCode) {
      let duplicateQuery = account.database.from('merchant_promoted_offers')
        .select('id')
        .ilike('offer_code', normalizedOfferCode)
        .neq('status', 'cancelled')
        .limit(1);
      if (body.action === 'update-offer') duplicateQuery = duplicateQuery.neq('id', body.offerId as string);
      const { data: duplicate, error: duplicateError } = await duplicateQuery.maybeSingle();
      if (duplicateError) return unavailable(duplicateError);
      if (duplicate) return NextResponse.json({ error: 'That campaign code is already assigned to another offer.' }, { status: 409 });
    }
    const draft = {
      audience_group_id: audienceGroupId,
      title,
      message,
      offer_code: normalizedOfferCode || null,
      terms: terms || null,
      expires_at: expiresAt.toISOString(),
      email_subject: emailSubjectInput || title,
      email_message: emailMessageInput || message,
      whatsapp_message: whatsappMessageInput || message,
      creative_image_url: imageUrl
    };
    if (body.action === 'update-offer') {
      const { data, error } = await account.database.from('merchant_promoted_offers')
        .update(draft)
        .eq('id', body.offerId)
        .eq('application_id', location.id)
        .eq('status', 'draft')
        .select('id')
        .maybeSingle();
      if (error) return unavailable(error);
      if (!data) return NextResponse.json({ error: 'Only an unpublished offer draft at this location can be edited.' }, { status: 409 });
      return NextResponse.json({ offerId: data.id }, { headers: { 'Cache-Control': 'no-store' } });
    }
    const { data, error } = await account.database.from('merchant_promoted_offers')
      .insert({
        application_id: location.id,
        ...draft,
        created_by: account.user.id
      })
      .select('id')
      .single();
    if (error) return unavailable(error);
    return NextResponse.json({ offerId: data.id }, { status: 201, headers: { 'Cache-Control': 'no-store' } });
  }

  if (body.action === 'publish-event' && isUuid(body.eventId)) {
    const { data, error } = await account.database.rpc('publish_merchant_promoted_event', {
      p_application_id: location.id,
      p_event_id: body.eventId
    });
    if (error) {
      if (/draft event|start time|customer group/i.test(error.message)) {
        return NextResponse.json({ error: error.message }, { status: 409 });
      }
      return unavailable(error);
    }
    const recipientCount = Number(data || 0);
    return NextResponse.json({
      recipientCount: recipientCount >= 5 ? recipientCount : null,
      suppressedForPrivacy: recipientCount < 5
    }, { headers: { 'Cache-Control': 'no-store' } });
  }

  if (body.action === 'publish-offer' && isUuid(body.offerId)) {
    const { data, error } = await account.database.rpc('publish_merchant_promoted_offer', {
      p_application_id: location.id,
      p_offer_id: body.offerId
    });
    if (error) {
      if (/draft offer|expiry|customer group/i.test(error.message)) {
        return NextResponse.json({ error: error.message }, { status: 409 });
      }
      return unavailable(error);
    }
    const recipientCount = Number(data || 0);
    return NextResponse.json({
      recipientCount: recipientCount >= 5 ? recipientCount : null,
      suppressedForPrivacy: recipientCount < 5
    }, { headers: { 'Cache-Control': 'no-store' } });
  }

  return NextResponse.json({ error: 'Choose a supported merchant event action.' }, { status: 400 });
}
