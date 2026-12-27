export function isMissingMerchantBillingSchema(error) {
  if (!error || typeof error !== 'object') return false;
  const { code, message } = error;
  return code === '42P01'
    || code === 'PGRST205'
    || (typeof message === 'string' && /merchant_pilot_(?:enrollments|invoices)/i.test(message));
}
