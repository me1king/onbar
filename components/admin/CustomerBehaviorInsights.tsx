'use client';

import * as React from 'react';
import { Activity, Clock3, Package, ShieldCheck, ShoppingCart, Users } from 'lucide-react';
import { Card } from '@/components/ui/card';

export interface CustomerBehaviorData {
  windowDays: number;
  customerCount: number;
  segments: Array<{
    key: string;
    label: string;
    customers: number;
    optedInInAppMarketing: number;
    optedInPersonalizedMarketing: number;
  }>;
  cohorts: Array<{
    month: string;
    customers: number;
    repeatWithin30Days: number;
    repeatRateWithin30Days: number | null;
  }>;
  averageDaysBetweenOrders: number | null;
  topProducts: Array<{ name: string; units: number; customers: number }>;
  topCategories: Array<{ name: string; units: number; customers: number }>;
  privacyNote: string;
  funnel: {
    windowDays: number;
    available: boolean;
    reason: string | null;
    truncated: boolean;
    metrics: {
      visitorSessions: number;
      productViewSessions: number;
      cartSessions: number;
      checkoutSessions: number;
      purchaseSessions: number;
      productViewRate: number | null;
      cartRate: number | null;
      checkoutRate: number | null;
      purchaseRate: number | null;
    } | null;
  };
  outreach: {
    available: boolean;
    reason: string | null;
    optedInInAppMarketingCustomers: number;
    optedInPersonalizedMarketingCustomers: number;
  };
}

function percentage(value: number | null) {
  return value === null ? '—' : `${value.toFixed(1)}%`;
}

export default function CustomerBehaviorInsights({ data }: { data: CustomerBehaviorData }) {
  const atRisk = data.segments.find(segment => segment.key === 'atRisk');
  const funnel = data.funnel.metrics;

  return (
    <section className="space-y-5">
      <div>
        <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="flex items-center gap-2 text-[10px] font-black uppercase tracking-[0.18em] text-primary">
              <Users size={14} /> Customer behavior · last {data.windowDays} days
            </p>
            <h2 className="mt-2 text-xl font-black text-slate-900">RFM customer segments</h2>
          </div>
          <p className="text-xs text-slate-500">{data.customerCount.toLocaleString()} customers with completed orders</p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-5">
          {data.segments.map(segment => (
            <Card key={segment.key} className="rounded-2xl border-slate-100 bg-white p-4 shadow-sm">
              <p className="text-[10px] font-black uppercase tracking-widest text-slate-500">{segment.label}</p>
              <p className="mt-2 text-2xl font-black text-slate-900">{segment.customers.toLocaleString()}</p>
              <p className="mt-2 text-xs leading-relaxed text-slate-500">
                {segment.optedInInAppMarketing.toLocaleString()} opted into marketing + in-app messages
              </p>
              <p className="mt-1 text-[11px] text-slate-400">
                {segment.optedInPersonalizedMarketing.toLocaleString()} also allow personalization
              </p>
            </Card>
          ))}
        </div>
        <p className="mt-3 text-xs leading-relaxed text-slate-500">{data.privacyNote}</p>
      </div>

      <div className="grid gap-5 xl:grid-cols-2">
        <Card className="rounded-3xl border-slate-100 bg-white p-5 shadow-sm sm:p-7">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-50 text-indigo-700"><Clock3 size={19} /></span>
            <div>
              <h3 className="font-black text-slate-900">Repeat buying & retention cohorts</h3>
              <p className="mt-1 text-xs text-slate-500">Repeat interval and first-observed purchase cohorts</p>
            </div>
          </div>
          <div className="mt-5 rounded-2xl bg-slate-50 p-4">
            <p className="text-[9px] font-black uppercase tracking-widest text-slate-500">Average gap between completed orders</p>
            <p className="mt-2 text-xl font-black text-slate-900">
              {data.averageDaysBetweenOrders === null ? 'Not enough repeat orders' : `${data.averageDaysBetweenOrders} days`}
            </p>
          </div>
          {data.cohorts.length ? (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[380px] text-left text-sm">
                <thead className="text-[9px] uppercase tracking-widest text-slate-400">
                  <tr><th className="py-2">First observed</th><th className="py-2">Customers</th><th className="py-2">Repeated within 30d</th></tr>
                </thead>
                <tbody>
                  {data.cohorts.map(cohort => (
                    <tr key={cohort.month} className="border-t border-slate-100">
                      <td className="py-3 font-bold text-slate-700">{cohort.month}</td>
                      <td className="py-3 text-slate-600">{cohort.customers.toLocaleString()}</td>
                      <td className="py-3 font-bold text-slate-800">{percentage(cohort.repeatRateWithin30Days)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="mt-4 text-sm text-slate-500">No mature monthly cohort has at least three customers yet.</p>
          )}
          <p className="mt-3 text-[11px] leading-relaxed text-slate-400">
            Cohorts use the first completed order observed in the 12-month data window, not a verified lifetime first order.
          </p>
        </Card>

        <Card className="rounded-3xl border-slate-100 bg-white p-5 shadow-sm sm:p-7">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700"><Package size={19} /></span>
            <div>
              <h3 className="font-black text-slate-900">What customers buy</h3>
              <p className="mt-1 text-xs text-slate-500">Aggregated completed-order items; not inferred browsing interests</p>
            </div>
          </div>
          <div className="mt-5 grid gap-5 sm:grid-cols-2">
            {[
              { title: 'Popular products', items: data.topProducts },
              { title: 'Popular categories', items: data.topCategories }
            ].map(group => (
              <div key={group.title}>
                <h4 className="text-[9px] font-black uppercase tracking-widest text-slate-500">{group.title}</h4>
                {group.items.length ? (
                  <ul className="mt-3 space-y-2">
                    {group.items.map(item => (
                      <li key={item.name} className="flex items-center justify-between gap-3 rounded-xl bg-slate-50 px-3 py-2.5 text-xs">
                        <span className="min-w-0 truncate font-bold text-slate-700">{item.name}</span>
                        <span className="shrink-0 text-slate-500">{item.units} units · {item.customers} customers</span>
                      </li>
                    ))}
                  </ul>
                ) : <p className="mt-3 text-xs text-slate-500">No item has reached the privacy threshold.</p>}
              </div>
            ))}
          </div>
        </Card>
      </div>

      <div className="grid gap-5 xl:grid-cols-2">
        <Card className="rounded-3xl border-slate-100 bg-white p-5 shadow-sm sm:p-7">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-sky-50 text-sky-700"><ShoppingCart size={19} /></span>
            <div>
              <h3 className="font-black text-slate-900">Consented browse-to-buy funnel</h3>
              <p className="mt-1 text-xs text-slate-500">Public storefront sessions with analytics consent · last {data.funnel.windowDays} days</p>
            </div>
          </div>
          {data.funnel.available && funnel ? (
            <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-5">
              {[
                ['Visitors', funnel.visitorSessions, '100%'],
                ['Product views', funnel.productViewSessions, percentage(funnel.productViewRate)],
                ['Added to cart', funnel.cartSessions, percentage(funnel.cartRate)],
                ['Checkout', funnel.checkoutSessions, percentage(funnel.checkoutRate)],
                ['Purchased', funnel.purchaseSessions, percentage(funnel.purchaseRate)]
              ].map(([label, count, rate]) => (
                <div key={String(label)} className="rounded-2xl bg-slate-50 p-3">
                  <p className="text-[9px] font-black uppercase tracking-widest text-slate-500">{label}</p>
                  <p className="mt-2 text-lg font-black text-slate-900">{Number(count).toLocaleString()}</p>
                  <p className="mt-1 text-[10px] font-bold text-slate-500">{rate}</p>
                </div>
              ))}
            </div>
          ) : (
            <p role="status" className="mt-5 rounded-xl bg-amber-50 p-4 text-sm text-amber-900">
              {data.funnel.reason || 'Consent-filtered funnel data is not available.'}
            </p>
          )}
          {data.funnel.truncated && <p className="mt-3 text-xs text-amber-800">This report reached its processing limit; counts may be incomplete.</p>}
          <p className="mt-3 text-[11px] text-slate-400">Each rate is the percentage of consented visitor sessions that reached that step; it is not a user-level conversion prediction.</p>
        </Card>

        <Card className="rounded-3xl border-slate-100 bg-white p-5 shadow-sm sm:p-7">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-50 text-amber-700"><ShieldCheck size={19} /></span>
            <div>
              <h3 className="font-black text-slate-900">Consent-aware outreach ideas</h3>
              <p className="mt-1 text-xs text-slate-500">Counts only; this report does not send messages</p>
            </div>
          </div>
          {data.outreach.available ? (
            <>
              <div className="mt-5 grid grid-cols-2 gap-3">
                <div className="rounded-2xl bg-slate-50 p-4">
                  <p className="text-[9px] font-black uppercase tracking-widest text-slate-500">In-app marketing eligible</p>
                  <p className="mt-2 text-2xl font-black text-slate-900">{data.outreach.optedInInAppMarketingCustomers.toLocaleString()}</p>
                  <p className="mt-1 text-[10px] text-slate-500">Marketing + in-app consent</p>
                </div>
                <div className="rounded-2xl bg-slate-50 p-4">
                  <p className="text-[9px] font-black uppercase tracking-widest text-slate-500">Personalized marketing eligible</p>
                  <p className="mt-2 text-2xl font-black text-slate-900">{data.outreach.optedInPersonalizedMarketingCustomers.toLocaleString()}</p>
                  <p className="mt-1 text-[10px] text-slate-500">Also opted into personalization</p>
                </div>
              </div>
              <p className="mt-4 text-sm leading-relaxed text-slate-600">
                {atRisk?.optedInInAppMarketing
                  ? `${atRisk.optedInInAppMarketing.toLocaleString()} at-risk customers are eligible for an in-app win-back message; personalize it only for the ${atRisk.optedInPersonalizedMarketing.toLocaleString()} who also consented to personalization.`
                  : 'No at-risk customers with the required marketing and in-app consent are currently recorded.'}
              </p>
            </>
          ) : (
            <p role="status" className="mt-5 rounded-xl bg-amber-50 p-4 text-sm text-amber-900">
              {data.outreach.reason || 'Consent-based outreach eligibility is unavailable.'}
            </p>
          )}
          <p className="mt-3 text-[11px] leading-relaxed text-slate-400">
            Do not export or contact customers from these aggregate counts. Re-check current consent and channel-specific opt-outs in the campaign sender before each send.
          </p>
        </Card>
      </div>

      <p className="flex items-center gap-2 text-[11px] leading-relaxed text-slate-400">
        <Activity size={14} className="shrink-0" />
        Insights use recorded orders and opted-in analytics only. No raw browsing identity or precise location is shown here.
      </p>
    </section>
  );
}
