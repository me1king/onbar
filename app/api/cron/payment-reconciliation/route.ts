import { timingSafeEqual } from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { alertAllocatedMerchants } from '@/lib/merchantOrderAlerts.server';
import {
  classifyPayHeroPaymentStatus,
  isTerminalDarajaResult,
  isVerifiedPayHeroPayment
} from '@/lib/paymentReconciliation.mjs';
import { verifyDarajaStkPayment } from '@/lib/darajaPayments.server';
import { verifyPayHeroOrderPayment } from '@/lib/payheroOrders.server';
import { getPublicBaseUrl } from '@/lib/utils';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const RECONCILIATION_AGE_MS = 5 * 60 * 1000;
const MAX_ATTEMPTS_PER_PROVIDER = 20;

type Counters = {
  checked: number;
  settled: number;
  failed: number;
  needsReview: number;
  errors: number;
};

type ServiceDatabase = SupabaseClient;

type PayHeroOrderAttempt = {
  order_id: number | string;
  external_reference: string;
  payhero_reference: string | null;
  checkout_request_id: string | null;
  amount_kobo: number | string;
  status: string;
};

type DarajaOrderAttempt = {
  id: number | string;
  order_id: number | string;
  external_reference: string;
  checkout_request_id: string | null;
  status: string;
};

type SplitPayment = {
  id: number | string;
  session_id: number | string;
  amount_ksh: number | string;
  payer_phone_e164: string;
  callback_token_hash: string;
  payhero_external_reference: string | null;
  payhero_reference: string | null;
  checkout_request_id: string | null;
  status: string;
};

function isAuthorized(request: Request) {
  const secret = process.env.PAYMENT_RECONCILIATION_SECRET?.trim();
  const authorization = request.headers.get('authorization') || '';
  if (!secret || secret.length < 32 || !authorization.startsWith('Bearer ')) return false;
  const supplied = Buffer.from(authorization.slice(7));
  const expected = Buffer.from(secret);
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

function newCounters(): Counters {
  return { checked: 0, settled: 0, failed: 0, needsReview: 0, errors: 0 };
}

async function notifyCustomer(orderId: number, status: 'Paid' | 'Payment Failed') {
  const secret = process.env.INTERNAL_API_SECRET?.trim() || process.env.ADMIN_PASSWORD?.trim();
  if (!secret) {
    console.error('[PaymentReconciliation] Payment changed, but customer notification is not configured.');
    return;
  }
  try {
    const response = await fetch(new URL('/api/admin/notify-customer', getPublicBaseUrl()), {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${secret}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ orderId, status }),
      cache: 'no-store',
      signal: AbortSignal.timeout(15000)
    });
    if (!response.ok) {
      console.error('[PaymentReconciliation] Customer notification failed:', response.status, orderId);
    }
  } catch (error) {
    console.error('[PaymentReconciliation] Customer notification could not be sent:', error);
  }
}

async function markOrderPaymentFailed(
  database: ServiceDatabase,
  orderId: number,
  provider: 'PayHero' | 'Daraja'
) {
  const { data: updatedOrder, error } = await database.from('orders')
    .update({ status: 'Payment Failed', updated_at: new Date().toISOString() })
    .eq('id', orderId)
    .eq('payment_method', provider)
    .eq('status', 'Pending')
    .select('id')
    .maybeSingle();
  if (error) throw error;
  if (!updatedOrder) return false;
  await notifyCustomer(orderId, 'Payment Failed');
  return true;
}

async function reconcilePayHeroOrder(
  database: ServiceDatabase,
  attempt: PayHeroOrderAttempt,
  counters: Counters
) {
  counters.checked += 1;
  if (!attempt.payhero_reference || !attempt.checkout_request_id) {
    throw new Error(`PayHero order attempt ${attempt.order_id} is missing provider references.`);
  }
  const transaction = await verifyPayHeroOrderPayment(attempt.payhero_reference);
  if (transaction.reference !== attempt.payhero_reference
      || (transaction.external_reference && transaction.external_reference !== attempt.external_reference)
      || (transaction.CheckoutRequestID && transaction.CheckoutRequestID !== attempt.checkout_request_id)) {
    const { error } = await database.from('payhero_order_payment_attempts')
      .update({ status: 'review', updated_at: new Date().toISOString() })
      .eq('external_reference', attempt.external_reference)
      .in('status', ['queued', 'unknown']);
    if (error) throw error;
    counters.needsReview += 1;
    return;
  }

  const state = classifyPayHeroPaymentStatus(transaction.status);
  if (state === 'pending') return;
  if (state === 'failed') {
    const orderWasFailed = await markOrderPaymentFailed(database, Number(attempt.order_id), 'PayHero');
    if (!orderWasFailed) {
      const { error } = await database.from('payhero_order_payment_attempts')
        .update({ status: 'review', updated_at: new Date().toISOString() })
        .eq('external_reference', attempt.external_reference)
        .in('status', ['queued', 'unknown']);
      if (error) throw error;
      counters.needsReview += 1;
      return;
    }
    const { error } = await database.from('payhero_order_payment_attempts')
      .update({ status: 'failed', updated_at: new Date().toISOString() })
      .eq('external_reference', attempt.external_reference)
      .in('status', ['queued', 'unknown']);
    if (error) throw error;
    counters.failed += 1;
    return;
  }
  if (state !== 'success') {
    const { error } = await database.from('payhero_order_payment_attempts')
      .update({ status: 'review', updated_at: new Date().toISOString() })
      .eq('external_reference', attempt.external_reference)
      .in('status', ['queued', 'unknown']);
    if (error) throw error;
    counters.needsReview += 1;
    return;
  }

  const amountKobo = Number(attempt.amount_kobo);
  if (!Number.isSafeInteger(amountKobo) || amountKobo <= 0 || amountKobo % 100 !== 0
      || !isVerifiedPayHeroPayment({
        success: transaction.success,
        status: transaction.status,
        reference: transaction.reference,
        expectedReference: attempt.payhero_reference,
        checkoutRequestId: transaction.CheckoutRequestID,
        expectedCheckoutRequestId: attempt.checkout_request_id,
        externalReference: transaction.external_reference,
        expectedExternalReference: attempt.external_reference,
        amount: transaction.amount,
        expectedAmountKsh: amountKobo / 100,
        currency: transaction.currency
      })) {
    const { error } = await database.from('payhero_order_payment_attempts')
      .update({ status: 'review', updated_at: new Date().toISOString() })
      .eq('external_reference', attempt.external_reference)
      .in('status', ['queued', 'unknown']);
    if (error) throw error;
    counters.needsReview += 1;
    return;
  }

  const { data: order, error: orderError } = await database.from('orders')
    .select('id,total_price,payment_method,checkout_request_id,status,payment_verified_at')
    .eq('id', attempt.order_id)
    .maybeSingle();
  if (orderError) throw orderError;
  if (!order
      || order.payment_method !== 'PayHero'
      || order.checkout_request_id !== attempt.external_reference
      || Math.round(Number(order.total_price) * 100) !== amountKobo) {
    const { error } = await database.from('payhero_order_payment_attempts')
      .update({ status: 'review', updated_at: new Date().toISOString() })
      .eq('external_reference', attempt.external_reference)
      .in('status', ['queued', 'unknown']);
    if (error) throw error;
    counters.needsReview += 1;
    return;
  }

  const { error: confirmationError } = await database.from('payment_confirmations').upsert({
    order_id: order.id,
    provider: 'PayHero',
    reference: attempt.external_reference,
    amount_kobo: amountKobo,
    currency: 'KES',
    confirmation_source: 'server_verification'
  }, { onConflict: 'reference', ignoreDuplicates: true });
  if (confirmationError) throw confirmationError;
  const { data: confirmation, error: confirmationReadError } = await database.from('payment_confirmations')
    .select('order_id,provider,amount_kobo,currency')
    .eq('reference', attempt.external_reference)
    .maybeSingle();
  if (confirmationReadError) throw confirmationReadError;
  if (!confirmation
      || Number(confirmation.order_id) !== Number(order.id)
      || confirmation.provider !== 'PayHero'
      || Number(confirmation.amount_kobo) !== amountKobo
      || confirmation.currency !== 'KES') {
    throw new Error(`PayHero reference ${attempt.external_reference} conflicts with a saved payment.`);
  }

  if (order.status === 'Pending') {
    const { data: paidOrder, error: paidOrderError } = await database.from('orders')
      .update({ status: 'Paid', payment_verified_at: new Date().toISOString() })
      .eq('id', order.id)
      .eq('payment_method', 'PayHero')
      .eq('status', 'Pending')
      .select('id')
      .maybeSingle();
    if (paidOrderError) throw paidOrderError;
    if (!paidOrder) {
      counters.needsReview += 1;
      return;
    }
  } else if (order.status !== 'Paid' || !order.payment_verified_at) {
    const { error } = await database.from('payhero_order_payment_attempts')
      .update({ status: 'review', updated_at: new Date().toISOString() })
      .eq('external_reference', attempt.external_reference)
      .in('status', ['queued', 'unknown']);
    if (error) throw error;
    counters.needsReview += 1;
    return;
  }

  const { error: attemptError } = await database.from('payhero_order_payment_attempts')
    .update({ status: 'paid', updated_at: new Date().toISOString() })
    .eq('external_reference', attempt.external_reference)
    .in('status', ['queued', 'unknown']);
  if (attemptError) throw attemptError;
  await notifyCustomer(Number(order.id), 'Paid');
  try {
    await alertAllocatedMerchants(database, Number(order.id));
  } catch (error) {
    console.error('[PaymentReconciliation] Payment is verified, but merchant alerts failed:', error);
  }
  counters.settled += 1;
}

async function reconcileDarajaOrder(
  database: ServiceDatabase,
  attempt: DarajaOrderAttempt,
  counters: Counters
) {
  counters.checked += 1;
  if (!attempt.checkout_request_id) {
    throw new Error(`Daraja order attempt ${attempt.order_id} is missing its checkout request ID.`);
  }
  const result = await verifyDarajaStkPayment(database, attempt.checkout_request_id);
  if (result.paid) {
    const { error } = await database.from('daraja_order_payment_attempts')
      .update({
        status: 'unknown',
        error_message: 'Safaricom confirms success, but the status query omits the receipt and payer metadata required for safe settlement. Await the callback or review manually.',
        updated_at: new Date().toISOString()
      })
      .eq('id', attempt.id)
      .in('status', ['queued', 'unknown']);
    if (error) throw error;
    counters.needsReview += 1;
    return;
  }
  if (!isTerminalDarajaResult(result.resultCode)) return;

  const orderWasFailed = await markOrderPaymentFailed(database, Number(attempt.order_id), 'Daraja');
  const { error: attemptError } = await database.from('daraja_order_payment_attempts')
    .update({
      status: orderWasFailed ? 'failed' : 'review',
      error_message: (result.description || 'Safaricom reported that the M-Pesa payment failed.').slice(0, 1000),
      updated_at: new Date().toISOString()
    })
    .eq('id', attempt.id)
    .in('status', ['queued', 'unknown']);
  if (attemptError) throw attemptError;
  if (orderWasFailed) counters.failed += 1;
  else counters.needsReview += 1;
}

async function reconcileDarajaSplit(
  database: ServiceDatabase,
  payment: SplitPayment,
  counters: Counters
) {
  counters.checked += 1;
  if (!payment.checkout_request_id) {
    throw new Error(`Daraja split contribution ${payment.id} is missing its checkout request ID.`);
  }
  const result = await verifyDarajaStkPayment(database, payment.checkout_request_id);
  if (result.paid) {
    const { error } = await database.from('split_order_payments')
      .update({
        status: 'unknown',
        error_message: 'Safaricom confirms success, but the status query omits the receipt and payer metadata required for safe settlement. Await the callback or review manually.',
        updated_at: new Date().toISOString()
      })
      .eq('id', payment.id)
      .in('status', ['pending', 'unknown']);
    if (error) throw error;
    counters.needsReview += 1;
    return;
  }
  if (!isTerminalDarajaResult(result.resultCode)) return;

  const { data, error } = await database.rpc('fail_split_order_payment', {
    p_callback_token_hash: payment.callback_token_hash,
    p_checkout_request_id: payment.checkout_request_id,
    p_result_description: result.description || 'Safaricom reported that the M-Pesa payment failed.'
  });
  if (error) throw error;
  if (data !== true) {
    counters.needsReview += 1;
    return;
  }
  counters.failed += 1;
}

async function reconcilePayHeroSplit(
  database: ServiceDatabase,
  payment: SplitPayment,
  counters: Counters
) {
  counters.checked += 1;
  if (!payment.payhero_reference || !payment.payhero_external_reference || !payment.checkout_request_id) {
    throw new Error(`PayHero split contribution ${payment.id} is missing provider references.`);
  }
  const transaction = await verifyPayHeroOrderPayment(payment.payhero_reference);
  if (transaction.reference !== payment.payhero_reference
      || (transaction.external_reference && transaction.external_reference !== payment.payhero_external_reference)
      || (transaction.CheckoutRequestID && transaction.CheckoutRequestID !== payment.checkout_request_id)) {
    const { error } = await database.from('split_order_payments')
      .update({ status: 'review', updated_at: new Date().toISOString() })
      .eq('id', payment.id)
      .in('status', ['pending', 'unknown']);
    if (error) throw error;
    counters.needsReview += 1;
    return;
  }

  const state = classifyPayHeroPaymentStatus(transaction.status);
  if (state === 'pending') return;
  if (state === 'failed') {
    const { data, error } = await database.rpc('fail_split_order_payment', {
      p_callback_token_hash: payment.callback_token_hash,
      p_checkout_request_id: payment.checkout_request_id,
      p_result_description: 'PayHero reports that the M-Pesa contribution failed.'
    });
    if (error) throw error;
    if (data !== true) {
      counters.needsReview += 1;
      return;
    }
    counters.failed += 1;
    return;
  }
  if (state !== 'success'
      || !isVerifiedPayHeroPayment({
        success: transaction.success,
        status: transaction.status,
        reference: transaction.reference,
        expectedReference: payment.payhero_reference,
        checkoutRequestId: transaction.CheckoutRequestID,
        expectedCheckoutRequestId: payment.checkout_request_id,
        externalReference: transaction.external_reference,
        expectedExternalReference: payment.payhero_external_reference,
        amount: transaction.amount,
        expectedAmountKsh: Number(payment.amount_ksh),
        currency: transaction.currency
      })) {
    const { error } = await database.from('split_order_payments')
      .update({ status: 'review', updated_at: new Date().toISOString() })
      .eq('id', payment.id)
      .in('status', ['pending', 'unknown']);
    if (error) throw error;
    counters.needsReview += 1;
    return;
  }

  const { data, error } = await database.rpc('settle_split_order_payment', {
    p_callback_token_hash: payment.callback_token_hash,
    p_checkout_request_id: payment.checkout_request_id,
    p_mpesa_receipt: payment.payhero_reference,
    p_verified_phone_e164: payment.payer_phone_e164
  });
  if (error) throw error;
  if (!data || !['paid', 'already_paid'].includes(data.result)) {
    counters.needsReview += 1;
    return;
  }
  if (data.order_paid === true) {
    const { data: session, error: sessionError } = await database.from('split_payment_sessions')
      .select('order_id')
      .eq('id', payment.session_id)
      .maybeSingle();
    if (sessionError) throw sessionError;
    if (!session) throw new Error(`Split payment session ${payment.session_id} is missing.`);
    await notifyCustomer(Number(session.order_id), 'Paid');
    try {
      await alertAllocatedMerchants(database, Number(session.order_id));
    } catch (alertError) {
      console.error('[PaymentReconciliation] Split payment settled, but merchant alerts failed:', alertError);
    }
  }
  counters.settled += 1;
}

async function processBatch<T>(
  rows: T[],
  counters: Counters,
  reconcile: (row: T, counters: Counters) => Promise<void>
) {
  const concurrency = 4;
  for (let index = 0; index < rows.length; index += concurrency) {
    await Promise.all(rows.slice(index, index + concurrency).map(async row => {
      try {
        await reconcile(row, counters);
      } catch (error) {
        counters.errors += 1;
        console.error('[PaymentReconciliation] Payment check failed:', error);
      }
    }));
  }
}

export async function GET(request: Request) {
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: 'Payment reconciliation authentication failed.' }, { status: 401 });
  }
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !serviceKey) {
    return NextResponse.json({ error: 'Payment reconciliation database access is not configured.' }, { status: 503 });
  }

  const database = createClient(url, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false }
  });
  const cutoff = new Date(Date.now() - RECONCILIATION_AGE_MS).toISOString();
  const [payHeroOrdersResult, darajaOrdersResult, splitPaymentsResult] = await Promise.all([
    database.from('payhero_order_payment_attempts')
      .select('order_id,external_reference,payhero_reference,checkout_request_id,amount_kobo,status')
      .in('status', ['queued', 'unknown'])
      .lte('updated_at', cutoff)
      .order('updated_at', { ascending: true })
      .limit(MAX_ATTEMPTS_PER_PROVIDER),
    database.from('daraja_order_payment_attempts')
      .select('id,order_id,external_reference,checkout_request_id,status')
      .in('status', ['queued', 'unknown'])
      .lte('updated_at', cutoff)
      .order('updated_at', { ascending: true })
      .limit(MAX_ATTEMPTS_PER_PROVIDER),
    database.from('split_order_payments')
      .select('id,session_id,amount_ksh,payer_phone_e164,callback_token_hash,payhero_external_reference,payhero_reference,checkout_request_id,status')
      .in('status', ['pending', 'unknown'])
      .lte('updated_at', cutoff)
      .order('updated_at', { ascending: true })
      .limit(MAX_ATTEMPTS_PER_PROVIDER * 2)
  ]);
  const queryError = payHeroOrdersResult.error || darajaOrdersResult.error || splitPaymentsResult.error;
  if (queryError) {
    console.error('[PaymentReconciliation] Could not load pending payment attempts:', queryError);
    return NextResponse.json({ error: 'Payment reconciliation could not load pending attempts.' }, { status: 503 });
  }

  const counters = {
    payHeroOrders: newCounters(),
    darajaOrders: newCounters(),
    payHeroSplit: newCounters(),
    darajaSplit: newCounters()
  };
  await Promise.all([
    processBatch(payHeroOrdersResult.data || [], counters.payHeroOrders,
      (row, counts) => reconcilePayHeroOrder(database, row, counts)),
    processBatch(darajaOrdersResult.data || [], counters.darajaOrders,
      (row, counts) => reconcileDarajaOrder(database, row, counts)),
    processBatch((splitPaymentsResult.data || []).filter(payment => payment.payhero_external_reference),
      counters.payHeroSplit, (row, counts) => reconcilePayHeroSplit(database, row, counts)),
    processBatch((splitPaymentsResult.data || []).filter(payment => !payment.payhero_external_reference),
      counters.darajaSplit, (row, counts) => reconcileDarajaSplit(database, row, counts))
  ]);

  const errors = Object.values(counters).reduce((total, entry) => total + entry.errors, 0);
  return NextResponse.json({
    ok: errors === 0,
    cutoff,
    providers: counters
  }, { status: errors === 0 ? 200 : 503 });
}
