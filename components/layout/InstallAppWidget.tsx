'use client';

import * as React from 'react';
import { Download, Smartphone, X } from 'lucide-react';
import { isInstalledApp, trackEvent } from '@/lib/analyticsSdk';

interface BeforeInstallPromptEvent extends Event {
    readonly platforms: Array<string>;
    readonly userChoice: Promise<{
        outcome: 'accepted' | 'dismissed',
        platform: string
    }>;
    prompt(): Promise<void>;
}

function isAppleMobileDevice() {
    return /iPhone|iPad|iPod/i.test(navigator.userAgent)
        || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

export default function InstallAppWidget() {
    const [deferredPrompt, setDeferredPrompt] = React.useState<BeforeInstallPromptEvent | null>(null);
    const [isVisible, setIsVisible] = React.useState(false);
    const [isInstalled, setIsInstalled] = React.useState(false);
    const [isIOS, setIsIOS] = React.useState(false);
    const [showInstructions, setShowInstructions] = React.useState(false);
    const [installError, setInstallError] = React.useState<string | null>(null);
    const impressionTracked = React.useRef(false);

    React.useEffect(() => {
        if (isInstalledApp()) {
            setIsInstalled(true);
            return;
        }

        const appleDevice = isAppleMobileDevice();
        setIsIOS(appleDevice);
        let dismissed = false;
        try {
            dismissed = localStorage.getItem('ob_install_prompt_dismissed') === 'true';
        } catch (error) {
            console.warn('[InstallAppWidget] Could not read the dismissed state:', error);
        }
        if (appleDevice && !dismissed) setIsVisible(true);

        const handler = (event: Event) => {
            event.preventDefault();
            setDeferredPrompt(event as BeforeInstallPromptEvent);
            if (!dismissed) setIsVisible(true);
        };

        window.addEventListener('beforeinstallprompt', handler);
        return () => window.removeEventListener('beforeinstallprompt', handler);
    }, []);

    React.useEffect(() => {
        if (!isVisible || impressionTracked.current) return;
        impressionTracked.current = true;
        void trackEvent('install_prompt_viewed', { platform: isIOS ? 'ios_safari' : 'browser' });
    }, [isIOS, isVisible]);

    const handleInstall = async () => {
        setInstallError(null);
        void trackEvent('install_prompt_clicked', { platform: isIOS ? 'ios_safari' : 'browser' });
        if (isIOS) {
            setShowInstructions(value => !value);
            return;
        }
        if (!deferredPrompt) return;

        try {
            await deferredPrompt.prompt();
            const { outcome, platform } = await deferredPrompt.userChoice;
            void trackEvent('install_prompt_result', { outcome, platform });
            if (outcome === 'accepted') {
                setIsInstalled(true);
                setIsVisible(false);
            }
            setDeferredPrompt(null);
        } catch (error) {
            console.error('[InstallAppWidget] Browser install prompt failed:', error);
            setInstallError('The browser could not open its install prompt. Please try again from your browser menu.');
        }
    };

    const handleDismiss = () => {
        setIsVisible(false);
        void trackEvent('install_prompt_dismissed', { platform: isIOS ? 'ios_safari' : 'browser' });
        try {
            localStorage.setItem('ob_install_prompt_dismissed', 'true');
        } catch (error) {
            console.warn('[InstallAppWidget] Could not save the dismissed state:', error);
        }
    };

    if (isInstalled || !isVisible) return null;

    return (
        <div className="fixed bottom-[calc(15rem+env(safe-area-inset-bottom))] right-3 z-[150] flex max-w-[min(92vw,24rem)] items-start gap-1 rounded-2xl border border-slate-200 bg-white/95 p-2 shadow-lg backdrop-blur sm:bottom-[calc(15rem+env(safe-area-inset-bottom))] sm:right-6 lg:bottom-40 lg:right-8">
            <div className="min-w-0">
                <button
                    type="button"
                    onClick={() => void handleInstall()}
                    className="inline-flex min-h-11 items-center gap-2 rounded-xl px-2 text-left text-xs font-bold text-slate-700 hover:bg-slate-100"
                    aria-expanded={isIOS ? showInstructions : undefined}
                >
                    <Smartphone size={17} className="shrink-0 text-primary" />
                    {!isIOS && <Download size={14} className="shrink-0" />}
                    <span className="flex min-w-0 flex-col items-start">
                        <span>{isIOS ? 'How to add Online Bar' : 'Install Online Bar'}</span>
                        <span className="text-[10px] font-medium leading-tight text-slate-500">
                            Exclusive offers and order delivery tracking
                        </span>
                    </span>
                </button>
                {showInstructions && isIOS && (
                    <p role="status" className="px-3 pb-2 text-[11px] leading-relaxed text-slate-600">
                        In Safari, tap Share, choose “Add to Home Screen,” then tap Add.
                    </p>
                )}
                {installError && <p role="alert" className="px-3 pb-2 text-[11px] text-rose-700">{installError}</p>}
            </div>
            <button
                type="button"
                onClick={handleDismiss}
                aria-label="Hide install app option"
                className="shrink-0 rounded-full p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            >
                <X size={14} />
            </button>
        </div>
    );
}
