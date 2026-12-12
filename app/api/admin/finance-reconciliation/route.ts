import { NextResponse } from 'next/server';
import { getAdminSession, hasAdminPermission, isSameOriginRequest } from '@/lib/adminAccess.server';
import { createServerSupabaseClient } from '@/lib/serverSupabase';

export const dynamic = 'force-dynamic';

async function getFinanceOperator(request: Request) {
  const session = await getAdminSession();
  if (!session) return { response: NextResponse.json({ error: 'Admin access required.' }, { status: 401 }) };
  if (!hasAdminPermission(session, 'can_execute_payouts')) {
    return { response: NextResponse.json({ error: 'Finance reconciliation permission is required.' }, { status: 403 }) };
  }
  if (!isSameOriginRequest(request)) {
    return { response: NextResponse.json({ error: 'A same-origin request is required.' }, { status: 403 }) };
  }
  const database = createServerSupabaseClient();
  if (!database) {
    return { response: NextResponse.json({ error: 'Server-side finance database access is not configured.' }, { status: 503 }) };
  }
  return { session, database };
}

function migrationError(error: { code?: string } | null) {
  return Boolean(error && ['42P01', 'PGRST205', 'PGRST202', '42883'].includes(error.code || ''));
}

export async function POST(request: Request) {
  const access = await getFinanceOperator(request);
  if ('response' in access) return access.response;

  let body: Record<string, unknown>;
  try {
    body = await request.json() as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'A valid settlement record is required.' }, { status: 400 });
  }
  const source = typeof body.source === 'string' ? body.source.trim() : '';
  const externalReference = typeof body.externalReference === 'string' ? body.externalReference.trim() : '';
  const amount = body.amount;
  if (source.length < 1 || source.length > 80 || externalReference.length < 1 || externalReference.length > 160) {
    return NextResponse.json({ error: 'Provider and external reference are required.' }, { status: 400 });
  }
  if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0 || amount > 100_000_000
    || Math.round(amount * 100) !== amount * 100) {
    return NextResponse.json({ error: 'Settlement amount must be a positive KSh amount with at most two decimal places.' }, { status: 400 });
  }

  const { data, error } = await access.database.from('finance_reconciliation_imports')
    .insert({
      source,
      external_reference: externalReference,
      amount,
      currency: 'KES',
      imported_by: access.session.email || access.session.role
    })
    .select('id')
    .single();
  if (error) {
    console.error('[FinanceReconciliation] Could not import settlement record:', error);
    if (error.code === '23505') {
      return NextResponse.json({ error: 'That provider reference has already been imported.' }, { status: 409 });
    }
    return NextResponse.json({
      error: migrationError(error)
        ? 'Finance reconciliation is not installed yet. Apply supabase/FINANCE_ACCOUNTING_V1_MIGRATION.sql.'
        : 'Settlement record could not be imported.'
    }, { status: migrationError(error) ? 503 : 400 });
  }
  return NextResponse.json({ success: true, importId: data.id }, { status: 201 });
}

export async function PATCH(request: Request) {
  const access = await getFinanceOperator(request);
  if ('response' in access) return access.response;

  let body: Record<string, unknown>;
  try {
    body = await request.json() as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'A valid match decision is required.' }, { status: 400 });
  }
  const importId = typeof body.importId === 'string' ? body.importId : '';
  const transactionId = typeof body.journalTransactionId === 'string' ? body.journalTransactionId : '';
  const note = typeof body.matchNote === 'string' ? body.matchNote.trim() : '';
  if (!/^[0-9a-f-]{36}$/i.test(importId) || !/^[0-9a-f-]{36}$/i.test(transactionId)
    || note.length < 3 || note.length > 240) {
    return NextResponse.json({ error: 'Choose a valid settlement and order journal entry, and explain the match.' }, { status: 400 });
  }

  const [importResult, transactionResult, priorImportMatch, priorTransactionMatch] = await Promise.all([
    access.database.from('finance_reconciliation_imports')
      .select('id,source,external_reference,amount,currency')
      .eq('id', importId)
      .maybeSingle(),
    access.database.from('finance_journal_transactions')
      .select('id,reference_type,reference_id')
      .eq('id', transactionId)
      .maybeSingle(),
    access.database.from('finance_reconciliation_matches').select('id').eq('import_id', importId).maybeSingle(),
    access.database.from('finance_reconciliation_matches').select('id').eq('journal_transaction_id', transactionId).maybeSingle()
  ]);
  const lookupError = importResult.error || transactionResult.error || priorImportMatch.error || priorTransactionMatch.error;
  if (lookupError) {
    console.error('[FinanceReconciliation] Could not verify match candidates:', lookupError);
    return NextResponse.json({
      error: migrationError(lookupError)
        ? 'Finance reconciliation is not installed yet. Apply supabase/FINANCE_ACCOUNTING_V1_MIGRATION.sql.'
        : 'Match candidate could not be verified.'
    }, { status: migrationError(lookupError) ? 503 : 400 });
  }
  if (!importResult.data || !transactionResult.data) {
    return NextResponse.json({ error: 'Settlement record or journal entry was not found.' }, { status: 404 });
  }
  if (transactionResult.data.reference_type !== 'ORDER') {
    return NextResponse.json({ error: 'Settlement imports can only be matched to completed order receipts.' }, { status: 400 });
  }
  if (priorImportMatch.data || priorTransactionMatch.data) {
    return NextResponse.json({ error: 'This settlement or order has already been matched.' }, { status: 409 });
  }

  const { data: receiptLines, error: lineError } = await access.database.from('finance_journal_lines')
    .select('debit,credit')
    .eq('transaction_id', transactionId)
    .eq('account_code', 'CUSTOMER_RECEIVABLE');
  if (lineError) {
    console.error('[FinanceReconciliation] Could not verify journal amount:', lineError);
    return NextResponse.json({ error: 'The order journal amount could not be verified.' }, { status: 503 });
  }
  const recordedAmount = (receiptLines || []).reduce((sum, line) => sum + Number(line.debit || 0) - Number(line.credit || 0), 0);
  if (Math.round(recordedAmount * 100) !== Math.round(Number(importResult.data.amount) * 100)) {
    return NextResponse.json({ error: 'Amounts do not match exactly. This record remains unreconciled for manual review.' }, { status: 409 });
  }

  const { data, error } = await access.database.from('finance_reconciliation_matches')
    .insert({
      import_id: importId,
      journal_transaction_id: transactionId,
      matched_by: access.session.email || access.session.role,
      match_note: note
    })
    .select('id')
    .single();
  if (error) {
    console.error('[FinanceReconciliation] Could not save match:', error);
    return NextResponse.json({
      error: error.code === '23505'
        ? 'This settlement or order has already been matched.'
        : 'Reconciliation match could not be recorded.'
    }, { status: error.code === '23505' ? 409 : 503 });
  }
  return NextResponse.json({ success: true, matchId: data.id });
}
