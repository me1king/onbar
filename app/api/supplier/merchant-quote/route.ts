import { createHash } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { isSameOriginRequest } from '@/lib/adminAccess.server';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

type QuoteAccess = {
  id: string;
  request_id: string;
  supplier_name: string;
  status: string;
  access_expires_at: string;
  quote_items: unknown;
  quoted_total_ksh: number | null;
  expected_delivery_on: string | null;
  supplier_note: string | null;
  invoice_reference: string | null;
  invoice_total_ksh: number | null;
};

function getDatabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  return url && serviceKey
    ? createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } })
    : null;
}

function validToken(value: string | null): value is string {
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
}

function unavailable(error?: { message?: string }) {
  if (error) console.error('[SupplierQuote] Supplier quote request failed:', error);
  return NextResponse.json({ error: 'Supplier quote service is unavailable. Try again later.' }, { status: 503 });
}

async function findQuote(token: string) {
  const database = getDatabase();
  if (!database) return { response: unavailable() };
  const tokenHash = createHash('sha256').update(token).digest('hex');
  const { data: quote, error } = await database.from('merchant_supplier_quotes')
    .select('id,request_id,supplier_name,status,access_expires_at,quote_items,quoted_total_ksh,expected_delivery_on,supplier_note,invoice_reference,invoice_total_ksh')
    .eq('access_token_hash', tokenHash)
    .maybeSingle();
  if (error) return { response: unavailable(error) };
  if (!quote) return { response: NextResponse.json({ error: 'This supplier invitation is invalid.' }, { status: 404 }) };
  const expired = Date.parse(quote.access_expires_at) <= Date.now();
  if (expired && ['invited', 'quoted'].includes(quote.status)) {
    return { response: NextResponse.json({ error: 'This supplier invitation has expired.' }, { status: 410 }) };
  }
  const { data: request, error: requestError } = await database.from('merchant_procurement_requests')
    .select('title,requested_items,status')
    .eq('id', quote.request_id)
    .maybeSingle();
  if (requestError) return { response: unavailable(requestError) };
  if (!request) return { response: NextResponse.json({ error: 'This procurement request is no longer available.' }, { status: 404 }) };
  return { database, quote: quote as QuoteAccess, request };
}

export async function GET(request: Request) {
  const token = new URL(request.url).searchParams.get('token');
  if (!validToken(token)) return NextResponse.json({ error: 'A valid supplier invitation is required.' }, { status: 400 });
  const result = await findQuote(token);
  if ('response' in result) return result.response;
  return NextResponse.json({
    supplierName: result.quote.supplier_name,
    status: result.quote.status,
    procurementStatus: result.request.status,
    title: result.request.title,
    items: result.request.requested_items,
    quoteItems: result.quote.quote_items,
    quotedTotalKsh: result.quote.quoted_total_ksh,
    expectedDeliveryOn: result.quote.expected_delivery_on,
    supplierNote: result.quote.supplier_note,
    invoiceReference: result.quote.invoice_reference,
    invoiceTotalKsh: result.quote.invoice_total_ksh
  }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(request: Request) {
  if (!isSameOriginRequest(request)) return NextResponse.json({ error: 'Same-origin request required.' }, { status: 403 });
  let body: Record<string, unknown>;
  try {
    const parsed: unknown = await request.json();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error();
    body = parsed as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Send a valid supplier response.' }, { status: 400 });
  }
  const token = typeof body.token === 'string' ? body.token : null;
  if (!validToken(token)) return NextResponse.json({ error: 'A valid supplier invitation is required.' }, { status: 400 });
  const result = await findQuote(token);
  if ('response' in result) return result.response;

  if (body.action === 'submit-quote') {
    if (result.quote.status !== 'invited' || result.request.status !== 'open') {
      return NextResponse.json({ error: 'This request is not accepting quotes.' }, { status: 409 });
    }
    if (!Array.isArray(body.unitPrices) || !Array.isArray(result.request.requested_items)
      || body.unitPrices.length !== result.request.requested_items.length) {
      return NextResponse.json({ error: 'Enter one valid unit price for every requested product.' }, { status: 400 });
    }
    const quoteItems: Array<{ name: string; quantity: number; unit: string; unit_price_ksh: number; line_total_ksh: number }> = [];
    let totalMinor = 0;
    for (let index = 0; index < result.request.requested_items.length; index += 1) {
      const requested = result.request.requested_items[index] as Record<string, unknown>;
      const price = Number(body.unitPrices[index]);
      const unitPriceMinor = Math.round(price * 100);
      if (!Number.isFinite(price) || price < 0 || price > 100000000 || !Number.isSafeInteger(unitPriceMinor)) {
        return NextResponse.json({ error: 'All unit prices must be valid amounts in KES.' }, { status: 400 });
      }
      const quantity = Number(requested.quantity);
      const lineTotalMinor = unitPriceMinor * quantity;
      if (!Number.isSafeInteger(lineTotalMinor) || lineTotalMinor > 100000000000) {
        return NextResponse.json({ error: 'The quote total is above the supported limit.' }, { status: 400 });
      }
      totalMinor += lineTotalMinor;
      if (!Number.isSafeInteger(totalMinor) || totalMinor > 999999999999) {
        return NextResponse.json({ error: 'The combined quote exceeds the supported total.' }, { status: 400 });
      }
      quoteItems.push({
        name: String(requested.name),
        quantity,
        unit: String(requested.unit),
        unit_price_ksh: unitPriceMinor / 100,
        line_total_ksh: lineTotalMinor / 100
      });
    }
    const expectedDeliveryOn = typeof body.expectedDeliveryOn === 'string' ? body.expectedDeliveryOn : '';
    const date = new Date(`${expectedDeliveryOn}T00:00:00.000Z`);
    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(expectedDeliveryOn)
      || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== expectedDeliveryOn
      || date < today) {
      return NextResponse.json({ error: 'Enter a valid delivery date that is today or later.' }, { status: 400 });
    }
    const note = typeof body.note === 'string' ? body.note.trim() : '';
    if (note.length > 1000) return NextResponse.json({ error: 'Supplier note must be 1,000 characters or fewer.' }, { status: 400 });
    const { data: updated, error } = await result.database.from('merchant_supplier_quotes')
      .update({
        status: 'quoted',
        quote_items: quoteItems,
        quoted_total_ksh: totalMinor / 100,
        expected_delivery_on: expectedDeliveryOn,
        supplier_note: note || null,
        updated_at: new Date().toISOString()
      })
      .eq('id', result.quote.id)
      .eq('status', 'invited')
      .select('id')
      .maybeSingle();
    if (error) return unavailable(error);
    if (!updated) return NextResponse.json({ error: 'This request has already changed. Refresh the invitation.' }, { status: 409 });
    return NextResponse.json({ status: 'quoted' }, { headers: { 'Cache-Control': 'no-store' } });
  }

  if (body.action === 'decline' && ['invited', 'awarded'].includes(result.quote.status)) {
    const { data: updated, error } = await result.database.from('merchant_supplier_quotes')
      .update({ status: 'declined', updated_at: new Date().toISOString() })
      .eq('id', result.quote.id)
      .eq('status', result.quote.status)
      .select('id')
      .maybeSingle();
    if (error) return unavailable(error);
    if (!updated) return NextResponse.json({ error: 'This request has already changed. Refresh the invitation.' }, { status: 409 });
    return NextResponse.json({ status: 'declined' }, { headers: { 'Cache-Control': 'no-store' } });
  }

  if (body.action === 'accept' && result.quote.status === 'awarded' && result.request.status === 'awarded') {
    const { data: updated, error } = await result.database.from('merchant_supplier_quotes')
      .update({ status: 'accepted', updated_at: new Date().toISOString() })
      .eq('id', result.quote.id)
      .eq('status', 'awarded')
      .select('id')
      .maybeSingle();
    if (error) return unavailable(error);
    if (!updated) return NextResponse.json({ error: 'This request has already changed. Refresh the invitation.' }, { status: 409 });
    return NextResponse.json({ status: 'accepted' }, { headers: { 'Cache-Control': 'no-store' } });
  }

  if (body.action === 'mark-in-transit' && result.quote.status === 'accepted' && result.request.status === 'awarded') {
    const { data: updated, error } = await result.database.from('merchant_supplier_quotes')
      .update({ status: 'in_transit', updated_at: new Date().toISOString() })
      .eq('id', result.quote.id)
      .eq('status', 'accepted')
      .select('id')
      .maybeSingle();
    if (error) return unavailable(error);
    if (!updated) return NextResponse.json({ error: 'This request has already changed. Refresh the invitation.' }, { status: 409 });
    return NextResponse.json({ status: 'in_transit' }, { headers: { 'Cache-Control': 'no-store' } });
  }

  if (body.action === 'record-invoice' && ['accepted', 'in_transit', 'received'].includes(result.quote.status)) {
    const invoiceReference = typeof body.invoiceReference === 'string' ? body.invoiceReference.trim() : '';
    const invoiceTotal = Number(body.invoiceTotalKsh);
    const invoiceTotalMinor = Math.round(invoiceTotal * 100);
    if (!invoiceReference || invoiceReference.length > 120 || !Number.isFinite(invoiceTotal)
      || invoiceTotal < 0 || invoiceTotal > 1000000000 || !Number.isSafeInteger(invoiceTotalMinor)) {
      return NextResponse.json({ error: 'Enter a valid invoice reference and total in KES.' }, { status: 400 });
    }
    const { data: updated, error } = await result.database.from('merchant_supplier_quotes')
      .update({
        invoice_reference: invoiceReference,
        invoice_total_ksh: invoiceTotalMinor / 100,
        updated_at: new Date().toISOString()
      })
      .eq('id', result.quote.id)
      .in('status', ['accepted', 'in_transit', 'received'])
      .select('id')
      .maybeSingle();
    if (error) return unavailable(error);
    if (!updated) return NextResponse.json({ error: 'This order has already changed. Refresh the invitation.' }, { status: 409 });
    return NextResponse.json({ invoiceRecorded: true }, { headers: { 'Cache-Control': 'no-store' } });
  }

  return NextResponse.json({ error: 'This action is not available at the current order stage.' }, { status: 409 });
}
