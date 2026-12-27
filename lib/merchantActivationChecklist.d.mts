export type MerchantActivationProduct = {
  id: string;
  name: string;
  status: string;
  review_note: string | null;
};

export type MerchantActivationOrder = {
  id: string;
  reference: string | null;
  status: string | null;
  payment_status: string | null;
};

export type MerchantActivationStep = {
  id: 'approval' | 'product' | 'stock' | 'order' | 'payout';
  title: string;
  state: 'complete' | 'in_progress' | 'pending' | 'unavailable';
  detail: string;
  actionLabel: string | null;
  actionHref: string | null;
};

export function buildMerchantActivationChecklist(input: {
  products: MerchantActivationProduct[] | null;
  productError?: string | null;
  sellableProductNames?: string[];
  availabilityError?: string | null;
  order: MerchantActivationOrder | null;
  orderError?: string | null;
  shopUrl?: string | null;
}): MerchantActivationStep[];
