export function validateMerchantProgramInput(input) {
  if (!input || typeof input.enabled !== 'boolean') {
    return { ok: false, error: 'Choose whether the merchant rewards program is enabled.' };
  }
  if (['birthdayEnabled', 'milestoneEnabled', 'referralEnabled'].some(
    key => input[key] !== undefined && typeof input[key] !== 'boolean'
  )) {
    return { ok: false, error: 'Choose valid settings for each automated bonus.' };
  }
  const pointsPer100Ksh = Number(input.pointsPer100Ksh);
  if (!Number.isSafeInteger(pointsPer100Ksh) || pointsPer100Ksh < 1 || pointsPer100Ksh > 10000) {
    return { ok: false, error: 'Points per KSh 100 must be a whole number between 1 and 10,000.' };
  }
  const birthdayEnabled = input.birthdayEnabled === true;
  const milestoneEnabled = input.milestoneEnabled === true;
  const referralEnabled = input.referralEnabled === true;
  const milestoneOrderCount = Number(input.milestoneOrderCount ?? 0);
  const birthdayPoints = Number(input.birthdayPoints ?? 0);
  const milestonePoints = Number(input.milestonePoints ?? 0);
  const referralPoints = Number(input.referralPoints ?? 0);
  const maxRewardCostPctOfMargin = Number(input.maxRewardCostPctOfMargin ?? 0);
  const pointValueKsh = input.pointValueKsh === null || input.pointValueKsh === undefined || input.pointValueKsh === ''
    ? null
    : Number(input.pointValueKsh);
  const orderApplicationId = input.orderApplicationId === null || input.orderApplicationId === undefined || input.orderApplicationId === ''
    ? null
    : input.orderApplicationId;
  const hasBonus = birthdayEnabled || milestoneEnabled || referralEnabled;

  if (!Number.isSafeInteger(birthdayPoints) || birthdayPoints < 0 || birthdayPoints > 1000000
    || !Number.isSafeInteger(milestonePoints) || milestonePoints < 0 || milestonePoints > 1000000
    || !Number.isSafeInteger(referralPoints) || referralPoints < 0 || referralPoints > 1000000) {
    return { ok: false, error: 'Bonus points must be whole numbers between 0 and 1,000,000.' };
  }
  if (!Number.isSafeInteger(milestoneOrderCount) || milestoneOrderCount < 0 || milestoneOrderCount > 1000000) {
    return { ok: false, error: 'The milestone order count must be between 1 and 1,000,000 when enabled.' };
  }
  if (!Number.isFinite(maxRewardCostPctOfMargin) || maxRewardCostPctOfMargin < 0 || maxRewardCostPctOfMargin > 100) {
    return { ok: false, error: 'The reward cost limit must be between 0 and 100 percent of verified gross product margin.' };
  }
  if (hasBonus && (
    !Number.isFinite(pointValueKsh) || pointValueKsh <= 0 || pointValueKsh > 1000
    || maxRewardCostPctOfMargin <= 0
    || typeof orderApplicationId !== 'string'
    || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(orderApplicationId)
  )) {
    return { ok: false, error: 'Configure an approved order source, KSh value per point, and positive margin limit before enabling bonus rewards.' };
  }
  if ((birthdayEnabled && birthdayPoints < 1)
    || (milestoneEnabled && (milestonePoints < 1 || milestoneOrderCount < 1))
    || (referralEnabled && referralPoints < 1)) {
    return { ok: false, error: 'Each enabled bonus needs a positive points amount and milestones need a positive order count.' };
  }
  return {
    ok: true,
    value: {
      enabled: input.enabled,
      pointsPer100Ksh,
      birthdayEnabled,
      birthdayPoints,
      milestoneEnabled,
      milestoneOrderCount,
      milestonePoints,
      referralEnabled,
      referralPoints,
      maxRewardCostPctOfMargin,
      pointValueKsh,
      orderApplicationId
    }
  };
}

export function validateMerchantRewardInput(input) {
  if (!input || typeof input.name !== 'string' || input.name.trim().length < 2 || input.name.trim().length > 100) {
    return { ok: false, error: 'Reward name must contain 2 to 100 characters.' };
  }
  const description = typeof input.description === 'string' ? input.description.trim() : '';
  if (description.length > 500) return { ok: false, error: 'Reward description must be 500 characters or fewer.' };
  const pointsCost = Number(input.pointsCost);
  if (!Number.isSafeInteger(pointsCost) || pointsCost < 1 || pointsCost > 1000000) {
    return { ok: false, error: 'Reward cost must be a whole number between 1 and 1,000,000 points.' };
  }
  const costKsh = Number(input.costKsh);
  if (!Number.isFinite(costKsh) || costKsh <= 0 || costKsh > 1000000) {
    return { ok: false, error: 'Enter the reward’s actual merchant cost in KSh, greater than zero and at most KSh 1,000,000.' };
  }
  return {
    ok: true,
    value: { name: input.name.trim(), description, pointsCost, costKsh }
  };
}

export function validateManualAwardInput(input) {
  if (!input || typeof input.customerUserId !== 'string'
    || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(input.customerUserId)) {
    return { ok: false, error: 'Enter the customer profile ID.' };
  }
  const sourceReference = typeof input.sourceReference === 'string' ? input.sourceReference.trim().toUpperCase() : '';
  if (sourceReference.length < 3 || sourceReference.length > 100) {
    return { ok: false, error: 'Enter an order or receipt reference between 3 and 100 characters.' };
  }
  const purchaseAmountKsh = Number(input.purchaseAmountKsh);
  if (!Number.isFinite(purchaseAmountKsh) || purchaseAmountKsh <= 0 || purchaseAmountKsh > 10000000) {
    return { ok: false, error: 'Enter an eligible purchase amount greater than zero and at most KSh 10,000,000.' };
  }
  const note = typeof input.note === 'string' ? input.note.trim() : '';
  if (note.length < 3 || note.length > 240) return { ok: false, error: 'Enter an audit note between 3 and 240 characters.' };
  return {
    ok: true,
    value: { customerUserId: input.customerUserId, sourceReference, purchaseAmountKsh, note }
  };
}

export function calculateMerchantPoints(purchaseAmountKsh, pointsPer100Ksh) {
  if (!Number.isFinite(purchaseAmountKsh) || purchaseAmountKsh <= 0
    || !Number.isSafeInteger(pointsPer100Ksh) || pointsPer100Ksh < 1) return 0;
  return Math.floor((purchaseAmountKsh * pointsPer100Ksh) / 100);
}

export function calculateMarginLimitedPoints(maxPoints, pointValueKsh, availableMarginBudgetKsh) {
  if (!Number.isSafeInteger(maxPoints) || maxPoints < 1
    || !Number.isFinite(pointValueKsh) || pointValueKsh <= 0
    || !Number.isFinite(availableMarginBudgetKsh) || availableMarginBudgetKsh <= 0) return 0;
  return Math.min(maxPoints, Math.floor((availableMarginBudgetKsh + Number.EPSILON) / pointValueKsh));
}

export function validateMerchantRewardPreferences(input) {
  if (!input || !['birthday', 'milestone', 'referral'].every(key => typeof input[key] === 'boolean')) {
    return { ok: false, error: 'Choose your opt-in settings for each merchant reward type.' };
  }
  return {
    ok: true,
    value: {
      birthday: input.birthday === true,
      milestone: input.milestone === true,
      referral: input.referral === true
    }
  };
}

export function validateMerchantReferralCode(input) {
  const code = typeof input === 'string' ? input.trim().toUpperCase() : '';
  if (!/^[A-Z0-9]{12}$/.test(code)) return { ok: false, error: 'Enter a valid merchant referral code.' };
  return { ok: true, value: code };
}

export function validateMerchantOrderId(input) {
  const orderId = Number(input);
  if (!Number.isSafeInteger(orderId) || orderId < 1) return { ok: false, error: 'Enter a valid completed order ID.' };
  return { ok: true, value: orderId };
}
