export interface TagTreatRewardRules {
  minimum_order_ksh: number;
  reward_percent: number;
  reward_cap_ksh: number;
}

export function calculateTagTreatDiscount(itemSubtotal: number, campaign: TagTreatRewardRules): number;
