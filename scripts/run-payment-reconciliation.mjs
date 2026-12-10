const baseUrl = process.env.PRODUCTION_BASE_URL?.trim();
const secret = process.env.PAYMENT_RECONCILIATION_SECRET?.trim();

if (!baseUrl || !secret) {
  throw new Error('Set PRODUCTION_BASE_URL and PAYMENT_RECONCILIATION_SECRET in the GitHub production environment.');
}
if (secret.length < 32) {
  throw new Error('PAYMENT_RECONCILIATION_SECRET must be at least 32 characters.');
}

let target;
try {
  target = new URL('/api/cron/payment-reconciliation', baseUrl);
} catch {
  throw new Error('PRODUCTION_BASE_URL must be a valid HTTPS URL.');
}
if (target.protocol !== 'https:' || target.username || target.password) {
  throw new Error('PRODUCTION_BASE_URL must be a credential-free HTTPS URL.');
}

const response = await fetch(target, {
  headers: { Authorization: `Bearer ${secret}` },
  cache: 'no-store',
  signal: AbortSignal.timeout(8 * 60 * 1000)
});
const body = await response.text();
if (!response.ok) {
  throw new Error(`Payment reconciliation failed with HTTP ${response.status}: ${body.slice(0, 1000)}`);
}

let result;
try {
  result = JSON.parse(body);
} catch {
  throw new Error('Payment reconciliation returned an invalid response.');
}
if (result.ok !== true) {
  throw new Error('Payment reconciliation did not complete successfully.');
}
console.log(JSON.stringify(result, null, 2));
