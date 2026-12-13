export type ReorderLineAvailabilityInput = {
  product_id: number | null;
  quantity: number | null;
  size: string | null;
  product_name_snapshot: string | null;
};

export type ReorderCatalogProduct = {
  id: number;
  name: string;
  status: string | null;
  hide_product: boolean | null;
  is_available_now: boolean | null;
  is_bite: boolean | null;
  is_snack: boolean | null;
  stock: number | null;
  variant_stock: Record<string, number> | null;
};

export function getUnavailableReorderItems(
  orderLines: ReorderLineAvailabilityInput[],
  products: ReorderCatalogProduct[]
): string[];
