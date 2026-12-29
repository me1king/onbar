import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { getPublicBaseUrl } from '@/lib/utils';
import { normalizeTicketPhoneNumber } from '@/lib/ticketing/phone';
import { getDarajaCredentials, initializeDarajaStkPush } from '@/lib/darajaPayments.server';
import { assertPayHeroOrderPaymentConfiguration, initializePayHeroOrderPayment } from '@/lib/payheroOrders.server';
import { isSameOriginRequest } from '@/lib/adminAccess.server';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

type PaymentRecord = {
  id: string;
  amount_ksh: number;
  payer_name: string;
  status: string;
  created_at: string;
  mpesa_receipt: string | null;
  provider_reference: string | null;
};

function getDatabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  return url && serviceKey
    ? createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } })
    : null;
}

function validToken(value: string | null | undefined): value is string {
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
}

function serviceUnavailable(error?: { message?: string }) {
  if (error) console.error('[SplitPayment] Split payment request failed:', error);
  return NextResponse.json({
    error: !error || /split_payment_sessions|split_order_payments|reserve_split_order_payment|schema cache|does not exist/i.test(error.message || '')
      ? 'Split payments are not installed. Apply supabase/SPLIT_ORDER_PAYMENTS_MIGRATION.sql and supabase/PAYHERO_SPLIT_ORDER_PAYMENTS_MIGRATION.sql.'
      : 'Split payment service is unavailable. Try again later.'
  }, { status: 503 });
}

async function loadSummary(token: string) {
  const database = getDatabase();
  if (!database) return { response: serviceUnavailable() };
  const shareTokenHash = createHash('sha256').update(token).digest('hex');
  const { data: session, error: sessionError } = await database.from('split_payment_sessions')
    .select('id,order_id,status,expires_at')
    .eq('share_token_hash', shareTokenHash)
    .maybeSingle();
  if (sessionError) return { response: serviceUnavailable(sessionError) };
  if (!session) return { response: NextResponse.json({ error: 'This split payment link is invalid.' }, { status: 404 }) };

  if (session.status === 'active' && Date.parse(session.expires_at) <= Date.now()) {
    const { data: expiredStatus, error } = await database.rpc('expire_split_payment_session', {
      p_share_token_hash: shareTokenHash
    });
    if (error) return { response: serviceUnavailable(error) };
    session.status = String(expiredStatus);
  }

  const [orderResult, paymentsResult] = await Promise.all([
    database.from('orders')
      .select('id,total_price,status,created_at,payment_method')
      .eq('id', session.order_id)
      .maybeSingle(),
    database.from('split_order_payments')
      .select('id,amount_ksh,payer_name,status,created_at,mpesa_receipt,provider_reference')
      .eq('session_id', session.id)
      .order('created_at', { ascending: true })
      .limit(100)
  ]);
  if (orderResult.error || paymentsResult.error) return { response: serviceUnavailable(orderResult.error || paymentsResult.error!) };
  if (!orderResult.data) return { response: NextResponse.json({ error: 'This order is no longer available.' }, { status: 404 }) };
  const payments = (paymentsResult.data || []) as PaymentRecord[];
  const paidKsh = payments.filter(payment => payment.status === 'paid')
    .reduce((sum, payment) => sum + Number(payment.amount_ksh), 0);
  const reservedKsh = payments.filter(payment => ['initializing', 'pending', 'unknown'].includes(payment.status))
    .reduce((sum, payment) => sum + Number(payment.amount_ksh), 0);
  const totalKsh = Number(orderResult.data.total_price);
  return {
    database,
    session,
    order: orderResult.data,
    payments,
    shareTokenHash,
    summary: {
      analyticsSessionId: session.id,
      orderId: orderResult.data.id,
      orderStatus: orderResult.data.status,
      totalKsh,
      paidKsh,
      reservedKsh,
      remainingKsh: Math.max(totalKsh - paidKsh - reservedKsh, 0),
      expiresAt: session.expires_at,
      sessionStatus: session.status,
      contributors: payments.map(payment => ({
        name: payment.payer_name,
        amountKsh: Number(payment.amount_ksh),
        status: payment.status,
        createdAt: payment.created_at,
        receipt: payment.status === 'paid'
          ? payment.provider_reference || payment.mpesa_receipt
          : null
      })),
      provider: orderResult.data.payment_method
    }
  };
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ token: string }> }
) {
  const { token } = await params;
  if (!validToken(token)) return NextResponse.json({ error: 'A valid split payment link is required.' }, { status: 400 });
  const result = await loadSummary(token);
  if ('response' in result) return result.response;
  return NextResponse.json(result.summary, {
    headers: { 'Cache-Control': 'private, no-store, max-age=0' }
  });
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ token: string }> }
) {
  if (!isSameOriginRequest(request)) return NextResponse.json({ error: 'Same-origin request required.' }, { status: 403 });
  const { token } = await params;
  if (!validToken(token)) return NextResponse.json({ error: 'A valid split payment link is required.' }, { status: 400 });
  const database = getDatabase();
  if (!database) return serviceUnavailable();

  let body: Record<string, unknown>;
  try {
    const parsed: unknown = await request.json();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error();
    body = parsed as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Enter your name, M-Pesa phone number, and payment amount.' }, { status: 400 });
  }
  const amountKsh = Number(body.amountKsh);
  const payerName = typeof body.payerName === 'string' ? body.payerName.trim() : '';
  const normalizedPhone = typeof body.phone === 'string' ? normalizeTicketPhoneNumber(body.phone) : null;
  const idempotencyKey = request.headers.get('idempotency-key')?.trim() || '';
  if (!Number.isSafeInteger(amountKsh) || amountKsh < 1 || amountKsh > 100000000
    || payerName.length < 2 || payerName.length > 100
    || !normalizedPhone
    || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(idempotencyKey)) {
    return NextResponse.json({ error: 'Check the payer name, Kenyan M-Pesa number, whole-KSh amount, and payment key.' }, { status: 400 });
  }
  const shareTokenHash = createHash('sha256').update(token).digest('hex');
  const summaryResult = await loadSummary(token);
  if ('response' in summaryResult) return summaryResult.response;
  const provider = summaryResult.order.payment_method;
  if (provider !== 'Daraja' && provider !== 'PayHero') {
    return NextResponse.json({ error: 'This shared order is not configured for supported M-Pesa payments.' }, { status: 409 });
  }
  if (provider === 'PayHero') {
    const { error: payHeroSchemaError } = await database.from('split_order_payments')
      .select('payhero_reference,payhero_external_reference')
      .limit(0);
    if (payHeroSchemaError) {
      console.error('[SplitPayment] PayHero split-payment migration is missing:', payHeroSchemaError);
      return NextResponse.json({
        error: 'PayHero group payments are not installed. Apply supabase/PAYHERO_SPLIT_ORDER_PAYMENTS_MIGRATION.sql.'
      }, { status: 503 });
    }
    try {
      assertPayHeroOrderPaymentConfiguration();
    } catch (error) {
      console.error('[SplitPayment] PayHero configuration is unavailable:', error);
      return NextResponse.json({ error: 'PayHero split payments are not configured. Contact support.' }, { status: 503 });
    }
  } else {
    try {
      await getDarajaCredentials(database);
    } catch (error) {
      console.error('[SplitPayment] Daraja configuration is unavailable:', error);
      return NextResponse.json({ error: 'Safaricom M-Pesa split payments are not configured. Contact support.' }, { status: 503 });
    }
  }

  const callbackToken = randomBytes(32).toString('hex');
  const callbackTokenHash = createHash('sha256').update(callbackToken).digest('hex');
  const { data: reservation, error: reserveError } = await database.rpc('reserve_split_order_payment', {
    p_share_token_hash: shareTokenHash,
    p_amount_ksh: amountKsh,
    p_payer_name: payerName,
    p_payer_phone_e164: normalizedPhone,
    p_idempotency_key: idempotencyKey,
    p_callback_token_hash: callbackTokenHash
  });
  if (reserveError) {
    if (/more than the remaining balance/i.test(reserveError.message)) {
      return NextResponse.json({ error: reserveError.message }, { status: 409 });
    }
    if (/expired|no longer accepting|invalid/i.test(reserveError.message)) {
      return NextResponse.json({ error: reserveError.message }, { status: 410 });
    }
    return serviceUnavailable(reserveError);
  }
  const paymentId = typeof reservation?.payment_id === 'string' ? reservation.payment_id : '';
  if (!paymentId) return serviceUnavailable({ message: 'Split payment reservation returned no payment ID.' });
  if (reservation.replayed) {
    return NextResponse.json({
      paymentStatus: reservation.status,
      amountKsh: reservation.amount_ksh,
      promptStarted: false,
      replayed: true,
      message: reservation.status === 'paid'
        ? 'This contribution is already confirmed.'
        : 'This request was already processed. Check payment status before trying again.'
    }, { headers: { 'Cache-Control': 'no-store' } });
  }

  if (provider === 'PayHero') {
    const externalReference = `OB-${randomUUID()}`;
    const { data: savedExternalReference, error: externalReferenceError } = await database.from('split_order_payments')
      .update({ payhero_external_reference: externalReference, updated_at: new Date().toISOString() })
      .eq('id', paymentId)
      .eq('status', 'initializing')
      .select('id')
      .maybeSingle();
    if (externalReferenceError || !savedExternalReference) {
      console.error('[SplitPayment] Could not reserve a PayHero external reference:', externalReferenceError);
      return serviceUnavailable(externalReferenceError || { message: 'PayHero split reservation was no longer initializing.' });
    }

    try {
      const callbackUrl = new URL('/api/payhero/split-orders/webhook', getPublicBaseUrl());
      callbackUrl.searchParams.set('key', callbackToken);
      if (callbackUrl.protocol !== 'https:' && process.env.NODE_ENV === 'production') {
        throw new Error('PayHero split callbacks require a public HTTPS application URL.');
      }
      const payment = await initializePayHeroOrderPayment({
        amountMinor: amountKsh * 100,
        phone: normalizedPhone,
        customerName: payerName,
        externalReference,
        callbackUrl: callbackUrl.toString()
      });
      const { data: updated, error } = await database.from('split_order_payments')
        .update({
          payhero_reference: payment.reference,
          checkout_request_id: payment.checkoutRequestId,
          status: 'pending',
          updated_at: new Date().toISOString()
        })
        .eq('id', paymentId)
        .eq('status', 'initializing')
        .select('id')
        .maybeSingle();
      if (error || !updated) {
        console.error('[SplitPayment] PayHero prompt started but references could not be saved:', error);
        return NextResponse.json({
          paymentStatus: 'unknown',
          amountKsh,
          promptStarted: true,
          message: 'PayHero may have sent a prompt. Do not retry this contribution; refresh this page or contact support.'
        }, { status: 202, headers: { 'Cache-Control': 'no-store' } });
      }
      return NextResponse.json({
        paymentStatus: 'pending',
        amountKsh,
        promptStarted: true,
        message: 'PayHero M-Pesa prompt sent. Approve it on your phone, then wait for confirmation.'
      }, { status: 202, headers: { 'Cache-Control': 'no-store' } });
    } catch (error) {
      console.error('[SplitPayment] PayHero could not confirm whether the prompt started:', error);
      const { error: saveError } = await database.from('split_order_payments')
        .update({ status: 'unknown', updated_at: new Date().toISOString() })
        .eq('id', paymentId)
        .eq('status', 'initializing');
      if (saveError) console.error('[SplitPayment] Could not mark ambiguous PayHero initialization:', saveError);
      return NextResponse.json({
        paymentStatus: 'unknown',
        amountKsh,
        promptStarted: false,
        message: 'We could not confirm whether PayHero sent the prompt. Do not retry this contribution; wait for confirmation or contact support.'
      }, { status: 202, headers: { 'Cache-Control': 'no-store' } });
    }
  }

  try {
    const callbackUrl = new URL(`/api/mpesa/split/webhook/${callbackToken}`, getPublicBaseUrl());
    if (callbackUrl.protocol !== 'https:' && process.env.NODE_ENV === 'production') {
      throw new Error('M-Pesa split callbacks require a public HTTPS application URL.');
    }
    const payment = await initializeDarajaStkPush({
      database,
      amountKsh,
      phone: normalizedPhone,
      orderId: Number(reservation.order_id),
      callbackUrl: callbackUrl.toString()
    });
    const { data: updated, error } = await database.from('split_order_payments')
      .update({
        checkout_request_id: payment.checkoutRequestId,
        status: 'pending',
        updated_at: new Date().toISOString()
      })
      .eq('id', paymentId)
      .eq('status', 'initializing')
      .select('id')
      .maybeSingle();
    if (error || !updated) {
      console.error('[SplitPayment] Prompt started but its checkout reference could not be saved:', error);
      return NextResponse.json({
        paymentStatus: 'unknown',
        amountKsh,
        promptStarted: true,
        message: 'M-Pesa may have sent a prompt. Do not retry this contribution; refresh this page or contact support.'
      }, { status: 202, headers: { 'Cache-Control': 'no-store' } });
    }
    return NextResponse.json({
      paymentStatus: 'pending',
      amountKsh,
      promptStarted: true,
      message: 'Safaricom M-Pesa prompt sent. Approve it on your phone, then wait for confirmation.'
    }, { status: 202, headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('[SplitPayment] Safaricom could not confirm whether the prompt started:', error);
    const { error: saveError } = await database.from('split_order_payments')
      .update({ status: 'unknown', updated_at: new Date().toISOString() })
      .eq('id', paymentId)
      .eq('status', 'initializing');
    if (saveError) console.error('[SplitPayment] Could not mark ambiguous payment initialization:', saveError);
    return NextResponse.json({
      paymentStatus: 'unknown',
      amountKsh,
      promptStarted: false,
      message: 'We could not confirm whether M-Pesa sent the prompt. Do not retry this contribution; wait for confirmation or contact support.'
    }, { status: 202, headers: { 'Cache-Control': 'no-store' } });
  }
}
