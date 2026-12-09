import { NextResponse } from 'next/server';
import { getAdminSession } from '@/lib/adminAccess.server';
import { createServerSupabaseClient } from '@/lib/serverSupabase';

export const dynamic = 'force-dynamic';

type ProbeStatus = 'online' | 'slow' | 'unavailable';
type Probe = {
  status: ProbeStatus;
  latencyMs: number | null;
  detail: string;
};
type OperationsMetric = {
  value: number | null;
  detail: string;
};

const SLOW_THRESHOLD_MS = 1500;
const PROBE_TIMEOUT_MS = 8000;

function probeStatus(latencyMs: number): ProbeStatus {
  return latencyMs > SLOW_THRESHOLD_MS ? 'slow' : 'online';
}

function failedProbe(detail: string): Probe {
  return { status: 'unavailable', latencyMs: null, detail };
}

export async function GET() {
  const session = await getAdminSession();
  if (!session) return NextResponse.json({ error: 'Admin access is required.' }, { status: 401 });

  const database = createServerSupabaseClient();
  if (!database) {
    const unavailable = failedProbe('Supabase server credentials are not configured.');
    return NextResponse.json({
      database: unavailable,
      runners: unavailable,
      dispatch: unavailable,
      operations: {
        ordersLastHour: { value: null, detail: 'Supabase server credentials are not configured.' },
        paymentSuccess24h: { value: null, detail: 'Supabase server credentials are not configured.' },
        pendingPaymentsOver5m: { value: null, detail: 'Supabase server credentials are not configured.' },
        notificationDelivery24h: { value: null, detail: 'Supabase server credentials are not configured.' }
      },
      checkedAt: new Date().toISOString()
    }, { headers: { 'Cache-Control': 'private, no-store, max-age=0' } });
  }

  const databaseProbe = async (): Promise<Probe> => {
    const startedAt = performance.now();
    try {
      const { error } = await database
        .from('settings')
        .select('key')
        .limit(1)
        .abortSignal(AbortSignal.timeout(PROBE_TIMEOUT_MS));
      const latencyMs = Math.round(performance.now() - startedAt);
      if (error) console.error('[SystemPulse] Database probe failed:', error);
      return error
        ? failedProbe('Supabase settings query failed.')
        : { status: probeStatus(latencyMs), latencyMs, detail: 'Connection query succeeded.' };
    } catch (error) {
      console.error('[SystemPulse] Database probe did not complete:', error);
      return failedProbe('Supabase database request failed.');
    }
  };

  const runnersProbe = async (): Promise<Probe> => {
    const startedAt = performance.now();
    try {
      const { count, error } = await database
        .from('rider_status')
        .select('id', { count: 'exact', head: true })
        .neq('status', 'Offline')
        .abortSignal(AbortSignal.timeout(PROBE_TIMEOUT_MS));
      const latencyMs = Math.round(performance.now() - startedAt);
      if (error) {
        console.error('[SystemPulse] Runner monitoring query failed:', error);
        return failedProbe(/rider_status|schema cache|does not exist/i.test(error.message)
          ? 'Rider database migration is missing.'
          : 'Rider status could not be queried.');
      }
      return {
        status: probeStatus(latencyMs),
        latencyMs,
        detail: `${count || 0} runner${count === 1 ? '' : 's'} online.`
      };
    } catch (error) {
      console.error('[SystemPulse] Runner monitoring request failed:', error);
      return failedProbe('Rider status request failed.');
    }
  };

  const dispatchProbe = async (): Promise<Probe> => {
    const startedAt = performance.now();
    try {
      const checks = await Promise.all([
        database.from('orders')
        .select('id,status,payment_method,payment_verified_at,checkout_request_id,customer_name,customer_email,total_price,latitude,longitude,note,created_at,rider_name,rider_phone')
        .limit(1)
        .abortSignal(AbortSignal.timeout(PROBE_TIMEOUT_MS)),
        database.from('rider_status')
        .select('id,rider_name,rider_phone,status,verification_status,area_zone,current_location,last_known_lat,last_known_lng,max_deliveries,health_score,location_updated_at,updated_at,battery_level,battery_updated_at,total_deliveries,rating,plate_number,vehicle_type,vehicle_reg,weekly_salary,runner_xp,runner_level,acceptance_rate,can_accept_orders,can_reject_orders,can_view_earnings')
        .limit(1)
        .abortSignal(AbortSignal.timeout(PROBE_TIMEOUT_MS)),
        database.from('rider_wallets')
        .select('balance,total_earned')
        .limit(1)
        .abortSignal(AbortSignal.timeout(PROBE_TIMEOUT_MS)),
        database.from('dispatch_decisions')
        .select('id,order_id,selected_rider_name,selected_rider_phone,selected_vendor_ids,decision_type,criteria,chosen_by,override_reason,created_at')
        .limit(1)
        .abortSignal(AbortSignal.timeout(PROBE_TIMEOUT_MS)),
        database.from('payment_confirmations')
        .select('order_id,provider,reference,amount_kobo,currency')
        .limit(1)
        .abortSignal(AbortSignal.timeout(PROBE_TIMEOUT_MS))
      ]);

      const migrationFailures = checks.flatMap((check, index) => {
        if (!check.error) return [];
        const messages = ['orders', 'rider status', 'rider wallets', 'dispatch decisions', 'payment confirmations'];
        console.error(`[SystemPulse] Dispatch ${messages[index]} probe failed:`, check.error);
        return [messages[index]];
      });
      const latencyMs = Math.round(performance.now() - startedAt);
      if (migrationFailures.length) {
        return failedProbe(`Dispatch dependencies unavailable: ${migrationFailures.join(', ')}.`);
      }
      return {
        status: probeStatus(latencyMs),
        latencyMs,
        detail: 'Order, rider, payment, and assignment data are reachable.'
      };
    } catch (error) {
      console.error('[SystemPulse] Dispatch monitoring request failed:', error);
      return failedProbe('Dispatch prerequisite check failed.');
    }
  };

  const operationsMetrics = async () => {
    const now = Date.now();
    const hourAgo = new Date(now - 60 * 60 * 1000).toISOString();
    const dayAgo = new Date(now - 24 * 60 * 60 * 1000).toISOString();
    const pendingCutoff = new Date(now - 5 * 60 * 1000).toISOString();
    const [orders, paymentAttempts, successfulPayments, pendingPayments, notifications, sentNotifications] = await Promise.all([
      database.from('orders')
        .select('id', { count: 'exact', head: true })
        .gte('created_at', hourAgo)
        .abortSignal(AbortSignal.timeout(PROBE_TIMEOUT_MS)),
      database.from('orders')
        .select('id', { count: 'exact', head: true })
        .neq('payment_method', 'COD')
        .gte('created_at', dayAgo)
        .abortSignal(AbortSignal.timeout(PROBE_TIMEOUT_MS)),
      database.from('orders')
        .select('id', { count: 'exact', head: true })
        .neq('payment_method', 'COD')
        .in('status', ['Paid', 'Delivered', 'Completed'])
        .gte('created_at', dayAgo)
        .abortSignal(AbortSignal.timeout(PROBE_TIMEOUT_MS)),
      database.from('orders')
        .select('id', { count: 'exact', head: true })
        .neq('payment_method', 'COD')
        .eq('status', 'Pending')
        .lte('created_at', pendingCutoff)
        .abortSignal(AbortSignal.timeout(PROBE_TIMEOUT_MS)),
      database.from('customer_notification_deliveries')
        .select('id', { count: 'exact', head: true })
        .in('delivery_status', ['sent', 'failed'])
        .gte('created_at', dayAgo)
        .abortSignal(AbortSignal.timeout(PROBE_TIMEOUT_MS)),
      database.from('customer_notification_deliveries')
        .select('id', { count: 'exact', head: true })
        .eq('delivery_status', 'sent')
        .gte('created_at', dayAgo)
        .abortSignal(AbortSignal.timeout(PROBE_TIMEOUT_MS))
    ]);

    let ordersMetric: OperationsMetric;
    if (orders.error) {
      console.error('[SystemPulse] Recent order-volume query failed:', orders.error);
      ordersMetric = { value: null, detail: 'Order volume is unavailable.' };
    } else {
      ordersMetric = {
        value: orders.count || 0,
        detail: `${orders.count || 0} order${orders.count === 1 ? '' : 's'} in the last hour.`
      };
    }

    const paymentsError = paymentAttempts.error || successfulPayments.error;
    let paymentMetric: OperationsMetric;
    if (paymentsError) {
      console.error('[SystemPulse] Payment-outcome query failed:', paymentsError);
      paymentMetric = { value: null, detail: 'Payment success rate is unavailable.' };
    } else if (paymentAttempts.count) {
      paymentMetric = {
        value: Math.round(((successfulPayments.count || 0) / paymentAttempts.count) * 100),
        detail: `${successfulPayments.count || 0} of ${paymentAttempts.count} online orders paid in the last 24 hours.`
      };
    } else {
      paymentMetric = { value: null, detail: 'No online orders recorded in the last 24 hours.' };
    }

    let pendingPaymentMetric: OperationsMetric;
    if (pendingPayments.error) {
      console.error('[SystemPulse] Stale payment query failed:', pendingPayments.error);
      pendingPaymentMetric = { value: null, detail: 'Pending payment count is unavailable.' };
    } else {
      pendingPaymentMetric = {
        value: pendingPayments.count || 0,
        detail: `${pendingPayments.count || 0} online payment${pendingPayments.count === 1 ? '' : 's'} pending over 5 minutes.`
      };
    }

    const notificationError = notifications.error || sentNotifications.error;
    let notificationMetric: OperationsMetric;
    if (notificationError) {
      console.error('[SystemPulse] Notification-delivery query failed:', notificationError);
      notificationMetric = {
        value: null,
        detail: /customer_notification_deliveries|schema cache|does not exist/i.test(notificationError.message)
          ? 'Unavailable: apply CUSTOMER_NOTIFICATION_AUTOMATION_MIGRATION.sql.'
          : 'Notification delivery rate is unavailable.'
      };
    } else if (notifications.count) {
      notificationMetric = {
        value: Math.round(((sentNotifications.count || 0) / notifications.count) * 100),
        detail: `${sentNotifications.count || 0} of ${notifications.count} notification attempts delivered in the last 24 hours.`
      };
    } else {
      notificationMetric = { value: null, detail: 'No completed notification attempts recorded in the last 24 hours.' };
    }

    return {
      ordersLastHour: ordersMetric,
      paymentSuccess24h: paymentMetric,
      pendingPaymentsOver5m: pendingPaymentMetric,
      notificationDelivery24h: notificationMetric
    };
  };

  const [databaseStatus, runners, dispatch, operations] = await Promise.all([
    databaseProbe(),
    runnersProbe(),
    dispatchProbe(),
    operationsMetrics()
  ]);
  const databaseStatusWithContext = databaseStatus.status === 'unavailable'
    ? { ...databaseStatus, detail: 'Supabase database is unavailable.' }
    : databaseStatus;

  return NextResponse.json({
    database: databaseStatusWithContext,
    runners,
    dispatch,
    operations,
    checkedAt: new Date().toISOString()
  }, { headers: { 'Cache-Control': 'private, no-store, max-age=0' } });
}
