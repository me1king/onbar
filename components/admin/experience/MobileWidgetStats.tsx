'use client';

import * as React from 'react';
import { Smartphone, AlertCircle } from 'lucide-react';
import { Card } from '@/components/ui/card';

interface MobileWidget {
    id: string;
    title: string;
}

interface WidgetConversionStats {
    visits: number;
    convertedSessions: number;
    orders: number;
    revenue: number;
}

interface InstallStats {
    installs: number;
    promptViews: number;
    promptClicks: number;
    promptDismissals: number;
}

export default function MobileWidgetStats() {
    const [widgets, setWidgets] = React.useState<MobileWidget[]>([]);
    const [conversions, setConversions] = React.useState<Record<string, WidgetConversionStats>>({});
    const [installStats, setInstallStats] = React.useState<InstallStats>({
        installs: 0,
        promptViews: 0,
        promptClicks: 0,
        promptDismissals: 0
    });
    const [loading, setLoading] = React.useState(true);
    const [error, setError] = React.useState<string | null>(null);
    const [analyticsError, setAnalyticsError] = React.useState<string | null>(null);
    const [conversionError, setConversionError] = React.useState<string | null>(null);
    const [ordersTruncated, setOrdersTruncated] = React.useState(false);

    React.useEffect(() => {
        async function fetchWidgets() {
            try {
                const response = await fetch('/api/admin/mobile-widgets', { cache: 'no-store' });
                const result = await response.json() as {
                    widgets?: MobileWidget[];
                    conversions?: Record<string, WidgetConversionStats>;
                    installStats?: InstallStats;
                    analyticsError?: string | null;
                    conversionError?: string | null;
                    ordersTruncated?: boolean;
                    error?: string;
                };
                if (!response.ok) throw new Error(result.error || 'Mobile widget configuration could not be loaded.');
                setWidgets((result.widgets || []).map(widget => ({ id: widget.id, title: widget.title })));
                setConversions(result.conversions || {});
                setInstallStats(result.installStats || {
                    installs: 0,
                    promptViews: 0,
                    promptClicks: 0,
                    promptDismissals: 0
                });
                setAnalyticsError(result.analyticsError || null);
                setConversionError(result.conversionError || null);
                setOrdersTruncated(result.ordersTruncated === true);
            } catch (err) {
                console.error('Unable to load mobile widget configuration:', err);
                setError(err instanceof Error ? err.message : 'Mobile widget configuration could not be loaded.');
            }
            setLoading(false);
        }

        fetchWidgets();
    }, []);

    if (loading) return <div className="h-64 bg-slate-50 rounded-[3rem] animate-pulse" />;

    return (
        <Card className="p-8 rounded-[3rem] bg-white border border-slate-100 shadow-sm space-y-8 text-left">
            <header className="flex items-center gap-3">
                <div className="h-10 w-10 rounded-xl bg-indigo-50 flex items-center justify-center text-indigo-600">
                    <Smartphone size={20} />
                </div>
                <div>
                    <h2 className="text-xl font-black uppercase tracking-tighter text-foreground leading-none">Widget Analytics</h2>
                    <p className="text-[9px] font-black text-slate-400 uppercase tracking-widest">Performance event tracking</p>
                </div>
            </header>

            {error && (
                <div role="alert" className="flex items-start gap-2 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-xs font-semibold text-rose-700">
                    <AlertCircle size={16} className="shrink-0" />
                    <span>{error}</span>
                </div>
            )}

            {analyticsError && (
                <div role="alert" className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs font-semibold text-amber-900">
                    Install or visit analytics are partially unavailable: {analyticsError}
                </div>
            )}
            {conversionError && (
                <div role="alert" className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs font-semibold text-amber-900">
                    Paid-order attribution is unavailable: {conversionError}
                </div>
            )}
            {ordersTruncated && (
                <div role="alert" className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs font-semibold text-amber-900">
                    The 20,000-order reporting limit was reached; attributed order totals may be incomplete.
                </div>
            )}

            <div className="rounded-2xl border border-indigo-100 bg-indigo-50 p-5">
                <p className="text-[9px] font-black uppercase tracking-widest text-indigo-500">Consent-based install funnel</p>
                <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
                    {[
                        { label: 'Prompt views', value: installStats.promptViews },
                        { label: 'Prompt clicks', value: installStats.promptClicks },
                        { label: 'Dismissals', value: installStats.promptDismissals },
                        { label: 'Install completions', value: installStats.installs }
                    ].map(metric => (
                        <div key={metric.label} className="min-w-0 rounded-xl bg-white/80 p-3">
                            <p className="text-[8px] font-black uppercase tracking-wide text-indigo-500">{metric.label}</p>
                            <p className="mt-1 break-words text-xl font-black text-indigo-950">{metric.value.toLocaleString()}</p>
                        </div>
                    ))}
                </div>
                <p className="mt-2 text-[10px] leading-relaxed text-indigo-800">
                    Install completion is recorded after a supported browser install or when the installed app is opened. Counts require analytics consent; browser storage suppresses repeat install events.
                </p>
            </div>

            {widgets.length === 0 && !error ? (
                <p className="py-6 text-center text-sm font-semibold text-slate-500">No mobile widgets are configured.</p>
            ) : (
                <div className="space-y-3">
                    {widgets.map(widget => (
                        <div key={widget.id} className="rounded-2xl border border-slate-100 bg-slate-50 p-4">
                            <p className="truncate text-xs font-black uppercase text-foreground">{widget.title}</p>
                            <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
                                {[
                                    { label: 'Attributed visits', value: (conversions[widget.id]?.visits || 0).toLocaleString() },
                                    { label: 'Paid orders', value: (conversions[widget.id]?.orders || 0).toLocaleString() },
                                    {
                                        label: 'Visit-to-order rate',
                                        value: conversions[widget.id]?.visits
                                            ? `${(conversions[widget.id].convertedSessions / conversions[widget.id].visits * 100).toFixed(1)}%`
                                            : '—'
                                    },
                                    { label: 'Paid revenue', value: `KSh ${(conversions[widget.id]?.revenue || 0).toLocaleString()}` }
                                ].map(metric => (
                                    <div key={metric.label} className="min-w-0 rounded-xl bg-white p-3">
                                        <p className="text-[8px] font-black uppercase tracking-wide text-slate-400">{metric.label}</p>
                                        <p className="mt-1 break-words text-sm font-black text-slate-800">{metric.value}</p>
                                    </div>
                                ))}
                            </div>
                        </div>
                    ))}
                </div>
            )}

            <p className="border-t border-slate-100 pt-5 text-[9px] font-black uppercase text-slate-400">
                {widgets.length.toLocaleString()} configured widgets · visits and revenue require analytics consent
            </p>
            <p className="text-[10px] leading-relaxed text-slate-500">
                Attributed visits are consented storefront sessions opened from a widget link, not raw impressions or taps. Mobile browsers do not expose native home-screen widget impressions to this website.
            </p>
        </Card>
    );
}
