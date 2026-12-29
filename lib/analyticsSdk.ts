import { supabase } from './supabaseClient';
import { isAllowed } from './consentService';
import { OB_OS } from './onlineBarOS';

export function isInstalledApp(): boolean {
    if (typeof window === 'undefined') return false;
    const isStandalone = window.matchMedia('(display-mode: standalone)').matches;
    const isIosStandalone = (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    return isStandalone || isIosStandalone;
}

export async function trackEvent(eventName: string, properties: Record<string, unknown> = {}) {
    if (typeof window === 'undefined' || !supabase || !isAllowed('analytics')) return false;

    try {
        const sessionId = OB_OS.getSessionId()
            || localStorage.getItem('ob_session_active_id')
            || localStorage.getItem('ob_session_id');
        const anonymousId = localStorage.getItem('ob_anonymous_id');
        const page = window.location.pathname;
        const installed = isInstalledApp();

        const { error } = await supabase.from('analytics_events').insert([{
            session_id: sessionId,
            anonymous_id: anonymousId,
            event_name: eventName,
            page_url: page,
            payload: { ...properties, installed }
        }]);
        if (error) {
            console.warn("Analytics telemetry dispatch failed:", error);
            return false;
        }
        return true;
    } catch (err) {
        console.warn("Analytics telemetry dispatch failed:", err);
        return false;
    }
}

let screenStartedAt = Date.now();
let currentScreen = 'home';

export function startScreen(screenName: string) {
    if (typeof window === 'undefined') return;

    if (currentScreen) {
        const duration = Date.now() - screenStartedAt;
        trackEvent('screen_time', {
            screen: currentScreen,
            duration_ms: duration
        });
    }

    currentScreen = screenName;
    screenStartedAt = Date.now();

    trackEvent('screen_view', {
        screen: screenName
    });
}

// Global data-track click listener
if (typeof window !== 'undefined') {
    const recordInstallation = async (source: string) => {
        try {
            if (localStorage.getItem('ob_pwa_install_recorded') === 'true') return;
            if (await trackEvent('app_installed', { source })) {
                localStorage.setItem('ob_pwa_install_recorded', 'true');
            }
        } catch (err) {
            console.warn('PWA installation telemetry could not be recorded:', err);
        }
    };

    document.addEventListener('click', (event) => {
        const target = (event.target as HTMLElement).closest('[data-track]');
        if (!target) return;

        const action = (target as HTMLElement).dataset.track;
        trackEvent('ui_interaction', { action });
    });

    window.addEventListener('appinstalled', () => {
        void recordInstallation('install_prompt');
    });

    if (isInstalledApp()) void recordInstallation('standalone_launch');
}
