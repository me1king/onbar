'use client';

import * as React from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { ArrowDown, ArrowRight, Gift, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { formatPrice, normalizeImage } from '@/lib/utils';
import { supabase } from '@/lib/supabaseClient';
import { useSettings } from '@/lib/useSettings';
import { isChristmasModeActive, isChristmasMomentEnabled } from '@/lib/christmasMode';
import {
    ChristmasCountdownBadge,
    ChristmasHeroDecor,
    ChristmasMoonlitSleigh,
    ChristmasThemePicker
} from '@/components/christmas/ChristmasAnimations';

interface FeaturedProduct {
    id: number;
    name: string;
    price: number;
    image_url: string | null;
    category: string | null;
}

export default function NeuralHero() {
    const [featured, setFeatured] = React.useState<FeaturedProduct | null>(null);
    const [imageFailed, setImageFailed] = React.useState(false);
    const { settings, loading: settingsLoading } = useSettings();
    const homepage = settings.homepage;
    const christmasMode = isChristmasModeActive(settings.christmas_mode);

    React.useEffect(() => {
        let active = true;
        async function loadFeaturedProduct() {
            if (settingsLoading) return;
            setFeatured(null);
            setImageFailed(false);
            if (!supabase) return;
            let query = supabase
                .from('products')
                .select('id, name, price, image_url, category')
                .gt('stock', 0);
            if (homepage.featured_product_id) {
                query = query.eq('id', homepage.featured_product_id);
            } else {
                query = query.order('created_at', { ascending: false }).limit(1);
            }
            const { data, error } = await query.maybeSingle();
            if (error) {
                console.error('Could not load the homepage product feature:', error);
                return;
            }
            if (active && data) setFeatured(data as FeaturedProduct);
        }
        void loadFeaturedProduct();
        return () => { active = false; };
    }, [homepage.featured_product_id, settingsLoading]);

    const imageUrl = homepage.hero_image_url
        ? normalizeImage(homepage.hero_image_url)
        : featured?.image_url ? normalizeImage(featured.image_url) : '';
    const categories = homepage.categories ?? [
            { label: 'Spirits', href: '/shop/category/spirits' },
            { label: 'Wine', href: '/shop/category/wine' },
            { label: 'Beer', href: '/shop/category/beer' },
            { label: 'Snacks', href: '/bites' }
        ];

    return (
        <div className="overflow-hidden">
            <section id="homepage-hero" className={`relative isolate overflow-hidden px-4 py-10 sm:px-8 sm:py-14 lg:px-12 lg:py-16 ${christmasMode ? 'christmas-after-dark-hero bg-[#fbf5e8]' : 'bg-[#fff8ec]'}`}>
                {christmasMode && (
                    <>
                        <ChristmasHeroDecor
                            snowfall={isChristmasMomentEnabled(settings.christmas_mode, 'heroSnowfall')}
                            lights={isChristmasMomentEnabled(settings.christmas_mode, 'heroLights')}
                        />
                        <div aria-hidden="true" className="christmas-after-dark-stars" />
                        <svg aria-hidden="true" className="christmas-after-dark-landscape" viewBox="0 0 1440 300" preserveAspectRatio="xMidYMax slice">
                            <path fill="var(--xmas-hill-back, #cfe6d6)" d="M0 300V174c210-48 410 24 650-10s510 22 790-34v170Z" />
                            <path fill="var(--xmas-hill-front, #a9d0b9)" d="M0 300V219c240-48 406 28 694-5s501 14 746-23v109Z" />
                            <g fill="var(--xmas-pine, #5b8d70)">
                                <path d="m75 239 34-90 34 90h-22v38h-24v-38Zm112 18 27-72 27 72h-18v30h-18v-30Zm101-14 40-105 40 105h-26v46h-28v-46Zm918 15 34-92 34 92h-22v37h-24v-37Zm97-11 38-101 38 101h-25v44h-26v-44Zm79 9 29-77 29 77h-19v34h-20v-34Z" />
                            </g>
                            <g>
                                <path fill="#f7ead2" d="M1100 206h94v52h-94z" />
                                <path fill="var(--xmas-accent, #8c2a40)" d="m1088 207 59-42 59 42Z" />
                                <path fill="#fffaf0" d="m1096 202 51-36 51 36-8-2-43-30-43 30Z" />
                                <path fill="#f2d98f" d="M1116 218h15v17h-15zm47 0h15v17h-15z" />
                            </g>
                        </svg>
                    </>
                )}
                <div aria-hidden="true" className={`pointer-events-none absolute -right-20 -top-24 -z-10 h-80 w-80 rounded-full blur-3xl sm:h-[32rem] sm:w-[32rem] ${christmasMode ? 'bg-rose-300/35' : 'bg-amber-300/40'}`} />
                <div aria-hidden="true" className={`pointer-events-none absolute -bottom-40 left-0 -z-10 h-72 w-72 rounded-full blur-3xl ${christmasMode ? 'bg-emerald-200/35' : 'bg-orange-200/50'}`} />

                {christmasMode && isChristmasMomentEnabled(settings.christmas_mode, 'heroSleigh') && <ChristmasMoonlitSleigh />}
                <div className="relative z-10 mx-auto grid max-w-7xl items-center gap-10 lg:grid-cols-[1.05fr_0.95fr] lg:gap-14">
                    <div className="min-w-0 space-y-7 sm:space-y-9">
                        <div className={`inline-flex max-w-full items-center gap-2 rounded-full border px-4 py-2 text-[10px] font-black uppercase tracking-[0.18em] shadow-sm sm:text-xs sm:tracking-[0.22em] ${christmasMode ? 'border-amber-800/20 bg-white/75 text-emerald-900' : 'border-amber-300/70 bg-white/80 text-amber-800'}`}>
                            <Sparkles aria-hidden="true" className={`h-4 w-4 shrink-0 ${christmasMode ? 'text-amber-300' : 'text-amber-500'}`} />
                            {christmasMode ? 'Christmas at Online Bar' : homepage.hero_badge_text || 'Nairobi drinks, snacks & gifting'}
                        </div>

                        <div className="max-w-3xl">
                            <h1 className={`text-pretty break-words text-5xl font-black leading-[0.94] tracking-[-0.055em] sm:text-6xl md:text-7xl xl:text-8xl ${christmasMode ? 'christmas-after-dark-title text-[#2a2118]' : 'text-slate-950 uppercase'}`}>
                                {christmasMode ? <>Christmas,                                <span className="christmas-theme-accent-text mt-1 block italic text-[#8c2a40]">made bright.</span></> : <>{homepage.hero_title_line1 || 'Make tonight'}{' '}
                                <span className="mt-1 block text-primary">{homepage.hero_title_line2 || 'a good one.'}</span></>}
                            </h1>
                            <p className={`mt-6 max-w-xl text-pretty text-base font-medium leading-relaxed sm:text-lg md:text-xl ${christmasMode ? 'text-[#4a3f2e]' : 'text-slate-600'}`}>
                                {christmasMode ? 'Find drinks, snacks, and gifts for your Christmas gatherings.' : homepage.hero_subtitle || 'Find something for the table, the celebration, or a gift worth sending. Browse the live menu and choose what suits your night.'}
                            </p>
                            {christmasMode && (
                                isChristmasMomentEnabled(settings.christmas_mode, 'christmasCountdown')
                                || isChristmasMomentEnabled(settings.christmas_mode, 'seasonalDates')
                            ) && (
                                <ChristmasCountdownBadge
                                    showCountdown={isChristmasMomentEnabled(settings.christmas_mode, 'christmasCountdown')}
                                    showSeasonalNote={isChristmasMomentEnabled(settings.christmas_mode, 'seasonalDates')}
                                />
                            )}
                        </div>

                        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
                            <Link
                                href={christmasMode && isChristmasMomentEnabled(settings.christmas_mode, 'nightPlanner') ? '#christmas-night-planner' : christmasMode ? '/build-the-night' : homepage.primary_cta_href || '/shop'}
                                className="w-full sm:w-auto"
                            >
                                <Button className={`h-14 w-full rounded-2xl px-7 text-sm font-black uppercase tracking-wider sm:h-16 sm:px-9 ${christmasMode ? 'christmas-theme-primary-button bg-amber-100 text-emerald-950 hover:bg-amber-200' : 'bg-slate-950 text-white hover:bg-primary'}`}>
                                    {christmasMode ? 'Build your Christmas night' : homepage.primary_cta_label || 'Explore the menu'} <ArrowRight className="ml-3 h-5 w-5" />
                                </Button>
                            </Link>
                            <Link href={christmasMode ? '/gifting' : homepage.secondary_cta_href || '/gifting'} className="w-full sm:w-auto">
                                <Button variant="outline" className={`h-14 w-full rounded-2xl px-7 text-sm font-black uppercase tracking-wider sm:h-16 sm:px-8 ${christmasMode ? 'border-emerald-900/20 bg-white/75 text-emerald-950 hover:border-emerald-800/40 hover:bg-white' : 'border-slate-300 bg-white/80 text-slate-800 hover:border-primary hover:text-primary'}`}>
                                    <Gift className="mr-2 h-4 w-4" /> {christmasMode ? 'Send a gift' : homepage.secondary_cta_label || 'Send a gift'}
                                </Button>
                            </Link>
                        </div>

                        <a href="#home-categories" className={`inline-flex items-center gap-2 text-xs font-bold transition ${christmasMode ? 'text-amber-100/70 hover:text-amber-200' : 'text-slate-500 hover:text-primary'}`}>
                            {christmasMode ? 'Browse the menu' : homepage.browse_link_label || 'Find your kind of night'} <ArrowDown aria-hidden="true" className="h-4 w-4" />
                        </a>
                        {christmasMode && <ChristmasThemePicker />}
                    </div>

                    <div className="relative mx-auto w-full max-w-xl lg:max-w-none">
                        <div className={`relative min-h-[19rem] overflow-hidden rounded-[2rem] border p-5 shadow-[0_30px_80px_-36px_rgba(124,45,18,0.45)] sm:min-h-[27rem] sm:rounded-[2.75rem] sm:p-8 ${christmasMode ? 'christmas-after-dark-feature-frame border-amber-100/20 bg-gradient-to-br from-red-950 via-emerald-950 to-[#102c24]' : 'border-white/80 bg-gradient-to-br from-orange-200 via-orange-100 to-amber-50'}`}>
                            <div aria-hidden="true" className={`absolute -right-10 -top-10 h-48 w-48 rounded-full border-[28px] sm:h-64 sm:w-64 ${christmasMode ? 'border-amber-100/10' : 'border-white/30'}`} />
                            <div aria-hidden="true" className={`absolute -bottom-20 -left-16 h-56 w-56 rounded-full blur-2xl sm:h-72 sm:w-72 ${christmasMode ? 'bg-red-800/20' : 'bg-orange-400/20'}`} />

                            {imageUrl && !imageFailed ? (
                                <Image
                                    src={imageUrl}
                                    alt={featured?.name || 'Featured menu item'}
                                    fill
                                    unoptimized
                                    sizes="(max-width: 1024px) 100vw, 50vw"
                                    onError={() => setImageFailed(true)}
                                    className={`object-contain px-8 pt-7 pb-28 drop-shadow-[0_28px_28px_rgba(60,30,10,0.22)] sm:px-12 sm:pt-10 sm:pb-32 ${christmasMode ? '' : 'mix-blend-multiply'}`}
                                    priority
                                />
                            ) : (
                                <div aria-hidden="true" className="absolute inset-0 flex items-center justify-center">
                                    <div className="h-40 w-40 rounded-full border border-white/70 bg-white/35 shadow-[0_20px_70px_-20px_rgba(120,53,15,0.3)] backdrop-blur-sm sm:h-60 sm:w-60" />
                                    <div className="absolute h-28 w-20 rounded-[1.25rem] border border-white/80 bg-gradient-to-br from-white/80 to-amber-100/80 shadow-xl rotate-[-8deg] sm:h-40 sm:w-28 sm:rounded-[1.75rem]" />
                                    <Sparkles aria-hidden="true" className="absolute right-[17%] top-[17%] h-8 w-8 text-white sm:h-12 sm:w-12" />
                                </div>
                            )}

                            <div className={`absolute inset-x-4 bottom-4 z-10 flex min-w-0 items-end justify-between gap-3 rounded-2xl border p-4 shadow-xl backdrop-blur-md sm:inset-x-6 sm:bottom-6 sm:p-5 ${christmasMode ? 'christmas-after-dark-feature-label border-amber-900/15 bg-white/90' : 'border-white/60 bg-white/90'}`}>
                                <div className="min-w-0">
                                    <p className="text-[9px] font-black uppercase tracking-[0.18em] text-primary sm:text-[10px] sm:tracking-[0.22em]">
                                        {featured?.category || 'From the live menu'}
                                    </p>
                                    <h2 className="mt-1 truncate text-base font-black leading-tight text-slate-900 sm:text-xl">
                                        {featured?.name || 'Explore the menu'}
                                    </h2>
                                    {featured && <p className="mt-1 text-sm font-bold text-slate-600">{formatPrice(featured.price)}</p>}
                                </div>
                                <Link href={featured ? `/shop/${featured.id}` : '/shop'} aria-label={featured ? `View ${featured.name}` : 'Browse the menu'} className={`grid h-11 w-11 shrink-0 place-items-center rounded-xl text-white transition hover:bg-primary ${christmasMode ? 'bg-[#2f8062]' : 'bg-slate-950'}`}>
                                    <ArrowRight aria-hidden="true" className="h-5 w-5" />
                                </Link>
                            </div>
                        </div>
                    </div>
                </div>
            </section>

            <nav id="home-categories" aria-label="Shop by category" className={`mx-auto grid max-w-7xl grid-cols-2 gap-3 px-4 py-7 sm:gap-4 sm:px-8 sm:py-10 lg:grid-cols-4 lg:px-12 ${christmasMode ? 'christmas-after-dark-categories' : ''}`}>
                {categories.map(category => (
                    <Link key={category.label} href={category.href} className={`group flex min-h-24 min-w-0 items-center justify-between gap-2 rounded-2xl border p-3 shadow-sm transition lg:hover:-translate-y-1 lg:hover:shadow-lg sm:min-h-28 sm:gap-3 sm:rounded-3xl sm:p-6 ${christmasMode ? 'border-emerald-900/10 bg-white text-emerald-950 lg:hover:border-red-700/40' : 'border-slate-200 bg-white lg:hover:border-primary/40'}`}>
                        <span className={`break-words text-lg font-black uppercase leading-tight tracking-tight sm:text-xl ${christmasMode ? 'text-emerald-950' : 'text-slate-900'}`}>{category.label}</span>
                        <span aria-hidden="true" className={`grid h-8 w-8 shrink-0 place-items-center rounded-full transition sm:h-9 sm:w-9 lg:group-hover:text-white ${christmasMode ? 'bg-amber-100 text-emerald-900 lg:group-hover:bg-red-800' : 'bg-orange-50 text-primary lg:group-hover:bg-primary'}`}>
                            <ArrowRight className="h-4 w-4" />
                        </span>
                    </Link>
                ))}
            </nav>
        </div>
    );
}
