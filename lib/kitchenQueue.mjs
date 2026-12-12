const transitions = {
  PREPARING: { target: 'preparing', allowedPrevious: ['pending', 'paid', 'created'] },
  PACKED: { target: 'packed', allowedPrevious: ['preparing'] }
};

function statusVariants(statuses) {
  return statuses.flatMap(status => [
    status,
    status[0].toUpperCase() + status.slice(1),
    status.toUpperCase()
  ]);
}

export function planKitchenStageAdvance(items, nextStage) {
  const transition = transitions[nextStage];
  if (!transition) return { ok: false, reason: 'Unsupported kitchen stage.' };

  const itemsToAdvance = [];
  for (const item of items) {
    const currentStatus = String(item.status || '').toLowerCase();
    if (currentStatus === transition.target) continue;
    if (!transition.allowedPrevious.includes(currentStatus)) {
      return { ok: false, reason: 'Food items have already moved to another kitchen stage.' };
    }
    itemsToAdvance.push(item);
  }

  if (itemsToAdvance.length === 0) {
    return { ok: false, reason: 'Food items are already at this kitchen stage.' };
  }

  return {
    ok: true,
    itemIds: itemsToAdvance.map(item => item.id),
    allowedPreviousStatuses: statusVariants(transition.allowedPrevious)
  };
}
