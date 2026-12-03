'use client';

import { createContext, useContext, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { ArrowRight, CalendarDays, Lightbulb, Mail, Send, ShoppingBag, Snowflake, X } from 'lucide-react';
import {
    CHRISTMAS_THEMES,
    getKenyaCalendarDate,
    type ChristmasThemeKey
} from '@/lib/christmasMode';

const BASKET_EVENT = 'ob:christmas-basket';
const WORKSHOP_SUPPORTED_STATUSES = new Set([
    'processing', 'paid', 'confirmed', 'stock reserved', 'supplier confirmed',
    'pending', 'created', 'payment pending', 'packed', 'dispatched', 'picked up',
    'out for delivery', 'delivered', 'completed'
]);
const seasonalAnimationsSeen = new Set<string>();
const ChristmasThemeContext = createContext<{
    active: boolean;
    selectedTheme: ChristmasThemeKey;
    allowedThemes: readonly ChristmasThemeKey[];
    selectTheme: (theme: ChristmasThemeKey) => void;
    preferenceNotice: string;
} | null>(null);

export function ChristmasThemeProvider({
    active,
    theme,
    allowedThemes,
    children
}: {
    active: boolean;
    theme: ChristmasThemeKey;
    allowedThemes: readonly ChristmasThemeKey[];
    children: ReactNode;
}) {
    const [selectedTheme, setSelectedTheme] = useState(theme);
    const [preferenceNotice, setPreferenceNotice] = useState('');
    const allowedThemeKeys = allowedThemes.join('|');

    useEffect(() => {
        const root = document.documentElement;
        if (!active) {
            delete root.dataset.christmasTheme;
            setSelectedTheme(theme);
            return;
        }

        let savedTheme: string | null = null;
        try {
            savedTheme = localStorage.getItem('ob_christmas_theme');
        } catch (error) {
            console.warn('[ChristmasMode] Could not read the saved theme preference:', error);
            setPreferenceNotice('Your selected look lasts for this visit only because browser storage is unavailable.');
        }

        const permittedKeys = new Set(allowedThemeKeys.split('|'));
        const permittedTheme = CHRISTMAS_THEMES.find(option => option.key === savedTheme && permittedKeys.has(option.key))?.key
            || CHRISTMAS_THEMES.find(option => option.key === theme && permittedKeys.has(option.key))?.key
            || CHRISTMAS_THEMES.find(option => permittedKeys.has(option.key))?.key
            || 'classic';
        setSelectedTheme(permittedTheme);
        root.dataset.christmasTheme = permittedTheme;

        return () => {
            if (root.dataset.christmasTheme === permittedTheme) delete root.dataset.christmasTheme;
        };
    }, [active, theme, allowedThemeKeys]);

    const selectTheme = (nextTheme: ChristmasThemeKey) => {
        if (!active || !allowedThemes.includes(nextTheme)) return;
        setSelectedTheme(nextTheme);
        document.documentElement.dataset.christmasTheme = nextTheme;
        setPreferenceNotice('');
        try {
            localStorage.setItem('ob_christmas_theme', nextTheme);
        } catch (error) {
            console.warn('[ChristmasMode] Could not save the selected theme preference:', error);
            setPreferenceNotice('Theme changed for this visit, but your preference could not be saved.');
        }
    };

    return (
        <ChristmasThemeContext.Provider value={{ active, selectedTheme, allowedThemes, selectTheme, preferenceNotice }}>
            {children}
        </ChristmasThemeContext.Provider>
    );
}

export function ChristmasThemePicker() {
    const themeContext = useContext(ChristmasThemeContext);
    if (!themeContext?.active || themeContext.allowedThemes.length < 2) return null;

    return (
        <div className="christmas-theme-picker" role="group" aria-label="Choose a Christmas storefront theme">
            <span className="text-xs font-bold text-[#4a3f2e]">Choose a look</span>
            <div className="flex flex-wrap gap-2">
                {themeContext.allowedThemes.map(key => {
                    const theme = CHRISTMAS_THEMES.find(option => option.key === key);
                    if (!theme) return null;
                    return (
                        <button
                            key={theme.key}
                            type="button"
                            aria-pressed={themeContext.selectedTheme === theme.key}
                            title={theme.description}
                            onClick={() => themeContext.selectTheme(theme.key)}
                            className="rounded-full border border-emerald-900/15 bg-white/80 px-3 py-2 text-xs font-semibold text-emerald-950 transition hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
                        >
                            {theme.label}
                        </button>
                    );
                })}
            </div>
            {themeContext.preferenceNotice && (
                <p className="basis-full text-xs font-medium text-amber-900" role="status">{themeContext.preferenceNotice}</p>
            )}
        </div>
    );
}

function hasSeenAnimation(key: string) {
    if (seasonalAnimationsSeen.has(key)) return true;
    try {
        if (sessionStorage.getItem(`ob_christmas_seen_${key}`)) {
            seasonalAnimationsSeen.add(key);
            return true;
        }
    } catch {
        return false;
    }
    return false;
}

function markAnimationSeen(key: string) {
    seasonalAnimationsSeen.add(key);
    try {
        sessionStorage.setItem(`ob_christmas_seen_${key}`, 'seen');
    } catch {
        // The module-level set still prevents repeats while the storefront remains open.
    }
}

export function ChristmasHeroDecor({ snowfall = true, lights = true }: { snowfall?: boolean; lights?: boolean }) {
    const bulbColors = ['#d9a441', '#c8344f', '#e7bd61', '#4e9872'];

    return (
        <div className="christmas-hero-decor" aria-hidden="true">
            {snowfall && <div className="christmas-hero-snow" />}
            {lights && (
                <div className="christmas-hero-lights">
                    <svg viewBox="0 0 1200 100" preserveAspectRatio="none">
                        <path d="M0 8Q600 118 1200 8" fill="none" stroke="#8b7552" strokeWidth="2" />
                        {Array.from({ length: 13 }, (_, index) => {
                            const x = (index + 1) * (1200 / 14);
                            const t = x / 1200;
                            const y = 8 + 220 * t * (1 - t);
                            const color = bulbColors[index % bulbColors.length];
                            return (
                                <g key={index} className="christmas-hero-bulb" style={{ animationDelay: `${index * 0.12}s` }}>
                                    <line x1={x} y1={y} x2={x} y2={y + 9} stroke="#8b7552" strokeWidth="2" />
                                    <circle cx={x} cy={y + 14} r="5" fill={color} />
                                </g>
                            );
                        })}
                    </svg>
                    <div className="christmas-hero-baubles">
                        {[9, 29, 70, 91].map((left, index) => (
                            <span key={left} style={{ left: `${left}%`, animationDelay: `${index * -0.8}s` }}>
                                <i />
                                <b style={{ backgroundColor: bulbColors[(index + 1) % bulbColors.length] }} />
                            </span>
                        ))}
                    </div>
                </div>
            )}
        </div>
    );
}

function getChristmasSeasonMessage() {
    const today = getKenyaCalendarDate();
    const [year, month, day] = today.split('-').map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));
    const season = { countdown: '', note: '' };

    if (month === 12 && day === 24) {
        season.countdown = 'Christmas Eve · 1 sleep to Christmas';
        season.note = 'Wishing you a warm and joyful Christmas Eve.';
    } else if (month === 12 && day === 25) {
        season.countdown = 'Merry Christmas · Krismasi Njema!';
        season.note = 'May your Christmas be bright and full of good company.';
    } else if (month === 12 && day === 26) {
        season.countdown = 'Boxing Day';
        season.note = 'Happy Boxing Day. We hope you get a little time to relax.';
    } else if (month === 12 && day >= 27 && day <= 30) {
        season.countdown = 'The festive season continues';
        season.note = 'New Year is around the corner.';
    } else if (month === 12 && day === 31) {
        season.countdown = 'New Year’s Eve';
        season.note = 'Wishing you a bright start to the new year.';
    } else if (month === 1 && day === 1) {
        season.countdown = 'Happy New Year!';
        season.note = 'Heri ya Mwaka Mpya from all of us at Online Bar.';
    } else if (month === 1 && day >= 2 && day <= 6) {
        season.countdown = 'The festive season is winding down';
        season.note = 'Thank you for celebrating with Online Bar.';
    }

    if (season.countdown) return season;

    const targetYear = today > `${year}-12-25` ? year + 1 : year;
    const days = Math.round((Date.UTC(targetYear, 11, 25) - date.getTime()) / 86_400_000);
    season.countdown = days === 1 ? '1 sleep to Christmas' : `${days} sleeps to Christmas`;
    if (month === 12) season.note = 'Make the most of the festive season.';
    return season;
}

export function ChristmasCountdownBadge({
    showCountdown = true,
    showSeasonalNote = true
}: {
    showCountdown?: boolean;
    showSeasonalNote?: boolean;
}) {
    const [season, setSeason] = useState<{ countdown: string; note: string } | null>(null);

    useEffect(() => {
        const updateSeason = () => setSeason(getChristmasSeasonMessage());
        updateSeason();
        const timer = window.setInterval(updateSeason, 60_000);
        return () => window.clearInterval(timer);
    }, []);

    if (!season || (!showCountdown && (!showSeasonalNote || !season.note))) return null;
    return (
        <div className="christmas-season-message">
            {showCountdown && (
                <p className="christmas-countdown-badge" aria-label={season.countdown}>
                    <span aria-hidden="true" />
                    {season.countdown}
                </p>
            )}
            {showSeasonalNote && season.note && <p className="christmas-seasonal-note">{season.note}</p>}
        </div>
    );
}

export function ChristmasLetterToSanta() {
    const [recipient, setRecipient] = useState('');
    const [note, setNote] = useState('');
    const [status, setStatus] = useState<{ type: 'success' | 'error' | ''; message: string }>({ type: '', message: '' });

    const saveGiftNote = (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        const trimmedRecipient = recipient.trim();
        const trimmedNote = note.trim();
        if (!trimmedRecipient && !trimmedNote) {
            setStatus({ type: 'error', message: 'Add a recipient name or a short gift note first.' });
            return;
        }

        try {
            sessionStorage.setItem('ob_gift_note', trimmedNote);
            sessionStorage.setItem('ob_gift_recipient', trimmedRecipient);
            setStatus({
                type: 'success',
                message: 'Saved for checkout. Your note and recipient will appear in the real gift details for this order.'
            });
        } catch (error) {
            console.error('[ChristmasMode] Could not save the gift note for checkout:', error);
            try {
                sessionStorage.removeItem('ob_gift_note');
                sessionStorage.removeItem('ob_gift_recipient');
            } catch (cleanupError) {
                console.warn('[ChristmasMode] Could not clear a partially saved gift note:', cleanupError);
            }
            setStatus({
                type: 'error',
                message: 'This browser could not save the gift details. Please add them directly in checkout.'
            });
        }
    };

    return (
        <section className="christmas-letter-section mx-auto my-10 grid max-w-7xl items-center gap-8 rounded-[2rem] border border-amber-900/10 bg-gradient-to-br from-amber-50 via-white to-rose-50 p-6 shadow-sm sm:my-14 sm:grid-cols-[0.8fr_1.2fr] sm:p-10">
            <div className="christmas-letter-art" aria-hidden="true">
                <Mail className="h-16 w-16 text-rose-800" strokeWidth={1.4} />
                <span>For someone special</span>
            </div>
            <div>
                <p className="text-[10px] font-black uppercase tracking-[0.2em] text-rose-800">A festive note</p>
                <h2 className="mt-2 text-3xl font-black tracking-tight text-[#2a2118]">Add a little Christmas magic</h2>
                <p className="mt-2 max-w-xl text-sm leading-6 text-[#6b5f4c]">
                    Write a gift note and recipient name. They’ll be saved in this browser and added to your order details when you continue to checkout.
                </p>
                <form className="mt-5 space-y-3" onSubmit={saveGiftNote}>
                    <label className="block text-xs font-bold text-[#4a3f2e]">
                        Recipient name
                        <input
                            value={recipient}
                            onChange={event => setRecipient(event.target.value)}
                            maxLength={100}
                            autoComplete="off"
                            className="mt-1.5 min-h-11 w-full rounded-xl border border-amber-900/15 bg-white px-3 text-sm text-slate-900 outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
                            placeholder="Who is this gift for?"
                        />
                    </label>
                    <label className="block text-xs font-bold text-[#4a3f2e]">
                        Your gift message
                        <textarea
                            value={note}
                            onChange={event => setNote(event.target.value)}
                            maxLength={140}
                            rows={3}
                            className="mt-1.5 w-full resize-y rounded-xl border border-amber-900/15 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
                            placeholder="Write a short message (up to 140 characters)"
                        />
                        <span className="mt-1 block text-right font-medium text-slate-500">{note.length} / 140</span>
                    </label>
                    <div className="flex flex-wrap items-center gap-3">
                        <button type="submit" className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-emerald-800 px-5 text-sm font-bold text-white transition hover:bg-emerald-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 focus-visible:ring-offset-2">
                            <Send aria-hidden="true" className="h-4 w-4" /> Save gift note
                        </button>
                        <Link href="/checkout" className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-emerald-900/15 bg-white px-4 text-sm font-bold text-emerald-950 transition hover:bg-emerald-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 focus-visible:ring-offset-2">
                            Review cart & checkout <ArrowRight aria-hidden="true" className="h-4 w-4" />
                        </Link>
                    </div>
                </form>
                {status.message && (
                    <p role={status.type === 'error' ? 'alert' : 'status'} className={`mt-3 text-xs font-semibold ${status.type === 'error' ? 'text-rose-700' : 'text-emerald-800'}`}>
                        {status.message}
                    </p>
                )}
            </div>
        </section>
    );
}

export function ChristmasHearth() {
    return (
        <div className="christmas-hearth" aria-hidden="true">
            <svg viewBox="0 0 160 112" fill="none">
                <path d="M12 16h136v88H12z" fill="#b85c4a" />
                <path d="M12 29h136M12 56h136M12 83h136M44 16v13m52 0V16m-40 27v13m52 0V43M44 70v13m52 0V70" stroke="#984334" strokeWidth="2" />
                <path d="M35 104V59c0-17 19-28 45-28s45 11 45 28v45" fill="#49352d" />
                <path d="M57 94c-13-17 5-23 4-42 12 9 10 18 12 23 10-12 7-25 16-35 3 19 20 29 10 54H57Z" fill="#ee7b32" className="christmas-hearth-flame" />
                <path d="M71 94c-7-10 5-16 7-26 8 8 12 13 7 26H71Z" fill="#ffd36b" className="christmas-hearth-flame-inner" />
                <path d="M56 96h48" stroke="#6b422d" strokeWidth="7" strokeLinecap="round" />
            </svg>
        </div>
    );
}

export function ChristmasGreetingMarquee() {
    const greetings = ['Merry Christmas', 'Krismasi Njema', 'Heri ya Mwaka Mpya', 'Season’s greetings'];
    const text = greetings.map(greeting => <span key={greeting}>{greeting}</span>);

    return (
        <div className="christmas-greeting-marquee" role="img" aria-label="Merry Christmas from Online Bar">
            <div className="christmas-greeting-track" aria-hidden="true">
                <div>{text}</div>
                <div>{text}</div>
            </div>
        </div>
    );
}

export function ChristmasScrollProgress() {
    const fillRef = useRef<HTMLSpanElement>(null);
    const sleighRef = useRef<HTMLSpanElement>(null);

    useEffect(() => {
        let frame = 0;
        const update = () => {
            if (frame) window.cancelAnimationFrame(frame);
            frame = window.requestAnimationFrame(() => {
                const scrollable = document.documentElement.scrollHeight - window.innerHeight;
                const progress = scrollable > 0 ? Math.min(1, Math.max(0, window.scrollY / scrollable)) : 0;
                const position = `${progress * 100}%`;
                fillRef.current?.style.setProperty('width', position);
                sleighRef.current?.style.setProperty('left', position);
            });
        };
        window.addEventListener('scroll', update, { passive: true });
        window.addEventListener('resize', update);
        update();
        return () => {
            window.removeEventListener('scroll', update);
            window.removeEventListener('resize', update);
            if (frame) window.cancelAnimationFrame(frame);
        };
    }, []);

    return (
        <div className="christmas-scroll-progress" aria-hidden="true">
            <span ref={fillRef} className="christmas-scroll-progress-fill" />
            <span ref={sleighRef} className="christmas-scroll-progress-sleigh">
                <SleighIllustration />
            </span>
        </div>
    );
}

export function ElfIllustration({ className = '' }: { className?: string }) {
    return (
        <svg aria-hidden="true" viewBox="0 0 96 112" className={className} fill="none">
            <path d="M24 42 13 27l28 8 20-26 5 31" fill="#166534" />
            <path d="M13 27c6 4 14 7 28 8" stroke="#fef3c7" strokeWidth="5" strokeLinecap="round" />
            <circle cx="48" cy="48" r="25" fill="#f3c59d" />
            <path d="M28 42c2-16 34-21 42 2-8-4-15-9-21-17-5 8-12 13-21 15Z" fill="#7c2d12" />
            <path d="M25 51c-10-4-13 9-2 12m48-12c10-4 13 9 2 12" fill="#f3c59d" stroke="#e9a978" strokeWidth="3" />
            <path d="M39 49h1m17 0h1" stroke="#1f2937" strokeWidth="4" strokeLinecap="round" />
            <path d="M42 60c4 4 9 4 13 0" stroke="#9a3412" strokeWidth="2.5" strokeLinecap="round" />
            <path d="M28 79c6-9 13-13 20-13s14 4 20 13l8 27H20l8-27Z" fill="#166534" />
            <path d="m48 68 8 12-8 9-8-9 8-12Z" fill="#b91c1c" />
            <path className="christmas-elf-arm-left" d="M31 80 17 91" stroke="#f3c59d" strokeWidth="8" strokeLinecap="round" />
            <path className="christmas-elf-arm-right" d="m65 80 14 11" stroke="#f3c59d" strokeWidth="8" strokeLinecap="round" />
            <path d="M35 105v6m27-6v6" stroke="#78350f" strokeWidth="9" strokeLinecap="round" />
        </svg>
    );
}

function SantaIllustration({ className = '' }: { className?: string }) {
    return (
        <svg aria-hidden="true" viewBox="0 0 120 126" fill="none" className={className}>
            <path d="M24 50c2-25 16-38 36-38 19 0 33 12 36 38" fill="#b91c1c" />
            <path d="M25 48c18-5 46-5 70 0" stroke="#fff7ed" strokeWidth="10" strokeLinecap="round" />
            <circle cx="91" cy="17" r="11" fill="#fff7ed" />
            <path d="M36 58c0-16 10-26 24-26s24 10 24 26v14c0 17-11 29-24 29S36 89 36 72V58Z" fill="#f3c59d" />
            <path d="M34 68c8-5 17-7 26-7s18 2 26 7v15c0 19-11 30-26 30S34 102 34 83V68Z" fill="#fff7ed" />
            <path d="M49 61h1m20 0h1" stroke="#1f2937" strokeWidth="4" strokeLinecap="round" />
            <path d="M55 75c4 4 9 4 13 0" stroke="#9a3412" strokeWidth="2.5" strokeLinecap="round" />
            <path d="M28 95c9-7 20-11 32-11s23 4 32 11l9 30H19l9-30Z" fill="#b91c1c" />
            <path d="M91 96c9-3 15-10 16-20" stroke="#f3c59d" strokeWidth="9" strokeLinecap="round" />
            <circle cx="108" cy="74" r="7" fill="#f3c59d" />
            <path d="M48 124v2m25-2v2" stroke="#fff7ed" strokeWidth="8" strokeLinecap="round" />
        </svg>
    );
}

function SleighIllustration({ className = '' }: { className?: string }) {
    return (
        <svg aria-hidden="true" viewBox="0 0 128 58" fill="none" className={className}>
            <path d="M40 19h70l-9 17H56c-8 0-13-6-16-17Z" fill="#b91c1c" />
            <path d="M48 22h54" stroke="#fbbf24" strokeWidth="4" />
            <path d="M39 17c-5-8-12-10-19-7 6 1 9 5 10 10m3-8-4-7m8 7 3-8" stroke="#fef3c7" strokeWidth="3" strokeLinecap="round" />
            <circle cx="23" cy="15" r="2" fill="#fbbf24" />
            <path d="M31 27c-7 1-13 6-14 13 6-3 13-4 20-3m-7-10-4-7m8 7 5-7" stroke="#fef3c7" strokeWidth="3" strokeLinecap="round" />
            <path d="M54 15c2-7 8-11 15-10l10 5 6 13H57l-4-8Z" fill="#f3c59d" />
            <path d="m52 16 6-12 17 2 4 5-12-1-10 10Z" fill="#b91c1c" />
            <circle cx="78" cy="10" r="4" fill="#fff7ed" />
            <path d="M60 28h12m13 0h12" stroke="#fbbf24" strokeWidth="3" strokeLinecap="round" />
            <path d="M40 38c10 9 34 12 57 8 8-1 13-5 15-10-3 10-11 16-23 18-21 4-43 0-55-10-4-3-7-6-8-11l7 5Z" stroke="#fef3c7" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
            <path d="M92 17h17l8 5-2 5H96l-4-10Z" fill="#166534" />
            <path d="M98 17v10m8-10v10" stroke="#fbbf24" strokeWidth="3" />
        </svg>
    );
}

function GiftBox({ className = '', delay = '' }: { className?: string; delay?: string }) {
    return (
        <span aria-hidden="true" className={`christmas-gift-box ${className}`} style={{ animationDelay: delay }}>
            <span className="christmas-gift-lid" />
            <span className="christmas-gift-ribbon" />
            <span className="christmas-gift-bow" />
        </span>
    );
}

export function SantaSleighFlyby() {
    const [visible, setVisible] = useState(false);
    const hideTimer = useRef<number | null>(null);

    useEffect(() => {
        if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
        const checkScroll = () => {
            if (hasSeenAnimation('sleigh-flyby')) return;
            const hero = document.getElementById('homepage-hero');
            if (!hero || hero.getBoundingClientRect().bottom > 0) return;
            markAnimationSeen('sleigh-flyby');
            setVisible(true);
            hideTimer.current = window.setTimeout(() => setVisible(false), 4300);
        };
        window.addEventListener('scroll', checkScroll, { passive: true });
        checkScroll();
        return () => {
            window.removeEventListener('scroll', checkScroll);
            if (hideTimer.current !== null) window.clearTimeout(hideTimer.current);
        };
    }, []);

    if (!visible) return null;

    return (
        <div aria-hidden="true" className="christmas-sleigh-flyby">
            <span className="christmas-sleigh">
                <SleighIllustration className="christmas-sleigh-art" />
            </span>
        </div>
    );
}

export function ChristmasMoonlitSleigh() {
    const [animate, setAnimate] = useState(false);
    const [reducedMotion, setReducedMotion] = useState(false);
    const sleighPath = 'M-120 210 C90 30 250 0 420 120 C570 260 760 250 1120 20';

    useEffect(() => {
        if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
            setReducedMotion(true);
            setAnimate(true);
            return;
        }
        if (hasSeenAnimation('moonlit-sleigh')) return;
        markAnimationSeen('moonlit-sleigh');
        setAnimate(true);
    }, []);

    return (
        <div className="christmas-moonlit-scene" aria-hidden="true">
            <span className="christmas-moon" />
            <svg className="christmas-moonlit-flight" viewBox="0 0 1000 600" preserveAspectRatio="none">
                <path className={`christmas-moonlit-trail ${animate && !reducedMotion ? 'is-visible' : ''}`} d={sleighPath} pathLength="1000" />
                {animate && (
                    <g className="christmas-moonlit-sleigh" transform={reducedMotion ? 'translate(850 135)' : undefined}>
                        <svg x="-48" y="-22" width="96" height="44" viewBox="0 0 128 58">
                            <SleighIllustration />
                        </svg>
                        {!reducedMotion && <animateMotion dur="8s" path={sleighPath} rotate="auto" fill="freeze" />}
                    </g>
                )}
            </svg>
        </div>
    );
}

export function ChristmasCollectionFeature({
    giftStack = true,
    peekingElf = true,
    twinklingLights = true
}: {
    giftStack?: boolean;
    peekingElf?: boolean;
    twinklingLights?: boolean;
}) {
    const sectionRef = useRef<HTMLElement>(null);
    const [entered, setEntered] = useState(false);
    const [animate, setAnimate] = useState(false);

    useEffect(() => {
        const node = sectionRef.current;
        const enter = () => {
            setEntered(true);
            if (!hasSeenAnimation('collection-stack')) {
                markAnimationSeen('collection-stack');
                setAnimate(true);
            }
        };
        if (!node || typeof IntersectionObserver === 'undefined') {
            enter();
            return;
        }
        const observer = new IntersectionObserver(([entry]) => {
            if (!entry.isIntersecting) return;
            enter();
            observer.disconnect();
        }, { threshold: 0.2 });
        observer.observe(node);
        return () => observer.disconnect();
    }, []);

    return (
        <section
            ref={sectionRef}
            aria-labelledby="christmas-collection-title"
            className={`christmas-collection relative isolate mx-auto my-8 max-w-7xl overflow-hidden rounded-[2rem] border border-emerald-900/10 bg-gradient-to-br from-emerald-50 via-amber-50 to-rose-50 px-5 py-9 text-emerald-950 shadow-xl sm:my-12 sm:px-10 sm:py-12 ${entered ? 'is-entered' : ''} ${animate ? 'is-animated' : entered ? 'is-static' : ''}`}
        >
            {twinklingLights && (
                <div className="christmas-lights" aria-hidden="true">
                    {Array.from({ length: 9 }, (_, index) => <span key={index} style={{ animationDelay: `${index * 0.16}s` }} />)}
                </div>
            )}
            <div className="relative z-10 grid items-center gap-8 md:grid-cols-[1fr_auto]">
                <div>
                    <p className="text-[10px] font-black uppercase tracking-[0.24em] text-red-800">A little Christmas magic</p>
                    <h2 id="christmas-collection-title" className="mt-2 text-2xl font-black uppercase tracking-tight sm:text-4xl">
                        Make room for a little joy
                    </h2>
                    <p className="mt-3 max-w-xl text-sm leading-6 text-emerald-900/75">
                        Explore gifts for someone special or build a basket for your gathering. Your live menu and prices stay the source of truth.
                    </p>
                    <div className="mt-6 flex flex-wrap gap-3">
                        <Link href="/gifting" className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-amber-100 px-5 text-xs font-black uppercase tracking-wider text-emerald-950 transition hover:bg-amber-200">
                            Shop gifts <ArrowRight className="h-4 w-4" />
                        </Link>
                        <Link href="/build-the-night" className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-emerald-900/20 px-5 text-xs font-black uppercase tracking-wider text-emerald-950 transition hover:bg-white/70">
                            Build my night <ArrowRight className="h-4 w-4" />
                        </Link>
                    </div>
                </div>
                <div className="relative flex min-h-36 items-end justify-center gap-2 pb-2 sm:min-h-44">
                    {giftStack && (
                        <div className="christmas-gift-stack" aria-hidden="true">
                            <GiftBox className="gift-box-small" delay="0.05s" />
                            <GiftBox className="gift-box-medium" delay="0.35s" />
                            <GiftBox className="gift-box-large" delay="0.65s" />
                        </div>
                    )}
                    {peekingElf && <ElfIllustration className="christmas-peeking-elf absolute -bottom-16 right-0 h-32 w-28 sm:-bottom-20 sm:right-2 sm:h-40 sm:w-32" />}
                    {peekingElf && <span className="sr-only">A small elf peeks up beside the gift boxes.</span>}
                </div>
            </div>
        </section>
    );
}

export function ChristmasSantaSignoff() {
    const sectionRef = useRef<HTMLElement>(null);
    const [wave, setWave] = useState(false);

    useEffect(() => {
        const node = sectionRef.current;
        const enter = () => {
            if (hasSeenAnimation('santa-signoff')) return;
            markAnimationSeen('santa-signoff');
            setWave(true);
        };
        if (!node || typeof IntersectionObserver === 'undefined') {
            enter();
            return;
        }
        const observer = new IntersectionObserver(([entry]) => {
            if (!entry.isIntersecting) return;
            enter();
            observer.disconnect();
        }, { threshold: 0.35 });
        observer.observe(node);
        return () => observer.disconnect();
    }, []);

    return (
        <section ref={sectionRef} className="mx-auto my-12 max-w-7xl px-4 sm:px-8" aria-labelledby="christmas-signoff-title">
            <div className="flex flex-col items-center justify-between gap-5 rounded-[2rem] border border-red-100 bg-gradient-to-r from-red-50 via-amber-50 to-emerald-50 p-6 text-center sm:flex-row sm:p-8 sm:text-left">
                <div className="flex items-center gap-4">
                    <SantaIllustration className={`h-24 w-24 shrink-0 ${wave ? 'christmas-santa-wave' : ''}`} />
                    <div>
                        <p className="text-[10px] font-black uppercase tracking-[0.22em] text-red-800">From our little workshop</p>
                        <h2 id="christmas-signoff-title" className="mt-1 text-xl font-black uppercase text-emerald-950 sm:text-2xl">
                            Make it a night to remember
                        </h2>
                    </div>
                </div>
                <Link href="/build-the-night" className="inline-flex min-h-12 items-center gap-2 rounded-xl bg-emerald-600 px-6 text-xs font-black uppercase tracking-wider text-white transition hover:bg-emerald-700">
                    Build your Christmas night <ArrowRight className="h-4 w-4" />
                </Link>
            </div>
        </section>
    );
}

export function ChristmasBasketToast() {
    const [itemName, setItemName] = useState('');
    const [itemImage, setItemImage] = useState('');
    const [bellsEnabled, setBellsEnabled] = useState(false);
    const timer = useRef<number | null>(null);
    const bellsEnabledRef = useRef(false);

    useEffect(() => {
        try {
            const enabled = window.localStorage.getItem('ob_cart_bells_enabled') === 'true';
            bellsEnabledRef.current = enabled;
            setBellsEnabled(enabled);
        } catch (storageError) {
            console.warn('[ChristmasBasketToast] Could not restore bell preference:', storageError);
        }

        const onAdd = (event: Event) => {
            const detail = (event as CustomEvent<{ name?: string; count?: number; image?: string }>).detail;
            setItemName(typeof detail?.name === 'string' ? detail.name : 'Your item');
            setItemImage(typeof detail?.image === 'string' ? detail.image : '');
            if (bellsEnabledRef.current) playCartBell();
            if (timer.current !== null) window.clearTimeout(timer.current);
            timer.current = window.setTimeout(() => {
                setItemName('');
                setItemImage('');
            }, 4200);
        };
        window.addEventListener(BASKET_EVENT, onAdd);
        return () => {
            window.removeEventListener(BASKET_EVENT, onAdd);
            if (timer.current !== null) window.clearTimeout(timer.current);
        };
    }, []);

    const toggleBells = () => {
        const enabled = !bellsEnabledRef.current;
        bellsEnabledRef.current = enabled;
        setBellsEnabled(enabled);
        try {
            window.localStorage.setItem('ob_cart_bells_enabled', String(enabled));
        } catch (storageError) {
            console.warn('[ChristmasBasketToast] Could not save bell preference:', storageError);
        }
        if (enabled) playCartBell();
    };

    if (!itemName) return null;
    return (
        <div className="christmas-basket-toast" role="status">
            <div className="christmas-basket-delivery" aria-hidden="true">
                <ElfIllustration className="christmas-basket-elf" />
                {itemImage && <Image src={itemImage} alt="" width={32} height={32} unoptimized className="christmas-basket-product" />}
                <ShoppingBag className="christmas-basket-bag" />
            </div>
            <div className="min-w-0 flex-1">
                <strong>{itemName}</strong>
                <span> Elf delivered it to your basket</span>
            </div>
            <button
                type="button"
                aria-label={bellsEnabled ? 'Turn cart bells off' : 'Turn cart bells on'}
                aria-pressed={bellsEnabled}
                onClick={toggleBells}
                className="christmas-basket-bell-toggle"
            >
                {bellsEnabled ? '🔔 On' : '🔕 Off'}
            </button>
        </div>
    );
}

function playCartBell() {
    if (typeof window === 'undefined' || !window.AudioContext) return;
    const context = new window.AudioContext();
    const gain = context.createGain();
    const startTime = context.currentTime;
    gain.gain.setValueAtTime(0.001, startTime);
    gain.gain.exponentialRampToValueAtTime(0.08, startTime + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.001, startTime + 0.5);
    gain.connect(context.destination);

    [880, 1174].forEach((frequency, index) => {
        const oscillator = context.createOscillator();
        const noteStart = startTime + index * 0.13;
        oscillator.type = 'sine';
        oscillator.frequency.setValueAtTime(frequency, noteStart);
        oscillator.connect(gain);
        oscillator.start(noteStart);
        oscillator.stop(noteStart + 0.32);
    });
    window.setTimeout(() => void context.close(), 700);
}

export function ChristmasBasketTree() {
    const [count, setCount] = useState(0);
    const ornaments = [
        [28, 50], [38, 40], [48, 52], [58, 42], [67, 55], [33, 63],
        [45, 70], [57, 64], [70, 72], [39, 82], [53, 86], [64, 82]
    ];

    useEffect(() => {
        const onAdd = (event: Event) => {
            const detail = (event as CustomEvent<{ count?: number }>).detail;
            if (Number.isSafeInteger(detail?.count) && Number(detail.count) >= 0) setCount(Number(detail.count));
        };
        window.addEventListener('ob:christmas-basket-count', onAdd);
        return () => window.removeEventListener('ob:christmas-basket-count', onAdd);
    }, []);

    if (count === 0) return null;

    return (
        <div className="christmas-basket-tree" role="status" aria-label={`${count} basket ${count === 1 ? 'item' : 'items'} lighting the Christmas tree`}>
            <span className="christmas-tree-star" aria-hidden="true">✦</span>
            <span className="christmas-tree-layer christmas-tree-layer-top" aria-hidden="true" />
            <span className="christmas-tree-layer christmas-tree-layer-middle" aria-hidden="true" />
            <span className="christmas-tree-layer christmas-tree-layer-bottom" aria-hidden="true" />
            {ornaments.map(([left, top], index) => (
                <span
                    key={index}
                    className={`christmas-tree-ornament ${index < Math.min(count, 6) ? 'is-lit' : ''}`}
                    style={{ left: `${left}%`, top: `${top}%`, animationDelay: `${index * 80}ms` }}
                    aria-hidden="true"
                />
            ))}
            <span className="christmas-tree-count" aria-hidden="true">{count}</span>
        </div>
    );
}

export function ChristmasAdventCalendar({ startsOn = '' }: { startsOn?: string }) {
    const [today, setToday] = useState('');
    const [open, setOpen] = useState(false);
    const [selectedDay, setSelectedDay] = useState<number | null>(null);

    useEffect(() => {
        const updateToday = () => setToday(getKenyaCalendarDate());
        updateToday();
        const timer = window.setInterval(updateToday, 60_000);
        return () => window.clearInterval(timer);
    }, []);

    const startDate = startsOn || `${today.slice(0, 4)}-12-01`;
    const elapsedDays = today && startDate
        ? Math.floor((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${startDate}T00:00:00Z`)) / 86_400_000)
        : -1;
    const openThrough = Math.min(12, Math.max(0, elapsedDays + 1));

    return (
        <aside className="christmas-advent" aria-label="Christmas advent calendar">
            {open && (
                <div className="christmas-advent-panel">
                    <div className="mb-3 flex items-center justify-between gap-2">
                        <div>
                            <p className="text-[9px] font-black uppercase tracking-[0.18em] text-emerald-800">12 days of Christmas</p>
                            <p className="text-xs font-semibold text-slate-600">A little surprise, no pretend discounts.</p>
                        </div>
                        <button type="button" onClick={() => setOpen(false)} aria-label="Close advent calendar" className="rounded-lg p-2 text-slate-500 hover:bg-slate-100"><X className="h-4 w-4" /></button>
                    </div>
                    <div className="grid grid-cols-4 gap-2">
                        {Array.from({ length: 12 }, (_, index) => {
                            const day = index + 1;
                            const available = day <= openThrough;
                            return (
                                <button
                                    key={day}
                                    type="button"
                                    disabled={!available}
                                    onClick={() => setSelectedDay(day)}
                                    className={`grid aspect-square place-items-center rounded-lg border text-xs font-black transition ${selectedDay === day ? 'border-amber-500 bg-amber-100 text-amber-900' : available ? 'border-emerald-800/20 bg-emerald-50 text-emerald-900 hover:bg-amber-50' : 'border-slate-200 bg-slate-100 text-slate-400'}`}
                                    aria-label={`Day ${day}${available ? ', open' : ', not open yet'}`}
                                >
                                    {available ? day : '•'}
                                </button>
                            );
                        })}
                    </div>
                    {selectedDay && (
                        <p role="status" className="mt-3 rounded-lg bg-amber-50 p-3 text-xs font-semibold text-amber-900">
                            Day {selectedDay}: a little Christmas cheer. Explore the live menu for today’s picks.
                        </p>
                    )}
                </div>
            )}
            <button type="button" className="christmas-advent-trigger" aria-expanded={open} onClick={() => setOpen(value => !value)}>
                <CalendarDays aria-hidden="true" className="h-4 w-4" />
                <span>Advent</span>
            </button>
        </aside>
    );
}

export function ChristmasUnwrapOverlay({ productKey }: { productKey: string | number }) {
    const [opening, setOpening] = useState(false);

    useEffect(() => {
        const key = `unwrap-${productKey}`;
        setOpening(false);
        if (hasSeenAnimation(key)) return;
        markAnimationSeen(key);
        setOpening(true);
        const timer = window.setTimeout(() => setOpening(false), 2350);
        return () => window.clearTimeout(timer);
    }, [productKey]);

    if (!opening) return null;
    return (
        <div className="christmas-unwrapping is-opening" aria-hidden="true">
            <span className="christmas-unwrapping-box" />
            <span className="christmas-unwrapping-lid" />
            <span className="christmas-unwrapping-ribbon" />
            <span className="christmas-unwrapping-bow" />
        </div>
    );
}

export function ChristmasCheersMoment({ orderId, customerName }: { orderId: number; customerName: string }) {
    const [visible, setVisible] = useState(false);

    useEffect(() => {
        const key = `cheers-${orderId}`;
        setVisible(false);
        if (hasSeenAnimation(key)) return;
        markAnimationSeen(key);
        setVisible(true);
        const timer = window.setTimeout(() => setVisible(false), 3600);
        return () => window.clearTimeout(timer);
    }, [orderId]);

    if (!visible) return null;
    return (
        <div className="christmas-cheers" role="status">
            <span className="christmas-cheers-glass" aria-hidden="true">🥂</span>
            <span className="christmas-cheers-message">Merry Christmas, {customerName}!</span>
        </div>
    );
}

export function ChristmasLoader({ label = 'Loading', className = '' }: { label?: string; className?: string }) {
    return (
        <span className={`inline-flex items-center gap-2 ${className}`} role="status">
            <Snowflake aria-hidden="true" className="h-5 w-5 christmas-snowflake" />
            <span>{label}</span>
        </span>
    );
}

export function ChristmasOrderStage({ status }: { status: string }) {
    const normalized = status.trim().toLowerCase();
    const stage = ['delivered', 'completed'].includes(normalized)
        ? { label: 'Delivered', message: 'A happy elf is at the door. Your order has been handed over.', visual: 'door', motion: 'elf-wave' }
        : normalized === 'out for delivery'
            ? { label: 'Out for delivery', message: 'The sleigh is moving because your order is marked out for delivery.', visual: 'sleigh', motion: 'sleigh-progress' }
            : normalized === 'packed'
                ? { label: 'Packed', message: 'Your order is packed and ready for dispatch.', visual: 'taped', motion: 'box-tape' }
                : ['processing', 'paid', 'confirmed', 'stock reserved', 'supplier confirmed'].includes(normalized)
                    ? { label: 'Preparing', message: 'The elves are packing your order.', visual: 'packing', motion: 'elf-pack' }
                    : ['dispatched', 'picked up'].includes(normalized)
                        ? { label: 'Handoff in progress', message: `Order status: ${status}. We’ll show the sleigh when it is marked out for delivery.`, visual: 'handoff', motion: '' }
                        : ['created', 'pending', 'payment pending'].includes(normalized)
                            ? { label: 'Order received', message: 'Your order is saved. Packing starts after confirmation.', visual: 'received', motion: '' }
                            : null;

    if (!stage) return null;
    return (
        <div className="christmas-order-stage" role="status" aria-label={`${stage.label}: ${stage.message}`}>
            <div className="christmas-order-stage-art" aria-hidden="true">
                <ElfIllustration className={`h-20 w-16 ${stage.motion}`} />
                <span className={`christmas-order-package christmas-order-package-${stage.visual}`}>
                    {stage.visual === 'sleigh' ? '🛷'
                        : stage.visual === 'door' ? '🚪'
                            : stage.visual === 'received' ? '📋'
                                : '🎁'}
                </span>
                <span className="christmas-order-sparkle">✦</span>
            </div>
            <div>
                <p className="text-[10px] font-black uppercase tracking-[0.18em] text-emerald-900">{stage.label}</p>
                <p className="mt-1 text-sm font-medium leading-5 text-slate-600">{stage.message}</p>
            </div>
        </div>
    );
}

interface WorkshopOrder {
    id: number;
    customer_name: string;
    status: string;
    gift_message?: string | null;
    gift_recipient?: string | null;
    order_items?: Array<{ product_name?: string; image_url?: string | null; quantity: number; is_mystery_gift?: boolean }>;
}

export function ChristmasWorkshopAnimation({
    order,
    giftTagEnabled = true
}: {
    order: WorkshopOrder;
    giftTagEnabled?: boolean;
}) {
    const [visible, setVisible] = useState(false);
    const status = order.status.trim().toLowerCase();

    useEffect(() => {
        setVisible(false);
        if (!WORKSHOP_SUPPORTED_STATUSES.has(status)) return;
        if (hasSeenAnimation(`workshop-${order.id}`)) return;
        markAnimationSeen(`workshop-${order.id}`);
        setVisible(true);
    }, [order.id, status]);

    useEffect(() => {
        if (!visible) return;
        const timer = window.setTimeout(() => setVisible(false), 5000);
        return () => window.clearTimeout(timer);
    }, [order.id, visible]);

    if (!visible || !WORKSHOP_SUPPORTED_STATUSES.has(status)) return null;
    const items = order.order_items || [];
    const isPacking = ['processing', 'paid', 'confirmed', 'stock reserved', 'supplier confirmed'].includes(status);
    const sceneStage = isPacking ? 'packing'
        : status === 'packed' ? 'packed'
            : status === 'out for delivery' ? 'delivery'
                : ['delivered', 'completed'].includes(status) ? 'delivered'
                    : ['dispatched', 'picked up'].includes(status) ? 'handoff' : 'received';
    const message = isPacking
        ? 'Your order is being packed 🎁'
        : status === 'packed'
            ? 'Your order is packed and ready 🎁'
            : status === 'out for delivery'
                ? 'Your sleigh is on the way 🎁'
                : ['delivered', 'completed'].includes(status)
                    ? 'Your order has been delivered 🎁'
                    : ['dispatched', 'picked up'].includes(status)
                        ? 'Your order is with dispatch 🎁'
                        : `Order #${order.id} is saved and waiting for confirmation.`;

    return (
        <section className="christmas-workshop my-6 rounded-[1.75rem] border border-emerald-900/10 bg-gradient-to-br from-emerald-50 via-amber-50 to-white p-5 text-emerald-950 shadow-xl sm:p-7" aria-label={`Christmas order moment for order ${order.id}`}>
            <div className="flex items-start justify-between gap-4">
                <div>
                    <p className="text-[9px] font-black uppercase tracking-[0.22em] text-red-800">A little Christmas magic · Order #{order.id}</p>
                    <h2 className="mt-2 text-xl font-black sm:text-2xl">{message}</h2>
                    <p className="mt-1 text-xs text-emerald-900/70">For {order.customer_name}</p>
                </div>
                <button type="button" onClick={() => setVisible(false)} className="inline-flex h-9 shrink-0 items-center gap-1 rounded-lg border border-emerald-900/20 px-3 text-[10px] font-bold uppercase tracking-wider hover:bg-white/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500">
                    <X className="h-3.5 w-3.5" /> Skip
                </button>
            </div>
            <div className={`christmas-workshop-scene mt-5 christmas-scene-${sceneStage} ${isPacking ? 'is-packing' : ''}`} aria-hidden="true">
                <ElfIllustration className="christmas-workshop-elf h-24 w-20 shrink-0" />
                <div className="christmas-workshop-items">
                    {items.length > 0
                        ? items.slice(0, 3).map((item, index) => (
                            <span key={`${item.product_name || 'item'}-${index}`} className="christmas-workshop-item">
                                {item.image_url && !item.is_mystery_gift ? (
                                    <Image src={item.image_url} alt="" width={40} height={40} className="christmas-workshop-item-image" />
                                ) : <span aria-hidden="true">🎁</span>}
                                <span className="christmas-workshop-item-name">
                                    {(item.is_mystery_gift ? 'Mystery gift' : item.product_name || 'Order item')}
                                    {item.quantity > 1 ? ` ×${item.quantity}` : ''}
                                </span>
                            </span>
                        ))
                        : <span className="christmas-workshop-item">{isPacking ? 'Your order items' : 'Order details saved'}</span>}
                </div>
                <div className="christmas-workshop-box">
                    <span className="christmas-workshop-box-symbol" aria-hidden="true">
                        {sceneStage === 'packing' || sceneStage === 'packed' ? '🎁' : sceneStage === 'delivery' ? '🛷' : sceneStage === 'delivered' ? '🚪' : sceneStage === 'handoff' ? '📦' : '📋'}
                    </span>
                    {(sceneStage === 'packing' || sceneStage === 'packed') && <i />}
                </div>
                <ElfIllustration className="christmas-workshop-elf christmas-workshop-elf-second h-24 w-20 shrink-0" />
                {giftTagEnabled && (sceneStage === 'packing' || sceneStage === 'packed') && (
                    <span className="christmas-workshop-tag">
                        {order.gift_recipient?.trim()
                            ? `For ${order.gift_recipient.trim()}`
                            : order.gift_message?.trim() || `Merry Christmas, ${order.customer_name.split(/\s+/)[0]}`}
                    </span>
                )}
                {sceneStage === 'packing' && <span className="christmas-workshop-sleigh"><SleighIllustration /></span>}
            </div>
            <p className="mt-4 text-[10px] text-emerald-900/60">
                Your live order status is shown below. This animation never changes it.
            </p>
        </section>
    );
}

export function ChristmasConciergeThinking({ className = '' }: { className?: string }) {
    return (
        <div className={`christmas-concierge-thinking ${className}`} role="status">
            <div className="relative">
                <ElfIllustration className="h-16 w-14" />
                <Lightbulb aria-hidden="true" className="christmas-thought-bulb absolute -right-2 -top-2 h-5 w-5 text-amber-500" />
            </div>
            <p className="text-sm font-semibold text-emerald-950">Elf is thinking through your night…</p>
        </div>
    );
}
