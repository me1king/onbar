import { createHash, randomUUID } from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { User } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { isSameOriginRequest } from '@/lib/adminAccess.server';
import { getMerchantPlanAccess } from '@/lib/merchantPlanAccess.server';
import {
  MAX_SUPPLIER_INVOICE_BYTES,
  validateSupplierInvoiceDocument,
  validateSupplierInvoiceLines
} from '@/lib/merchantSupplierInvoice.mjs';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const INVOICE_BUCKET = 'merchant-supplier-invoices';
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
type InvoiceContext = {
  database: SupabaseClient;
  user: User;
  email: string;
  applicationId: string;
  location: { id: string; offered_goods_pricing: unknown };
} | { response: NextResponse };
type MerchantAccount = {
  database: SupabaseClient;
  user: User;
  email: string;
} | { response: NextResponse };

function getConfiguration() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  const publicKey = (
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
    || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  )?.trim();
  return url && serviceKey && publicKey ? { url, serviceKey, publicKey } : null;
}

async function getAccount(request: Request): Promise<MerchantAccount> {
  const configuration = getConfiguration();
  if (!configuration) return { response: NextResponse.json({ error: 'Merchant invoice capture is not configured.' }, { status: 503 }) };
  const token = request.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) return { response: NextResponse.json({ error: 'Sign in to manage supplier invoices.' }, { status: 401 }) };
  const auth = createClient(configuration.url, configuration.publicKey, {
    auth: { autoRefreshToken: false, persistSession: false }
  });
  const { data, error } = await auth.auth.getUser(token);
  if (error || !data.user?.email || !(data.user.email_confirmed_at || data.user.confirmed_at)) {
    return { response: NextResponse.json({ error: 'A verified merchant account is required.' }, { status: 401 }) };
  }
  return {
    database: createClient(configuration.url, configuration.serviceKey, {
      auth: { autoRefreshToken: false, persistSession: false }
    }),
    user: data.user,
    email: data.user.email.trim().toLowerCase()
  };
}

function unavailable(error?: { message?: string }) {
  if (error) console.error('[MerchantSupplierInvoices] Invoice request failed:', error);
  const missing = /merchant_supplier_invoices|merchant_supplier_invoice_lines|merchant_product_costs|merchant_product_cost_audit|confirm_merchant_supplier_invoice_costs|merchant_product_batches|merchant_supplier_quotes|storage|schema cache|does not exist/i
    .test(error?.message || '');
  return NextResponse.json({
    error: missing
      ? 'Supplier invoice cost syncing is not installed. Apply supabase/MERCHANT_SUPPLIER_INVOICE_COSTS_MIGRATION.sql after the documented procurement and stock migrations.'
      : 'Supplier invoice capture could not be completed.'
  }, { status: 503 });
}

function isUuid(value: unknown): value is string {
  return typeof value === 'string' && uuidPattern.test(value);
}

async function getLocationContext(request: Request, applicationId: unknown): Promise<InvoiceContext> {
  const account = await getAccount(request);
  if ('response' in account) return { response: account.response };
  if (!isUuid(applicationId)) {
    return { response: NextResponse.json({ error: 'Choose a valid business location.' }, { status: 400 }) };
  }
  const { data: location, error: locationError } = await account.database
    .from('merchant_applications')
    .select('id,offered_goods_pricing')
    .eq('id', applicationId)
    .eq('email', account.email)
    .eq('status', 'approved')
    .maybeSingle();
  if (locationError) return { response: unavailable(locationError) };
  if (!location) {
    return { response: NextResponse.json({ error: 'That approved business location is not linked to your account.' }, { status: 403 }) };
  }
  try {
    const planAccess = await getMerchantPlanAccess(account.database, applicationId);
    if (!planAccess.features.supplierProcurement) {
      return { response: NextResponse.json({ error: 'Supplier invoice capture and cost syncing require an active Growth or Multi-location subscription. Review plans at /merchant/billing.' }, { status: 403 }) };
    }
  } catch (error) {
    return { response: unavailable(error instanceof Error ? { message: error.message } : undefined) };
  }
  return {
    database: account.database,
    user: account.user,
    email: account.email,
    applicationId,
    location
  };
}

async function getQuote(database: SupabaseClient, quoteId: string, applicationId: string) {
  return database.from('merchant_supplier_quotes')
    .select('id,status,merchant_procurement_requests!inner(application_id)')
    .eq('id', quoteId)
    .eq('merchant_procurement_requests.application_id', applicationId)
    .maybeSingle();
}

function cleanFileName(name: string) {
  return name.replace(/[\u0000-\u001f\u007f/\\]/g, '_').trim().slice(0, 180) || 'supplier-invoice';
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const context = await getLocationContext(request, url.searchParams.get('applicationId'));
  if ('response' in context) return context.response;
  const invoiceId = url.searchParams.get('invoiceId');

  if (invoiceId) {
    if (!isUuid(invoiceId)) return NextResponse.json({ error: 'Choose a valid invoice.' }, { status: 400 });
    const { data: invoice, error } = await context.database.from('merchant_supplier_invoices')
      .select('storage_path')
      .eq('id', invoiceId)
      .eq('application_id', context.applicationId)
      .maybeSingle();
    if (error) return unavailable(error);
    if (!invoice || !invoice.storage_path.startsWith(`${context.applicationId}/`) || invoice.storage_path.includes('..')) {
      return NextResponse.json({ error: 'That invoice is not available for this business location.' }, { status: 404 });
    }
    const { data, error: signedUrlError } = await context.database.storage
      .from(INVOICE_BUCKET)
      .createSignedUrl(invoice.storage_path, 60);
    if (signedUrlError || !data?.signedUrl) return unavailable(signedUrlError || { message: 'A private invoice URL was not created.' });
    return NextResponse.json({ url: data.signedUrl }, {
      headers: { 'Cache-Control': 'private, no-store, max-age=0' }
    });
  }

  const { data: invoices, error: invoicesError } = await context.database.from('merchant_supplier_invoices')
    .select('id,quote_id,original_filename,content_type,file_size_bytes,invoice_reference,invoice_total_ksh,status,created_at,confirmed_at')
    .eq('application_id', context.applicationId)
    .order('created_at', { ascending: false })
    .limit(100);
  if (invoicesError) return unavailable(invoicesError);

  const offers = Array.isArray(context.location.offered_goods_pricing)
    ? context.location.offered_goods_pricing as Array<{ product_id?: unknown; product_name?: unknown }>
    : [];
  const productIds = [...new Set(offers.map(offer => Number(offer.product_id))
    .filter(id => Number.isSafeInteger(id) && id > 0))];
  const [productsResult, costsResult, batchesResult] = await Promise.all([
    productIds.length
      ? context.database.from('products').select('id,name').in('id', productIds).order('name').limit(500)
      : Promise.resolve({ data: [], error: null }),
    context.database.from('merchant_product_costs')
      .select('product_id,unit_cost_ksh,cost_unit,updated_at')
      .eq('application_id', context.applicationId),
    context.database.from('merchant_product_batches')
      .select('id,product_id,lot_code,unit_cost_ksh')
      .eq('application_id', context.applicationId)
      .order('received_at', { ascending: false })
      .limit(1000)
  ]);
  if (productsResult.error || costsResult.error || batchesResult.error) {
    return unavailable(productsResult.error || costsResult.error || batchesResult.error || undefined);
  }
  const productsById = new Map((productsResult.data || []).map(product => [Number(product.id), product]));
  const products = productIds.map(id => productsById.get(id)).filter(Boolean);
  return NextResponse.json({
    invoices: invoices || [],
    products,
    costs: costsResult.data || [],
    batches: batchesResult.data || []
  }, { headers: { 'Cache-Control': 'private, no-store, max-age=0' } });
}

export async function POST(request: Request) {
  if (!isSameOriginRequest(request)) return NextResponse.json({ error: 'Same-origin request required.' }, { status: 403 });
  const contentType = request.headers.get('content-type') || '';
  if (/multipart\/form-data/i.test(contentType)) {
    const requestLength = Number(request.headers.get('content-length') || 0);
    if (requestLength > MAX_SUPPLIER_INVOICE_BYTES + 1024 * 1024) {
      return NextResponse.json({ error: 'Invoice upload is too large.' }, { status: 413 });
    }
    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      return NextResponse.json({ error: 'Send a valid invoice upload.' }, { status: 400 });
    }
    const applicationId = form.get('applicationId');
    const context = await getLocationContext(request, applicationId);
    if ('response' in context) return context.response;
    const quoteId = form.get('quoteId');
    if (!isUuid(quoteId)) return NextResponse.json({ error: 'Choose a valid received supplier order.' }, { status: 400 });
    const { data: quote, error: quoteError } = await getQuote(context.database, quoteId, context.applicationId);
    if (quoteError) return unavailable(quoteError);
    if (!quote || quote.status !== 'received') {
      return NextResponse.json({ error: 'Only a supplier order confirmed as received can have an invoice captured.' }, { status: 409 });
    }
    const invoiceReference = typeof form.get('invoiceReference') === 'string'
      ? String(form.get('invoiceReference')).trim()
      : '';
    const invoiceTotal = Number(form.get('invoiceTotalKsh'));
    const invoiceTotalMinor = Math.round(invoiceTotal * 100);
    const file = form.get('file');
    if (!invoiceReference || invoiceReference.length > 120 || !Number.isFinite(invoiceTotal)
      || invoiceTotal < 0 || invoiceTotal > 1000000000
      || !Number.isSafeInteger(invoiceTotalMinor) || invoiceTotalMinor / 100 !== invoiceTotal
      || !(file instanceof File)) {
      return NextResponse.json({ error: 'Enter the invoice reference, full invoice total in KES, and document.' }, { status: 400 });
    }
    if (file.size > MAX_SUPPLIER_INVOICE_BYTES) return NextResponse.json({ error: 'Choose an invoice under 10 MB.' }, { status: 413 });
    const bytes = new Uint8Array(await file.arrayBuffer());
    const validation = validateSupplierInvoiceDocument(file.type, bytes);
    if (!validation.valid) return NextResponse.json({ error: validation.error }, { status: 400 });

    const { data: existingInvoice, error: existingError } = await context.database.from('merchant_supplier_invoices')
      .select('id')
      .eq('application_id', context.applicationId)
      .eq('quote_id', quoteId)
      .maybeSingle();
    if (existingError) return unavailable(existingError);
    if (existingInvoice) return NextResponse.json({ error: 'An invoice is already captured for this supplier order.' }, { status: 409 });

    const extension = file.type === 'application/pdf' ? 'pdf'
      : file.type === 'image/jpeg' ? 'jpg'
        : file.type === 'image/png' ? 'png' : 'webp';
    const storagePath = `${context.applicationId}/${randomUUID()}.${extension}`;
    const { error: uploadError } = await context.database.storage.from(INVOICE_BUCKET).upload(storagePath, bytes, {
      contentType: file.type,
      cacheControl: '0',
      upsert: false
    });
    if (uploadError) return unavailable(uploadError);

    const { data: invoice, error: invoiceError } = await context.database.from('merchant_supplier_invoices')
      .insert({
        application_id: context.applicationId,
        quote_id: quoteId,
        storage_path: storagePath,
        original_filename: cleanFileName(file.name),
        content_type: file.type,
        file_size_bytes: bytes.byteLength,
        sha256: createHash('sha256').update(bytes).digest('hex'),
        invoice_reference: invoiceReference,
        invoice_total_ksh: invoiceTotalMinor / 100,
        created_by: context.user.id
      })
      .select('id,quote_id,original_filename,content_type,file_size_bytes,invoice_reference,invoice_total_ksh,status,created_at,confirmed_at')
      .single();
    if (invoiceError || !invoice) {
      const { error: cleanupError } = await context.database.storage.from(INVOICE_BUCKET).remove([storagePath]);
      if (cleanupError) console.error('[MerchantSupplierInvoices] Failed to remove an unrecorded private invoice:', cleanupError);
      if (/duplicate key/i.test(invoiceError?.message || '')) {
        return NextResponse.json({ error: 'An invoice is already captured for this supplier order.' }, { status: 409 });
      }
      return unavailable(invoiceError || { message: 'Invoice record was not returned.' });
    }
    return NextResponse.json({ invoice }, {
      status: 201,
      headers: { 'Cache-Control': 'private, no-store, max-age=0' }
    });
  }

  let body: Record<string, unknown>;
  try {
    const parsed: unknown = await request.json();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error();
    body = parsed as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Send valid invoice confirmation details.' }, { status: 400 });
  }
  const context = await getLocationContext(request, body.applicationId);
  if ('response' in context) return context.response;
  if (body.action !== 'confirm-costs' || !isUuid(body.invoiceId)) {
    return NextResponse.json({ error: 'Choose an uploaded invoice and confirm its verified product costs.' }, { status: 400 });
  }
  const validation = validateSupplierInvoiceLines(body.lines);
  if (!validation.valid) return NextResponse.json({ error: validation.error }, { status: 400 });
  const { data: invoice, error: invoiceError } = await context.database.from('merchant_supplier_invoices')
    .select('id,status')
    .eq('id', body.invoiceId)
    .eq('application_id', context.applicationId)
    .maybeSingle();
  if (invoiceError) return unavailable(invoiceError);
  if (!invoice || invoice.status !== 'uploaded') {
    return NextResponse.json({ error: 'That uploaded invoice is unavailable or has already been confirmed.' }, { status: 409 });
  }
  const { error } = await context.database.rpc('confirm_merchant_supplier_invoice_costs', {
    p_application_id: context.applicationId,
    p_invoice_id: invoice.id,
    p_actor: context.user.id,
    p_lines: validation.lines
  });
  if (error) {
    if (/already been confirmed|unavailable|confirm delivery|does not match|not in this merchant location|one verified invoice line|quantity or unit cost/i.test(error.message)) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    return unavailable(error);
  }
  return NextResponse.json({ confirmed: true }, {
    headers: { 'Cache-Control': 'private, no-store, max-age=0' }
  });
}
