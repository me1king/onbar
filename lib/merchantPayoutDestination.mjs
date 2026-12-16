/**
 * @typedef {{
 *   method: 'mpesa';
 *   payeeName: string;
 *   mpesaPhone: string;
 * } | {
 *   method: 'bank';
 *   payeeName: string;
 *   bankName: string;
 *   branchName: string;
 *   accountNumber: string;
 * }} MerchantPayoutDestinationDetails
 */

/**
 * @param {unknown} input
 * @returns {{ ok: true; details: MerchantPayoutDestinationDetails } | { ok: false; error: string }}
 */
export function normalizeMerchantPayoutDestination(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, error: 'Enter valid payout destination details.' };
  }
  const value = /** @type {Record<string, unknown>} */ (input);
  const payeeName = typeof value.payeeName === 'string'
    ? value.payeeName.trim().replace(/\s+/g, ' ')
    : '';
  if (payeeName.length < 2 || payeeName.length > 160) {
    return { ok: false, error: 'Enter the account holder or registered recipient name (2–160 characters).' };
  }

  if (value.method === 'mpesa') {
    const mpesaPhone = typeof value.mpesaPhone === 'string' ? value.mpesaPhone.trim() : '';
    if (!/^\+254[17]\d{8}$/.test(mpesaPhone)) {
      return { ok: false, error: 'Enter a valid Kenyan M-Pesa wallet number.' };
    }
    return { ok: true, details: { method: 'mpesa', payeeName, mpesaPhone } };
  }

  if (value.method === 'bank') {
    const bankName = typeof value.bankName === 'string' ? value.bankName.trim().replace(/\s+/g, ' ') : '';
    const branchName = typeof value.branchName === 'string' ? value.branchName.trim().replace(/\s+/g, ' ') : '';
    const accountNumber = typeof value.accountNumber === 'string'
      ? value.accountNumber.trim().replace(/[\s-]/g, '')
      : '';
    if (bankName.length < 2 || bankName.length > 120) {
      return { ok: false, error: 'Enter the bank name (2–120 characters).' };
    }
    if (branchName.length > 120) {
      return { ok: false, error: 'The branch name must be 120 characters or fewer.' };
    }
    if (!/^[A-Za-z0-9]{5,34}$/.test(accountNumber)) {
      return { ok: false, error: 'Enter a valid bank account number (5–34 letters or digits).' };
    }
    return {
      ok: true,
      details: { method: 'bank', payeeName, bankName, branchName, accountNumber }
    };
  }

  return { ok: false, error: 'Choose M-Pesa wallet or bank transfer.' };
}
