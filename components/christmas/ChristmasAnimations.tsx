'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, CalendarDays, Lightbulb, Snowflake, X } from 'lucide-react';
import { getKenyaCalendarDate } from '@/lib/christmasMode';

const BASKET_EVENT = 'ob:christmas-basket';
const WORKSHOP_SUPPORTED_STATUSES = new Set([
    'processing', 'paid', 'confirmed', 'stock reserved', 'supplier confirmed',
    'pending', 'created', 'payment pending', 'packed', 'dispatched', 'picked up',
    'out for delivery', 'delivered', 'completed'
]);
const seasonalAnimationsSeen = new Set<string>();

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
                <span>🎅</span><span className="christmas-sleigh-runner">🛷</span>
            </span>
        </div>
    );
}

export function ChristmasMoonlitSleigh() {
    const [animate, setAnimate] = useState(false);

    useEffect(() => {
        if (hasSeenAnimation('moonlit-sleigh')) return;
        markAnimationSeen('moonlit-sleigh');
        setAnimate(true);
    }, []);

    return (
        <div className="christmas-moonlit-scene" aria-hidden="true">
            <span className="christmas-moon" />
            {animate && <span className="christmas-moonlit-sleigh">🎅🛷</span>}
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
            className={`christmas-collection relative isolate mx-auto my-8 max-w-7xl overflow-hidden rounded-[2rem] bg-[#102c24] px-5 py-9 text-amber-50 shadow-xl sm:my-12 sm:px-10 sm:py-12 ${entered ? 'is-entered' : ''} ${animate ? 'is-animated' : entered ? 'is-static' : ''}`}
        >
            {twinklingLights && (
                <div className="christmas-lights" aria-hidden="true">
                    {Array.from({ length: 9 }, (_, index) => <span key={index} style={{ animationDelay: `${index * 0.16}s` }} />)}
                </div>
            )}
            <div className="relative z-10 grid items-center gap-8 md:grid-cols-[1fr_auto]">
                <div>
                    <p className="text-[10px] font-black uppercase tracking-[0.24em] text-amber-300">A little Christmas magic</p>
                    <h2 id="christmas-collection-title" className="mt-2 text-2xl font-black uppercase tracking-tight sm:text-4xl">
                        Make room for a little joy
                    </h2>
                    <p className="mt-3 max-w-xl text-sm leading-6 text-amber-50/75">
                        Explore gifts for someone special or build a basket for your gathering. Your live menu and prices stay the source of truth.
                    </p>
                    <div className="mt-6 flex flex-wrap gap-3">
                        <Link href="/gifting" className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-amber-100 px-5 text-xs font-black uppercase tracking-wider text-emerald-950 transition hover:bg-amber-200">
                            Shop gifts <ArrowRight className="h-4 w-4" />
                        </Link>
                        <Link href="/build-my-night" className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-amber-100/30 px-5 text-xs font-black uppercase tracking-wider text-amber-50 transition hover:bg-white/10">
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
                <Link href="/build-my-night" className="inline-flex min-h-12 items-center gap-2 rounded-xl bg-emerald-900 px-6 text-xs font-black uppercase tracking-wider text-white transition hover:bg-emerald-800">
                    Build your Christmas night <ArrowRight className="h-4 w-4" />
                </Link>
            </div>
        </section>
    );
}

export function ChristmasBasketToast() {
    const [itemName, setItemName] = useState('');
    const timer = useRef<number | null>(null);

    useEffect(() => {
        const onAdd = (event: Event) => {
            const detail = (event as CustomEvent<{ name?: string; count?: number }>).detail;
            setItemName(typeof detail?.name === 'string' ? detail.name : 'Your item');
            if (timer.current !== null) window.clearTimeout(timer.current);
            timer.current = window.setTimeout(() => setItemName(''), 1900);
        };
        window.addEventListener(BASKET_EVENT, onAdd);
        return () => {
            window.removeEventListener(BASKET_EVENT, onAdd);
            if (timer.current !== null) window.clearTimeout(timer.current);
        };
    }, []);

    if (!itemName) return null;
    return (
        <div className="christmas-basket-toast" role="status">
            <span aria-hidden="true" className="christmas-basket-sack">🎁</span>
            <span><strong>{itemName}</strong> hopped into your basket</span>
        </div>
    );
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

    return (
        <div className="christmas-basket-tree" role="status" aria-label={`${count} basket ${count === 1 ? 'item' : 'items'} lighting the Christmas tree`}>
            <span className="christmas-tree-star" aria-hidden="true">✦</span>
            <span className="christmas-tree-layer christmas-tree-layer-top" aria-hidden="true" />
            <span className="christmas-tree-layer christmas-tree-layer-middle" aria-hidden="true" />
            <span className="christmas-tree-layer christmas-tree-layer-bottom" aria-hidden="true" />
            {ornaments.map(([left, top], index) => (
                <span
                    key={index}
                    className={`christmas-tree-ornament ${index < count ? 'is-lit' : ''}`}
                    style={{ left: `${left}%`, top: `${top}%` }}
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
        const timer = window.setTimeout(() => setOpening(false), 2400);
        return () => window.clearTimeout(timer);
    }, [productKey]);

    if (!opening) return null;
    return (
        <div className="christmas-unwrapping is-opening" aria-hidden="true">
            <span className="christmas-unwrapping-lid" />
            <span className="christmas-unwrapping-ribbon" />
            <span className="christmas-unwrapping-bow">🎀</span>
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
    order_items?: Array<{ product_name?: string; quantity: number; is_mystery_gift?: boolean }>;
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
        const timer = window.setTimeout(() => setVisible(false), 4800);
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
        <section className="christmas-workshop my-6 rounded-[1.75rem] border border-emerald-900/10 bg-gradient-to-br from-emerald-950 to-emerald-900 p-5 text-amber-50 shadow-xl sm:p-7" aria-label={`Christmas order moment for order ${order.id}`}>
            <div className="flex items-start justify-between gap-4">
                <div>
                    <p className="text-[9px] font-black uppercase tracking-[0.22em] text-amber-300">A little Christmas magic · Order #{order.id}</p>
                    <h2 className="mt-2 text-xl font-black sm:text-2xl">{message}</h2>
                    <p className="mt-1 text-xs text-emerald-50/70">For {order.customer_name}</p>
                </div>
                <button type="button" onClick={() => setVisible(false)} className="inline-flex h-9 shrink-0 items-center gap-1 rounded-lg border border-white/20 px-3 text-[10px] font-bold uppercase tracking-wider hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300">
                    <X className="h-3.5 w-3.5" /> Skip
                </button>
            </div>
            <div className={`christmas-workshop-scene mt-5 christmas-scene-${sceneStage} ${isPacking ? 'is-packing' : ''}`} aria-hidden="true">
                <ElfIllustration className="christmas-workshop-elf h-24 w-20 shrink-0" />
                <div className="christmas-workshop-items">
                    {items.length > 0
                        ? items.slice(0, 3).map((item, index) => (
                            <span key={`${item.product_name || 'item'}-${index}`} className="christmas-workshop-item">
                                <span aria-hidden="true">{item.is_mystery_gift ? '🎁' : '🍾'} </span>
                                {(item.is_mystery_gift ? 'Mystery gift' : item.product_name || 'Order item')}
                                {item.quantity > 1 ? ` ×${item.quantity}` : ''}
                            </span>
                        ))
                        : <span className="christmas-workshop-item">{isPacking ? 'Your order items' : 'Order details saved'}</span>}
                </div>
                <div className="christmas-workshop-box">
                    <span>{sceneStage === 'packing' || sceneStage === 'packed' ? '🎁' : sceneStage === 'delivery' ? '🛷' : sceneStage === 'delivered' ? '🚪' : sceneStage === 'handoff' ? '📦' : '📋'}</span>
                    {(sceneStage === 'packing' || sceneStage === 'packed') && <i />}
                </div>
                <ElfIllustration className="christmas-workshop-elf christmas-workshop-elf-second h-24 w-20 shrink-0" />
                {giftTagEnabled && (sceneStage === 'packing' || sceneStage === 'packed') && (
                    <span className="christmas-workshop-tag">
                        {order.gift_message?.trim() || `Merry Christmas, ${order.customer_name.split(/\s+/)[0]}`}
                    </span>
                )}
                {sceneStage === 'packing' && <span className="christmas-workshop-sleigh">🛷</span>}
            </div>
            <p className="mt-4 text-[10px] text-emerald-50/60">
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
