/**
 * @typedef {'pending' | 'failed' | 'success' | 'review'} ReconciliationState
 */

/**
 * @param {unknown} status
 * @returns {ReconciliationState}
 */
export function classifyPayHeroPaymentStatus(status) {
  if (typeof status !== 'string') return 'review';
  const normalized = status.toUpperCase();
  if (normalized === 'QUEUED' || normalized === 'PENDING') return 'pending';
  if (normalized === 'FAILED') return 'failed';
  if (normalized === 'SUCCESS') return 'success';
  return 'review';
}

/**
 * @param {{
 *   success: unknown;
 *   status: unknown;
 *   reference: unknown;
 *   checkoutRequestId: unknown;
 * }} input
 */
export function isAcceptedPayHeroPrompt(input) {
  return input.success === true
    && ['pending', 'success'].includes(classifyPayHeroPaymentStatus(input.status))
    && typeof input.reference === 'string'
    && Boolean(input.reference.trim())
    && typeof input.checkoutRequestId === 'string'
    && Boolean(input.checkoutRequestId.trim());
}

/**
 * @param {{
 *   success: unknown;
 *   status: unknown;
 *   reference: unknown;
 *   expectedReference: string;
 *   checkoutRequestId: unknown;
 *   expectedCheckoutRequestId: string;
 *   externalReference: unknown;
 *   expectedExternalReference: string;
 *   amount: unknown;
 *   expectedAmountKsh: number;
 *   currency: unknown;
 * }} input
 */
export function isVerifiedPayHeroPayment(input) {
  const amountKsh = typeof input.amount === 'number' ? input.amount : Number(input.amount);
  return input.success === true
    && classifyPayHeroPaymentStatus(input.status) === 'success'
    && input.reference === input.expectedReference
    && input.checkoutRequestId === input.expectedCheckoutRequestId
    && input.externalReference === input.expectedExternalReference
    && Number.isSafeInteger(input.expectedAmountKsh)
    && input.expectedAmountKsh > 0
    && Number.isSafeInteger(amountKsh)
    && amountKsh === input.expectedAmountKsh
    && typeof input.currency === 'string'
    && input.currency.toUpperCase() === 'KES';
}

/**
 * @param {{
 *   callbackStatus: unknown;
 *   resultCode: unknown;
 *   paymentStatus: unknown;
 *   callbackAmountKsh: unknown;
 *   expectedAmountKsh: number;
 *   transaction: Parameters<typeof isVerifiedPayHeroPayment>[0];
 * }} input
 */
export function isVerifiedMerchantSubscriptionPayment(input) {
  const callbackAmountKsh = typeof input.callbackAmountKsh === 'number'
    ? input.callbackAmountKsh
    : Number(input.callbackAmountKsh);
  const transactionAmount = input.transaction.amount == null
    ? null
    : Number(input.transaction.amount);
  const transactionCheckoutRequestId = input.transaction.checkoutRequestId;
  const transactionExternalReference = input.transaction.externalReference;
  const transactionCurrency = input.transaction.currency;
  return input.callbackStatus === true
    && input.resultCode === 0
    && typeof input.paymentStatus === 'string'
    && input.paymentStatus.toLowerCase() === 'success'
    && Number.isSafeInteger(input.expectedAmountKsh)
    && input.expectedAmountKsh > 0
    && Number.isSafeInteger(callbackAmountKsh)
    && callbackAmountKsh === input.expectedAmountKsh
    && input.transaction.success === true
    && classifyPayHeroPaymentStatus(input.transaction.status) === 'success'
    && input.transaction.reference === input.transaction.expectedReference
    && (transactionCheckoutRequestId == null
      || transactionCheckoutRequestId === input.transaction.expectedCheckoutRequestId)
    && (transactionExternalReference == null
      || transactionExternalReference === input.transaction.expectedExternalReference)
    && (transactionAmount === null || transactionAmount === callbackAmountKsh)
    && (transactionCurrency == null || (
      typeof transactionCurrency === 'string'
      && transactionCurrency.toUpperCase() === 'KES'
    ));
}

/**
 * @param {string | number} resultCode
 */
export function isTerminalDarajaResult(resultCode) {
  return String(resultCode) !== '0';
}
