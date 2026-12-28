const baseUrl = process.env.PRODUCTION_BASE_URL?.trim();
const secret = process.env.EMAIL_CAMPAIGN_SCHEDULER_SECRET?.trim();

if (!baseUrl || !secret) {
  throw new Error('Set PRODUCTION_BASE_URL and EMAIL_CAMPAIGN_SCHEDULER_SECRET in the GitHub production environment.');
}
if (secret.length < 32) {
  throw new Error('EMAIL_CAMPAIGN_SCHEDULER_SECRET must be at least 32 characters.');
}

let target;
try {
  target = new URL('/api/cron/email-campaigns', baseUrl);
} catch {
  throw new Error('PRODUCTION_BASE_URL must be a valid HTTPS URL.');
}
if (target.protocol !== 'https:' || target.username || target.password) {
  throw new Error('PRODUCTION_BASE_URL must be a credential-free HTTPS URL.');
}

const response = await fetch(target, {
  method: 'POST',
  headers: { Authorization: `Bearer ${secret}` },
  cache: 'no-store',
  signal: AbortSignal.timeout(14 * 60 * 1000)
});
const body = await response.text();
if (!response.ok) {
  throw new Error(`Email campaign scheduler failed with HTTP ${response.status}: ${body.slice(0, 1000)}`);
}

let result;
try {
  result = JSON.parse(body);
} catch {
  throw new Error('Email campaign scheduler returned an invalid response.');
}
if (result.ok !== true) {
  throw new Error('One or more scheduled campaigns need a retry. See the workflow output and Email Studio campaign status.');
}
console.log(JSON.stringify(result, null, 2));
