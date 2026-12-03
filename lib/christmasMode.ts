export const CHRISTMAS_MOMENTS = [
    { key: 'banner', label: 'Christmas storefront banner', group: 'Storefront' },
    { key: 'heroSleigh', label: 'Sleigh across the moon in the hero', group: 'Storefront' },
    { key: 'heroSnowfall', label: 'Gentle snowfall in the hero', group: 'Storefront' },
    { key: 'heroLights', label: 'Hanging lights and ornaments', group: 'Storefront' },
    { key: 'christmasCountdown', label: 'Countdown to Christmas Day', group: 'Storefront' },
    { key: 'seasonalDates', label: 'Christmas and New Year seasonal messages', group: 'Storefront' },
    { key: 'greetingMarquee', label: 'Christmas greetings ticker', group: 'Storefront' },
    { key: 'letterToSanta', label: 'Festive gift note for checkout', group: 'Storefront' },
    { key: 'hearthDecor', label: 'Fireplace footer illustration', group: 'Storefront' },
    { key: 'scrollSleigh', label: 'One-time sleigh flyby on scroll', group: 'Storefront' },
    { key: 'scrollProgress', label: 'Candy-cane page progress bar', group: 'Storefront' },
    { key: 'collection', label: 'Christmas collection section', group: 'Storefront' },
    { key: 'giftStack', label: 'Stacking gift boxes (requires collection)', group: 'Storefront' },
    { key: 'peekingElf', label: 'Peeking elf (requires collection)', group: 'Storefront' },
    { key: 'twinklingLights', label: 'Twinkling lights (requires collection)', group: 'Storefront' },
    { key: 'santaSignoff', label: 'Santa sign-off', group: 'Storefront' },
    { key: 'productUnwrap', label: 'Unwrapping on product pages', group: 'Shopping' },
    { key: 'basketTree', label: 'Basket tree lights', group: 'Shopping' },
    { key: 'basketToast', label: 'Add-to-basket gift hop', group: 'Shopping' },
    { key: 'emptyCartElf', label: 'Empty-basket elf', group: 'Shopping' },
    { key: 'conciergeElf', label: 'Build My Night thinking elf', group: 'Shopping' },
    { key: 'nightPlanner', label: 'Build the night planner on the homepage', group: 'Shopping' },
    { key: 'adventCalendar', label: 'Daily advent calendar', group: 'Shopping' },
    { key: 'checkoutWorkshop', label: 'Checkout workshop animation', group: 'Orders' },
    { key: 'giftTag', label: 'Animated personalized gift tag (requires workshop)', group: 'Orders' },
    { key: 'paymentCheers', label: 'Cheers after confirmed payment', group: 'Orders' },
    { key: 'orderTracking', label: 'Order-status illustrations', group: 'Orders' },
    { key: 'seasonalLoaders', label: 'Snowflake loading indicators', group: 'Orders' }
] as const;

export type ChristmasMomentKey = typeof CHRISTMAS_MOMENTS[number]['key'];

export interface ChristmasModeSettings {
    enabled: boolean;
    startsOn: string;
    endsOn: string;
    musicEnabled: boolean;
    musicUrl: string;
    musicVolume: number;
    moments: Record<ChristmasMomentKey, boolean>;
}

export const DEFAULT_CHRISTMAS_MODE: ChristmasModeSettings = {
    enabled: false,
    startsOn: '',
    endsOn: '',
    musicEnabled: false,
    musicUrl: '',
    musicVolume: 0.35,
    moments: Object.fromEntries(CHRISTMAS_MOMENTS.map(({ key }) => [key, true])) as Record<ChristmasMomentKey, boolean>
};

function isValidDate(value: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(`${value}T00:00:00.000Z`);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function isValidChristmasMusicUrl(value: unknown): value is string {
    if (typeof value !== 'string' || value.length > 2048) return false;
    if (!value) return true;
    try {
        const url = new URL(value);
        return url.protocol === 'https:'
            || (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname));
    } catch {
        return false;
    }
}

function normalizeMusicUrl(value: unknown) {
    return isValidChristmasMusicUrl(value) ? value : '';
}

export function normalizeChristmasMode(value: unknown): ChristmasModeSettings {
    const saved = typeof value === 'object' && value !== null && !Array.isArray(value)
        ? value as Record<string, unknown>
        : {};
    const savedMoments = typeof saved.moments === 'object' && saved.moments !== null && !Array.isArray(saved.moments)
        ? saved.moments as Record<string, unknown>
        : {};
    const startsOn = typeof saved.startsOn === 'string' && isValidDate(saved.startsOn) ? saved.startsOn : '';
    const endsOn = typeof saved.endsOn === 'string' && isValidDate(saved.endsOn) ? saved.endsOn : '';

    return {
        enabled: saved.enabled === true,
        startsOn: startsOn && endsOn && startsOn > endsOn ? '' : startsOn,
        endsOn: startsOn && endsOn && startsOn > endsOn ? '' : endsOn,
        musicEnabled: saved.musicEnabled === true,
        musicUrl: normalizeMusicUrl(saved.musicUrl),
        musicVolume: typeof saved.musicVolume === 'number' && Number.isFinite(saved.musicVolume)
            ? Math.min(0.7, Math.max(0.1, saved.musicVolume))
            : DEFAULT_CHRISTMAS_MODE.musicVolume,
        moments: Object.fromEntries(CHRISTMAS_MOMENTS.map(({ key }) => [
            key,
            typeof savedMoments[key] === 'boolean' ? savedMoments[key] : DEFAULT_CHRISTMAS_MODE.moments[key]
        ])) as Record<ChristmasMomentKey, boolean>
    };
}

export function isValidChristmasMode(value: unknown): value is ChristmasModeSettings {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
    const saved = value as Record<string, unknown>;
    if (typeof saved.enabled !== 'boolean') return false;
    if (saved.musicEnabled !== undefined && typeof saved.musicEnabled !== 'boolean') return false;
    if (saved.musicUrl !== undefined && !isValidChristmasMusicUrl(saved.musicUrl)) return false;
    if (
        saved.musicVolume !== undefined
        && (typeof saved.musicVolume !== 'number' || !Number.isFinite(saved.musicVolume) || saved.musicVolume < 0.1 || saved.musicVolume > 0.7)
    ) return false;
    if (saved.startsOn !== undefined && saved.startsOn !== '' && (typeof saved.startsOn !== 'string' || !isValidDate(saved.startsOn))) return false;
    if (saved.endsOn !== undefined && saved.endsOn !== '' && (typeof saved.endsOn !== 'string' || !isValidDate(saved.endsOn))) return false;
    if (typeof saved.startsOn === 'string' && typeof saved.endsOn === 'string' && saved.startsOn && saved.endsOn && saved.startsOn > saved.endsOn) return false;
    if (typeof saved.moments !== 'object' || saved.moments === null || Array.isArray(saved.moments)) return false;
    const moments = saved.moments as Record<string, unknown>;
    return CHRISTMAS_MOMENTS.every(({ key }) => typeof moments[key] === 'boolean');
}

export function isChristmasModeActive(mode: ChristmasModeSettings, now = new Date()) {
    if (!mode.enabled) return false;
    const today = getKenyaCalendarDate(now);
    return (!mode.startsOn || today >= mode.startsOn) && (!mode.endsOn || today <= mode.endsOn);
}

export function getKenyaCalendarDate(now = new Date()) {
    const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Africa/Nairobi',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
    }).formatToParts(now);
    const dateParts = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
    return `${dateParts.year}-${dateParts.month}-${dateParts.day}`;
}

export function isChristmasMomentEnabled(mode: ChristmasModeSettings, moment: ChristmasMomentKey, now = new Date()) {
    return isChristmasModeActive(mode, now) && mode.moments[moment];
}
