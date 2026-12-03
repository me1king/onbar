'use client';

import { useEffect, useState } from 'react';
import { CalendarDays, Save } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import {
    CHRISTMAS_MOMENTS,
    getKenyaCalendarDate,
    isChristmasModeActive,
    type ChristmasModeSettings,
    type ChristmasMomentKey
} from '@/lib/christmasMode';

const GROUPS = ['Storefront', 'Shopping', 'Orders'] as const;

export default function ChristmasModeControls({
    value,
    saving,
    onSave
}: {
    value: ChristmasModeSettings;
    saving: boolean;
    onSave: (settings: ChristmasModeSettings) => void;
}) {
    const [draft, setDraft] = useState(value);

    useEffect(() => setDraft(value), [value]);

    const updateMoment = (key: ChristmasMomentKey, enabled: boolean) => {
        setDraft(current => ({ ...current, moments: { ...current.moments, [key]: enabled } }));
    };

    const today = getKenyaCalendarDate();
    const activeStatus = !draft.enabled
        ? 'Off'
        : draft.startsOn && today < draft.startsOn
            ? `Scheduled from ${draft.startsOn}`
            : draft.endsOn && today > draft.endsOn
                ? `Schedule ended ${draft.endsOn}`
                : isChristmasModeActive(draft) ? 'Live now' : 'Scheduled';

    return (
        <Card className="space-y-7 rounded-[2rem] border border-emerald-900/15 bg-gradient-to-br from-emerald-950 to-emerald-900 p-6 text-white shadow-sm sm:p-8">
            <div className="flex flex-col gap-5 sm:flex-row sm:items-start sm:justify-between">
                <div className="max-w-2xl">
                    <h2 className="flex items-center gap-3 text-xl font-black uppercase">
                        <span aria-hidden="true">🎄</span> Christmas controls
                    </h2>
                    <p className="mt-2 text-sm text-emerald-50/75">
                        Schedule the season for Kenya and choose exactly which Christmas moments customers see. No discounts are created by these controls.
                    </p>
                    <p className="mt-3 text-xs font-bold uppercase tracking-wider text-amber-200">Status: {activeStatus}</p>
                </div>
                <label className="inline-flex min-h-12 shrink-0 items-center gap-3 rounded-2xl border border-white/20 bg-white/10 px-4 text-sm font-bold">
                    <input
                        type="checkbox"
                        role="switch"
                        aria-label="Enable Christmas mode"
                        checked={draft.enabled}
                        disabled={saving}
                        onChange={event => setDraft(current => ({ ...current, enabled: event.target.checked }))}
                        className="h-5 w-5 accent-amber-300"
                    />
                    {draft.enabled ? 'Enabled' : 'Enable mode'}
                </label>
            </div>

            <div className="grid gap-4 rounded-2xl border border-white/15 bg-white/5 p-4 sm:grid-cols-2">
                <label className="grid gap-2 text-xs font-bold uppercase tracking-wider text-amber-100">
                    <span className="flex items-center gap-2"><CalendarDays className="h-4 w-4" /> Starts on (Nairobi time)</span>
                    <input
                        type="date"
                        value={draft.startsOn}
                        disabled={saving}
                        onChange={event => setDraft(current => ({ ...current, startsOn: event.target.value }))}
                        className="min-h-11 rounded-xl border border-white/20 bg-white px-3 text-sm font-semibold normal-case text-slate-900"
                    />
                </label>
                <label className="grid gap-2 text-xs font-bold uppercase tracking-wider text-amber-100">
                    <span className="flex items-center gap-2"><CalendarDays className="h-4 w-4" /> Ends on (Nairobi time)</span>
                    <input
                        type="date"
                        value={draft.endsOn}
                        min={draft.startsOn || undefined}
                        disabled={saving}
                        onChange={event => setDraft(current => ({ ...current, endsOn: event.target.value }))}
                        className="min-h-11 rounded-xl border border-white/20 bg-white px-3 text-sm font-semibold normal-case text-slate-900"
                    />
                </label>
                <p className="text-xs leading-5 text-emerald-50/70 sm:col-span-2">
                    Leave either date blank for an open-ended schedule. Seasonal features turn off automatically outside this range.
                </p>
            </div>

            <div className="grid gap-6 lg:grid-cols-3">
                {GROUPS.map(group => (
                    <fieldset key={group} className="space-y-3">
                        <legend className="mb-3 text-xs font-black uppercase tracking-[0.18em] text-amber-200">{group}</legend>
                        {CHRISTMAS_MOMENTS.filter(moment => moment.group === group).map(moment => (
                            <label key={moment.key} className="flex min-h-11 items-center gap-3 rounded-xl border border-white/10 bg-white/5 px-3 text-xs font-semibold text-emerald-50">
                                <input
                                    type="checkbox"
                                    checked={draft.moments[moment.key]}
                                    disabled={saving}
                                    onChange={event => updateMoment(moment.key, event.target.checked)}
                                    className="h-4 w-4 shrink-0 accent-amber-300"
                                />
                                {moment.label}
                            </label>
                        ))}
                    </fieldset>
                ))}
            </div>

            <div className="flex justify-end border-t border-white/15 pt-5">
                <Button
                    type="button"
                    disabled={saving || Boolean(draft.startsOn && draft.endsOn && draft.startsOn > draft.endsOn)}
                    onClick={() => onSave(draft)}
                    className="min-h-11 rounded-xl bg-amber-100 px-5 font-black text-emerald-950 hover:bg-amber-200"
                >
                    <Save className="mr-2 h-4 w-4" />
                    {saving ? 'Publishing…' : 'Publish Christmas controls'}
                </Button>
            </div>
        </Card>
    );
}
