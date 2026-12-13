export type MerchantReconciliationEvent = {
  order_id: number | string;
  occurred_at: string;
};

export type MerchantReconciliationOrder = {
  id: number | string;
  status: string | null;
  payment_method: string | null;
  payment_verified_at: string | null;
  total_price: number | string | null;
};

export type MerchantReconciliationItem = {
  order_id: number | string;
  merchant_quantity: number | string;
  unit_price: number | string;
};

export type MerchantReconciliationRefund = {
  order_id: number | string;
  amount: number | string;
};

export type MerchantReconciliationFee = {
  order_id: number | string;
  amount: number | string;
};

export function summarizeMerchantOrderReconciliation(input: {
  events?: MerchantReconciliationEvent[];
  orders?: MerchantReconciliationOrder[];
  items?: MerchantReconciliationItem[];
  refunds?: MerchantReconciliationRefund[];
  fees?: MerchantReconciliationFee[];
  refundsAvailable?: boolean;
  feesAvailable?: boolean;
}): Array<{
  orderId: number;
  deliveredAt: string;
  orderStatus: string;
  paymentMethod: string;
  orderTotalKsh: number | null;
  paymentState: 'verified' | 'verification_missing' | 'collection_unverified' | 'unconfirmed';
  paymentVerifiedAt: string | null;
  merchantItemValueKsh: number;
  merchantQuantity: number;
  traceState: 'recorded' | 'missing';
  refundState: 'unavailable' | 'not_recorded' | 'recorded';
  refundAmountKsh: number | null;
  feeState: 'unavailable' | 'not_recorded' | 'recorded';
  feeAmountKsh: number | null;
  payoutState: 'not_recorded';
}>;
