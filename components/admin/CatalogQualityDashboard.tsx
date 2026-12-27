'use client';

import * as React from 'react';
import Image from 'next/image';
import Link from 'next/link';
import {
    AlertTriangle,
    Camera,
    CheckCircle2,
    ChevronRight,
    ImageOff,
    Loader2,
    RefreshCcw,
    Search,
    ShieldAlert
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { cn, normalizeImage } from '@/lib/utils';
import { getCatalogProductImageUrl, getCatalogProductIssues } from '@/lib/catalogQuality.mjs';

interface CatalogProduct {
    id: number;
    name: string | null;
    category: string | null;
    description: string | null;
    image_url: string | null;
    images: string[] | null;
    price: number | string | null;
    cost_price: number | string | null;
    stock: number | string | null;
}

type ImageCheck =
    | { status: 'loaded'; width: number; height: number }
    | { status: 'broken' };

export default function CatalogQualityDashboard({ uploadPath }: { uploadPath: '/admin/upload' | '/lord/upload' }) {
    const [products, setProducts] = React.useState<CatalogProduct[]>([]);
    const [imageChecks, setImageChecks] = React.useState<Record<number, ImageCheck>>({});
    const [loading, setLoading] = React.useState(true);
    const [error, setError] = React.useState<string | null>(null);
    const [searchQuery, setSearchQuery] = React.useState('');
    const [showIssuesOnly, setShowIssuesOnly] = React.useState(false);

    const fetchCatalog = React.useCallback(async () => {
        setLoading(true);
        setError(null);
        setImageChecks({});
        try {
            const response = await fetch('/api/admin/products?scope=inventory', { cache: 'no-store' });
            const result = await response.json() as { products?: CatalogProduct[]; error?: string };
            if (!response.ok || !Array.isArray(result.products)) {
                throw new Error(result.error || 'The catalog audit could not load inventory.');
            }
            setProducts(result.products);
        } catch (fetchError) {
            console.error('[CatalogQuality] Could not load catalog inventory:', fetchError);
            setError(fetchError instanceof Error ? fetchError.message : 'The catalog audit could not load inventory.');
        } finally {
            setLoading(false);
        }
    }, []);

    React.useEffect(() => {
        void fetchCatalog();
    }, [fetchCatalog]);

    const productIssues = React.useMemo(() => products.map(product => ({
        product,
        issues: getCatalogProductIssues(product, imageChecks[product.id])
    })), [products, imageChecks]);

    const stats = React.useMemo(() => {
        const allIssues = productIssues.flatMap(item => item.issues);
        return {
            missingImages: allIssues.filter(issue => issue.code === 'missing-image').length,
            brokenImages: allIssues.filter(issue => issue.code === 'broken-image').length,
            lowResolution: allIssues.filter(issue => issue.code === 'low-resolution').length,
            catalogIssues: allIssues.filter(issue => !['missing-image', 'broken-image', 'low-resolution'].includes(issue.code)).length
        };
    }, [productIssues]);

    const filteredProducts = productIssues.filter(({ product, issues }) => {
        const imageUrl = getCatalogProductImageUrl(product);
        const needsReview = issues.length > 0 || (Boolean(imageUrl) && !imageChecks[product.id]);
        return (!showIssuesOnly || needsReview)
            && `${product.name || ''} ${product.category || ''}`.toLowerCase().includes(searchQuery.toLowerCase());
    });

    const recordImageCheck = (productId: number, check: ImageCheck) => {
        setImageChecks(previous => ({ ...previous, [productId]: check }));
    };

    return (
        <div className="min-h-screen space-y-8 bg-slate-50 p-8 text-left">
            <header className="flex flex-col items-start justify-between gap-6 border-b border-slate-200 pb-8 sm:flex-row sm:items-end">
                <div>
                    <div className="mb-2 flex items-center gap-3">
                        <Camera className="h-4 w-4 text-primary" />
                        <span className="text-[10px] font-black uppercase tracking-[0.3em] text-primary">Catalog Quality</span>
                    </div>
                    <h1 className="text-4xl font-black uppercase leading-none tracking-tighter text-foreground">Image Health</h1>
                    <p className="mt-2 text-sm font-medium text-muted-foreground">
                        Checks real image loads and product data. Resolution is measured from the image itself.
                    </p>
                </div>
                <Button onClick={() => void fetchCatalog()} variant="outline" className="h-12 rounded-xl border-slate-200 bg-white px-6 text-[10px] font-black uppercase tracking-widest">
                    <RefreshCcw className={cn('mr-2 h-4 w-4', loading && 'animate-spin')} /> Re-audit catalog
                </Button>
            </header>

            {error && (
                <div role="alert" className="flex items-start gap-3 rounded-2xl border border-rose-200 bg-rose-50 p-5 text-sm font-semibold text-rose-800">
                    <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0" />
                    <div>
                        <p>{error}</p>
                        <p className="mt-1 text-xs font-medium">Check your inventory permission and server-side Supabase configuration.</p>
                    </div>
                </div>
            )}

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
                {[
                    { label: 'Missing image', value: stats.missingImages, icon: ImageOff },
                    { label: 'Broken image', value: stats.brokenImages, icon: AlertTriangle },
                    { label: 'Below 1200px', value: stats.lowResolution, icon: ShieldAlert },
                    { label: 'Catalog data issues', value: stats.catalogIssues, icon: CheckCircle2 }
                ].map(item => (
                    <Card key={item.label} className="rounded-3xl border-slate-100 bg-white p-6 shadow-sm">
                        <item.icon className="mb-4 h-6 w-6 text-primary" />
                        <p className="text-[10px] font-black uppercase tracking-widest text-slate-400">{item.label}</p>
                        <p className="mt-1 text-3xl font-black tracking-tight">{item.value}</p>
                    </Card>
                ))}
            </div>

            <div className="flex flex-col gap-3 sm:flex-row">
                <div className="relative flex-1">
                    <Input
                        value={searchQuery}
                        onChange={event => setSearchQuery(event.target.value)}
                        placeholder="Search product or category..."
                        className="h-14 rounded-2xl border-slate-100 bg-white pl-12 text-sm shadow-sm"
                    />
                    <Search className="absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-300" />
                </div>
                <Button
                    type="button"
                    variant="outline"
                    aria-pressed={showIssuesOnly}
                    onClick={() => setShowIssuesOnly(value => !value)}
                    className={cn('h-14 rounded-2xl bg-white px-6 text-xs font-bold', showIssuesOnly && 'border-primary text-primary')}
                >
                    {showIssuesOnly ? 'Showing issues' : 'Show issues only'}
                </Button>
            </div>

            {loading ? (
                <div className="p-24 text-center">
                    <Loader2 className="mx-auto mb-4 h-10 w-10 animate-spin text-primary" />
                    <p className="text-[10px] font-black uppercase tracking-widest text-slate-400">Loading catalog...</p>
                </div>
            ) : filteredProducts.length === 0 ? (
                <Card className="p-12 text-center text-sm font-medium text-slate-500">
                    {products.length === 0 ? 'No catalog products were returned.' : 'No products match this filter.'}
                </Card>
            ) : (
                <>
                    <p className="text-xs font-medium text-slate-500">
                        Image checks run as each product image loads. Scroll through the catalog to check images not yet displayed.
                    </p>
                    <div className="grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
                        {filteredProducts.map(({ product, issues }) => {
                            const imageUrl = getCatalogProductImageUrl(product);
                            const imageCheck = imageChecks[product.id];
                            return (
                                <Card key={product.id} className="overflow-hidden rounded-3xl border-slate-100 bg-white p-5 shadow-sm">
                                    <div className="relative mb-5 aspect-square overflow-hidden rounded-2xl border border-slate-100 bg-slate-50">
                                        {imageUrl && imageCheck?.status !== 'broken' ? (
                                            <Image
                                                src={normalizeImage(imageUrl)}
                                                alt={product.name || 'Product image'}
                                                fill
                                                unoptimized
                                                sizes="(max-width: 768px) 100vw, 25vw"
                                                className="object-contain p-3"
                                                onLoad={event => recordImageCheck(product.id, {
                                                    status: 'loaded',
                                                    width: event.currentTarget.naturalWidth,
                                                    height: event.currentTarget.naturalHeight
                                                })}
                                                onError={() => recordImageCheck(product.id, { status: 'broken' })}
                                            />
                                        ) : (
                                            <div className="flex h-full flex-col items-center justify-center gap-2 text-slate-400">
                                                <ImageOff className="h-8 w-8" />
                                                <span className="text-xs font-bold">{imageUrl ? 'Image failed to load' : 'No image uploaded'}</span>
                                            </div>
                                        )}
                                        {imageCheck?.status === 'loaded' && (
                                            <span className="absolute bottom-3 right-3 rounded-full bg-slate-900/80 px-3 py-1 text-[10px] font-bold text-white">
                                                {imageCheck.width} x {imageCheck.height}
                                            </span>
                                        )}
                                    </div>
                                    <h2 className="truncate text-sm font-black uppercase tracking-tight">{product.name || 'Unnamed product'}</h2>
                                    <p className="mt-1 text-xs font-medium text-slate-500">{product.category || 'No category'} · #{product.id}</p>
                                    <div className="mt-4 flex flex-wrap gap-2">
                                        {issues.length === 0 ? (
                                            <span className="rounded-full bg-emerald-50 px-3 py-1 text-[10px] font-bold text-emerald-700">No issues found</span>
                                        ) : issues.map(issue => (
                                            <span key={issue.code} className="rounded-full bg-amber-50 px-3 py-1 text-[10px] font-bold text-amber-800">{issue.label}</span>
                                        ))}
                                        {imageUrl && !imageCheck && <span className="rounded-full bg-slate-100 px-3 py-1 text-[10px] font-bold text-slate-600">Image not checked yet</span>}
                                    </div>
                                    <Link href={`${uploadPath}?id=${product.id}`} className="mt-5 block">
                                        <Button variant="outline" className="h-11 w-full rounded-xl text-[10px] font-black uppercase tracking-widest">
                                            Fix this product <ChevronRight className="ml-2 h-4 w-4" />
                                        </Button>
                                    </Link>
                                </Card>
                            );
                        })}
                    </div>
                </>
            )}
        </div>
    );
}
