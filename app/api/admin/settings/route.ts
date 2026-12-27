import { NextResponse } from 'next/server';
import { createServerSupabaseClient } from '@/lib/serverSupabase';
import { getAdminSession, hasAdminPermission, isSameOriginRequest } from '@/lib/adminAccess.server';
import { sanitizeSettingsRows } from '@/lib/settingsSanitizer';
import { validateBuildMyNightConfig } from '@/lib/buildMyNightConfig';
import { getDarajaCredentials } from '@/lib/darajaPayments.server';
import { assertPayHeroOrderPaymentConfiguration } from '@/lib/payheroOrders.server';
import { isValidChristmasMode } from '@/lib/christmasMode';
import { merchantBillingPlans } from '@/lib/merchantBilling';

export const dynamic = 'force-dynamic';

const allowedSettings = new Set([
  'contact',
  'branding',
  'homepage',
  'promotions',
  'christmas_mode',
  'theme_config',
  'seo_config',
  'social_links',
  'store_info',
  'shipping',
  'logistics',
  'catalog',
  'onboarding_config',
  'features',
  'ai_config',
  'payment_config',
  'ticketing_payment_config',
  'merchant_billing_config'
]);

type SettingUpdate = {
  key: string;
  value: Record<string, unknown>;
  is_published?: boolean;
};

const AI_SECRET_FIELDS = [
  'google_gemini_api_key',
  'openai_api_key',
  'anthropic_claude_api_key'
] as const;

function removeStoredAiSecrets(value: Record<string, unknown>) {
  const safeValue = { ...value };
  for (const field of AI_SECRET_FIELDS) delete safeValue[field];
  return safeValue;
}

function isHexColor(value: unknown): value is string {
  return typeof value === 'string' && /^#[\da-f]{6}$/i.test(value);
}

function isSettingUpdate(value: unknown): value is SettingUpdate {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const update = value as Partial<SettingUpdate>;
  if (
    typeof update.key !== 'string'
    || !allowedSettings.has(update.key)
    || typeof update.value !== 'object'
    || update.value === null
    || Array.isArray(update.value)
    || (update.is_published !== undefined && typeof update.is_published !== 'boolean')
  ) return false;

  if (update.key === 'theme_config') {
    const theme = update.value as Record<string, unknown>;
    return isHexColor(theme.primary)
      && isHexColor(theme.secondary)
      && isHexColor(theme.accent)
      && typeof theme.custom_css === 'string'
      && theme.custom_css.length <= 20000;
  }

  if (update.key === 'features' && update.value.analytics_provider !== undefined) {
    return update.value.analytics_provider === 'app'
      || update.value.analytics_provider === 'vercel'
      || update.value.analytics_provider === 'both';
  }

  if (update.key === 'christmas_mode') {
    return isValidChristmasMode(update.value);
  }

  if (update.key === 'ai_config') {
    return validateBuildMyNightConfig(update.value) === null;
  }

  if (update.key === 'payment_config') {
    return update.value.online_provider === 'paystack'
      || update.value.online_provider === 'payhero'
      || update.value.online_provider === 'daraja';
  }

  if (update.key === 'ticketing_payment_config') {
    return (update.value.provider === 'paystack' || update.value.provider === 'payhero')
      && update.is_published === false;
  }

  if (update.key === 'merchant_billing_config') {
    const config = update.value;
    const planBenefits = config.planBenefits;
    const planMonthlyPricesKes = config.planMonthlyPricesKes;
    const bankTransfer = config.bankTransfer;
    const hasPlanPrices = planMonthlyPricesKes !== undefined;
    const hasBankTransfer = bankTransfer !== undefined;
    if (typeof config.supportMessage !== 'string'
      || config.supportMessage.trim().length < 5
      || config.supportMessage.length > 500
      || !planBenefits || typeof planBenefits !== 'object' || Array.isArray(planBenefits)
      || (hasPlanPrices && (!planMonthlyPricesKes || typeof planMonthlyPricesKes !== 'object' || Array.isArray(planMonthlyPricesKes)))
      || (hasBankTransfer && (!bankTransfer || typeof bankTransfer !== 'object' || Array.isArray(bankTransfer)))) return false;
    const benefitRecord = planBenefits as Record<string, unknown>;
    const priceRecord = hasPlanPrices ? planMonthlyPricesKes as Record<string, unknown> : {};
    const bankRecord = hasBankTransfer ? bankTransfer as Record<string, unknown> : {};
    if (hasBankTransfer && !['bankName', 'accountName', 'accountNumber', 'branch', 'instructions'].every(field =>
      typeof bankRecord[field] === 'string'
      && bankRecord[field].length <= (field === 'instructions' ? 500 : field === 'accountNumber' ? 64 : 120))) return false;
    return merchantBillingPlans.every(plan => {
      const benefits = benefitRecord[plan.id];
      return Array.isArray(benefits)
        && benefits.length >= 1
        && benefits.length <= 30
        && benefits.every(benefit => typeof benefit === 'string'
          && benefit.trim().length >= 3
          && benefit.length <= 200)
        && (!hasPlanPrices
          || typeof priceRecord[plan.id] === 'number'
            && Number.isSafeInteger(priceRecord[plan.id])
            && (priceRecord[plan.id] as number) >= 1
            && (priceRecord[plan.id] as number) <= 10_000_000);
    });
  }

  return true;
}

export async function GET() {
  const session = await getAdminSession();
  if (!session) {
    return NextResponse.json({ error: 'Admin access is required.' }, { status: 401 });
  }
  if (!hasAdminPermission(session, 'can_manage_settings')) {
    return NextResponse.json({ error: 'Website settings management access is required.' }, { status: 403 });
  }
  const database = createServerSupabaseClient();
  if (!database) {
    return NextResponse.json({ error: 'Server database access is not configured.' }, { status: 503 });
  }
  const { data, error } = await database.from('settings').select('*');
  if (error) {
    console.error('[AdminSettings] Could not load settings:', error);
    return NextResponse.json({ error: 'Settings could not be loaded.' }, { status: 503 });
  }
  const ticketingPaymentSetting = (data || []).find((setting) => setting.key === 'ticketing_payment_config');
  const storedProvider = ticketingPaymentSetting?.value
    && typeof ticketingPaymentSetting.value === 'object'
    && !Array.isArray(ticketingPaymentSetting.value)
    ? (ticketingPaymentSetting.value as Record<string, unknown>).provider
    : undefined;
  const environmentProvider = process.env.TICKETING_PAYMENT_PROVIDER?.trim().toLowerCase();
  let ticketingPaymentProvider: 'paystack' | 'payhero' | null;
  if (ticketingPaymentSetting) {
    ticketingPaymentProvider = storedProvider === 'paystack' || storedProvider === 'payhero'
      ? storedProvider
      : null;
  } else {
    ticketingPaymentProvider = environmentProvider === 'payhero' ? 'payhero' : 'paystack';
  }

  return NextResponse.json({
    settings: sanitizeSettingsRows(data || []),
    ticketingPaymentProvider
  }, {
    headers: { 'Cache-Control': 'private, no-store, max-age=0' }
  });
}

export async function PUT(request: Request) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: 'Same-origin request required.' }, { status: 403 });
  }

  const session = await getAdminSession();
  if (!session) {
    return NextResponse.json({ error: 'Admin access is required.' }, { status: 401 });
  }
  if (!hasAdminPermission(session, 'can_manage_settings')) {
    return NextResponse.json({ error: 'Website settings management access is required.' }, { status: 403 });
  }

  let body: { settings?: unknown };
  try {
    body = await request.json() as { settings?: unknown };
  } catch {
    return NextResponse.json({ error: 'Valid settings data is required.' }, { status: 400 });
  }

  if (
    !Array.isArray(body.settings)
    || body.settings.length === 0
    || body.settings.length > allowedSettings.size
    || !body.settings.every(isSettingUpdate)
    || new Set(body.settings.map((setting: SettingUpdate) => setting.key)).size !== body.settings.length
    || JSON.stringify(body).length > 500000
  ) {
    return NextResponse.json({ error: 'Settings data is invalid or too large.' }, { status: 400 });
  }

  const database = createServerSupabaseClient();
  if (!database) {
    return NextResponse.json({ error: 'Server database access is not configured.' }, { status: 500 });
  }

  const paymentSettings = body.settings.find((setting: SettingUpdate) => setting.key === 'payment_config');
  if (paymentSettings?.value.online_provider === 'daraja') {
    try {
      await getDarajaCredentials(database);
    } catch (error) {
      return NextResponse.json({
        error: error instanceof Error ? error.message : 'Configure and verify Daraja credentials before enabling the checkout provider.'
      }, { status: 503 });
    }
  }
  if (paymentSettings?.value.online_provider === 'payhero') {
    try {
      assertPayHeroOrderPaymentConfiguration();
    } catch (error) {
      return NextResponse.json({
        error: error instanceof Error
          ? error.message
          : 'Configure PayHero server credentials before enabling the checkout provider.'
      }, { status: 503 });
    }

    const { error: payHeroSchemaError } = await database
      .from('payhero_order_payment_attempts')
      .select('order_id')
      .limit(0);
    if (payHeroSchemaError) {
      console.error('[AdminSettings] PayHero drink-payment migration is missing:', payHeroSchemaError);
      return NextResponse.json({
        error: 'PayHero drink payments are not installed yet. Apply supabase/PAYHERO_DRINK_ORDERS_MIGRATION.sql before enabling PayHero.'
      }, { status: 503 });
    }
  }

  const updatedAt = new Date().toISOString();
  const { error } = await database.from('settings').upsert(
    body.settings.map((setting: SettingUpdate) => ({
      key: setting.key,
      value: setting.key === 'ai_config' ? removeStoredAiSecrets(setting.value) : setting.value,
      is_published: setting.is_published ?? true,
      updated_at: updatedAt
    })),
    { onConflict: 'key' }
  );

  if (error) {
    console.error('[AdminSettings] Could not save settings:', error);
    if (error.code === '42501' || error.message.toLowerCase().includes('row-level security')) {
      return NextResponse.json({
        error: "Supabase rejected the server settings write under row-level security. In Render, set SUPABASE_SERVICE_ROLE_KEY to this project's service_role secret (not its anon/publishable key), then redeploy."
      }, { status: 503 });
    }
    return NextResponse.json({ error: `Settings could not be saved: ${error.message}` }, { status: 500 });
  }

  return NextResponse.json({ saved: true, keys: body.settings.map((setting: SettingUpdate) => setting.key) });
}
