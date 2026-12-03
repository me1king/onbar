'use client';

import dynamic from 'next/dynamic';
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
