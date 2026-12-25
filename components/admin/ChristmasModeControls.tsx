'use client';

import { useEffect, useRef, useState } from 'react';
import { CalendarDays, Music2, Save, Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { getSupportedAudioFormat, hasValidAudioSignature } from '@/lib/audioFileValidation';
import { supabase } from '@/lib/supabaseClient';
import {
    CHRISTMAS_MOMENTS,
    CHRISTMAS_THEMES,
    getKenyaCalendarDate,
    isValidChristmasMusicUrl,
    isChristmasModeActive,
    type ChristmasModeSettings,
    type ChristmasMomentKey,
    type ChristmasThemeKey
} from '@/lib/christmasMode';

const GROUPS = ['Storefront', 'Shopping', 'Orders'] as const;
const MAX_TRACK_BYTES = 20 * 1024 * 1024;

async function readUploadResponse(response: Response) {
    const text = await response.text();
    try {
        const parsed: unknown = JSON.parse(text);
        if (typeof parsed !== 'object' || parsed === null) throw new Error('Invalid upload response.');
        return parsed as { path?: unknown; token?: unknown; url?: unknown; error?: unknown };
    } catch {
        if (response.status === 413 || /request entity too large/i.test(text)) {
            throw new Error('The upload setup request was rejected as too large. Reload and retry; if it continues, check the server or proxy configuration.');
        }
        throw new Error(`The upload service returned an unexpected response (HTTP ${response.status}).`);
    }
}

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
    const [uploadingMusic, setUploadingMusic] = useState(false);
    const [musicUploadError, setMusicUploadError] = useState('');
    const musicFileRef = useRef<HTMLInputElement>(null);

    useEffect(() => setDraft(value), [value]);

    const uploadChristmasTrack = async (file?: File) => {
        if (!file) return;
        const audioFormat = getSupportedAudioFormat(file.type, file.name);
        if (!audioFormat) {
            setMusicUploadError('Choose an MP3, M4A, OGG, or WAV audio file.');
            return;
        }
        if (file.size > MAX_TRACK_BYTES) {
            setMusicUploadError('The music track must be 20 MB or smaller.');
            return;
        }
        if (!supabase) {
            setMusicUploadError('Media storage is not configured, so the track could not be uploaded.');
            return;
        }
        setUploadingMusic(true);
        setMusicUploadError('');
        try {
            const signature = new Uint8Array(await file.slice(0, 12).arrayBuffer());
            if (!hasValidAudioSignature(audioFormat.contentType, signature)) {
                throw new Error('The audio contents do not match the selected file type.');
            }
            const response = await fetch('/api/admin/christmas-music', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    fileName: file.name,
                    fileType: file.type,
                    fileSize: file.size,
                    signature: Array.from(signature)
                })
            });
            const result = await readUploadResponse(response);
            if (!response.ok) {
                throw new Error(typeof result.error === 'string' ? result.error : 'The Christmas track could not be uploaded.');
            }
            if (typeof result.path !== 'string' || typeof result.token !== 'string') {
                throw new Error('Storage did not return secure upload details.');
            }
            const musicUrl = result.url;
            if (typeof musicUrl !== 'string') throw new Error('Storage did not return a public music URL.');
            const { error } = await supabase.storage.from('onlinebar-assets').uploadToSignedUrl(
                result.path,
                result.token,
                file.slice(0, file.size, audioFormat.contentType),
                { cacheControl: '3600' }
            );
            if (error) throw error;
            setDraft(current => ({
                ...current,
                musicUrl,
                musicEnabled: true
            }));
        } catch (error) {
            console.error('[ChristmasMode] Could not upload the Christmas track:', error);
            const message = error instanceof Error ? error.message : 'The Christmas track could not be uploaded.';
            setMusicUploadError(/mime type .* (is )?not supported/i.test(message)
                ? 'Supabase Storage is blocking audio uploads. Run supabase/CHRISTMAS_MUSIC_STORAGE_MIGRATION.sql in the Supabase SQL Editor, then retry.'
                : /too large|payload/i.test(message)
                    ? 'Supabase Storage rejected this track size. Check that the bucket allows audio files up to 20 MB.'
                    : message);
        } finally {
            setUploadingMusic(false);
            if (musicFileRef.current) musicFileRef.current.value = '';
        }
    };

    const updateMoment = (key: ChristmasMomentKey, enabled: boolean) => {
        setDraft(current => ({ ...current, moments: { ...current.moments, [key]: enabled } }));
    };

    const updateAllowedTheme = (key: ChristmasThemeKey, enabled: boolean) => {
        setDraft(current => {
            const allowedThemes = enabled
                ? [...current.allowedThemes, key]
                : current.allowedThemes.filter(theme => theme !== key);
            if (!allowedThemes.length) return current;
            return {
                ...current,
                allowedThemes,
                theme: allowedThemes.includes(current.theme) ? current.theme : allowedThemes[0]
            };
        });
    };

    const today = getKenyaCalendarDate();
    const activeStatus = !draft.enabled
        ? 'Off'
        : draft.startsOn && today < draft.startsOn
            ? `Scheduled from ${draft.startsOn}`
            : draft.endsOn && today > draft.endsOn
                ? `Schedule ended ${draft.endsOn}`
                : isChristmasModeActive(draft) ? 'Live now' : 'Scheduled';
    const musicUrlIsValid = isValidChristmasMusicUrl(draft.musicUrl);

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

            <section aria-labelledby="christmas-themes-title" className="space-y-4 rounded-2xl border border-white/15 bg-white/5 p-4">
                <div>
                    <h3 id="christmas-themes-title" className="text-sm font-black uppercase text-amber-100">Storefront themes</h3>
                    <p className="mt-1 text-xs leading-5 text-emerald-50/70">
                        Choose the default look and whitelist the light palettes customers may switch between. Snow, lights, music, and animations stay under your controls below.
                    </p>
                </div>
                <label className="grid max-w-lg gap-2 text-xs font-bold uppercase tracking-wider text-amber-100">
                    Default theme
                    <select
                        value={draft.theme}
                        disabled={saving}
                        onChange={event => {
                            const selectedTheme = CHRISTMAS_THEMES.find(theme => theme.key === event.target.value)?.key;
                            if (selectedTheme && draft.allowedThemes.includes(selectedTheme)) {
                                setDraft(current => ({ ...current, theme: selectedTheme }));
                            }
                        }}
                        className="min-h-11 rounded-xl border border-white/20 bg-white px-3 text-sm font-semibold normal-case text-slate-900"
                    >
                        {CHRISTMAS_THEMES.filter(theme => draft.allowedThemes.includes(theme.key)).map(theme => (
                            <option key={theme.key} value={theme.key}>{theme.label}</option>
                        ))}
                    </select>
                </label>
                <fieldset className="grid gap-2 sm:grid-cols-2">
                    <legend className="mb-2 text-xs font-bold text-emerald-50">Allow customers to choose:</legend>
                    {CHRISTMAS_THEMES.map(theme => {
                        const checked = draft.allowedThemes.includes(theme.key);
                        return (
                            <label key={theme.key} className="flex min-h-12 items-center gap-3 rounded-xl border border-white/10 bg-white/5 px-3 text-xs font-semibold text-emerald-50">
                                <input
                                    type="checkbox"
                                    checked={checked}
                                    disabled={saving || (checked && draft.allowedThemes.length === 1)}
                                    onChange={event => updateAllowedTheme(theme.key, event.target.checked)}
                                    className="h-4 w-4 shrink-0 accent-amber-300"
                                />
                                <span>
                                    <span className="block">{theme.label}</span>
                                    <span className="mt-0.5 block text-[10px] font-medium text-emerald-50/65">{theme.description}</span>
                                </span>
                            </label>
                        );
                    })}
                </fieldset>
            </section>

            <section aria-labelledby="christmas-music-title" className="space-y-4 rounded-2xl border border-white/15 bg-white/5 p-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                        <h3 id="christmas-music-title" className="flex items-center gap-2 text-sm font-black uppercase text-amber-100">
                            <Music2 aria-hidden="true" className="h-4 w-4" /> Christmas music
                        </h3>
                        <p className="mt-1 text-xs leading-5 text-emerald-50/70">
                            Upload an MP3, M4A, OGG, or WAV up to 20 MB, or paste a public audio URL. This soundtrack appears only on Find Your Pour during active Christmas dates. Visitors tap the small music button to expand the player, then tap Play; playback fades in over five seconds.
                        </p>
                    </div>
                    <label className="inline-flex min-h-11 shrink-0 items-center gap-3 rounded-xl border border-white/15 bg-white/5 px-3 text-xs font-semibold text-emerald-50">
                        <input
                            type="checkbox"
                            role="switch"
                            aria-label="Enable Christmas music on Find Your Pour"
                            checked={draft.musicEnabled}
                            disabled={saving}
                            onChange={event => setDraft(current => ({ ...current, musicEnabled: event.target.checked }))}
                            className="h-4 w-4 accent-amber-300"
                        />
                        {draft.musicEnabled ? 'Enabled on quiz' : 'Off'}
                    </label>
                </div>

                <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
                    <Input
                        type="url"
                        aria-label="Christmas music track URL"
                        placeholder="https://... (public MP3/M4A/OGG/WAV URL)"
                        value={draft.musicUrl}
                        maxLength={2048}
                        disabled={saving || uploadingMusic}
                        onChange={event => setDraft(current => ({ ...current, musicUrl: event.target.value }))}
                        className="min-h-11 border-white/20 bg-white text-slate-900 placeholder:text-slate-500"
                    />
                    <Button
                        type="button"
                        disabled={saving || uploadingMusic}
                        onClick={() => musicFileRef.current?.click()}
                        className="min-h-11 rounded-xl bg-white px-4 font-bold text-emerald-950 hover:bg-amber-100"
                    >
                        <Upload aria-hidden="true" className="mr-2 h-4 w-4" />
                        {uploadingMusic ? 'Uploading…' : 'Upload track'}
                    </Button>
                    <input
                        ref={musicFileRef}
                        type="file"
                        accept=".mp3,.m4a,.ogg,.wav,audio/mpeg,audio/mp4,audio/ogg,audio/wav"
                        className="sr-only"
                        aria-label="Choose Christmas music file"
                        onChange={event => { void uploadChristmasTrack(event.target.files?.[0]); }}
                    />
                </div>

                {musicUploadError && <p role="alert" className="text-xs font-semibold text-rose-200">{musicUploadError}</p>}
                {!musicUrlIsValid && <p role="alert" className="text-xs font-semibold text-rose-200">Enter a public HTTPS audio URL.</p>}

                {draft.musicUrl && (
                    <audio
                        controls
                        preload="none"
                        src={draft.musicUrl}
                        className="h-10 w-full"
                        aria-label="Preview Christmas music track"
                    />
                )}

                <label className="grid gap-2 text-xs font-bold uppercase tracking-wider text-amber-100">
                    <span>Maximum playback volume: {Math.round(draft.musicVolume * 100)}%</span>
                    <input
                        type="range"
                        min="0.1"
                        max="0.7"
                        step="0.05"
                        value={draft.musicVolume}
                        disabled={saving}
                        onChange={event => setDraft(current => ({ ...current, musicVolume: Number(event.target.value) }))}
                        className="w-full accent-amber-300"
                    />
                </label>
            </section>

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
                    disabled={saving || Boolean(draft.startsOn && draft.endsOn && draft.startsOn > draft.endsOn) || !musicUrlIsValid}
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
