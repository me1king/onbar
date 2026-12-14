import { MarketProductPage } from '../../market-pages';

export default async function MarketProductRoute({
  params,
  searchParams
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ store?: string | string[] }>;
}) {
  const { slug } = await params;
  const { store } = await searchParams;
  return <MarketProductPage slug={slug} storeSlug={Array.isArray(store) ? store[0] : store} />;
}
