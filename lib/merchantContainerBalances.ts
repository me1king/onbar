export type MerchantContainerMovement = {
  container_type: string;
  movement_type: 'issued' | 'returned' | 'damaged' | 'written_off';
  quantity: number;
};

export function calculateOutstandingContainers(movements: MerchantContainerMovement[]) {
  const balances = new Map<string, number>();
  for (const movement of movements) {
    const delta = movement.movement_type === 'issued' ? movement.quantity
      : movement.movement_type === 'returned' ? -movement.quantity
        : 0;
    balances.set(movement.container_type, (balances.get(movement.container_type) || 0) + delta);
  }
  return [...balances.entries()];
}
