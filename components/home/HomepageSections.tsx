'use client';

import NeuralHero from '@/components/home/hero/NeuralHero';
import DeliveryEstimateBanner from '@/components/home/DeliveryEstimateBanner';
import ProductList from '@/components/home/ProductList';
import WidgetRegistry from '@/components/widgets/WidgetRegistry';
import VisitorExperienceCard from '@/components/home/VisitorExperienceCard';
import { useSettings } from '@/lib/useSettings';
import type { Product } from '@/types/product';
import {
    ChristmasCollectionFeature,
    ChristmasSantaSignoff,
    SantaSleighFlyby
} from '@/components/christmas/ChristmasAnimations';
import { isChristmasMomentEnabled } from '@/lib/christmasMode';

export default function HomepageSections({ initialProducts }: { initialProducts: Product[] }) {
    const { settings } = useSettings();
    const homepage = settings.homepage;

    return (
        <div className="bg-white min-h-screen text-left pb-20">
            {homepage.show_hero !== false && <NeuralHero />}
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
