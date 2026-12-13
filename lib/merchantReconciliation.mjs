const roundMoney = (value) => Math.round((value + Number.EPSILON) * 100) / 100;

export function summarizeMerchantOrderReconciliation({
  events = [],
  orders = [],
  items = [],
  refunds = [],
  fees = [],
  refundsAvailable = true,
  feesAvailable = true
}) {
  const orderById = new Map(orders.map(order => [String(order.id), order]));
  const itemTotals = new Map();
  for (const item of items) {
    const orderId = String(item.order_id);
    const total = itemTotals.get(orderId) || { value: 0, quantity: 0, itemCount: 0 };
    const quantity = Math.max(0, Number(item.merchant_quantity) || 0);
    const unitPrice = Math.max(0, Number(item.unit_price) || 0);
    total.value += quantity * unitPrice;
    total.quantity += quantity;
    total.itemCount += quantity > 0 ? 1 : 0;
    itemTotals.set(orderId, total);
  }

  const refundsByOrder = new Map();
  for (const refund of refunds) {
    const orderId = String(refund.order_id);
    const total = refundsByOrder.get(orderId) || 0;
    refundsByOrder.set(orderId, total + Math.max(0, Number(refund.amount) || 0));
  }
  const feesByOrder = new Map();
  for (const fee of fees) {
    const orderId = String(fee.order_id);
    const total = feesByOrder.get(orderId) || 0;
    feesByOrder.set(orderId, total + Math.max(0, Number(fee.amount) || 0));
  }

  const latestEventByOrder = new Map();
  for (const event of events) {
    const id = String(event.order_id);
    const current = latestEventByOrder.get(id);
    if (!current || String(event.occurred_at) > String(current.occurred_at)) {
      latestEventByOrder.set(id, event);
    }
  }

  return [...latestEventByOrder.entries()]
    .map(([id, event]) => {
      const order = orderById.get(id);
      if (!order) return null;
      const attributed = itemTotals.get(id) || { value: 0, quantity: 0, itemCount: 0 };
      const paymentVerified = Boolean(order.payment_verified_at);
      const status = String(order.status || '').trim().toLowerCase();
      const paymentMethod = String(order.payment_method || '').trim().toLowerCase();
      const paymentState = paymentVerified
        ? 'verified'
        : paymentMethod === 'cod'
          ? 'collection_unverified'
          : ['paid', 'delivered', 'completed'].includes(status)
            ? 'verification_missing'
            : 'unconfirmed';
      const recordedRefund = refundsByOrder.get(id);
      const recordedFee = feesByOrder.get(id);
      return {
        orderId: Number(order.id),
        deliveredAt: event.occurred_at,
        orderStatus: order.status || 'Unknown',
        paymentMethod: order.payment_method || 'Unknown',
        orderTotalKsh: Number.isFinite(Number(order.total_price)) ? roundMoney(Number(order.total_price)) : null,
        paymentState,
        paymentVerifiedAt: order.payment_verified_at || null,
        merchantItemValueKsh: roundMoney(attributed.value),
        merchantQuantity: attributed.quantity,
        traceState: attributed.itemCount > 0 ? 'recorded' : 'missing',
        refundState: !refundsAvailable
          ? 'unavailable'
          : recordedRefund === undefined ? 'not_recorded' : 'recorded',
        refundAmountKsh: recordedRefund === undefined ? null : roundMoney(recordedRefund),
        feeState: !feesAvailable
          ? 'unavailable'
          : recordedFee === undefined ? 'not_recorded' : 'recorded',
        feeAmountKsh: recordedFee === undefined ? null : roundMoney(recordedFee),
        payoutState: 'not_recorded'
      };
    })
    .filter(Boolean)
    .sort((left, right) => String(right.deliveredAt).localeCompare(String(left.deliveredAt)));
}
