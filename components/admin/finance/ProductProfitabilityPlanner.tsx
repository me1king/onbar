'use client';

import * as React from 'react';
import { AlertTriangle, Calculator, Save } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { formatPrice } from '@/lib/utils';
import { calculateUnitEconomics, summarizeMonthlySalesForecast } from '@/lib/financeAccounting.mjs';
import type { InventoryFinanceRow, ProductSalesHistory } from '@/lib/adminFinanceTypes';

type Assumptions = {
  landedCost: number | null;
  packagingCost: number | null;
  deliverySubsidy: number | null;
  paymentFeePercent: number | null;
  salesTaxPercent: number | null;
  salesTaxInclusive: boolean | null;
};

function assumptionsFor(product: InventoryFinanceRow): Assumptions {
  return {
    landedCost: product.landed_cost ?? (Number(product.cost_price) > 0 ? Number(product.cost_price) : null),
    packagingCost: product.packaging_cost,
    deliverySubsidy: product.delivery_subsidy,
    paymentFeePercent: product.payment_fee_percent,
    salesTaxPercent: product.sales_tax_percent,
    salesTaxInclusive: product.sales_tax_inclusive
  };
}

function NumberField({
  label,
  value,
  onChange,
  suffix
}: {
  label: string;
  value: number | null;
  onChange: (value: number | null) => void;
  suffix?: string;
}) {
  return (
    <label className="block space-y-1.5">
      <span className="text-[9px] font-black uppercase tracking-widest text-slate-500">{label}</span>
      <span className="relative block">
        <Input
          type="number"
          min="0"
          step={suffix === '%' ? '0.01' : '0.01'}
          value={value ?? ''}
          onChange={event => onChange(event.target.value === '' ? null : Number(event.target.value))}
          className="h-11 rounded-xl border-slate-200 bg-white pr-12 font-bold"
        />
        {suffix && <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-slate-400">{suffix}</span>}
      </span>
    </label>
  );
}

function Result({ label, value, detail }: { label: string; value: string; detail?: string }) {
  return (
    <div className="rounded-xl bg-slate-50 p-3">
      <p className="text-[8px] font-black uppercase tracking-widest text-slate-500">{label}</p>
      <p className="mt-1 break-words text-base font-black tabular-nums text-slate-900">{value}</p>
      {detail && <p className="mt-1 text-[9px] text-slate-500">{detail}</p>}
    </div>
  );
}

export default function ProductProfitabilityPlanner({
  products,
  salesHistory,
  salesHistoryTruncated,
  canManageCosts,
  onRefresh
}: {
  products: InventoryFinanceRow[];
  salesHistory: ProductSalesHistory[];
  salesHistoryTruncated: boolean;
  canManageCosts: boolean;
  onRefresh: () => void;
}) {
  const [selectedId, setSelectedId] = React.useState<number | null>(products[0]?.id ?? null);
  const [assumptions, setAssumptions] = React.useState<Assumptions>(
    products[0] ? assumptionsFor(products[0]) : {
      landedCost: null,
      packagingCost: null,
      deliverySubsidy: null,
      paymentFeePercent: null,
      salesTaxPercent: null,
      salesTaxInclusive: null
    }
  );
  const [sellPrice, setSellPrice] = React.useState(products[0]?.price ?? 0);
  const [discount, setDiscount] = React.useState(0);
  const [countDiscountAsMarketing, setCountDiscountAsMarketing] = React.useState(false);
  const [monthlyOverhead, setMonthlyOverhead] = React.useState<number | null>(null);
  const [monthlyUnits, setMonthlyUnits] = React.useState<number | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [saveError, setSaveError] = React.useState<string | null>(null);
  const [savedMessage, setSavedMessage] = React.useState<string | null>(null);
  const product = products.find(item => item.id === selectedId) || null;

  React.useEffect(() => {
    if (!product) return;
    setAssumptions(assumptionsFor(product));
    setSellPrice(Number(product.price) || 0);
    setDiscount(0);
    setSaveError(null);
    setSavedMessage(null);
  }, [product]);

  const monthlySales = salesHistory.find(item => item.product_id === selectedId)?.months || [];
  const scenarioInput = {
    sellPrice,
    ...assumptions,
    discount,
    countDiscountAsMarketing,
    monthlyOverhead,
    monthlyUnits
  };
  const economics = calculateUnitEconomics(scenarioInput);
  const catalogEconomics = product
    ? calculateUnitEconomics({
      ...scenarioInput,
      sellPrice: Number(product.price) || 0,
      discount: 0,
      countDiscountAsMarketing: false
    })
    : null;
  const forecast = economics.available
    ? summarizeMonthlySalesForecast(monthlySales, economics.metrics.contributionProfit)
    : { available: false as const, reason: 'Complete the product cost model to estimate contribution from historical sales.' };
  const forecastRows = forecast.available
    ? [
      { label: 'Low observed month', ...forecast.low },
      { label: 'Average month', ...forecast.base },
      { label: 'High observed month', ...forecast.high }
    ]
    : [];

  function updateAssumption<Key extends keyof Assumptions>(key: Key, value: Assumptions[Key]) {
    setAssumptions(current => ({ ...current, [key]: value }));
    setSavedMessage(null);
  }

  async function saveAssumptions() {
    if (!product) return;
    setSaving(true);
    setSaveError(null);
    setSavedMessage(null);
    try {
      const response = await fetch('/api/admin/finance-data', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          productId: product.id,
          landedCost: assumptions.landedCost,
          packagingCost: assumptions.packagingCost,
          deliverySubsidy: assumptions.deliverySubsidy,
          paymentFeePercent: assumptions.paymentFeePercent,
          salesTaxPercent: assumptions.salesTaxPercent,
          salesTaxInclusive: assumptions.salesTaxInclusive,
          markVerified: true
        })
      });
      const result = await response.json() as { error?: string; financeCostsVerified?: boolean };
      if (!response.ok) throw new Error(result.error || 'Product cost assumptions could not be saved.');
      setSavedMessage(result.financeCostsVerified
        ? 'Product cost assumptions saved and marked complete.'
        : 'Inputs saved, but the cost model is still incomplete.');
      onRefresh();
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'Product cost assumptions could not be saved.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card className="space-y-5 rounded-3xl border-slate-100 bg-white p-5 shadow-sm sm:p-7">
      <div className="flex items-start gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-indigo-700"><Calculator size={19} /></span>
        <div>
          <h2 className="font-black text-slate-900">Product profitability & pricing scenarios</h2>
          <p className="mt-1 text-xs leading-relaxed text-slate-500">Try a selling price and compare its profit with the current catalog price. This is a simulation; it does not change the live storefront price. Promotions can be allocated to the marketing budget below.</p>
        </div>
      </div>

      {products.length === 0 ? (
        <p className="rounded-xl bg-amber-50 p-4 text-sm text-amber-900">No products are available for a pricing scenario.</p>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <label className="block space-y-1.5 sm:col-span-2">
              <span className="text-[9px] font-black uppercase tracking-widest text-slate-500">Product</span>
              <select
                value={selectedId ?? ''}
                onChange={event => setSelectedId(Number(event.target.value))}
                className="h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm font-bold"
              >
                {products.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select>
            </label>
            <NumberField label="Selling price before promotion" value={sellPrice} onChange={value => setSellPrice(value ?? 0)} />
            <NumberField label="Promotion discount per unit" value={discount} onChange={value => setDiscount(value ?? 0)} />
          </div>

          <label className="flex items-start gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
            <input
              type="checkbox"
              checked={countDiscountAsMarketing}
              onChange={event => setCountDiscountAsMarketing(event.target.checked)}
              className="mt-0.5 h-4 w-4 accent-primary"
            />
            <span>
              <span className="block text-xs font-black text-slate-800">Count this promotion in my marketing budget</span>
              <span className="mt-1 block text-[10px] leading-relaxed text-slate-500">Uses the discount × planned monthly units. This is a scenario allocation only: the discount already lowers modeled sales, so it is not deducted twice. Record real ad spend separately as a marketing expense below.</span>
            </span>
          </label>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <NumberField label="Landed product cost" value={assumptions.landedCost} onChange={value => updateAssumption('landedCost', value)} />
            <NumberField label="Packaging cost / unit" value={assumptions.packagingCost} onChange={value => updateAssumption('packagingCost', value)} />
            <NumberField label="Delivery subsidy / unit" value={assumptions.deliverySubsidy} onChange={value => updateAssumption('deliverySubsidy', value)} />
            <NumberField label="Payment fee rate" suffix="%" value={assumptions.paymentFeePercent} onChange={value => updateAssumption('paymentFeePercent', value)} />
            <NumberField label="Sales tax rate" suffix="%" value={assumptions.salesTaxPercent} onChange={value => updateAssumption('salesTaxPercent', value)} />
            <label className="block space-y-1.5">
              <span className="text-[9px] font-black uppercase tracking-widest text-slate-500">Price tax treatment</span>
              <select
                value={assumptions.salesTaxInclusive === null ? '' : assumptions.salesTaxInclusive ? 'inclusive' : 'exclusive'}
                onChange={event => updateAssumption('salesTaxInclusive', event.target.value === '' ? null : event.target.value === 'inclusive')}
                className="h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm font-bold"
              >
                <option value="">Unknown — select one</option>
                <option value="inclusive">Displayed price includes tax</option>
                <option value="exclusive">Tax is added to displayed price</option>
              </select>
            </label>
            <NumberField label="Monthly fixed overhead" value={monthlyOverhead} onChange={value => setMonthlyOverhead(value)} />
            <NumberField label="Expected units / month" value={monthlyUnits} onChange={value => setMonthlyUnits(value)} />
          </div>

          {product && !product.finance_costs_verified && (
            <p className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs leading-relaxed text-amber-900">
              <AlertTriangle size={15} className="mt-0.5 shrink-0" />
              Cost assumptions are not verified. Enter every known value, use 0 only when the real cost is zero, and save to mark the model complete.
            </p>
          )}

          {canManageCosts && (
            <div className="flex flex-wrap items-center gap-3">
              <Button onClick={() => void saveAssumptions()} disabled={saving || !product} className="rounded-xl">
                <Save size={15} className="mr-2" />{saving ? 'Saving…' : 'Save product costs'}
              </Button>
              {savedMessage && <span role="status" className="text-xs font-semibold text-emerald-700">{savedMessage}</span>}
              {saveError && <span role="alert" className="text-xs font-semibold text-rose-700">{saveError}</span>}
            </div>
          )}

          {!economics.available ? (
            <p role="status" className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-700">
              Complete these inputs before we show a profit result: {economics.missing.join(', ')}.
            </p>
          ) : (
            <>
              {catalogEconomics?.available && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <Result
                    label={`Current catalog price · ${formatPrice(Number(product?.price) || 0)}`}
                    value={formatPrice(catalogEconomics.metrics.monthlyOperatingProfitAtExpectedVolume)}
                    detail="Estimated monthly operating profit at the current price, without promotion"
                  />
                  <Result
                    label={`Proposed price · ${formatPrice(economics.metrics.customerCharge)}`}
                    value={formatPrice(economics.metrics.monthlyOperatingProfitAtExpectedVolume)}
                    detail={`Estimated monthly operating profit · ${formatPrice(economics.metrics.monthlyOperatingProfitAtExpectedVolume - catalogEconomics.metrics.monthlyOperatingProfitAtExpectedVolume)} vs current`}
                  />
                </div>
              )}
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                <Result label="Customer charge" value={formatPrice(economics.metrics.customerCharge)} detail="After discount and tax" />
                <Result label="Net sales before tax" value={formatPrice(economics.metrics.netSales)} />
                <Result label="Output tax estimate" value={formatPrice(economics.metrics.outputTax)} detail="Not a tax filing" />
                <Result label="Landed cost" value={formatPrice(economics.metrics.landedCost)} />
                <Result label="Gross profit" value={formatPrice(economics.metrics.grossProfit)} detail={`${economics.metrics.grossMarginPercent}% gross margin`} />
                <Result label="Payment fee estimate" value={formatPrice(economics.metrics.paymentFee)} />
                <Result label="Contribution profit / unit" value={formatPrice(economics.metrics.contributionProfit)} detail={`${economics.metrics.contributionMarginPercent}% contribution margin`} />
                <Result label="Operating profit / unit" value={formatPrice(economics.metrics.operatingProfitPerUnit)} detail={`After ${formatPrice(economics.metrics.overheadPerUnit)} allocated overhead`} />
                {countDiscountAsMarketing && (
                  <Result
                    label="Promotion in marketing budget"
                    value={formatPrice(economics.metrics.monthlyMarketingBudget)}
                    detail={`${formatPrice(economics.metrics.marketingBudgetPerUnit)} per unit × ${monthlyUnits} planned units`}
                  />
                )}
                <Result label="Monthly break-even volume" value={economics.metrics.breakEvenUnits === null ? 'Not reached' : `${economics.metrics.breakEvenUnits.toLocaleString()} units`} />
                <Result label="Monthly contribution" value={formatPrice(economics.metrics.monthlyContributionAtExpectedVolume)} detail={`At ${monthlyUnits} units / month`} />
                <Result label="Monthly operating estimate" value={formatPrice(economics.metrics.monthlyOperatingProfitAtExpectedVolume)} />
              </div>

              {forecast.available ? (
                <div className="space-y-3 rounded-2xl border border-sky-100 bg-sky-50 p-4">
                  <div>
                    <h3 className="text-sm font-black text-slate-900">Observed-sales range · next-month scenario</h3>
                    <p className="mt-1 text-[10px] leading-relaxed text-slate-600">{forecast.basis}</p>
                  </div>
                  <div className="grid gap-2 sm:grid-cols-3">
                    {forecastRows.map(scenario => (
                      <Result
                        key={scenario.label}
                        label={scenario.label}
                        value={`${scenario.units.toLocaleString()} units`}
                        detail={`${formatPrice(scenario.contribution)} contribution at current inputs`}
                      />
                    ))}
                  </div>
                  {salesHistoryTruncated && <p className="text-[10px] font-semibold text-amber-800">History reached the processing limit; the displayed range may be incomplete.</p>}
                </div>
              ) : (
                <p className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600">{forecast.reason}</p>
              )}
            </>
          )}
        </>
      )}
    </Card>
  );
}
