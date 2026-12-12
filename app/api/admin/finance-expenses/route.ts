import { NextResponse } from 'next/server';
import { getAdminSession, hasAdminPermission, isSameOriginRequest } from '@/lib/adminAccess.server';
import { createServerSupabaseClient } from '@/lib/serverSupabase';

export const dynamic = 'force-dynamic';

const categories = new Set([
  'stock', 'rent', 'payroll', 'utilities', 'delivery', 'marketing',
  'packaging', 'gateway_fee', 'maintenance', 'other'
]);

export async function POST(request: Request) {
  const session = await getAdminSession();
  if (!session) return NextResponse.json({ error: 'Admin access required.' }, { status: 401 });
  if (!hasAdminPermission(session, 'can_execute_payouts')) {
    return NextResponse.json({ error: 'Finance entry permission is required.' }, { status: 403 });
  }
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: 'A same-origin request is required.' }, { status: 403 });
  }
  const database = createServerSupabaseClient();
  if (!database) return NextResponse.json({ error: 'Server-side finance database access is not configured.' }, { status: 503 });

  let body: Record<string, unknown>;
  try {
    body = await request.json() as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'A valid expense record is required.' }, { status: 400 });
  }

  const amount = body.amount;
  const requestId = body.requestId;
  const occurredOn = body.incurredOn;
  const description = typeof body.description === 'string' ? body.description.trim() : '';
  const receiptReference = typeof body.receiptReference === 'string' ? body.receiptReference.trim() : null;
  if (typeof requestId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(requestId)) {
    return NextResponse.json({ error: 'A valid idempotency request ID is required.' }, { status: 400 });
  }
  if (typeof occurredOn !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(occurredOn)
    || !Number.isFinite(Date.parse(`${occurredOn}T00:00:00Z`))) {
    return NextResponse.json({ error: 'A valid expense date is required.' }, { status: 400 });
  }
  if (typeof body.category !== 'string' || !categories.has(body.category)) {
    return NextResponse.json({ error: 'Choose a supported expense category.' }, { status: 400 });
  }
  if (description.length < 1 || description.length > 240) {
    return NextResponse.json({ error: 'Description must be between 1 and 240 characters.' }, { status: 400 });
  }
  if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0 || amount > 100_000_000
    || Math.round(amount * 100) !== amount * 100) {
    return NextResponse.json({ error: 'Expense amount must be a positive KSh amount with at most two decimal places.' }, { status: 400 });
  }
  if (body.paymentStatus !== 'paid' && body.paymentStatus !== 'unpaid') {
    return NextResponse.json({ error: 'Choose whether this expense is paid or still payable.' }, { status: 400 });
  }
  if (receiptReference && receiptReference.length > 120) {
    return NextResponse.json({ error: 'Receipt reference must be 120 characters or fewer.' }, { status: 400 });
  }

  const { data, error } = await database.rpc('record_admin_finance_expense', {
    p_client_request_id: requestId,
    p_incurred_on: occurredOn,
    p_category: body.category,
    p_description: description,
    p_amount: amount,
    p_payment_status: body.paymentStatus,
    p_receipt_reference: receiptReference || null,
    p_created_by: session.email || session.role
  });
  if (error) {
    console.error('[FinanceExpense] Could not record expense:', error);
    const schemaMissing = error.code === 'PGRST202' || error.code === '42883';
    return NextResponse.json({
      error: schemaMissing
        ? 'Finance accounting is not installed yet. Apply supabase/FINANCE_ACCOUNTING_V1_MIGRATION.sql.'
        : 'Expense could not be recorded. Check the amount, date, and finance migration.'
    }, { status: schemaMissing ? 503 : 400 });
  }
  return NextResponse.json({ success: true, expenseId: data }, { status: 201 });
}
