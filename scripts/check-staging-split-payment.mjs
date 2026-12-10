const baseUrl = process.env.STAGING_BASE_URL?.trim();
const token = process.env.STAGING_SPLIT_PAYMENT_TOKEN?.trim();

if (!baseUrl || !token) {
  throw new Error('Set STAGING_BASE_URL and STAGING_SPLIT_PAYMENT_TOKEN to run the read-only staging check.');
}
if (!/^[a-f0-9]{64}$/.test(token)) {
  throw new Error('STAGING_SPLIT_PAYMENT_TOKEN must be the 64-character token from a staging split-payment link.');
}

const stagingUrl = new URL(baseUrl);
if (stagingUrl.protocol !== 'https:') {
  throw new Error('STAGING_BASE_URL must use HTTPS so the split-payment token is protected in transit.');
}

const response = await fetch(new URL(`/api/split-pay/${token}`, stagingUrl), {
  cache: 'no-store',
  signal: AbortSignal.timeout(15000)
});
let summary;
try {
  summary = await response.json();
} catch {
  throw new Error(`Staging split-payment API returned invalid JSON (${response.status}).`);
}
if (!response.ok) {
  const message = summary && typeof summary === 'object' && typeof summary.error === 'string'
    ? summary.error
    : 'request failed';
  throw new Error(`Staging split-payment API returned ${response.status}: ${message}`);
}
if (!summary || typeof summary !== 'object' || Array.isArray(summary)) {
  throw new Error('Staging split-payment API returned an invalid summary.');
}

const amounts = [summary.totalKsh, summary.paidKsh, summary.reservedKsh, summary.remainingKsh];
if (!amounts.every(Number.isSafeInteger)
  || summary.totalKsh <= 0
  || summary.paidKsh < 0
  || summary.reservedKsh < 0
  || summary.remainingKsh < 0
  || summary.paidKsh + summary.reservedKsh + summary.remainingKsh !== summary.totalKsh) {
  throw new Error('Staging split-payment summary has invalid or inconsistent balances.');
}
if (!['Daraja', 'PayHero'].includes(summary.provider)) {
  throw new Error('Staging split-payment order does not use Daraja or PayHero.');
}
if (!['active', 'paid', 'expired', 'refund_required'].includes(summary.sessionStatus)
  || !Array.isArray(summary.contributors)) {
  throw new Error('Staging split-payment summary is missing a valid session state or contributor list.');
}

console.log(
  `Staging split-payment API is ready: ${summary.provider}, ${summary.sessionStatus}, `
  + `total KES ${summary.totalKsh}, verified KES ${summary.paidKsh}, `
  + `pending KES ${summary.reservedKsh}, remaining KES ${summary.remainingKsh}.`
);
console.log('This check is read-only. It does not send an M-Pesa prompt or verify provider callbacks.');
