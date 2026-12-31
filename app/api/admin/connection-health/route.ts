import { NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createServerSupabaseClient } from '@/lib/serverSupabase';
import { getAdminSession, hasAdminPermission } from '@/lib/adminAccess.server';
import { getDarajaCredentials, verifyDarajaCredentials } from '@/lib/darajaPayments.server';
import { assertPayHeroOrderPaymentConfiguration, verifyPayHeroOrderPayment } from '@/lib/payheroOrders.server';
import {
  summarizeCheckoutReadiness,
  type CheckoutReadinessCheck,
  type CheckoutReadinessStatus
} from '@/lib/checkoutReadiness';

export const dynamic = 'force-dynamic';
export const maxDuration = 20;

type ProbeStatus = 'connected' | 'slow' | 'down' | 'configured' | 'not_configured' | 'disabled';

interface ConnectionCheck {
  id: string;
  label: string;
  status: ProbeStatus;
  latencyMs: number | null;
  detail: string;
}

interface CheckoutReadinessReport {
  checkedAt: string;
  status: CheckoutReadinessStatus;
  summary: string;
  activeProvider: string;
  checks: CheckoutReadinessCheck[];
  blockers: string[];
  warnings: string[];
  lastVerifiedPayment: {
    orderId: number;
    provider: string;
    amountKsh: number;
    verifiedAt: string;
  } | null;
}

async function probe(
  id: string,
  label: string,
  configured: boolean,
  run?: (signal: AbortSignal) => Promise<{ ok: boolean; detail: string }>
): Promise<ConnectionCheck> {
  if (!configured) {
    return { id, label, status: 'not_configured', latencyMs: null, detail: 'Required server configuration is missing.' };
  }
  if (!run) {
    return { id, label, status: 'configured', latencyMs: null, detail: 'Configured, but this provider does not expose a safe live health check.' };
  }

  const controller = new AbortController();
  const startedAt = performance.now();
  const timeout = setTimeout(() => controller.abort(), 8_000);
  try {
    const result = await run(controller.signal);
    const latencyMs = Math.round(performance.now() - startedAt);
    return {
      id,
      label,
      status: result.ok ? latencyMs > 1_500 ? 'slow' : 'connected' : 'down',
      latencyMs,
      detail: result.detail
    };
  } catch {
    const latencyMs = Math.round(performance.now() - startedAt);
    return {
      id,
      label,
      status: 'down',
      latencyMs,
      detail: controller.signal.aborted ? 'Connection probe timed out after 8 seconds.' : 'Connection probe failed. Check provider credentials and network access.'
    };
  } finally {
    clearTimeout(timeout);
  }
}

async function checkHttp(
  url: string,
  init: RequestInit,
  signal: AbortSignal,
  ok: (response: Response) => Promise<boolean> | boolean = response => response.ok
) {
  const response = await fetch(url, { ...init, signal, cache: 'no-store' });
  const healthy = await ok(response);
  return {
    ok: healthy,
    detail: healthy ? `Provider responded with HTTP ${response.status}.` : `Provider returned HTTP ${response.status}.`
  };
}

async function buildCheckoutReadiness(
  database: SupabaseClient | null,
  connectionChecksPromise: Promise<ConnectionCheck[]>
): Promise<CheckoutReadinessReport> {
  const checkedAt = new Date().toISOString();
  if (!database) {
    const checks: CheckoutReadinessCheck[] = [{
      id: 'database',
      label: 'Supabase database',
      status: 'blocked',
      detail: 'Server-side Supabase credentials are unavailable.'
    }];
    return {
      checkedAt,
      status: 'blocked',
      summary: 'Checkout cannot be verified until the server can reach Supabase.',
      activeProvider: 'Unknown',
      checks,
      blockers: checks.map(check => check.detail),
      warnings: [],
      lastVerifiedPayment: null
    };
  }

  const [
    ordersSchema,
    orderAttributionSchema,
    idempotencyReadiness,
    orderItemsSchema,
    paymentHistory,
    settingsResult,
    connectionChecks
  ] = await Promise.all([
    database.from('orders')
      .select('id,checkout_request_id,total_price,payment_method,status')
      .limit(0)
      .abortSignal(AbortSignal.timeout(8_000)),
    database.from('orders')
      .select('analytics_session_id,attribution_id,last_touch_source,last_touch_medium,last_touch_campaign,last_touch_id,last_touch_content')
      .limit(0)
      .abortSignal(AbortSignal.timeout(8_000)),
    database.rpc('checkout_idempotency_is_ready')
      .abortSignal(AbortSignal.timeout(8_000)),
    database.from('order_items')
      .select('id,order_id,product_id,quantity,unit_price')
      .limit(0)
      .abortSignal(AbortSignal.timeout(8_000)),
    database.from('payment_confirmations')
      .select('order_id,provider,amount_kobo,currency,verified_at')
      .order('verified_at', { ascending: false })
      .limit(1)
      .abortSignal(AbortSignal.timeout(8_000))
      .maybeSingle(),
    database.from('settings')
      .select('key,value')
      .eq('is_published', true)
      .in('key', ['payment_config', 'system_lockdown'])
      .abortSignal(AbortSignal.timeout(8_000)),
    connectionChecksPromise
  ]);

  const readinessChecks: CheckoutReadinessCheck[] = [];
  const addCheck = (
    id: string,
    label: string,
    status: CheckoutReadinessCheck['status'],
    detail: string
  ) => readinessChecks.push({ id, label, status, detail });

  const idempotencyNotReady = Boolean(idempotencyReadiness.error || idempotencyReadiness.data !== true);
  addCheck(
    'order-schema',
    'Order creation schema',
    ordersSchema.error ? 'blocked' : 'ready',
    ordersSchema.error
      ? 'The orders table or required order fields are not available.'
      : 'Order fields needed to create and track orders are available.'
  );
  addCheck(
    'checkout-retry-safety',
    'Checkout retry protection',
    idempotencyNotReady ? 'warning' : 'ready',
    idempotencyNotReady
      ? 'Database-backed retry protection is not installed. Checkout can still submit orders, but a repeated submission after a timeout may create a duplicate. Apply supabase/CHECKOUT_IDEMPOTENCY_MIGRATION.sql to enable this protection.'
      : 'Database-backed retry protection is installed.'
  );
  addCheck(
    'order-campaign-attribution',
    'Campaign attribution metadata',
    orderAttributionSchema.error ? 'warning' : 'ready',
    orderAttributionSchema.error
      ? 'Campaign attribution columns are missing. Orders can still be saved, but campaign attribution will be omitted. Apply supabase/CUSTOMER_CAMPAIGN_ATTRIBUTION_MIGRATION.sql to restore it.'
      : 'Order campaign attribution fields are available.'
  );
  addCheck(
    'order-items-schema',
    'Order items schema',
    orderItemsSchema.error ? 'blocked' : 'ready',
    orderItemsSchema.error
      ? 'The order_items table or required order item fields are not available.'
      : 'Order items can be saved.'
  );
  addCheck(
    'payment-confirmations-schema',
    'Payment confirmation records',
    paymentHistory.error ? 'blocked' : 'ready',
    paymentHistory.error
      ? 'Verified payment records cannot be read. Check the payment confirmation database migration.'
      : 'Verified payment records are available for payment reconciliation.'
  );

  const publishedSettings = settingsResult.data || [];
  const paymentConfigRow = publishedSettings.find(setting => setting.key === 'payment_config');
  const paymentConfig = paymentConfigRow?.value;
  const providerValue = paymentConfig && typeof paymentConfig === 'object' && !Array.isArray(paymentConfig)
    ? (paymentConfig as Record<string, unknown>).online_provider
    : undefined;
  const activeProvider = paymentConfigRow === undefined
    ? 'paystack'
    : providerValue === 'paystack' || providerValue === 'payhero' || providerValue === 'daraja'
      ? providerValue
      : 'unknown';
  const providerLabel = activeProvider === 'payhero'
    ? 'PayHero'
    : activeProvider === 'daraja'
      ? 'Direct Daraja'
      : activeProvider === 'paystack'
        ? 'Paystack'
        : 'Unknown';

  addCheck(
    'checkout-settings',
    'Published checkout settings',
    settingsResult.error ? 'blocked' : 'ready',
    settingsResult.error
      ? 'Published checkout settings could not be loaded.'
      : 'Published payment and store-intake settings are reachable.'
  );
  const lockdownRow = publishedSettings.find(setting => setting.key === 'system_lockdown');
  const lockdownValue = lockdownRow?.value;
  const orderIntakePaused = typeof lockdownValue === 'object'
    && lockdownValue !== null
    && !Array.isArray(lockdownValue)
    && (lockdownValue as Record<string, unknown>).active === true;
  addCheck(
    'order-intake',
    'Order intake',
    orderIntakePaused ? 'blocked' : 'ready',
    orderIntakePaused
      ? 'System lockdown is active, so new orders are paused.'
      : 'System lockdown is not pausing new orders.'
  );

  if (activeProvider === 'paystack') {
    const publicKey = process.env.NEXT_PUBLIC_PAYSTACK_PUBLIC_KEY?.trim() || '';
    const paystackCheck = connectionChecks.find(check => check.id === 'paystack');
    const keysReady = Boolean(process.env.PAYSTACK_SECRET_KEY?.trim() && publicKey);
    const liveKeysReady = process.env.NODE_ENV !== 'production'
      || (process.env.PAYSTACK_SECRET_KEY?.trim().startsWith('sk_live_') && publicKey.startsWith('pk_live_'));
    const apiReady = paystackCheck?.status === 'connected' || paystackCheck?.status === 'slow';
    addCheck(
      'active-payment-provider',
      'Active online payment provider',
      !keysReady || !liveKeysReady || !apiReady ? 'blocked' : paystackCheck?.status === 'slow' ? 'warning' : 'ready',
      !keysReady
        ? 'Paystack is selected, but its server secret or public checkout key is missing.'
        : !liveKeysReady
          ? 'Production checkout requires Paystack live keys (sk_live_ and pk_live_).'
          : !apiReady
            ? 'Paystack is selected, but its read-only API check failed. See the Paystack API check below.'
            : 'Paystack is selected, both checkout keys are configured, and its read-only API check passed.'
    );
  } else if (activeProvider === 'payhero') {
    let credentialsReady = true;
    try {
      assertPayHeroOrderPaymentConfiguration();
    } catch {
      credentialsReady = false;
    }
    const payheroSchema = await database.from('payhero_order_payment_attempts')
      .select('order_id')
      .limit(0)
      .abortSignal(AbortSignal.timeout(8_000));
    const recentPayHeroAttempt = payheroSchema.error
      ? { data: null, error: payheroSchema.error }
      : await database.from('payhero_order_payment_attempts')
        .select('payhero_reference')
        .not('payhero_reference', 'is', null)
        .order('created_at', { ascending: false })
        .limit(1)
        .abortSignal(AbortSignal.timeout(8_000))
        .maybeSingle();
    let providerApiReady: boolean | null = null;
    if (credentialsReady && !payheroSchema.error && recentPayHeroAttempt.data?.payhero_reference) {
      try {
        await verifyPayHeroOrderPayment(
          recentPayHeroAttempt.data.payhero_reference,
          AbortSignal.timeout(8_000)
        );
        providerApiReady = true;
      } catch {
        providerApiReady = false;
      }
    }
    addCheck(
      'active-payment-provider',
      'Active online payment provider',
      !credentialsReady || payheroSchema.error || recentPayHeroAttempt.error || providerApiReady === false
        ? 'blocked'
        : providerApiReady === null
          ? 'warning'
          : 'ready',
      !credentialsReady
        ? 'PayHero is selected, but PAYHERO_AUTH_TOKEN or PAYHERO_CHANNEL_ID is missing or invalid.'
        : payheroSchema.error
          ? 'PayHero payment storage is not installed. Run supabase/PAYHERO_DRINK_ORDERS_MIGRATION.sql.'
          : recentPayHeroAttempt.error
            ? 'A previous PayHero transaction could not be loaded for a safe API check.'
            : providerApiReady === false
              ? 'PayHero did not answer a read-only status check for the latest transaction. Check API access and credentials.'
              : providerApiReady === true
                ? 'PayHero credentials and payment storage are ready, and its read-only transaction status check passed.'
                : 'PayHero credentials and payment storage are ready, but no previous transaction is available for a read-only API check. No test STK prompt was sent.'
    );
  } else if (activeProvider === 'daraja') {
    let credentialEnvironment: string | null = null;
    let credentialError = false;
    let credentials: Awaited<ReturnType<typeof getDarajaCredentials>> | null = null;
    try {
      credentials = await getDarajaCredentials(database);
      credentialEnvironment = credentials.environment;
    } catch {
      credentialError = true;
    }
    const darajaSchema = await database.from('daraja_order_payment_attempts')
      .select('order_id')
      .limit(0)
      .abortSignal(AbortSignal.timeout(8_000));
    let providerApiReady = false;
    if (credentials && !darajaSchema.error) {
      try {
        await verifyDarajaCredentials(credentials, AbortSignal.timeout(8_000));
        providerApiReady = true;
      } catch {
        providerApiReady = false;
      }
    }
    const productionSandbox = process.env.NODE_ENV === 'production' && credentialEnvironment === 'sandbox';
    addCheck(
      'active-payment-provider',
      'Active online payment provider',
      credentialError || darajaSchema.error || productionSandbox || !providerApiReady ? 'blocked' : 'ready',
      credentialError
        ? 'Direct Daraja credentials could not be loaded or decrypted. Check Admin Settings → Integrations.'
        : darajaSchema.error
          ? 'Direct Daraja payment storage is not installed. Run supabase/DARAJA_CHECKOUT_MIGRATION.sql.'
          : productionSandbox
            ? 'Direct Daraja is using sandbox credentials in production; real M-Pesa payments require production credentials.'
            : !providerApiReady
              ? 'Safaricom did not authorize the configured Daraja credentials. Check the credentials and environment in Admin Settings → Integrations.'
              : `Safaricom authorized the Direct Daraja credentials (${credentialEnvironment}); payment-attempt storage is ready. No STK prompt was sent.`
    );
  } else {
    addCheck(
      'active-payment-provider',
      'Active online payment provider',
      'blocked',
      'The published payment provider setting is invalid. Select a provider again in Admin Settings → Integrations.'
    );
  }

  const databaseCheck = connectionChecks.find(check => check.id === 'database');
  addCheck(
    'database-connection',
    'Server database connection',
    databaseCheck?.status === 'connected' || databaseCheck?.status === 'slow' ? 'ready' : 'blocked',
    databaseCheck?.status === 'connected' || databaseCheck?.status === 'slow'
      ? 'The admin server can query Supabase.'
      : 'The admin server cannot query Supabase. See the Supabase database connection check below.'
  );
  const catalogCheck = connectionChecks.find(check => check.id === 'storefront-products');
  addCheck(
    'customer-catalog',
    'Customer catalog access',
    catalogCheck?.status === 'connected' || catalogCheck?.status === 'slow' ? 'ready' : 'blocked',
    catalogCheck?.status === 'connected' || catalogCheck?.status === 'slow'
      ? 'The customer-facing role can read the product catalog.'
      : 'Customers cannot currently read the product catalog. See the customer catalog access check below.'
  );

  const lastVerifiedPayment = paymentHistory.data
    ? {
      orderId: Number(paymentHistory.data.order_id),
      provider: String(paymentHistory.data.provider),
      amountKsh: Number(paymentHistory.data.amount_kobo) / 100,
      verifiedAt: paymentHistory.data.verified_at
    }
    : null;
  const paymentProofMatchesProvider = lastVerifiedPayment?.provider.toLowerCase() === activeProvider;
  addCheck(
    'recent-payment-proof',
    'Recent verified payment',
    paymentProofMatchesProvider ? 'ready' : 'warning',
    paymentProofMatchesProvider
      ? `A verified ${providerLabel} payment is recorded for order #${lastVerifiedPayment?.orderId}.`
      : lastVerifiedPayment
        ? `The latest verified payment used ${lastVerifiedPayment.provider}; no verified ${providerLabel} payment is recorded yet.`
        : 'No verified online payment is recorded yet. This is not a checkout failure; readiness checks never send a test charge.'
  );

  const summary = summarizeCheckoutReadiness(readinessChecks);
  return {
    checkedAt,
    ...summary,
    activeProvider: providerLabel,
    checks: readinessChecks,
    lastVerifiedPayment
  };
}

export async function GET() {
  const session = await getAdminSession();
  if (!session) return NextResponse.json({ error: 'Admin access required.' }, { status: 401 });
  if (!hasAdminPermission(session, 'can_manage_settings')) {
    return NextResponse.json({ error: 'Settings management access required.' }, { status: 403 });
  }

  const database = createServerSupabaseClient();
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const publicSupabaseKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim()
    || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  const resendKey = process.env.RESEND_API_KEY?.trim();
  const paystackKey = process.env.PAYSTACK_SECRET_KEY?.trim();
  const whatsappToken = process.env.WHATSAPP_TOKEN?.trim();
  const whatsappPhoneId = process.env.WHATSAPP_PHONE_ID?.trim();
  const mapsKey = process.env.GOOGLE_MAPS_API_KEY?.trim() || process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY?.trim();
  const checkedAt = new Date().toISOString();

  const checksPromise = [
    probe('database', 'Supabase database', Boolean(database), async signal => {
      if (!database) return { ok: false, detail: 'Server-side Supabase client is unavailable.' };
      const { error } = await database.from('products').select('id').limit(1).abortSignal(signal);
      return { ok: !error, detail: error ? 'Supabase rejected the products query. Check database access, schema and server credentials.' : 'Products query succeeded.' };
    }),
    probe('storefront-products', 'Customer catalog access', Boolean(supabaseUrl && publicSupabaseKey), async signal => {
      const url = new URL('/rest/v1/products', supabaseUrl || '');
      url.searchParams.set('select', 'id');
      url.searchParams.set('limit', '1');
      const result = await checkHttp(url.toString(), {
        headers: {
          apikey: publicSupabaseKey || '',
          Authorization: `Bearer ${publicSupabaseKey || ''}`
        }
      }, signal);
      return result.ok
        ? { ok: true, detail: 'The customer-facing Supabase role can query the product catalog.' }
        : result.detail.includes('HTTP 401') || result.detail.includes('HTTP 403')
          ? { ok: false, detail: 'The customer-facing role is denied access to products. Apply PUBLIC_PRODUCT_CATALOG_ACCESS_MIGRATION.sql and verify the products SELECT policy.' }
          : result;
    }),
    probe('storage', 'Supabase Storage', Boolean(supabaseUrl && serviceKey), signal =>
      checkHttp(`${(supabaseUrl || '').replace(/\/$/, '')}/storage/v1/bucket`, {
        headers: { apikey: serviceKey || '', Authorization: `Bearer ${serviceKey || ''}` }
      }, signal)),
    probe('app-analytics', 'Built-in analytics storage', Boolean(database), async signal => {
      if (!database) return { ok: false, detail: 'Server-side Supabase client is unavailable.' };
      const { error } = await database.from('analytics_events').select('event_name').limit(1).abortSignal(signal);
      return { ok: !error, detail: error ? 'Analytics table query failed. Check its migration and database permissions.' : 'Analytics event table is reachable.' };
    }),
    probe('resend', 'Resend email API', Boolean(resendKey), signal =>
      checkHttp('https://api.resend.com/domains', {
        headers: { Authorization: `Bearer ${resendKey}` }
      }, signal)),
    probe('paystack', 'Paystack API', Boolean(paystackKey), signal =>
      checkHttp('https://api.paystack.co/bank', {
        headers: { Authorization: `Bearer ${paystackKey}` }
      }, signal)),
    probe('whatsapp', 'WhatsApp Business API', Boolean(whatsappToken && whatsappPhoneId), signal =>
      checkHttp(`https://graph.facebook.com/v23.0/${encodeURIComponent(whatsappPhoneId || '')}?fields=id`, {
        headers: { Authorization: `Bearer ${whatsappToken}` }
      }, signal)),
    probe('google-maps', 'Google Maps Geocoding API', Boolean(mapsKey), async signal => {
      const url = new URL('https://maps.googleapis.com/maps/api/geocode/json');
      url.searchParams.set('address', 'Nairobi, Kenya');
      url.searchParams.set('key', mapsKey || '');
      const response = await fetch(url, { signal, cache: 'no-store' });
      const result = await response.json() as { status?: string };
      const ok = result.status === 'OK' || result.status === 'ZERO_RESULTS';
      return { ok, detail: ok ? `Geocoding request succeeded (${result.status}).` : `Google Maps returned ${result.status || `HTTP ${response.status}`}.` };
    })
  ];

  const resolvedChecksPromise = Promise.all(checksPromise);
  const [checks, featuresResult, checkout] = await Promise.all([
    resolvedChecksPromise,
    database
      ? database.from('settings').select('value').eq('key', 'features').abortSignal(AbortSignal.timeout(8_000)).maybeSingle()
      : Promise.resolve({ data: null, error: new Error('Supabase server client is unavailable.') }),
    buildCheckoutReadiness(database, resolvedChecksPromise)
  ]);
  if (featuresResult.error && database) {
    console.warn('[ConnectionHealth] Could not load analytics provider setting:', featuresResult.error.message);
  }
  const featureValue = featuresResult.data?.value;
  const configuredProvider = typeof featureValue === 'object' && featureValue !== null
    ? (featureValue as Record<string, unknown>).analytics_provider
    : 'app';
  const usesVercel = configuredProvider === 'vercel' || configuredProvider === 'both';

  return NextResponse.json({
    checkedAt,
    checkout,
    checks: [
      ...checks,
      {
        id: 'vercel-analytics',
        label: 'Vercel Web Analytics',
        status: usesVercel ? 'configured' : 'disabled',
        latencyMs: null,
        detail: usesVercel
          ? 'Selected in app settings. Event ingestion is browser-side; verify Web Analytics is enabled in the Vercel project dashboard.'
          : 'Not selected as an analytics source.'
      }
    ]
  }, { headers: { 'Cache-Control': 'private, no-store, max-age=0' } });
}
