export interface FinancialLedgerEntry {
  id: number;
  order_id: number | null;
  entry_type: string;
  amount: number;
  description: string | null;
  is_reconciled: boolean;
  created_at: string;
}

export interface FinanceJournalLine {
  id: number;
  transaction_id: string;
  account_code: string;
  debit: number;
  credit: number;
  transaction: {
    reference_type: string;
    reference_id: string;
    description: string;
    created_by: string;
    created_at: string;
    metadata?: Record<string, unknown> | null;
  };
}

export interface InventoryFinanceRow {
  id: number;
  name: string;
  stock: number | null;
  cost_price: number | null;
  price: number | null;
  landed_cost: number | null;
  packaging_cost: number | null;
  delivery_subsidy: number | null;
  payment_fee_percent: number | null;
  sales_tax_percent: number | null;
  sales_tax_inclusive: boolean | null;
  finance_costs_verified: boolean;
}

export interface FinanceExpenseRow {
  id: string;
  incurred_on: string;
  category: string;
  description: string;
  amount: number;
  payment_status: 'paid' | 'unpaid';
  receipt_reference: string | null;
  created_by: string;
  created_at: string;
}

export interface FinanceRefundRow {
  id: string;
  order_id: number;
  amount: number;
  provider_reference: string;
  reason: string;
  created_by: string;
  created_at: string;
}

export interface FinanceReconciliationImport {
  id: string;
  source: string;
  external_reference: string;
  amount: number;
  currency: 'KES';
  imported_by: string;
  created_at: string;
  match: {
    journal_transaction_id: string;
    matched_by: string;
    match_note: string;
    created_at: string;
  } | null;
}

export interface ProductSalesHistory {
  product_id: number;
  months: Array<{ month: string; units: number }>;
}

export interface TaxLedgerEntry {
  amount: number;
  account_id: string | null;
}

export interface ReconciliationRow {
  is_matched: boolean;
  amount: number;
}

export interface AdminFinanceData {
  ledger: FinancialLedgerEntry[];
  journal: FinanceJournalLine[];
  inventory: InventoryFinanceRow[];
  expenses: FinanceExpenseRow[];
  refunds: FinanceRefundRow[];
  reconciliationImports: FinanceReconciliationImport[];
  productSalesHistory: ProductSalesHistory[];
  journalTruncated: boolean;
  salesHistoryTruncated: boolean;
  canManageCostAssumptions: boolean;
  canRecordFinance: boolean;
  taxEntries: TaxLedgerEntry[];
  reconciliation: ReconciliationRow[];
  errors: {
    ledger: string | null;
    journal: string | null;
    inventory: string | null;
    expenses: string | null;
    refunds: string | null;
    reconciliationImports: string | null;
    productSalesHistory: string | null;
    tax: string | null;
    reconciliation: string | null;
  };
}
