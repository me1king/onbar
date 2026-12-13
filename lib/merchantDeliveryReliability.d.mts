export type MerchantReliabilityEvent = {
  order_id: number | string;
  event_type: string;
  occurred_at: string;
};

export type MerchantReliabilityOrder = {
  id: number | string;
  status: string | null;
  delivery_eta_minutes: number | null;
  delivery_eta_updated_at: string | null;
  delivered_at: string | null;
};

export function summarizeMerchantDeliveryReliability(input: {
  events?: MerchantReliabilityEvent[];
  orders?: MerchantReliabilityOrder[];
  now?: Date;
}): {
  windowDays: number;
  ordersReviewed: number;
  trackedEtaCount: number;
  missingEtaCount: number;
  lateDeliveries: number;
  completedWithEta: number;
  onTimePercent: number | null;
  handoffsRecorded: number;
  averageHandoffWaitMinutes: number | null;
  delayedHandoffs: number;
  attentionOrders: Array<{
    orderId: number;
    status: string;
    etaState: 'late' | 'on_time' | 'unknown';
    etaDueAt: string | null;
    deliveredAt: string | null;
    handoffWaitMinutes: number | null;
    handoffState: 'handed_off' | 'waiting' | 'not_recorded';
    needsAttention: boolean;
  }>;
};
