import { createHash, timingSafeEqual } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { classifyPayHeroPaymentStatus, isVerifiedMerchantSubscriptionPayment } from '@/lib/paymentReconciliation.mjs';
import { verifyPayHeroOrderPayment } from '@/lib/payheroOrders.server';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

function isCallbackSecretValid(suppliedSecret: string, storedHash: string) {
  if (!/^[0-9a-f]{64}$/.test(suppliedSecret) || !/^[0-9a-f]{64}$/.test(storedHash)) return false;
  const suppliedHash = createHash('sha256').update(suppliedSecret).digest('hex');
  return timingSafeEqual(Buffer.from(suppliedHash, 'hex'), Buffer.from(storedHash, 'hex'));
}

function markForReview(database: ReturnType<typeof createClient>, externalReference: string) {
  return database.from('merchant_subscription_payment_attempts')
    .update({ status: 'review', updated_at: new Date().toISOString() })
    .eq('external_reference', externalReference)
    .neq('status', 'paid');
}

export async function POST(request: Request) {
  const callbackSecret = new URL(request.url).searchParams.get('key') || '';
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !serviceKey) {
    return NextResponse.json({ error: 'Merchant payment processing is not configured.' }, { status: 503 });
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
  if (!/^OBP-[0-9a-f-]{36}$/i.test(externalReference) || !checkoutRequestId) {
    return NextResponse.json({ error: 'PayHero callback references are invalid.' }, { status: 400 });
  }

  const database = createClient(url, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false }
  });
  try {
    const { data: attempt, error: attemptError } = await database
      .from('merchant_subscription_payment_attempts')
      .select('invoice_id,external_reference,payhero_reference,checkout_request_id,callback_secret_hash,amount_kes,status')
      .eq('external_reference', externalReference)
      .maybeSingle();
    if (attemptError) throw attemptError;
    if (!attempt) return NextResponse.json({ received: true, message: 'No matching merchant invoice payment.' });
    if (!isCallbackSecretValid(callbackSecret, attempt.callback_secret_hash)) {
      return NextResponse.json({ error: 'PayHero callback authentication failed.' }, { status: 401 });
    }
    if (attempt.status === 'paid') {
      return NextResponse.json({ received: true, message: 'Merchant invoice payment was already confirmed.' });
    }
    if (!attempt.payhero_reference || !attempt.checkout_request_id) {
      console.error('[MerchantSubscriptionWebhook] Callback arrived before PayHero references were saved:', externalReference);
      return NextResponse.json({ error: 'PayHero payment details are not ready for verification.' }, { status: 503 });
    }
    if (checkoutRequestId !== attempt.checkout_request_id) {
      return NextResponse.json({ error: 'PayHero callback does not match the saved payment request.' }, { status: 409 });
    }

    const { data: invoice, error: invoiceError } = await database.from('merchant_pilot_invoices')
      .select('id,invoice_number,amount_kes,status,payment_reference,payment_method')
      .eq('id', attempt.invoice_id)
      .maybeSingle();
    if (invoiceError) throw invoiceError;
    if (!invoice) throw new Error('The PayHero payment does not match a merchant invoice.');

    if (invoice.status === 'paid') {
      if (invoice.payment_reference === attempt.payhero_reference && invoice.payment_method === 'mpesa') {
        const { error } = await database.from('merchant_subscription_payment_attempts')
          .update({ status: 'paid', updated_at: new Date().toISOString() })
          .eq('external_reference', externalReference)
          .neq('status', 'paid');
        if (error) throw error;
        return NextResponse.json({ received: true, message: 'Merchant invoice payment was already confirmed.' });
      }
      const { error } = await markForReview(database, externalReference);
      if (error) throw error;
      return NextResponse.json({ received: true, message: 'Invoice payment requires manual reconciliation.' });
    }
    if (invoice.status !== 'pending') {
      const { error } = await markForReview(database, externalReference);
      if (error) throw error;
      return NextResponse.json({ received: true, message: 'Invoice is not payable; payment requires manual reconciliation.' });
    }

    const transaction = await verifyPayHeroOrderPayment(attempt.payhero_reference);
    if (transaction.reference !== attempt.payhero_reference
        || (transaction.CheckoutRequestID && transaction.CheckoutRequestID !== attempt.checkout_request_id)
        || (transaction.external_reference && transaction.external_reference !== attempt.external_reference)) {
      const { error } = await markForReview(database, externalReference);
      if (error) throw error;
      return NextResponse.json({ received: true, message: 'Payment references require manual reconciliation.' });
    }
    const state = classifyPayHeroPaymentStatus(transaction.status);
    if (state === 'pending') {
      return NextResponse.json({ received: true, message: 'PayHero is still processing the M-Pesa payment.' }, { status: 202 });
    }
    if (state === 'failed') {
      const { error } = await database.from('merchant_subscription_payment_attempts')
        .update({ status: 'failed', updated_at: new Date().toISOString() })
        .eq('external_reference', externalReference)
        .neq('status', 'paid');
      if (error) throw error;
      return NextResponse.json({ received: true, message: 'Failed M-Pesa payment recorded.' });
    }

    const expectedAmountKsh = Number(invoice.amount_kes);
    const verified = isVerifiedMerchantSubscriptionPayment({
      callbackStatus: callbackRecord.status,
      resultCode: details.ResultCode,
      paymentStatus: details.Status,
      callbackAmountKsh: details.Amount,
      expectedAmountKsh,
      transaction: {
        success: transaction.success,
        status: transaction.status,
        reference: transaction.reference,
        expectedReference: attempt.payhero_reference,
        checkoutRequestId: transaction.CheckoutRequestID,
        expectedCheckoutRequestId: attempt.checkout_request_id,
        externalReference: transaction.external_reference,
        expectedExternalReference: attempt.external_reference,
        amount: transaction.amount,
        currency: transaction.currency
      }
    });
    if (!verified || expectedAmountKsh !== Number(attempt.amount_kes)) {
      const { error } = await markForReview(database, externalReference);
      if (error) throw error;
      console.error('[MerchantSubscriptionWebhook] Payment details require reconciliation:', externalReference);
      return NextResponse.json({ received: true, message: 'Payment details require manual reconciliation.' });
    }

    const { error: invoiceUpdateError } = await database.rpc('manage_merchant_pilot_invoice', {
      p_invoice_id: invoice.id,
      p_action: 'mark_paid',
      p_reference: attempt.payhero_reference,
      p_method: 'mpesa',
      p_note: 'Verified PayHero M-Pesa payment',
      p_actor: 'payhero_webhook'
    });
    if (invoiceUpdateError) throw invoiceUpdateError;

    const { error: attemptUpdateError } = await database.from('merchant_subscription_payment_attempts')
      .update({ status: 'paid', updated_at: new Date().toISOString() })
      .eq('external_reference', externalReference)
      .neq('status', 'paid');
    if (attemptUpdateError) throw attemptUpdateError;
    return NextResponse.json({ received: true, message: 'Merchant invoice payment verified.' });
  } catch (error) {
    console.error('[MerchantSubscriptionWebhook] Could not verify and record invoice payment:', error);
    return NextResponse.json({ error: 'Merchant invoice payment confirmation failed.' }, { status: 503 });
  }
}
