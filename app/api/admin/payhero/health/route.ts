import { NextResponse } from 'next/server';
import { getAdminSession, hasAdminPermission } from '@/lib/adminAccess.server';
import { createServerSupabaseClient } from '@/lib/serverSupabase';
import {
  assertPayHeroOrderPaymentConfiguration,
  verifyPayHeroOrderPayment
} from '@/lib/payheroOrders.server';
import { summarizePayHeroAttempts } from '@/lib/payheroPaymentHealth.mjs';

export const dynamic = 'force-dynamic';

const DAY_MS = 24 * 60 * 60 * 1000;
const RECENT_ATTEMPT_LIMIT = 100;

type PayHeroAttempt = {
  order_id: number;
  amount_kobo: number;
  status: string;
  created_at: string;
  updated_at: string;
  payhero_reference: string | null;
};

function configuredProvider(value: unknown) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return 'paystack';
  const provider = (value as Record<string, unknown>).online_provider;
  return provider === 'payhero' || provider === 'daraja' || provider === 'paystack'
    ? provider
    : 'unknown';
}

export async function GET() {
  const session = await getAdminSession();
  if (!session) return NextResponse.json({ error: 'Admin access required.' }, { status: 401 });
  if (!hasAdminPermission(session, 'can_manage_settings')) {
    return NextResponse.json({ error: 'Settings management access required.' }, { status: 403 });
  }

  const database = createServerSupabaseClient();
  if (!database) {
    return NextResponse.json({ error: 'Server-side payment database access is not configured.' }, { status: 503 });
  }

  const windowStart = new Date(Date.now() - DAY_MS).toISOString();
  const [settingsResult, attemptsResult, latestPaidResult] = await Promise.all([
    database.from('settings')
      .select('value')
      .eq('key', 'payment_config')
      .eq('is_published', true)
      .maybeSingle(),
    database.from('payhero_order_payment_attempts')
      .select('order_id,amount_kobo,status,created_at,updated_at,payhero_reference', { count: 'exact' })
      .gte('created_at', windowStart)
      .order('created_at', { ascending: false })
      .limit(RECENT_ATTEMPT_LIMIT),
    database.from('payhero_order_payment_attempts')
      .select('order_id,amount_kobo,status,created_at,updated_at')
      .eq('status', 'paid')
      .order('updated_at', { ascending: false })
      .limit(1)
      .maybeSingle()
  ]);

  const queryError = settingsResult.error || attemptsResult.error || latestPaidResult.error;
  if (queryError) {
    console.error('[PayHeroHealth] Could not load payment health data:', queryError);
    const missingSchema = ['42P01', 'PGRST205', '42703', 'PGRST204'].includes(queryError.code || '');
    return NextResponse.json({
      error: missingSchema
        ? 'PayHero payment history is unavailable. Apply supabase/PAYHERO_DRINK_ORDERS_MIGRATION.sql.'
        : 'PayHero payment health data could not be loaded.'
    }, { status: 503 });
  }

  const attempts = (attemptsResult.data || []) as PayHeroAttempt[];
  const recentAttempts = attempts.map(attempt => ({
    orderId: Number(attempt.order_id),
    amountKsh: Number(attempt.amount_kobo) / 100,
    status: attempt.status,
    createdAt: attempt.created_at,
    updatedAt: attempt.updated_at
  }));
  const mostRecentReference = attempts.find(attempt =>
    typeof attempt.payhero_reference === 'string' && attempt.payhero_reference.trim()
  );

  let credentialsConfigured = true;
  try {
    assertPayHeroOrderPaymentConfiguration();
  } catch {
    credentialsConfigured = false;
  }

  let connection: {
    status: 'connected' | 'slow' | 'down' | 'not_configured' | 'not_testable';
    latencyMs: number | null;
    detail: string;
  };
  if (!credentialsConfigured) {
    connection = {
      status: 'not_configured',
      latencyMs: null,
      detail: 'Set PAYHERO_AUTH_TOKEN and PAYHERO_CHANNEL_ID in the server environment.'
    };
  } else if (!mostRecentReference) {
    connection = {
      status: 'not_testable',
      latencyMs: null,
      detail: 'No PayHero transaction from the last 24 hours is available for a safe read-only check. No test prompt was sent.'
    };
  } else {
    const startedAt = performance.now();
    try {
      const transaction = await verifyPayHeroOrderPayment(
        mostRecentReference.payhero_reference as string,
        AbortSignal.timeout(8_000)
      );
      if (transaction.reference !== mostRecentReference.payhero_reference) {
        throw new Error('PayHero returned a different transaction reference.');
      }
      const latencyMs = Math.round(performance.now() - startedAt);
      connection = {
        status: latencyMs > 1_500 ? 'slow' : 'connected',
        latencyMs,
        detail: `PayHero answered a read-only status check. Latest provider status: ${transaction.status?.toUpperCase() || 'UNKNOWN'}.`
      };
    } catch (error) {
      console.warn('[PayHeroHealth] Read-only provider check failed:', error instanceof Error ? error.message : 'Unknown error.');
      connection = {
        status: 'down',
        latencyMs: Math.round(performance.now() - startedAt),
        detail: 'The PayHero status check failed. Verify PayHero API access and server credentials.'
      };
    }
  }

  const latestPaid = latestPaidResult.data;
  return NextResponse.json({
    checkedAt: new Date().toISOString(),
    activeDrinkProvider: configuredProvider(settingsResult.data?.value),
    credentialsConfigured,
    connection,
    summary: summarizePayHeroAttempts(attempts),
    totalRecentAttempts: attemptsResult.count ?? attempts.length,
    recentAttemptsTruncated: (attemptsResult.count ?? attempts.length) > attempts.length,
    recentAttempts,
    latestAttempt: recentAttempts[0] || null,
    latestPaid: latestPaid ? {
      orderId: Number(latestPaid.order_id),
      amountKsh: Number(latestPaid.amount_kobo) / 100,
      updatedAt: latestPaid.updated_at
    } : null
  }, { headers: { 'Cache-Control': 'private, no-store, max-age=0' } });
}
