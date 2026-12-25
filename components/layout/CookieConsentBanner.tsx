'use client';

import React, { useEffect, useState } from 'react';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { ShieldCheck, Settings } from 'lucide-react';
import { cn } from '@/lib/utils';
import { getLocalConsent, updateConsent, ConsentPreferences } from '@/lib/consentService';

const REJECT_OPTIONAL: ConsentPreferences = {
    necessary: true,
    analytics: false,
    personalization: false,
    merchant_personalization: false,
    marketing: false
};

const preferenceOptions: Array<{
    id: Exclude<keyof ConsentPreferences, 'necessary'>;
    label: string;
    description: string;
}> = [
    {
        id: 'analytics',
        label: 'Site analytics',
        description: 'Record pages, product views, cart activity, and scroll depth to improve the service.'
    },
    {
        id: 'personalization',
        label: 'My recommendations',
        description: 'Use your activity to personalize your own product feed.'
    },
    {
        id: 'merchant_personalization',
        label: 'Merchant product insights',
        description: 'Allow merchants to use your product interests in privacy-protected aggregates for relevant in-app offers. They do not see your name or individual browsing history.'
    },
    {
        id: 'marketing',
        label: 'Promotional messages',
        description: 'Allow promotional communications. In-app offers also require promotional notifications to be enabled in your profile.'
    }
];

export default function CookieConsentBanner({ compactLauncher = false }: { compactLauncher?: boolean }) {
    const [isVisible, setIsVisible] = useState(false);
    const [showSettings, setShowSettings] = useState(false);
    const [prefs, setPrefs] = useState<ConsentPreferences>(getLocalConsent());
    const [sessionReplayAllowed, setSessionReplayAllowed] = useState(false);
    const [saveError, setSaveError] = useState('');

    useEffect(() => {
        const saved = localStorage.getItem('ob_user_consent');
        let hasSavedChoice = false;
        if (saved) {
            try {
                const parsed: unknown = JSON.parse(saved);
                hasSavedChoice = typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed);
            } catch (error) {
                console.warn('[Consent] Saved privacy choice is invalid; ask the customer again:', error);
            }
        }
        const currentPrefs = getLocalConsent();
        setPrefs(currentPrefs);
        setSessionReplayAllowed(
            currentPrefs.analytics && localStorage.getItem('ob_session_replay_consent') === 'true'
        );
        setIsVisible(!hasSavedChoice);
    }, []);

    const saveConsent = async (nextPrefs: ConsentPreferences, allowReplay: boolean) => {
        setSaveError('');
        const normalizedPrefs: ConsentPreferences = {
            necessary: true,
            analytics: nextPrefs.analytics === true,
            personalization: nextPrefs.personalization === true,
            merchant_personalization: nextPrefs.merchant_personalization === true,
            marketing: nextPrefs.marketing === true
        };
        const replayChoice = normalizedPrefs.analytics && allowReplay;
        const sync = updateConsent(normalizedPrefs);
        setPrefs(normalizedPrefs);
        setSessionReplayAllowed(replayChoice);
        setIsVisible(false);
        setShowSettings(false);

        try {
            localStorage.setItem('ob_session_replay_consent', String(replayChoice));
        } catch (error) {
            console.error('[Consent] Could not save the session replay preference:', error);
            setSaveError('Your privacy choices were applied for this visit, but could not be fully saved on this device.');
        }

        try {
            await sync;
        } catch (error) {
            console.error('[Consent] Could not sync privacy preferences:', error);
            setSaveError(error instanceof Error
                ? `Your choice is saved on this device, but could not be synced to your account. ${error.message}`
                : 'Your choice is saved on this device, but could not be synced to your account. Check your connection and try again.');
        }
    };

    const handleAcceptOptional = () => {
        void saveConsent({
            necessary: true,
            analytics: true,
            personalization: true,
            merchant_personalization: true,
            marketing: true
        }, false);
    };

    const handleRejectOptional = () => {
        void saveConsent(REJECT_OPTIONAL, false);
    };

    const handleSaveSelection = () => {
        void saveConsent(prefs, sessionReplayAllowed);
    };

    if (!isVisible) {
        if (compactLauncher) {
            return (
                <div className="fixed bottom-[calc(1rem+env(safe-area-inset-bottom))] right-4 z-[2000] flex max-w-[min(24rem,calc(100vw-2rem))] flex-col items-end gap-2">
                    {saveError && <p role="status" className="rounded-lg bg-white p-3 text-xs text-rose-800 shadow-lg">{saveError}</p>}
                    <button
                        type="button"
                        onClick={() => setIsVisible(true)}
                        aria-label="Privacy settings"
                        title="Privacy settings"
                        className="grid h-10 w-10 place-items-center rounded-full border border-slate-200 bg-white text-slate-600 shadow-lg hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                    >
                        <Settings size={17} aria-hidden="true" />
                    </button>
                </div>
            );
        }
        return (
            <div className="fixed bottom-[calc(6rem+env(safe-area-inset-bottom))] right-4 z-[2000] flex max-w-[min(24rem,calc(100vw-2rem))] flex-col items-end gap-2 sm:bottom-24 sm:right-6">
                {saveError && <p role="status" className="rounded-lg bg-white p-3 text-xs text-rose-800 shadow-lg">{saveError}</p>}
                <button
                    type="button"
                    onClick={() => setIsVisible(true)}
                    className="rounded-full border border-slate-200 bg-white px-3 py-2 text-[10px] font-black uppercase tracking-wide text-slate-600 shadow-lg hover:bg-slate-50"
                >
                    Privacy settings
                </button>
            </div>
        );
    }

    return (
        <div className="fixed inset-x-0 bottom-0 z-[3000] px-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] sm:px-6">
            <Card
                role="dialog"
                aria-labelledby="cookie-consent-title"
                aria-describedby="cookie-consent-description"
                className="mx-auto max-h-[85dvh] w-full max-w-3xl overflow-y-auto rounded-2xl border border-slate-200 bg-white p-4 text-foreground shadow-2xl sm:p-6"
            >
                <div className="flex items-start gap-3">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
                        <ShieldCheck size={22} />
                    </div>
                    <div className="min-w-0 flex-1">
                        <h2 id="cookie-consent-title" className="text-lg font-black">Your privacy choices</h2>
                        <p id="cookie-consent-description" className="mt-2 text-sm leading-6 text-slate-600">
                            Optional analytics can record product views, cart activity, and scroll depth to improve OnBar. If you separately allow merchant product insights, participating merchants may use privacy-protected interest summaries to prepare relevant in-app offers; they do not receive your name or individual browsing history. You can browse and shop without opting in, and change your choice any time in Privacy settings.
                        </p>
                        <p className="mt-2 text-xs leading-5 text-slate-500">
                            Necessary storage keeps the site and your privacy choice working. Optional analytics and product-interest collection stay off unless you choose them. Masked session replay is separate and off by default.
                        </p>
                    </div>
                </div>

                <div className="mt-4 grid gap-2 sm:grid-cols-3">
                    <Button
                        type="button"
                        onClick={handleAcceptOptional}
                        className="min-h-11 rounded-xl bg-primary text-xs font-black text-white hover:bg-primary/90"
                    >
                        Accept optional
                    </Button>
                    <Button
                        type="button"
                        variant="outline"
                        onClick={handleRejectOptional}
                        className="min-h-11 rounded-xl border-slate-300 text-xs font-black text-slate-700"
                    >
                        Reject optional
                    </Button>
                    <Button
                        type="button"
                        variant="ghost"
                        onClick={() => setShowSettings(value => !value)}
                        aria-expanded={showSettings}
                        className="min-h-11 rounded-xl text-xs font-black text-slate-600"
                    >
                        <Settings size={15} className="mr-2" />
                        {showSettings ? 'Hide choices' : 'Customize'}
                    </Button>
                </div>

                {showSettings && (
                    <div className="mt-4 space-y-3 border-t border-slate-100 pt-4">
                        <div className="rounded-xl border border-slate-100 bg-slate-50 p-3">
                            <p className="text-sm font-bold text-slate-700">Necessary storage</p>
                            <p className="mt-1 text-xs leading-5 text-slate-500">Always on for core site functions and to remember your privacy choice.</p>
                        </div>
                        {preferenceOptions.map(option => (
                            <label key={option.id} className="flex cursor-pointer items-start gap-3 rounded-xl border border-slate-100 p-3 hover:bg-slate-50">
                                <input
                                    type="checkbox"
                                    checked={prefs[option.id]}
                                    onChange={event => setPrefs(current => ({ ...current, [option.id]: event.target.checked }))}
                                    className="mt-0.5 h-4 w-4 accent-primary"
                                />
                                <span>
                                    <span className="block text-sm font-bold text-slate-700">{option.label}</span>
                                    <span className="mt-1 block text-xs leading-5 text-slate-500">{option.description}</span>
                                </span>
                            </label>
                        ))}
                        <label className={cn(
                            'flex cursor-pointer items-start gap-3 rounded-xl border p-3',
                            prefs.analytics ? 'border-slate-100 hover:bg-slate-50' : 'cursor-not-allowed border-slate-100 bg-slate-50 opacity-60'
                        )}>
                            <input
                                type="checkbox"
                                checked={sessionReplayAllowed && prefs.analytics}
                                disabled={!prefs.analytics}
                                onChange={event => setSessionReplayAllowed(event.target.checked)}
                                className="mt-0.5 h-4 w-4 accent-primary"
                            />
                            <span>
                                <span className="block text-sm font-bold text-slate-700">Masked session replay</span>
                                <span className="mt-1 block text-xs leading-5 text-slate-500">Separate optional playback on supported pages. Requires analytics consent and remains off unless selected.</span>
                            </span>
                        </label>
                        <Button
                            type="button"
                            onClick={handleSaveSelection}
                            className="min-h-11 w-full rounded-xl bg-primary text-xs font-black text-white hover:bg-primary/90"
                        >
                            Save my choices
                        </Button>
                    </div>
                )}
            </Card>
        </div>
    );
}
