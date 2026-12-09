import { createHash } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { alertAllocatedMerchants } from '@/lib/merchantOrderAlerts.server';
import { getPublicBaseUrl } from '@/lib/utils';
import { normalizeTicketPhoneNumber } from '@/lib/ticketing/phone';
import { verifyDarajaStkPayment } from '@/lib/darajaPayments.server';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

type CallbackPayload = {
  Body?: {
    stkCallback?: {
      CheckoutRequestID?: string;
      ResultCode?: number;
      ResultDesc?: string;
      CallbackMetadata?: {
        Item?: Array<{ Name?: string; Value?: string | number }>;
      };
    };
  };
};

function acknowledge(message: string) {
  return NextResponse.json({ ResultCode: 0, ResultDesc: message });
}

function asE164(value: unknown) {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const phone = normalizeTicketPhoneNumber(String(value));
  return phone;
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ token: string }> }
) {
  const { token } = await params;
  if (!/^[a-f0-9]{64}$/i.test(token)) return acknowledge('Callback accepted.');
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !serviceKey) return NextResponse.json({ error: 'Payment callback processing is not configured.' }, { status: 503 });

  let payload: CallbackPayload;
  try {
    const rawBody = await request.text();
    if (new TextEncoder().encode(rawBody).byteLength > 32_768) {
      return NextResponse.json({ error: 'M-Pesa callback is too large.' }, { status: 413 });
    }
    payload = JSON.parse(rawBody) as CallbackPayload;
  } catch {
    return NextResponse.json({ error: 'Invalid M-Pesa callback.' }, { status: 400 });
  }
  const callback = payload.Body?.stkCallback;
  if (!callback?.CheckoutRequestID || typeof callback.ResultCode !== 'number') {
    return NextResponse.json({ error: 'M-Pesa callback details are incomplete.' }, { status: 400 });
  }

  const database = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
  const callbackTokenHash = createHash('sha256').update(token).digest('hex');
  const { data: payment, error: paymentError } = await database.from('split_order_payments')
    .select('id,session_id,amount_ksh,payer_phone_e164,status,checkout_request_id')
    .eq('callback_token_hash', callbackTokenHash)
    .maybeSingle();
  if (paymentError) {
    console.error('[SplitPaymentCallback] Could not load the payment contribution:', paymentError);
    return NextResponse.json({ error: 'Payment callback could not be processed.' }, { status: 503 });
  }
  if (!payment) return acknowledge('No matching split payment.');
  if (payment.status === 'paid') return acknowledge('Split payment already recorded.');
  if (!['initializing', 'pending', 'unknown'].includes(payment.status)
      || (payment.checkout_request_id && payment.checkout_request_id !== callback.CheckoutRequestID)) {
    return acknowledge('Callback does not match an active split payment.');
  }

  if (callback.ResultCode !== 0) {
    const { error } = await database.rpc('fail_split_order_payment', {
      p_callback_token_hash: callbackTokenHash,
      p_checkout_request_id: callback.CheckoutRequestID,
      p_result_description: callback.ResultDesc || 'M-Pesa payment was not completed.'
    });
    if (error) {
      console.error('[SplitPaymentCallback] Could not record failed contribution:', error);
      return NextResponse.json({ error: 'Split payment status could not be saved.' }, { status: 503 });
    }
    return acknowledge('Split payment failure recorded.');
  }

  const metadata = new Map((callback.CallbackMetadata?.Item || [])
    .filter((item): item is { Name: string; Value: string | number } =>
      typeof item.Name === 'string' && (typeof item.Value === 'string' || typeof item.Value === 'number'))
    .map(item => [item.Name, item.Value]));
  const amount = Number(metadata.get('Amount'));
  const receipt = metadata.get('MpesaReceiptNumber');
  const phone = asE164(metadata.get('PhoneNumber'));
  if (amount !== Number(payment.amount_ksh)
      || typeof receipt !== 'string' || !/^[A-Z0-9]{6,20}$/i.test(receipt)
      || !phone || phone !== payment.payer_phone_e164) {
    console.error('[SplitPaymentCallback] Callback metadata does not match the saved contribution.', payment.id);
    const { error } = await database.from('split_order_payments')
      .update({ status: 'review', updated_at: new Date().toISOString() })
      .eq('id', payment.id)
      .neq('status', 'paid');
    if (error) console.error('[SplitPaymentCallback] Could not flag contribution for review:', error);
    return acknowledge('Payment details require reconciliation.');
  }

  try {
    const verification = await verifyDarajaStkPayment(database, callback.CheckoutRequestID);
    if (!verification.paid) {
      console.warn('[SplitPaymentCallback] Safaricom query did not confirm payment:', verification.description);
      return NextResponse.json({ error: 'Safaricom has not confirmed this payment yet.' }, { status: 503 });
    }
    const { data: settlement, error: settlementError } = await database.rpc('settle_split_order_payment', {
      p_callback_token_hash: callbackTokenHash,
      p_checkout_request_id: callback.CheckoutRequestID,
      p_mpesa_receipt: receipt,
      p_verified_phone_e164: phone
    });
    if (settlementError) throw settlementError;
    if (!settlement || !['paid', 'already_paid'].includes(String(settlement.result))) {
      console.error('[SplitPaymentCallback] Verified contribution did not settle:', settlement);
      return acknowledge('Verified contribution requires reconciliation.');
    }
    if (settlement.order_paid === true) {
      const { data: savedPayment, error: savedPaymentError } = await database.from('split_order_payments')
        .select('session_id')
        .eq('id', payment.id)
        .single();
      if (savedPaymentError) throw savedPaymentError;
      const { data: session, error: sessionError } = await database.from('split_payment_sessions')
        .select('order_id')
        .eq('id', savedPayment.session_id)
        .single();
      if (sessionError) throw sessionError;
      const notificationSecret = process.env.INTERNAL_API_SECRET?.trim() || process.env.ADMIN_PASSWORD?.trim();
      if (notificationSecret) {
        try {
          const notificationResponse = await fetch(new URL('/api/admin/notify-customer', getPublicBaseUrl()), {
            method: 'POST',
            headers: { Authorization: `Bearer ${notificationSecret}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ orderId: session.order_id, status: 'Paid' }),
            cache: 'no-store'
          });
          if (!notificationResponse.ok) console.error('[SplitPaymentCallback] Order is paid, but customer notification failed:', notificationResponse.status);
        } catch (notificationError) {
          console.error('[SplitPaymentCallback] Order is paid, but customer notification could not be sent:', notificationError);
        }
      }
      try {
        await alertAllocatedMerchants(database, Number(session.order_id));
      } catch (alertError) {
        console.error('[SplitPaymentCallback] Order is paid, but merchant notification failed:', alertError);
      }
    }
    return acknowledge('M-Pesa split contribution verified.');
  } catch (error) {
    console.error('[SplitPaymentCallback] Could not verify and settle M-Pesa contribution:', error);
    return NextResponse.json({ error: 'M-Pesa split payment confirmation failed.' }, { status: 503 });
  }
}
