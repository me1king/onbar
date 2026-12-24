'use client';

import dynamic from 'next/dynamic';
import Link from 'next/link';
import { Sparkles } from 'lucide-react';
import NeuralHero from '@/components/home/hero/NeuralHero';
import DeliveryEstimateBanner from '@/components/home/DeliveryEstimateBanner';
import ProductList from '@/components/home/ProductList';
import WidgetRegistry from '@/components/widgets/WidgetRegistry';
import VisitorExperienceCard from '@/components/home/VisitorExperienceCard';
import { useSettings } from '@/lib/useSettings';
import type { Product } from '@/types/product';
import {
    ChristmasCollectionFeature,
    ChristmasGreetingMarquee,
    ChristmasLetterToSanta,
    ChristmasSantaSignoff,
    SantaSleighFlyby
} from '@/components/christmas/ChristmasAnimations';
import { isChristmasModeActive, isChristmasMomentEnabled } from '@/lib/christmasMode';

const BuildMyNightWidget = dynamic(() => import('@/components/widgets/concierge/BuildMyNightWidget'), {
    ssr: false,
    loading: () => <div className="min-h-48 animate-pulse rounded-3xl bg-amber-50" aria-hidden="true" />
});

export default function HomepageSections({ initialProducts }: { initialProducts: Product[] }) {
    const { settings } = useSettings();
    const homepage = settings.homepage;
    const christmasMode = isChristmasModeActive(settings.christmas_mode);

    return (
        <div className={`${christmasMode ? 'christmas-after-dark-page' : 'bg-white'} min-h-screen text-left pb-20`}>
            {homepage.show_hero !== false && <NeuralHero />}
            {isChristmasMomentEnabled(settings.christmas_mode, 'greetingMarquee') && <ChristmasGreetingMarquee />}
            {isChristmasMomentEnabled(settings.christmas_mode, 'scrollSleigh') && <SantaSleighFlyby />}
            <DeliveryEstimateBanner />
            <section className="mx-auto my-6 w-full max-w-7xl px-3 sm:px-6 lg:my-10">
                <Link
                    className="group flex flex-col gap-4 rounded-3xl border border-amber-200 bg-gradient-to-r from-amber-50 to-orange-50 p-5 transition hover:border-amber-400 sm:flex-row sm:items-center sm:justify-between sm:p-7"
                    href="/find-your-pour"
                >
                    <span className="flex items-start gap-4">
                        <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-amber-300 text-stone-950"><Sparkles size={22} /></span>
                        <span>
                            <span className="block text-xs font-black uppercase tracking-[0.2em] text-amber-800">Meet Baraka · 18+</span>
                            <span className="mt-1 block text-xl font-black text-stone-950 sm:text-2xl">Not sure what to pour? Find your pour.</span>
                            <span className="mt-1 block text-sm text-stone-600">Get recommendations from the live drinks and snacks menu.</span>
                        </span>
                    </span>
                    <span className="inline-flex items-center gap-2 self-start rounded-xl bg-stone-950 px-5 py-3 text-sm font-black text-white transition group-hover:bg-stone-800 sm:self-center">
                        Start the quiz <Sparkles size={16} />
                    </span>
                </Link>
            </section>
            {isChristmasMomentEnabled(settings.christmas_mode, 'collection') && (
                <ChristmasCollectionFeature
                    giftStack={settings.christmas_mode.moments.giftStack}
                    peekingElf={settings.christmas_mode.moments.peekingElf}
                    twinklingLights={settings.christmas_mode.moments.twinklingLights}
                />
            )}
            <VisitorExperienceCard />
            {isChristmasMomentEnabled(settings.christmas_mode, 'nightPlanner') && (
                <section id="christmas-night-planner" className="christmas-night-planner mx-auto my-10 max-w-7xl overflow-hidden rounded-[2rem] border border-amber-900/15 bg-gradient-to-br from-emerald-50 via-amber-50 to-rose-50 shadow-lg sm:my-14">
                    <BuildMyNightWidget compact dismissible />
                </section>
            )}
            {isChristmasMomentEnabled(settings.christmas_mode, 'letterToSanta') && <ChristmasLetterToSanta />}
            {homepage.show_catalog !== false && (
                <section id="catalog-section" className="mx-auto w-full px-3 sm:px-6 lg:px-8">
                    <ProductList
                        initialProducts={initialProducts}
                        kicker={homepage.catalog_kicker}
                        title={homepage.catalog_title}
                        subtitle={homepage.catalog_subtitle}
                        categoryFilters={settings.catalog.categories}
                    />
                </section>
            )}
            {homepage.show_widgets !== false && <WidgetRegistry pageRoute="/" coreWidgetsRendered />}
            {isChristmasMomentEnabled(settings.christmas_mode, 'santaSignoff') && <ChristmasSantaSignoff />}
        </div>
    );
}
