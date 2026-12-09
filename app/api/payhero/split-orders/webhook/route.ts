import { createHash, timingSafeEqual } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { alertAllocatedMerchants } from '@/lib/merchantOrderAlerts.server';
import { getPublicBaseUrl } from '@/lib/utils';
import { verifyPayHeroOrderPayment } from '@/lib/payheroOrders.server';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

function isCallbackSecretValid(suppliedSecret: string, storedHash: string) {
  if (!/^[0-9a-f]{64}$/.test(suppliedSecret) || !/^[0-9a-f]{64}$/.test(storedHash)) return false;
  const suppliedHash = createHash('sha256').update(suppliedSecret).digest('hex');
  return timingSafeEqual(Buffer.from(suppliedHash, 'hex'), Buffer.from(storedHash, 'hex'));
}

function acknowledge(message: string) {
  return NextResponse.json({ received: true, message });
}

async function notifyCustomer(orderId: number) {
  const secret = process.env.INTERNAL_API_SECRET?.trim() || process.env.ADMIN_PASSWORD?.trim();
  if (!secret) {
    console.error('[PayHeroSplitWebhook] Order is paid, but customer notification is not configured.');
    return;
  }
  try {
    const response = await fetch(new URL('/api/admin/notify-customer', getPublicBaseUrl()), {
      method: 'POST',
      headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderId, status: 'Paid' }),
      cache: 'no-store'
    });
    if (!response.ok) console.error('[PayHeroSplitWebhook] Order is paid, but customer notification failed:', response.status);
  } catch (error) {
    console.error('[PayHeroSplitWebhook] Order is paid, but customer notification could not be sent:', error);
  }
}

export async function POST(request: Request) {
  const callbackSecret = new URL(request.url).searchParams.get('key') || '';
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !serviceKey) {
    return NextResponse.json({ error: 'Server-side PayHero split processing is not configured.' }, { status: 503 });
  }

  let callback: unknown;
  try {
    const body = await request.text();
    if (new TextEncoder().encode(body).byteLength > 32_768) {
      return NextResponse.json({ error: 'PayHero callback is too large.' }, { status: 413 });
    }
    callback = JSON.parse(body) as unknown;
  } catch {
    return NextResponse.json({ error: 'A valid PayHero callback is required.' }, { status: 400 });
  }
  if (!callback || typeof callback !== 'object' || !('response' in callback)) {
    return NextResponse.json({ error: 'PayHero callback details are missing.' }, { status: 400 });
  }

  const callbackRecord = callback as { status?: unknown; response?: unknown };
  if (!callbackRecord.response || typeof callbackRecord.response !== 'object') {
    return NextResponse.json({ error: 'PayHero callback details are invalid.' }, { status: 400 });
  }
  const details = callbackRecord.response as {
    Amount?: unknown;
    CheckoutRequestID?: unknown;
    ExternalReference?: unknown;
    ResultCode?: unknown;
    Status?: unknown;
  };
  const externalReference = typeof details.ExternalReference === 'string' ? details.ExternalReference : '';
  const checkoutRequestId = typeof details.CheckoutRequestID === 'string' ? details.CheckoutRequestID : '';
  if (!/^OB-[0-9a-f-]{36}$/i.test(externalReference) || !checkoutRequestId) {
    return NextResponse.json({ error: 'PayHero callback references are invalid.' }, { status: 400 });
  }

  const database = createClient(url, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false }
  });
  try {
    const callbackTokenHash = createHash('sha256').update(callbackSecret).digest('hex');
    const { data: payment, error: paymentError } = await database.from('split_order_payments')
      .select('id,session_id,amount_ksh,payer_phone_e164,payhero_external_reference,payhero_reference,checkout_request_id,callback_token_hash,status')
      .eq('payhero_external_reference', externalReference)
      .maybeSingle();
    if (paymentError) throw paymentError;
    if (!payment) return acknowledge('No matching split payment.');
    if (!isCallbackSecretValid(callbackSecret, payment.callback_token_hash)) {
      return NextResponse.json({ error: 'PayHero callback authentication failed.' }, { status: 401 });
    }
    if (payment.payhero_external_reference !== externalReference) {
      return NextResponse.json({ error: 'PayHero external reference does not match this contribution.' }, { status: 409 });
    }
    if (payment.status === 'paid') {
      if (payment.checkout_request_id !== checkoutRequestId) {
        return NextResponse.json({ error: 'PayHero callback does not match the recorded contribution.' }, { status: 409 });
      }
      return acknowledge('PayHero split contribution was already confirmed.');
    }
    if (!['initializing', 'pending', 'unknown'].includes(payment.status)) {
      return NextResponse.json({ error: 'PayHero callback does not match an active split payment.' }, { status: 409 });
    }
    if (!payment.payhero_reference || !payment.checkout_request_id) {
      console.error('[PayHeroSplitWebhook] Callback arrived before PayHero references were saved:', externalReference);
      return NextResponse.json({ error: 'PayHero contribution details are not ready for verification.' }, { status: 503 });
    }
    if (payment.checkout_request_id !== checkoutRequestId) {
      return NextResponse.json({ error: 'PayHero callback does not match the saved payment request.' }, { status: 409 });
    }

    const { data: session, error: sessionError } = await database.from('split_payment_sessions')
      .select('order_id')
      .eq('id', payment.session_id)
      .maybeSingle();
    if (sessionError) throw sessionError;
    if (!session) throw new Error('The shared payment session could not be found.');
    const { data: order, error: orderError } = await database.from('orders')
      .select('id,total_price,payment_method,checkout_request_id,status')
      .eq('id', session.order_id)
      .maybeSingle();
    if (orderError) throw orderError;
    if (!order || order.payment_method !== 'PayHero' || !String(order.checkout_request_id || '').startsWith('SPLIT-')) {
      throw new Error('The PayHero callback does not match a PayHero split order.');
    }

    const transaction = await verifyPayHeroOrderPayment(payment.payhero_reference);
    if (transaction.reference !== payment.payhero_reference
        || (transaction.CheckoutRequestID && transaction.CheckoutRequestID !== payment.checkout_request_id)
        || (transaction.external_reference && transaction.external_reference !== externalReference)) {
      throw new Error('PayHero transaction verification returned a different contribution reference.');
    }

    const transactionStatus = transaction.status?.toUpperCase() || '';
    if (transactionStatus === 'QUEUED' || transactionStatus === 'PENDING') {
      return NextResponse.json({ received: true, message: 'PayHero is still processing the M-Pesa contribution.' }, { status: 202 });
    }
    if (transactionStatus === 'FAILED') {
      const { data: failed, error: failError } = await database.rpc('fail_split_order_payment', {
        p_callback_token_hash: callbackTokenHash,
        p_checkout_request_id: checkoutRequestId,
        p_result_description: typeof details.Status === 'string'
          ? `PayHero reported ${details.Status}.`
          : 'PayHero payment was not completed.'
      });
      if (failError) throw failError;
      if (failed !== true) throw new Error('PayHero failure could not be applied to this contribution.');
      return acknowledge('PayHero split payment failure recorded.');
    }

    const callbackAmountKsh = Number(details.Amount);
    const expectedAmountKsh = Number(payment.amount_ksh);
    const callbackConfirmsSuccess = callbackRecord.status === true
      && details.ResultCode === 0
      && typeof details.Status === 'string'
      && details.Status.toLowerCase() === 'success'
      && Number.isSafeInteger(callbackAmountKsh)
      && callbackAmountKsh === expectedAmountKsh;
    const transactionAmount = transaction.amount === undefined ? null : Number(transaction.amount);
    const transactionMatches = transaction.success === true
      && transactionStatus === 'SUCCESS'
      && Number.isSafeInteger(expectedAmountKsh)
      && expectedAmountKsh > 0
      && (transactionAmount === null || transactionAmount === callbackAmountKsh)
      && (!transaction.currency || transaction.currency.toUpperCase() === 'KES');
    if (!callbackConfirmsSuccess || !transactionMatches) {
      const { error: reviewError } = await database.from('split_order_payments')
        .update({ status: 'review', updated_at: new Date().toISOString() })
        .eq('id', payment.id)
        .neq('status', 'paid');
      if (reviewError) throw reviewError;
      console.error('[PayHeroSplitWebhook] Contribution details require manual reconciliation:', payment.id);
      return acknowledge('PayHero contribution details require manual reconciliation.');
    }

    const { data: settlement, error: settlementError } = await database.rpc('settle_split_order_payment', {
      p_callback_token_hash: callbackTokenHash,
      p_checkout_request_id: checkoutRequestId,
      p_mpesa_receipt: payment.payhero_reference,
      p_verified_phone_e164: payment.payer_phone_e164
    });
    if (settlementError) throw settlementError;
    if (!settlement || !['paid', 'already_paid'].includes(String(settlement.result))) {
      console.error('[PayHeroSplitWebhook] Verified contribution did not settle:', settlement);
      return acknowledge('Verified PayHero contribution requires reconciliation.');
    }

    if (settlement.order_paid === true) {
      await notifyCustomer(Number(order.id));
      try {
        await alertAllocatedMerchants(database, Number(order.id));
      } catch (alertError) {
        console.error('[PayHeroSplitWebhook] Order is paid, but merchant notification failed:', alertError);
      }
    }
    return acknowledge('PayHero M-Pesa split contribution verified.');
  } catch (error) {
    console.error('[PayHeroSplitWebhook] Could not verify and settle PayHero contribution:', error);
    return NextResponse.json({ error: 'PayHero split payment confirmation failed.' }, { status: 503 });
  }
}
