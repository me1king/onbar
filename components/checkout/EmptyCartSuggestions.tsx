'use client';

import { useEffect, useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { Loader2, ShoppingCart } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useCart } from '@/context/CartContext';
import { getStoredVariantPrices, getVariantPrice } from '@/lib/productPricing';
import { formatPrice, normalizeImage } from '@/lib/utils';
import type { Product } from '@/types/product';
import { isStorefrontProductVisible } from '@/lib/productVisibility';

type CatalogResponse = { products?: Product[]; error?: string };

export default function EmptyCartSuggestions() {
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [addingId, setAddingId] = useState<number | null>(null);
  const [addError, setAddError] = useState('');
  const { addToCart } = useCart();

  useEffect(() => {
    let active = true;
    async function loadPopularDrinks() {
      try {
        const response = await fetch('/api/catalog/products?sort=popular&in_stock=true&limit=200', {
          cache: 'no-store',
          signal: AbortSignal.timeout(10_000)
        });
        const result = await response.json() as CatalogResponse;
        if (!response.ok || !Array.isArray(result.products)) {
          throw new Error(result.error || 'Popular drinks could not be loaded.');
        }
        if (active) setProducts(result.products.filter(isStorefrontProductVisible).slice(0, 3));
      } catch (cause) {
        console.error('[EmptyCartSuggestions] Could not load popular drinks:', cause);
        if (active) {
          setError(cause instanceof Error && cause.name === 'TimeoutError'
            ? 'Popular drinks took too long to load.'
            : cause instanceof Error ? cause.message : 'Popular drinks could not be loaded.');
        }
      } finally {
        if (active) setLoading(false);
      }
    }
    void loadPopularDrinks();

    return () => {
      active = false;
    };
  }, []);

  const addProduct = async (product: Product) => {
    const variantPrices = getStoredVariantPrices(product.variant_prices, product.beverage_specs);
    const size = product.sizes?.find(option => getVariantPrice(product.price, variantPrices, option) > 0)
      || product.sizes?.[0]
      || 'Standard';
    const price = getVariantPrice(product.price, variantPrices, size);
    setAddingId(product.id);
    setAddError('');
    try {
      const result = await addToCart({
        id: product.id,
        name: product.name,
        price,
        base_price: price,
        image: normalizeImage(product.image_url || product.image || '/images/NoImage.avif'),
        quantity: 1,
        category: product.category,
        size,
        stock: product.stock,
        variant_stock: product.variant_stock,
        is_bite: product.is_bite,
        is_snack: product.is_snack,
        is_available_now: product.is_available_now
      });
      if (!result.ok) setAddError(result.error || 'This drink could not be added. Please try again.');
    } catch (cause) {
      console.error('[EmptyCartSuggestions] Could not add a popular drink:', cause);
      setAddError(cause instanceof Error ? cause.message : 'This drink could not be added. Please try again.');
    } finally {
      setAddingId(null);
    }
  };

  return (
    <section aria-labelledby="empty-cart-popular-title" className="mx-auto mt-16 max-w-4xl text-left">
      <div className="mb-4 text-center">
        <h2 id="empty-cart-popular-title" className="text-lg font-black uppercase tracking-tight text-slate-900">
          Popular drinks
        </h2>
        <p className="mt-1 text-xs text-slate-500">
          Top sellers from the last 90 days; featured drinks fill any gaps.
        </p>
      </div>
      {loading ? (
        <p role="status" className="flex items-center justify-center gap-2 py-5 text-sm font-semibold text-slate-500">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Loading popular drinks…
        </p>
      ) : error ? (
        <p role="status" className="text-center text-sm text-slate-500">{error} You can still browse the full menu.</p>
      ) : products.length > 0 ? (
        <div className="grid gap-3 sm:grid-cols-3">
          {products.map(product => {
            const variantPrices = getStoredVariantPrices(product.variant_prices, product.beverage_specs);
            const size = product.sizes?.find(option => getVariantPrice(product.price, variantPrices, option) > 0)
              || product.sizes?.[0]
              || 'Standard';
            const price = getVariantPrice(product.price, variantPrices, size);
            const image = normalizeImage(product.image_url || product.image || '/images/NoImage.avif');

            return (
              <article key={product.id} className="flex min-w-0 flex-col rounded-2xl border border-slate-200 bg-white p-3 text-left shadow-sm">
                <Link href={`/shop/${product.id}`} className="flex min-w-0 items-center gap-3 rounded-xl focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
                  <div className="relative h-16 w-16 shrink-0 overflow-hidden rounded-xl bg-slate-50">
                    <Image src={image} alt="" fill sizes="64px" className="object-contain p-1" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="line-clamp-2 text-sm font-bold text-slate-900">{product.name}</h3>
                    {product.sizes?.[0] && <p className="mt-1 text-[10px] text-slate-500">{size}</p>}
                    <p className="mt-1 text-sm font-black text-primary">{formatPrice(price)}</p>
                  </div>
                </Link>
                <Button
                  type="button"
                  disabled={addingId !== null}
                  onClick={() => void addProduct(product)}
                  className="mt-3 min-h-10 w-full rounded-xl text-[10px] font-black uppercase tracking-wide"
                >
                  {addingId === product.id
                    ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
                    : <ShoppingCart className="mr-2 h-4 w-4" aria-hidden="true" />}
                  Add to cart
                </Button>
              </article>
            );
          })}
        </div>
      ) : (
        <p role="status" className="text-center text-sm text-slate-500">No popular drinks are available right now.</p>
      )}
      {addError && <p role="alert" className="mt-3 text-center text-sm font-semibold text-rose-700">{addError}</p>}
    </section>
  );
}
