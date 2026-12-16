import { supabase } from './supabaseClient';
import { marketSupabase } from './marketSupabaseClient';

/**
 * ONLINE BAR: CONSENT ENGINE
 * Manages user privacy choices and enforces data collection gates.
 */

export interface ConsentPreferences {
    necessary: boolean;
    analytics: boolean;
    personalization: boolean;
    merchant_personalization: boolean;
    marketing: boolean;
}

const STORAGE_KEY = 'ob_user_consent';

export const getLocalConsent = (): ConsentPreferences => {
    if (typeof window === 'undefined') return { necessary: true, analytics: false, personalization: false, merchant_personalization: false, marketing: false };
    try {
        const saved = localStorage.getItem(STORAGE_KEY);
        if (!saved) return { necessary: true, analytics: false, personalization: false, merchant_personalization: false, marketing: false };
        const parsed: unknown = JSON.parse(saved);
        if (typeof parsed !== 'object' || parsed === null) {
            throw new Error('Saved consent preferences are not an object.');
        }
        const value = parsed as Partial<ConsentPreferences>;
        return {
            necessary: value.necessary === true,
            analytics: value.analytics === true,
            personalization: value.personalization === true,
            merchant_personalization: value.merchant_personalization === true,
            marketing: value.marketing === true
        };
    } catch (error) {
        console.warn('[Consent] Could not read saved preferences; analytics remains disabled:', error);
        return { necessary: true, analytics: false, personalization: false, merchant_personalization: false, marketing: false };
    }
};

export const updateConsent = async (prefs: Partial<ConsentPreferences>, userId?: string, anonymousId?: string) => {
    const current = getLocalConsent();
    const updated = { ...current, ...prefs };

    if (typeof window !== 'undefined') {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
        window.dispatchEvent(new Event('ob-consent-updated'));
    }

    const authClients = [...new Set([supabase, marketSupabase]
        .filter((client): client is NonNullable<typeof client> => client !== null))];
    let consentClient: NonNullable<typeof supabase> | null = null;
    let resolvedUserId = userId;
    const authErrors: Error[] = [];

    for (const client of authClients) {
        const { data: sessionData, error: sessionError } = await client.auth.getSession();
        if (sessionError) {
            authErrors.push(sessionError);
            continue;
        }
        if (!sessionData.session?.access_token) continue;

        const { data: authData, error: authError } = await client.auth.getUser(sessionData.session.access_token);
        if (authError) {
            authErrors.push(authError);
            continue;
        }
        if (!authData.user) continue;

        consentClient = client;
        resolvedUserId ||= authData.user.id;
        break;
    }

    if (!consentClient) {
        if (authErrors.length) throw authErrors[authErrors.length - 1];
        return;
    }

    // Guest analytics consent is recorded on each opted-in session.
    if (!resolvedUserId) return;

    const { error: merchantPreferenceError } = await consentClient.rpc('save_customer_merchant_personalization', {
        p_enabled: updated.merchant_personalization,
        p_source: 'privacy-settings'
    });
    if (merchantPreferenceError) throw merchantPreferenceError;

    const { error } = await consentClient.from('user_consent').upsert({
        user_id: resolvedUserId,
        anonymous_id: anonymousId,
        ...updated,
        updated_at: new Date().toISOString()
    }, { onConflict: 'user_id' });
    if (error) throw error;
};

/**
 * Gatekeeper: Returns true if the system is allowed to perform the action.
 */
export const isAllowed = (category: keyof ConsentPreferences): boolean => {
    const prefs = getLocalConsent();
    return prefs[category] || category === 'necessary';
};
