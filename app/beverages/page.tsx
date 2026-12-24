'use client';

import React, { useEffect, useMemo, useState } from 'react';
import ProductCard from '@/components/home/ProductCard';
import { Button } from '@/components/ui/button';
import { ArrowLeft, ChevronDown, Coffee, RefreshCw, Search, SlidersHorizontal, Snowflake } from 'lucide-react';
import { cn } from '@/lib/utils';
import { LOCAL_DELIVERY_ESTIMATE } from '@/lib/deliveryEstimate';
import Link from 'next/link';
import { supabase } from '@/lib/supabaseClient';
import { isStorefrontProductVisible } from '@/lib/productVisibility';
import { getStartingPrice, getStoredVariantPrices } from '@/lib/productPricing';
import { Product } from '@/types/product';

const CATEGORIES = ['All Drinks', 'Soft Drinks', 'Energy', 'Water', 'Juices', 'Coffee', 'Mixers'];
const ALCOHOL_CATEGORIES = ['whiskey', 'whisky', 'wine', 'spirits', 'champagne', 'vodka', 'gin', 'rum', 'tequila', 'cognac', 'liquor', 'cellar', 'snack'];
type SortOrder = 'recommended' | 'price-ascending' | 'price-descending';

export default function BeverageCommandPage() {
    const [beverages, setBeverages] = useState<Product[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [retryCount, setRetryCount] = useState(0);
    const [activeCat, setActiveCat] = useState('All Drinks');
    const [filtersOpen, setFiltersOpen] = useState(true);
    const [searchQuery, setSearchQuery] = useState('');
    const [selectedBrand, setSelectedBrand] = useState('');
    const [sortOrder, setSortOrder] = useState<SortOrder>('recommended');

    useEffect(() => {
        let active = true;

        async function loadBeverages(showLoading = true) {
            if (showLoading) setLoading(true);
            setError(null);
            try {
                const response = await fetch('/api/catalog/products?limit=500', {
                    cache: 'no-store',
                    signal: AbortSignal.timeout(8_000)
                });
                const result = await response.json() as { products?: Product[]; error?: string };
                if (!response.ok) throw new Error(result.error || 'The product catalogue could not be loaded.');

                const drinks = (result.products || []).filter(product => {
                    const category = (product.category || '').toLowerCase();
                    const subCategory = (product.sub_category || '').toLowerCase();
                    return isStorefrontProductVisible(product)
                        && !product.is_bite
                        && !product.is_snack
                        && !product.is_souvenir
                        && !ALCOHOL_CATEGORIES.some(value => category.includes(value) || subCategory.includes(value));
                });
                if (active) setBeverages(drinks);
            } catch (loadError) {
                console.error('[Beverages] Product catalogue request failed:', loadError);
                if (active) {
                    setBeverages([]);
                    setError(
                        loadError instanceof Error && loadError.name === 'TimeoutError'
                            ? 'The catalogue request timed out. Please try again.'
                            : 'The catalogue could not be loaded. Check the connection and try again.'
                    );
                }
            } finally {
                if (active && showLoading) setLoading(false);
            }
        }

        void loadBeverages();
        const channel = supabase?.channel('realtime_storefront_beverages')
            .on('postgres_changes', { event: '*', schema: 'public', table: 'products' }, () => {
                void loadBeverages(false);
            })
            .subscribe();

        return () => {
            active = false;
            if (channel && supabase) void supabase.removeChannel(channel);
        };
    }, [retryCount]);

    const brands = useMemo(
        () => Array.from(new Set(beverages.map(product => product.brand?.trim()).filter((brand): brand is string => Boolean(brand))))
            .sort((a, b) => a.localeCompare(b)),
        [beverages]
    );

    const visibleBeverages = useMemo(() => {
        const query = searchQuery.trim().toLowerCase();
        const target = activeCat.toLowerCase();
        const filtered = beverages.filter(product => {
            const category = (product.category || '').toLowerCase();
            const subCategory = (product.sub_category || '').toLowerCase();
            const name = product.name.toLowerCase();
            const matchesCategory = activeCat === 'All Drinks'
                || category.includes(target)
                || subCategory.includes(target)
                || name.includes(target);
            const matchesBrand = !selectedBrand || product.brand?.trim() === selectedBrand;
            const matchesSearch = !query || [
                product.name,
                product.brand,
                product.category,
                product.sub_category,
                product.description
            ].some(value => value?.toLowerCase().includes(query));
            return matchesCategory && matchesBrand && matchesSearch;
        });

        const priceOf = (product: Product) => getStartingPrice(
            Number(product.price) || 0,
            getStoredVariantPrices(product.variant_prices, product.beverage_specs),
            product.sizes
        );
        if (sortOrder === 'price-ascending') {
            filtered.sort((a, b) => {
                const first = priceOf(a);
                const second = priceOf(b);
                if (first <= 0) return second <= 0 ? 0 : 1;
                if (second <= 0) return -1;
                return first - second;
            });
        } else if (sortOrder === 'price-descending') {
            filtered.sort((a, b) => {
                const first = priceOf(a);
                const second = priceOf(b);
                if (first <= 0) return second <= 0 ? 0 : 1;
                if (second <= 0) return -1;
                return second - first;
            });
        }
        return filtered;
    }, [beverages, activeCat, searchQuery, selectedBrand, sortOrder]);

    return (
        <div className="min-h-screen bg-white text-foreground text-left selection:bg-primary/20 pb-40">
            {/* HERO SECTION */}
            <header className="relative isolate overflow-hidden border-b border-amber-100 bg-[#fff8ec] px-4 py-10 sm:px-6 sm:py-14 lg:px-8 lg:py-16">
                <div aria-hidden="true" className="pointer-events-none absolute -right-20 -top-24 h-80 w-80 rounded-full bg-amber-300/40 blur-3xl" />
                <div aria-hidden="true" className="pointer-events-none absolute -bottom-40 left-0 h-72 w-72 rounded-full bg-orange-200/50 blur-3xl" />
                <div className="max-w-7xl mx-auto relative z-10 space-y-6">
                    <Link href="/shop" className="inline-flex items-center gap-2 text-[10px] font-black uppercase text-slate-600 hover:text-primary transition-colors">
                        <ArrowLeft size={16} /> Return to Main Menu
                    </Link>

                    <div className="max-w-2xl space-y-3">
                        <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-amber-500/10 border border-amber-500/20 text-amber-600 text-[9px] font-black uppercase tracking-[0.3em]">
                            <Snowflake size={14} className="text-amber-500" /> Beverages
                        </div>
                        <h1 className="text-5xl font-black uppercase leading-[0.94] tracking-[-0.055em] text-slate-950 sm:text-6xl md:text-7xl">
                            Beverages
                            <span className="mt-1 block text-primary">for the night.</span>
                        </h1>
                        <p className="text-slate-600 font-medium text-base sm:text-lg leading-relaxed">
                            Order online 24/7. Estimated {LOCAL_DELIVERY_ESTIMATE} local delivery in eligible Nairobi areas; confirm address and availability at checkout.
                        </p>
                    </div>
                </div>

                <Coffee className="absolute -bottom-10 -right-10 h-72 w-72 text-slate-900/5 rotate-12 pointer-events-none" />
            </header>

            {/* CATEGORY CHIPS */}
            <div className="sticky top-16 bg-white/95 backdrop-blur-xl z-40 border-b border-slate-200/80 shadow-sm">
                <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4 flex gap-3 overflow-x-auto no-scrollbar">
                    {CATEGORIES.map(cat => (
                        <button
                            type="button"
                            key={cat}
                            aria-pressed={activeCat === cat}
                            onClick={() => setActiveCat(cat)}
                            className={cn(
                                "px-6 py-2.5 rounded-full text-[10px] font-black uppercase tracking-widest transition-all shrink-0",
                                activeCat === cat
                                    ? "bg-primary text-white font-black shadow-lg shadow-primary/30 scale-105"
                                    : "bg-slate-100 text-slate-600 hover:bg-slate-200/80 border border-slate-200/60"
                            )}
                        >
                            {cat}
                        </button>
                    ))}
                </div>
            </div>

            <section className="mx-auto max-w-screen-2xl px-4 py-8 sm:px-6 lg:px-8">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 py-4">
                    <button
                        type="button"
                        aria-expanded={filtersOpen}
                        onClick={() => setFiltersOpen(open => !open)}
                        className="inline-flex min-h-11 items-center gap-2 rounded-xl px-3 text-sm font-bold uppercase tracking-wide text-slate-800 hover:bg-slate-50"
                    >
                        <SlidersHorizontal aria-hidden="true" size={18} />
                        Filter and search
                        <ChevronDown aria-hidden="true" size={16} className={filtersOpen ? 'rotate-180 transition-transform' : 'transition-transform'} />
                    </button>
                    <div className="flex items-center gap-3">
                        <span aria-live="polite" className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                            {visibleBeverages.length} {visibleBeverages.length === 1 ? 'drink' : 'drinks'}
                        </span>
                        <label className="sr-only" htmlFor="beverages-sort">Sort beverages</label>
                        <select
                            id="beverages-sort"
                            value={sortOrder}
                            onChange={event => setSortOrder(event.target.value as SortOrder)}
                            className="min-h-11 max-w-[190px] rounded-xl border border-slate-200 bg-white px-3 text-sm font-medium text-slate-700 outline-none focus:border-primary"
                        >
                            <option value="recommended">Recommended</option>
                            <option value="price-ascending">Price: low to high</option>
                            <option value="price-descending">Price: high to low</option>
                        </select>
                    </div>
                </div>

                {filtersOpen && (
                    <div className="space-y-4 border-b border-slate-200 py-5">
                        <div className="relative">
                            <Search aria-hidden="true" className="absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-400" />
                            <label htmlFor="beverages-search" className="sr-only">Search beverages</label>
                            <input
                                id="beverages-search"
                                type="search"
                                value={searchQuery}
                                onChange={event => setSearchQuery(event.target.value)}
                                placeholder="Search beverages, brands, or categories..."
                                className="h-12 w-full rounded-2xl border border-slate-200 bg-slate-50/60 pl-12 pr-4 text-sm font-medium outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/10"
                            />
                        </div>
                        {brands.length > 0 && (
                            <div className="flex items-center gap-3 overflow-x-auto no-scrollbar">
                                <span className="shrink-0 text-[10px] font-black uppercase tracking-widest text-slate-400">Brands</span>
                                <button
                                    type="button"
                                    aria-pressed={!selectedBrand}
                                    onClick={() => setSelectedBrand('')}
                                    className={`shrink-0 rounded-full px-4 py-2 text-[10px] font-black uppercase tracking-widest ${!selectedBrand ? 'border border-primary/20 bg-primary/10 text-primary' : 'border border-transparent bg-slate-50 text-slate-500'}`}
                                >
                                    All
                                </button>
                                {brands.map(brand => (
                                    <button
                                        type="button"
                                        key={brand}
                                        aria-pressed={selectedBrand === brand}
                                        onClick={() => setSelectedBrand(current => current === brand ? '' : brand)}
                                        className={`shrink-0 rounded-full px-4 py-2 text-[10px] font-black uppercase tracking-widest ${selectedBrand === brand ? 'border border-primary/20 bg-primary/10 text-primary' : 'border border-transparent bg-slate-50 text-slate-500'}`}
                                    >
                                        {brand}
                                    </button>
                                ))}
                            </div>
                        )}
                    </div>
                )}

                {error && (
                    <div role="alert" className="my-8 flex flex-col gap-4 rounded-2xl border border-rose-200 bg-rose-50 p-5 text-rose-900 sm:flex-row sm:items-center sm:justify-between">
                        <p className="text-sm font-semibold">{error}</p>
                        <Button type="button" variant="outline" onClick={() => setRetryCount(count => count + 1)} className="shrink-0 rounded-xl border-rose-300 bg-white text-rose-800">
                            <RefreshCw size={15} className="mr-2" /> Try again
                        </Button>
                    </div>
                )}

                {loading ? (
                    <div aria-label="Loading beverages" className="grid grid-cols-2 gap-3 py-6 sm:grid-cols-3 sm:gap-5 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6" role="status">
                        {Array.from({ length: 8 }, (_, index) => (
                            <div className="animate-pulse rounded-xl border border-slate-200 bg-white p-3 sm:rounded-2xl" key={index}>
                                <div className="aspect-square rounded-lg bg-slate-100" />
                                <div className="mt-3 h-5 w-24 rounded-full bg-slate-100" />
                                <div className="mt-3 h-4 w-3/4 rounded bg-slate-100" />
                                <div className="mt-2 h-3 w-1/2 rounded bg-slate-100" />
                                <div className="mt-5 h-9 rounded-xl bg-slate-100" />
                            </div>
                        ))}
                    </div>
                ) : !error && visibleBeverages.length > 0 ? (
                    <div className="grid grid-cols-2 gap-3 py-6 sm:grid-cols-3 sm:gap-5 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6">
                        {visibleBeverages.map(product => <ProductCard key={product.id} product={product} />)}
                    </div>
                ) : !error ? (
                    <div className="my-8 rounded-2xl border border-slate-200 bg-slate-50 px-6 py-16 text-center">
                        <Coffee size={48} className="mx-auto text-slate-300" />
                        <p className="mt-4 text-lg font-bold text-slate-800">
                            {beverages.length ? 'No beverages match these filters.' : 'No beverages are currently available.'}
                        </p>
                        {(activeCat !== 'All Drinks' || selectedBrand || searchQuery) && (
                            <Button
                                type="button"
                                variant="outline"
                                onClick={() => {
                                    setActiveCat('All Drinks');
                                    setSelectedBrand('');
                                    setSearchQuery('');
                                }}
                                className="mt-4"
                            >
                                Clear filters
                            </Button>
                        )}
                    </div>
                ) : null}
            </section>
        </div>
    );
}
