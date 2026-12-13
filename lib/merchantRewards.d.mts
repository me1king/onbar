export interface MerchantRewardProgramInput {
  enabled: boolean;
  pointsPer100Ksh: number | string;
  birthdayEnabled?: boolean;
  birthdayPoints?: number | string;
  milestoneEnabled?: boolean;
  milestoneOrderCount?: number | string;
  milestonePoints?: number | string;
  referralEnabled?: boolean;
  referralPoints?: number | string;
  maxRewardCostPctOfMargin?: number | string;
  pointValueKsh?: number | string | null;
  orderApplicationId?: string | null;
}

export interface MerchantRewardDefinitionInput {
  name: string;
  description?: string;
  pointsCost: number | string;
  costKsh: number | string;
}

export interface MerchantRewardPreferencesInput {
  birthday: boolean;
  milestone: boolean;
  referral: boolean;
}

export interface MerchantManualAwardInput {
  customerUserId: string;
  sourceReference: string;
  purchaseAmountKsh: number | string;
  note: string;
}

export function validateMerchantProgramInput(input: MerchantRewardProgramInput | null | undefined):
  | { ok: true; value: {
    enabled: boolean;
    pointsPer100Ksh: number;
    birthdayEnabled: boolean;
    birthdayPoints: number;
    milestoneEnabled: boolean;
    milestoneOrderCount: number;
    milestonePoints: number;
    referralEnabled: boolean;
    referralPoints: number;
    maxRewardCostPctOfMargin: number;
    pointValueKsh: number | null;
    orderApplicationId: string | null;
  } }
  | { ok: false; error: string };
export function validateMerchantRewardInput(input: MerchantRewardDefinitionInput | null | undefined):
  | { ok: true; value: { name: string; description: string; pointsCost: number; costKsh: number } }
  | { ok: false; error: string };
export function validateManualAwardInput(input: MerchantManualAwardInput | null | undefined):
  | { ok: true; value: { customerUserId: string; sourceReference: string; purchaseAmountKsh: number; note: string } }
  | { ok: false; error: string };
export function calculateMerchantPoints(purchaseAmountKsh: number, pointsPer100Ksh: number): number;
export function calculateMarginLimitedPoints(maxPoints: number, pointValueKsh: number, availableMarginBudgetKsh: number): number;
export function validateMerchantRewardPreferences(input: MerchantRewardPreferencesInput | null | undefined):
  | { ok: true; value: MerchantRewardPreferencesInput }
  | { ok: false; error: string };
export function validateMerchantReferralCode(input: unknown):
  | { ok: true; value: string }
  | { ok: false; error: string };
export function validateMerchantOrderId(input: unknown):
  | { ok: true; value: number }
  | { ok: false; error: string };
