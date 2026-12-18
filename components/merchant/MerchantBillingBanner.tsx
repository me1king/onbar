import Link from 'next/link';
import { ArrowRight, CalendarDays } from 'lucide-react';
import {
  getExpectedMerchantPilotReviews,
  MERCHANT_TRIAL_DAYS
} from '@/lib/merchantBilling';

export default function MerchantBillingBanner() {
  return (
    <aside className="relative z-40 border-b border-emerald-200 bg-emerald-50 px-4 py-3 text-emerald-950 sm:px-6">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3">
        <p className="flex items-center gap-2 text-sm font-semibold">
          <CalendarDays size={17} className="shrink-0 text-emerald-700" />
          <span><strong>Admin-approved pilot offers may include a {MERCHANT_TRIAL_DAYS}-day trial in exchange for {getExpectedMerchantPilotReviews(MERCHANT_TRIAL_DAYS)} weekly reviews.</strong> Self-service plans are prepaid monthly at the listed price.</span>
        </p>
        <Link href="/merchant/billing" className="inline-flex items-center gap-1 text-xs font-black uppercase tracking-wide text-emerald-900 underline underline-offset-2">
          See plans, benefits &amp; billing <ArrowRight size={14} />
        </Link>
      </div>
    </aside>
  );
}
