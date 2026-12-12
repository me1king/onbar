export interface KitchenStageItem {
  id: number;
  status: string | null;
}

export type KitchenStagePlan =
  | {
    ok: true;
    itemIds: number[];
    allowedPreviousStatuses: string[];
  }
  | {
    ok: false;
    reason: string;
  };

export function planKitchenStageAdvance(
  items: KitchenStageItem[],
  nextStage: 'PREPARING' | 'PACKED'
): KitchenStagePlan;
