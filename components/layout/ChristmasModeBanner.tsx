import Link from 'next/link';
import { ArrowRight, Gift, Sparkles } from 'lucide-react';

export default function ChristmasModeBanner() {
    return (
        <aside
            aria-label="Christmas at Online Bar"
            className="relative isolate overflow-hidden border-b border-emerald-900/10 bg-gradient-to-r from-emerald-50 via-amber-50 to-rose-50 px-4 py-3 text-emerald-950"
        >
            <div aria-hidden="true" className="pointer-events-none absolute -left-8 -top-10 h-24 w-24 rounded-full bg-rose-300/35 blur-2xl" />
            <div aria-hidden="true" className="pointer-events-none absolute -right-8 -bottom-12 h-28 w-28 rounded-full bg-amber-300/35 blur-2xl" />
            <div className="relative mx-auto flex max-w-7xl items-center justify-between gap-3">
                <div className="flex min-w-0 items-center gap-3">
                    <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-emerald-900/10 bg-white/75 text-emerald-800">
                        <Gift aria-hidden="true" className="h-4 w-4" />
                    </span>
                    <div className="min-w-0">
                        <p className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-[0.16em] sm:text-xs">
                            Christmas at Online Bar
                            <Sparkles aria-hidden="true" className="h-3.5 w-3.5 text-amber-600" />
                        </p>
                        <p className="hidden truncate text-xs text-emerald-900/75 sm:block">
                            Find something for the celebrations, gatherings, and gifts.
                        </p>
                    </div>
                </div>
                <Link
                    href="/gifting"
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-emerald-900/20 px-3 py-2 text-[9px] font-black uppercase tracking-wider text-emerald-950 transition-colors hover:bg-white/75 sm:px-4 sm:text-[10px]"
                >
                    Explore gifts
                    <ArrowRight aria-hidden="true" className="h-3.5 w-3.5" />
                </Link>
            </div>
        </aside>
    );
}
