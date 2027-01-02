const HANDOFF_EVENTS = new Set(['handed_to_rider', 'collected']);
const ACTIVE_DELIVERY_STATUSES = new Set(['picked up', 'out for delivery', 'in transit']);

export function summarizeMerchantDeliveryReliability({ events = [], orders = [], now = new Date() }) {
  const eventsByOrder = new Map();
  for (const event of events) {
    const id = String(event.order_id);
    const orderEvents = eventsByOrder.get(id) || [];
    orderEvents.push(event);
    eventsByOrder.set(id, orderEvents);
  }

  const orderRows = [];
  for (const order of orders) {
    const id = String(order.id);
    const orderEvents = (eventsByOrder.get(id) || []).sort((left, right) =>
      String(left.occurred_at).localeCompare(String(right.occurred_at))
    );
    const readyEvent = orderEvents.find(event => event.event_type === 'ready');
    const handoffEvent = orderEvents.find(event => HANDOFF_EVENTS.has(event.event_type));
    const readyAt = readyEvent ? Date.parse(readyEvent.occurred_at) : NaN;
    const handedOffAt = handoffEvent ? Date.parse(handoffEvent.occurred_at) : NaN;
    const handoffWaitMinutes = Number.isFinite(readyAt) && Number.isFinite(handedOffAt)
      ? Math.max(0, Math.round((handedOffAt - readyAt) / 60_000))
      : Number.isFinite(readyAt) && !handoffEvent
        ? Math.max(0, Math.round((now.getTime() - readyAt) / 60_000))
        : null;
    const status = String(order.status || '').trim().toLowerCase();
    const etaUpdatedAt = Date.parse(order.delivery_eta_updated_at || '');
    const etaMinutes = order.delivery_eta_minutes == null || order.delivery_eta_minutes === ''
      ? NaN
      : Number(order.delivery_eta_minutes);
    const dueAt = Number.isFinite(etaUpdatedAt) && Number.isFinite(etaMinutes) && etaMinutes >= 0
      ? etaUpdatedAt + etaMinutes * 60_000
      : NaN;
    const deliveredAt = Date.parse(order.delivered_at || '');
    const isActiveDelivery = ACTIVE_DELIVERY_STATUSES.has(status);
    const canAssessEta = Number.isFinite(dueAt) && (Number.isFinite(deliveredAt) || isActiveDelivery);
    const late = canAssessEta && (
      Number.isFinite(deliveredAt) ? deliveredAt > dueAt : now.getTime() > dueAt
    );
    const isInProgressHandoff = Number.isFinite(readyAt) && !handoffEvent && !['delivered', 'cancelled'].includes(status);
    const handoffDelay = handoffWaitMinutes !== null && handoffWaitMinutes > 15;

    orderRows.push({
      orderId: Number(order.id),
      status: order.status || 'Unknown',
      etaState: canAssessEta ? (late ? 'late' : 'on_time') : 'unknown',
      etaDueAt: Number.isFinite(dueAt) ? new Date(dueAt).toISOString() : null,
      deliveredAt: Number.isFinite(deliveredAt) ? new Date(deliveredAt).toISOString() : null,
      handoffWaitMinutes,
      handoffState: handoffEvent ? 'handed_off' : isInProgressHandoff ? 'waiting' : 'not_recorded',
      needsAttention: late || (handoffDelay && isInProgressHandoff)
    });
  }

  const lateDeliveries = orderRows.filter(order => order.etaState === 'late');
  const trackedEtaCount = orderRows.filter(order => order.etaState !== 'unknown').length;
  const completedWithEta = orderRows.filter(order => order.etaState !== 'unknown' && order.deliveredAt).length;
  const handoffWaits = orderRows.filter(order => order.handoffWaitMinutes !== null);
  const delayedHandoffs = handoffWaits.filter(order => order.handoffWaitMinutes > 15);
  const attentionOrders = orderRows
    .filter(order => order.needsAttention)
    .sort((left, right) => (right.handoffWaitMinutes || 0) - (left.handoffWaitMinutes || 0))
    .slice(0, 20);

  return {
    windowDays: 30,
    ordersReviewed: orderRows.length,
    trackedEtaCount,
    missingEtaCount: orderRows.length - trackedEtaCount,
    lateDeliveries: lateDeliveries.length,
    completedWithEta,
    onTimePercent: completedWithEta
      ? Math.round(((completedWithEta - lateDeliveries.filter(order => order.deliveredAt).length) / completedWithEta) * 100)
      : null,
    handoffsRecorded: handoffWaits.length,
    averageHandoffWaitMinutes: handoffWaits.length
      ? Math.round(handoffWaits.reduce((sum, order) => sum + order.handoffWaitMinutes, 0) / handoffWaits.length)
      : null,
    delayedHandoffs: delayedHandoffs.length,
    attentionOrders
  };
}
