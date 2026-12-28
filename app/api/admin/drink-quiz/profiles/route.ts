import { NextResponse } from 'next/server';
import { createServerSupabaseClient } from '@/lib/serverSupabase';
import { getAdminSession, hasAdminPermission, isSameOriginRequest } from '@/lib/adminAccess.server';
import { createMarketingUnsubscribeToken } from '@/lib/marketingUnsubscribe';
import { getNairobiAge } from '@/lib/drinkOfDayToken.server';
import { getTransactionalEmailConfig, sendTransactionalEmail } from '@/lib/jmsurfMail.server';
import { getPublicBaseUrl } from '@/lib/utils';
import { isStorefrontProductVisible } from '@/lib/productVisibility';
import {
  isClearlyNonAlcoholicProduct,
  isValidDrinkQuizAnswers,
  recommendDrinkQuizProducts,
  type DrinkQuizAnswers,
  type DrinkQuizProduct,
  type DrinkQuizProductRule
} from '@/lib/drinkQuiz';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const PROFILE_COLUMNS = 'email,first_name,answers,recommendations,attribution_source,attribution_campaign,attribution_content,age_confirmed_at,marketing_consent_at,created_at,updated_at';
const PRODUCT_COLUMNS = 'id,name,price,short_description,description,image_url,category,sub_category,brand,stock,sizes,size_label,variant_prices,variant_stock,beverage_specs,is_bite,is_snack,is_souvenir,status,hide_product,is_available_now';
const LEGACY_PRODUCT_COLUMNS = 'id,name,price,short_description,description,image_url,category,sub_category,brand,stock,sizes,size_label,variant_prices,variant_stock,is_bite,is_snack,is_souvenir,status,hide_product,is_available_now';
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type QuizProfileRow = {
  email: string;
  first_name: string;
  answers: unknown;
  recommendations: unknown;
  attribution_source: string;
  attribution_campaign: string;
  attribution_content: string;
  age_confirmed_at: string;
  marketing_consent_at: string;
  created_at: string;
  updated_at: string;
};

type PurchaseOrderRow = {
  id: number;
  customer_email: string | null;
  status: string | null;
  total_price: number | string | null;
  created_at: string;
  order_items: Array<{
    product_id: number | null;
    quantity: number | null;
    unit_price: number | string | null;
    products: { name?: string | null } | Array<{ name?: string | null }> | null;
  }> | null;
};

function relatedProductName(value: NonNullable<PurchaseOrderRow['order_items']>[number]['products']) {
  const product = Array.isArray(value) ? value[0] : value;
  return product?.name || '';
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[character] || character);
}

function isMissingSchema(error: { code?: string; message?: string }) {
  return ['42P01', '42703', 'PGRST202', 'PGRST204', 'PGRST205'].includes(error.code || '')
    || /relation .* does not exist|column .* does not exist|schema cache/i.test(error.message || '');
}

function canManageQuizProfiles(session: NonNullable<Awaited<ReturnType<typeof getAdminSession>>>) {
  return ['owner', 'admin'].includes(session.role.toLowerCase())
    || hasAdminPermission(session, 'can_manage_marketing')
    || hasAdminPermission(session, 'can_manage_communications');
}

async function authorize(request?: Request) {
  const session = await getAdminSession();
  if (!session) return { response: NextResponse.json({ error: 'Admin access is required.' }, { status: 401 }) };
  if (!canManageQuizProfiles(session)) {
    return { response: NextResponse.json({ error: 'Marketing permission is required to access quiz customer profiles.' }, { status: 403 }) };
  }
  if (request && !isSameOriginRequest(request)) {
    return { response: NextResponse.json({ error: 'Same-origin request required.' }, { status: 403 }) };
  }
  const database = createServerSupabaseClient();
  if (!database) {
    return { response: NextResponse.json({ error: 'Quiz profile database access is not configured.' }, { status: 503 }) };
  }
  return { database, session };
}

function nairobiDate() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Nairobi',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(new Date());
}

function hasAvailableProductStock(product: DrinkQuizProduct) {
  const prices = product.variant_prices || {};
  const stock = product.variant_stock || {};
  if (Object.keys(prices).length || Object.keys(stock).length) {
    return Object.entries(prices).some(([size, price]) =>
      Number.isFinite(Number(price)) && Number(price) >= 0 && Number(stock[size] || 0) > 0
    );
  }
  return Number(product.stock || 0) > 0;
}

export async function GET(request: Request) {
  const access = await authorize();
  if ('response' in access) return access.response;

  const url = new URL(request.url);
  const rawOffset = Number(url.searchParams.get('offset') || 0);
  if (!Number.isSafeInteger(rawOffset) || rawOffset < 0 || rawOffset > 100_000) {
    return NextResponse.json({ error: 'Profile page offset is invalid.' }, { status: 400 });
  }

  const { data: profiles, error: profilesError, count } = await access.database
    .from('drink_quiz_profiles')
    .select(PROFILE_COLUMNS, { count: 'exact' })
    .order('updated_at', { ascending: false })
    .range(rawOffset, rawOffset + 99);
  if (profilesError) {
    console.error('[DrinkQuizProfiles] Could not load saved profiles:', profilesError);
    return NextResponse.json({
      error: isMissingSchema(profilesError)
        ? 'Apply supabase/DRINK_QUIZ_MIGRATION.sql to enable consented quiz profiles.'
        : 'Saved quiz profiles could not be loaded.'
    }, { status: 503 });
  }

  const emails = (profiles || []).map(profile => String(profile.email).toLowerCase());
  const purchasesByEmail = new Map<string, {
    orderCount: number;
    lifetimeSpend: number;
    products: Map<number, {
      product_id: number;
      name: string;
      units: number;
      spend: number;
      purchaseCount: number;
      lastPurchasedAt: string;
    }>;
  }>();
  const purchaseProductOptions = new Map<number, string>();
  let purchaseHistoryIncomplete = false;
  if (emails.length) {
    for (let offset = 0; offset < 20_000; offset += 1000) {
      const { data: orders, error: ordersError } = await access.database.from('orders')
        .select('id,customer_email,status,total_price,created_at,order_items(product_id,quantity,unit_price,products(name))')
        .in('customer_email', emails)
        .in('status', ['Paid', 'Delivered', 'Completed', 'paid', 'delivered', 'completed'])
        .order('created_at', { ascending: false })
        .range(offset, offset + 999);
      if (ordersError) {
        console.error('[DrinkQuizProfiles] Could not load purchase history for audience groups:', ordersError);
        return NextResponse.json({ error: 'Customer purchase history could not be loaded.' }, { status: 503 });
      }
      const rows = (orders || []) as unknown as PurchaseOrderRow[];
      for (const order of rows) {
        const email = String(order.customer_email || '').trim().toLowerCase();
        if (!email) continue;
        const customer = purchasesByEmail.get(email) || {
          orderCount: 0,
          lifetimeSpend: 0,
          products: new Map()
        };
        customer.orderCount += 1;
        customer.lifetimeSpend += Number(order.total_price) || 0;
        for (const item of order.order_items || []) {
          const productId = Number(item.product_id);
          if (!Number.isSafeInteger(productId) || productId <= 0) continue;
          const product = customer.products.get(productId) || {
            product_id: productId,
            name: relatedProductName(item.products) || `Product #${productId}`,
            units: 0,
            spend: 0,
            purchaseCount: 0,
            lastPurchasedAt: order.created_at
          };
          const quantity = Math.max(1, Number(item.quantity) || 1);
          product.units += quantity;
          product.spend += (Number(item.unit_price) || 0) * quantity;
          product.purchaseCount += 1;
          purchaseProductOptions.set(productId, product.name);
          if (new Date(order.created_at).getTime() > new Date(product.lastPurchasedAt).getTime()) {
            product.lastPurchasedAt = order.created_at;
          }
          customer.products.set(productId, product);
        }
        purchasesByEmail.set(email, customer);
      }
      if (!orders || orders.length < 1000) break;
      if (offset >= 19_000) purchaseHistoryIncomplete = true;
    }
  }

  const [subscribersResult, suppressionsResult, dailySendsResult, productsResult, rulesResult] = await Promise.all([
    emails.length
      ? access.database.from('newsletter_subscribers')
        .select('email,is_active,consented_at')
        .in('email', emails)
      : Promise.resolve({ data: [], error: null }),
    emails.length
      ? access.database.from('email_suppressions')
        .select('email,reason')
        .in('email', emails)
      : Promise.resolve({ data: [], error: null }),
    emails.length
      ? access.database.from('drink_quiz_daily_email_sends')
        .select('email,send_date,status')
        .in('email', emails)
        .eq('send_date', nairobiDate())
      : Promise.resolve({ data: [], error: null }),
    (async () => {
      let result = await access.database.from('products')
        .select(PRODUCT_COLUMNS)
        .or('hide_product.is.null,hide_product.eq.false')
        .or('is_available_now.is.null,is_available_now.eq.true')
        .or('status.is.null,status.not.in.(draft,hidden,inactive,archived,deleted)')
        .order('name')
        .limit(500)
        .returns<DrinkQuizProduct[]>();
      if (result.error && ['42703', 'PGRST204'].includes(result.error.code || '')
        && /beverage_specs|sensory_metrics/i.test(result.error.message)) {
        result = await access.database.from('products')
          .select(LEGACY_PRODUCT_COLUMNS)
          .or('hide_product.is.null,hide_product.eq.false')
          .or('is_available_now.is.null,is_available_now.eq.true')
          .or('status.is.null,status.not.in.(draft,hidden,inactive,archived,deleted)')
          .order('name')
          .limit(500)
          .returns<DrinkQuizProduct[]>();
      }
      return result;
    })(),
    access.database.from('drink_quiz_product_rules')
      .select('product_id,answer_key,answer_value,priority,ad_label')
      .order('priority', { ascending: true })
      .limit(5000)
  ]);
  if (productsResult.error) {
    console.error('[DrinkQuizProfiles] Could not load the product catalog:', productsResult.error);
    return NextResponse.json({ error: 'The current product catalog could not be loaded.' }, { status: 503 });
  }

  const subscribers = new Map((subscribersResult.data || []).map(item => [
    String(item.email).toLowerCase(),
    item
  ]));
  const suppressions = new Map((suppressionsResult.data || []).map(item => [
    String(item.email).toLowerCase(),
    String(item.reason || 'suppressed')
  ]));
  const dailySends = new Map((dailySendsResult.data || []).map(item => [
    String(item.email).toLowerCase(),
    String(item.status)
  ]));
  const schemaWarnings = [
    subscribersResult.error && 'Newsletter consent status could not be verified.',
    suppressionsResult.error && 'Email suppression status could not be verified; sending is disabled.',
    dailySendsResult.error && 'Daily delivery limits could not be checked; sending is disabled.',
    purchaseHistoryIncomplete && 'Purchase history reached its processing limit; buyer-group counts may be incomplete.'
  ].filter((warning): warning is string => Boolean(warning));
  const canSend = !subscribersResult.error
    && !suppressionsResult.error
    && !dailySendsResult.error
    && getTransactionalEmailConfig().configured;
  const visibleProducts = ((productsResult.data || []) as DrinkQuizProduct[])
    .filter(isStorefrontProductVisible)
    .filter(product => Number(product.stock || 0) > 0
      || Object.values(product.variant_stock || {}).some(stock => Number(stock) > 0));
  const profileRows = ((profiles || []) as unknown as QuizProfileRow[]).map(profile => {
    const email = profile.email.toLowerCase();
    const subscriber = subscribers.get(email);
    const suppressionReason = suppressions.get(email) || null;
    const subscribed = subscriber?.is_active === true && Boolean(subscriber.consented_at);
    return {
      ...profile,
      email,
      answers: profile.answers && typeof profile.answers === 'object' && !Array.isArray(profile.answers)
        ? profile.answers
        : {},
      recommendations: Array.isArray(profile.recommendations) ? profile.recommendations : [],
      purchaseCount: purchasesByEmail.get(email)?.orderCount || 0,
      lifetimeSpend: purchasesByEmail.get(email)?.lifetimeSpend || 0,
      purchasedProducts: [...(purchasesByEmail.get(email)?.products.values() || [])]
        .sort((left, right) => right.units - left.units || left.name.localeCompare(right.name)),
      marketingEligible: profile.marketing_consent_at !== null && subscribed && !suppressionReason,
      marketingStatus: suppressionReason
        ? `Suppressed: ${suppressionReason}`
        : !subscribed ? 'Unsubscribed or inactive'
          : 'Opted in',
      dailySendStatus: dailySends.get(email) || null
    };
  });

  return NextResponse.json({
    profiles: profileRows,
    total: count || 0,
    offset: rawOffset,
    pageSize: 100,
    products: visibleProducts,
    rules: rulesResult.error ? [] : rulesResult.data || [],
    purchasedProductOptions: [...purchaseProductOptions].map(([id, name]) => ({ id, name })),
    rulesAvailable: !rulesResult.error,
    canSend,
    emailConfigured: getTransactionalEmailConfig().configured,
    warnings: schemaWarnings
  }, { headers: { 'Cache-Control': 'private, no-store, max-age=0' } });
}

export async function POST(request: Request) {
  const access = await authorize(request);
  if ('response' in access) return access.response;

  let body: Record<string, unknown>;
  try {
    const parsed: unknown = await request.json();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return NextResponse.json({ error: 'A valid daily product email request is required.' }, { status: 400 });
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'A valid daily product email request is required.' }, { status: 400 });
  }
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const productId = Number(body.productId);
  const customMessage = typeof body.message === 'string' ? body.message.trim() : '';
  if (!emailPattern.test(email) || email.length > 254
    || !Number.isSafeInteger(productId) || productId <= 0
    || customMessage.length > 500) {
    return NextResponse.json({ error: 'Choose a valid profile and product, and keep the note under 500 characters.' }, { status: 400 });
  }

  const { data: profile, error: profileError } = await access.database.from('drink_quiz_profiles')
    .select('email,first_name,answers,recommendations,marketing_consent_at')
    .eq('email', email)
    .maybeSingle();
  if (profileError) {
    console.error('[DrinkQuizProfiles] Could not verify the recipient profile:', profileError);
    return NextResponse.json({ error: 'The customer profile could not be checked.' }, { status: 503 });
  }
  if (!profile || !profile.marketing_consent_at) {
    return NextResponse.json({ error: 'This email has no saved quiz profile with marketing consent.' }, { status: 409 });
  }

  const { data: subscriber, error: subscriberError } = await access.database.from('newsletter_subscribers')
    .select('email,is_active,consented_at')
    .eq('email', email)
    .maybeSingle();
  if (subscriberError) {
    console.error('[DrinkQuizProfiles] Could not verify newsletter consent:', subscriberError);
    return NextResponse.json({ error: 'Newsletter consent could not be verified, so no email was sent.' }, { status: 503 });
  }
  if (subscriber?.is_active !== true || !subscriber.consented_at) {
    return NextResponse.json({ error: 'This customer is no longer opted in to marketing email.' }, { status: 409 });
  }

  const { data: suppression, error: suppressionError } = await access.database.from('email_suppressions')
    .select('reason')
    .eq('email', email)
    .maybeSingle();
  if (suppressionError) {
    console.error('[DrinkQuizProfiles] Could not check the email suppression list:', suppressionError);
    return NextResponse.json({ error: 'Suppression status could not be checked, so no email was sent.' }, { status: 503 });
  }
  if (suppression) {
    return NextResponse.json({ error: 'This email is suppressed and cannot receive marketing email.' }, { status: 409 });
  }

  let { data: product, error: productError } = await access.database.from('products')
    .select(PRODUCT_COLUMNS)
    .eq('id', productId)
    .maybeSingle()
    .returns<DrinkQuizProduct | null>();
  if (productError && ['42703', 'PGRST204'].includes(productError.code || '')
    && /beverage_specs|sensory_metrics/i.test(productError.message)) {
    ({ data: product, error: productError } = await access.database.from('products')
      .select(LEGACY_PRODUCT_COLUMNS)
      .eq('id', productId)
      .maybeSingle()
      .returns<DrinkQuizProduct | null>());
  }
  if (productError) {
    console.error('[DrinkQuizProfiles] Could not load the selected product:', productError);
    return NextResponse.json({ error: 'The selected product could not be verified.' }, { status: 503 });
  }
  if (!product || !isStorefrontProductVisible(product) || !hasAvailableProductStock(product)) {
    return NextResponse.json({ error: 'This product is no longer available for a campaign.' }, { status: 409 });
  }

  if (!isValidDrinkQuizAnswers(profile.answers)) {
    return NextResponse.json({ error: 'The customer preference profile is incomplete. Ask them to retake the quiz.' }, { status: 409 });
  }
  const { data: rules, error: rulesError } = await access.database.from('drink_quiz_product_rules')
    .select('product_id,answer_key,answer_value,priority,ad_label')
    .eq('product_id', productId);
  if (rulesError && !isMissingSchema(rulesError)) {
    console.error('[DrinkQuizProfiles] Could not verify product matching rules:', rulesError);
    return NextResponse.json({ error: 'The product match could not be checked.' }, { status: 503 });
  }
  const ruleRows = (rules || []) as DrinkQuizProductRule[];
  const matchedPick = recommendDrinkQuizProducts([product], profile.answers as DrinkQuizAnswers, ruleRows)
    .find(pick => pick.product.id === productId);
  const priorRecommendation = Array.isArray(profile.recommendations)
    && profile.recommendations.some((pick: unknown) =>
      Boolean(pick && typeof pick === 'object' && 'product_id' in pick
        && Number((pick as { product_id?: unknown }).product_id) === productId)
    );
  if (!matchedPick && !priorRecommendation) {
    return NextResponse.json({ error: 'This product does not match the customer’s saved quiz profile.' }, { status: 409 });
  }

  let customerUserId: string | null = null;
  if (!isClearlyNonAlcoholicProduct(product)) {
    const { data: customer, error: customerError } = await access.database.from('profiles')
      .select('id,birth_date')
      .eq('email', email)
      .maybeSingle();
    if (customerError) {
      console.error('[DrinkQuizProfiles] Could not verify age eligibility:', customerError);
      return NextResponse.json({ error: 'Age eligibility could not be verified, so no alcoholic product email was sent.' }, { status: 503 });
    }
    if (!customer || getNairobiAge(customer.birth_date) === null || (getNairobiAge(customer.birth_date) || 0) < 18) {
      return NextResponse.json({ error: 'Alcohol-product campaigns require a registered customer with a recorded date of birth showing age 18+.' }, { status: 409 });
    }
    customerUserId = customer.id;
    const [consentResult, idCheckResult] = await Promise.all([
      access.database.from('user_consent')
        .select('marketing,personalization')
        .eq('user_id', customer.id)
        .maybeSingle(),
      access.database.from('orders')
        .select('id')
        .eq('user_id', customer.id)
        .not('customer_id_checked_at', 'is', null)
        .limit(1)
        .maybeSingle()
    ]);
    if (consentResult.error || idCheckResult.error) {
      console.error('[DrinkQuizProfiles] Could not verify alcoholic campaign eligibility:', consentResult.error || idCheckResult.error);
      return NextResponse.json({ error: 'Marketing consent and age-verification status could not be checked.' }, { status: 503 });
    }
    if (consentResult.data?.marketing !== true || consentResult.data?.personalization !== true || !idCheckResult.data) {
      return NextResponse.json({ error: 'Alcohol-product campaigns require marketing and personalization consent plus a recorded delivery ID check.' }, { status: 409 });
    }
  }

  const emailConfig = getTransactionalEmailConfig();
  if (!emailConfig.configured || !emailConfig.from) {
    return NextResponse.json({ error: 'Marketing email is not configured on the server.' }, { status: 503 });
  }

  const sendDate = nairobiDate();
  const { data: dailySend, error: dailySendError } = await access.database.from('drink_quiz_daily_email_sends')
    .insert({ email, send_date: sendDate, product_id: productId, status: 'sending' })
    .select('id')
    .single();
  if (dailySendError) {
    if (dailySendError.code === '23505') {
      return NextResponse.json({ error: 'This customer has already received a Drink of the Day email today.' }, { status: 429 });
    }
    console.error('[DrinkQuizProfiles] Could not reserve the daily send limit:', dailySendError);
    return NextResponse.json({
      error: isMissingSchema(dailySendError)
        ? 'Apply supabase/DRINK_QUIZ_MIGRATION.sql before sending daily quiz campaigns.'
        : 'The daily send limit could not be reserved, so no email was sent.'
    }, { status: 503 });
  }

  const firstName = String(profile.first_name || '').trim().split(/\s+/)[0] || 'there';
  const subject = `${firstName}, your Drink of the Day is here`;
  const origin = getPublicBaseUrl();
  const unsubscribeUrl = `${origin}/newsletter/unsubscribe?token=${encodeURIComponent(createMarketingUnsubscribeToken(email))}`;
  const productUrl = `${origin}/shop/${encodeURIComponent(String(product.id))}`;
  const price = matchedPick?.price ?? Number(product.price);
  const reason = matchedPick?.reason || 'Picked from your saved quiz recommendations.';
  const noteHtml = customMessage
    ? `<p style="color:#334155;font-size:15px;line-height:1.6">${escapeHtml(customMessage).replace(/\r?\n/g, '<br>')}</p>`
    : '';
  const productDescription = product.short_description || product.description || '';
  const campaignMessage = customMessage || `Personalized Drink of the Day: ${product.name}`;
  const html = `<!doctype html><html lang="en"><meta charset="utf-8"><body style="margin:0;background:#f8fafc;font-family:Arial,sans-serif;color:#172033"><div style="max-width:600px;margin:32px auto;background:#fff;border-radius:20px;overflow:hidden"><div style="background:#176b45;padding:24px;color:#fff;font-weight:700">ONLINE BAR · YOUR DAILY PICK</div><div style="padding:28px"><p>Hello ${escapeHtml(firstName)},</p><p style="color:#9b263c;font-size:12px;font-weight:700;text-transform:uppercase">${escapeHtml(product.category || product.sub_category || 'Drink')}${product.brand ? ` · ${escapeHtml(product.brand)}` : ''}</p><h1 style="color:#721b2c">${escapeHtml(product.name)}</h1>${productDescription ? `<p>${escapeHtml(productDescription)}</p>` : ''}<p>${escapeHtml(reason)}</p>${Number.isFinite(price) ? `<p style="font-size:20px;font-weight:700;color:#176b45">KSh ${Math.round(price).toLocaleString('en-KE')}</p>` : ''}${noteHtml}<p><a href="${escapeHtml(productUrl)}" style="display:inline-block;background:#c91f3d;border-radius:12px;padding:14px 22px;color:#fff;text-decoration:none;font-weight:700">Shop this pick</a></p><p style="font-size:12px;color:#64748b">Age and product availability rules apply.</p></div><div style="border-top:1px solid #e2e8f0;padding:18px 28px;font-size:12px;color:#64748b">You received this because you opted in to personalized Online Bar emails. <a href="${escapeHtml(unsubscribeUrl)}">Unsubscribe</a></div></div></body></html>`;
  const text = `Hello ${firstName},\n\nYour Drink of the Day is ${product.name}. ${reason}${productDescription ? `\n${productDescription}` : ''}${Number.isFinite(price) ? `\nKSh ${Math.round(price).toLocaleString('en-KE')}` : ''}${customMessage ? `\n\n${customMessage}` : ''}\n\nShop this pick: ${productUrl}\n\nYou received this because you opted in to personalized Online Bar emails. Unsubscribe: ${unsubscribeUrl}`;

  const { data: campaign, error: campaignError } = await access.database.from('message_campaigns')
    .insert({
      name: `Quiz Drink of the Day · ${product.name}`.slice(0, 160),
      status: 'Sending',
      sent_count: 0,
      open_count: 0,
      attributed_revenue: 0,
      channel: 'email',
      message: campaignMessage,
      sent_by: access.session.email || access.session.role
    })
    .select('id')
    .single();
  if (campaignError) {
    await access.database.from('drink_quiz_daily_email_sends').update({ status: 'failed' }).eq('id', dailySend.id);
    console.error('[DrinkQuizProfiles] Could not create the campaign audit row:', campaignError);
    return NextResponse.json({ error: 'The campaign audit record could not be created, so the email was not sent.' }, { status: 503 });
  }
  const { error: campaignLinkError } = await access.database.from('drink_quiz_daily_email_sends')
    .update({ campaign_id: campaign.id })
    .eq('id', dailySend.id);
  if (campaignLinkError) {
    const [reservationResult, campaignResult] = await Promise.all([
      access.database.from('drink_quiz_daily_email_sends')
        .update({ status: 'failed' })
        .eq('id', dailySend.id),
      access.database.from('message_campaigns')
        .update({ status: 'Failed', failed_count: 1, sent_at: new Date().toISOString() })
        .eq('id', campaign.id)
    ]);
    console.error(
      '[DrinkQuizProfiles] Could not link the daily reservation to its campaign:',
      campaignLinkError,
      reservationResult.error || campaignResult.error
    );
    return NextResponse.json({ error: 'The campaign audit could not be linked, so the email was not sent.' }, { status: 503 });
  }

  try {
    await sendTransactionalEmail({
      from: emailConfig.from,
      to: email,
      flowId: 'customer_recommendations',
      subject,
      html,
      text,
      idempotencyKey: `drink-quiz-daily-${dailySend.id}`
    });
  } catch (sendError) {
    const detail = sendError instanceof Error ? sendError.message : 'Email provider rejected the message.';
    const [deliveryResult, campaignResult, reservationResult] = await Promise.all([
      access.database.from('message_campaign_deliveries').insert({
        campaign_id: campaign.id,
        user_id: customerUserId,
        recipient_email: email,
        status: 'failed',
        error_message: detail.slice(0, 1000)
      }),
      access.database.from('message_campaigns').update({
        status: 'Failed',
        failed_count: 1,
        sent_at: new Date().toISOString()
      }).eq('id', campaign.id),
      access.database.from('drink_quiz_daily_email_sends').update({ status: 'failed' }).eq('id', dailySend.id)
    ]);
    if (deliveryResult.error || campaignResult.error || reservationResult.error) {
      console.error('[DrinkQuizProfiles] Failed delivery could not be fully audited:', deliveryResult.error || campaignResult.error || reservationResult.error);
    }
    console.error('[DrinkQuizProfiles] Daily product email failed:', sendError);
    return NextResponse.json({ error: 'The email provider did not send the message. Check the Email Center before retrying.' }, { status: 502 });
  }

  const [deliveryResult, campaignResult, reservationResult] = await Promise.all([
    access.database.from('message_campaign_deliveries').insert({
      campaign_id: campaign.id,
      user_id: customerUserId,
      recipient_email: email,
      status: 'sent'
    }),
    access.database.from('message_campaigns').update({
      status: 'Sent',
      sent_count: 1,
      failed_count: 0,
      sent_at: new Date().toISOString()
    }).eq('id', campaign.id),
    access.database.from('drink_quiz_daily_email_sends').update({ status: 'sent' }).eq('id', dailySend.id)
  ]);
  if (deliveryResult.error || campaignResult.error || reservationResult.error) {
    console.error('[DrinkQuizProfiles] Sent email could not be fully audited:', deliveryResult.error || campaignResult.error || reservationResult.error);
    return NextResponse.json({
      sent: true,
      campaignId: campaign.id,
      error: 'The email was sent, but its delivery record needs review in the Email Center before another send.'
    }, { status: 502 });
  }

  return NextResponse.json({ sent: true, campaignId: campaign.id }, { headers: { 'Cache-Control': 'no-store' } });
}
