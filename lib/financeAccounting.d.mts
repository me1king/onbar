export interface UnitEconomicsInput {
  sellPrice: number;
  landedCost: number | null;
  packagingCost: number | null;
  deliverySubsidy: number | null;
  paymentFeePercent: number | null;
  salesTaxPercent: number | null;
  salesTaxInclusive: boolean | null;
  discount: number;
  countDiscountAsMarketing?: boolean;
  monthlyOverhead: number | null;
  monthlyUnits: number | null;
}

export interface UnitEconomicsMetrics {
  customerCharge: number;
  netSales: number;
  outputTax: number;
  landedCost: number;
  grossProfit: number;
  grossMarginPercent: number | null;
  packagingCost: number;
  deliverySubsidy: number;
  paymentFee: number;
  contributionProfit: number;
  contributionMarginPercent: number | null;
  monthlyOverhead: number;
  overheadPerUnit: number;
  operatingProfitPerUnit: number;
  marketingBudgetPerUnit: number;
  monthlyMarketingBudget: number;
  breakEvenUnits: number | null;
  monthlyContributionAtExpectedVolume: number;
  monthlyOperatingProfitAtExpectedVolume: number;
}

export type UnitEconomicsResult =
  | { available: false; missing: string[]; metrics: null }
  | { available: true; missing: []; metrics: UnitEconomicsMetrics };

export interface MonthlySales {
  month: string;
  units: number;
}

export interface SalesForecastScenario {
  units: number;
  contribution: number;
}

export type MonthlySalesForecast =
  | { available: false; reason: string }
  | {
    available: true;
    basis: string;
    months: MonthlySales[];
    low: SalesForecastScenario;
    base: SalesForecastScenario;
    high: SalesForecastScenario;
  };

export interface FinanceJournalSummary {
  revenue: number;
  returns: number;
  netRevenue: number;
  costsComplete: boolean;
  costOfGoods: number | null;
  grossProfit: number | null;
  operatingExpenses: number;
  operatingProfit: number | null;
  netMarginPercent: number | null;
}

export function calculateUnitEconomics(input: UnitEconomicsInput): UnitEconomicsResult;
export function summarizeMonthlySalesForecast(
  months: MonthlySales[],
  contributionPerUnit: number
): MonthlySalesForecast;
export function summarizeFinanceJournal(lines: Array<{
  account_code: string;
  debit: number;
  credit: number;
  transaction?: {
    reference_type: string;
    reference_id: string;
    metadata?: Record<string, unknown> | null;
  } | null;
}>): FinanceJournalSummary;
export function roundMoney(value: number): number;
