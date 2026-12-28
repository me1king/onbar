import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import test from 'node:test';
import { verifyResendWebhookSignature } from '../lib/resendWebhook.mjs';

const timestamp = '1798464000';
const eventId = 'msg_testWebhook123';
const rawBody = JSON.stringify({ type: 'email.delivered', data: { email_id: 'email_123' } });
const secret = `whsec_${Buffer.from('resend-webhook-test-secret').toString('base64')}`;

function signatureFor(body = rawBody, id = eventId, time = timestamp) {
  const key = Buffer.from(secret.slice('whsec_'.length), 'base64');
  return `v1,${createHmac('sha256', key).update(`${id}.${time}.${body}`).digest('base64')}`;
}

test('verifies Resend Svix signatures over the exact raw request body', () => {
  const now = Number(timestamp) * 1000;
  assert.equal(verifyResendWebhookSignature(rawBody, {
    id: eventId,
    timestamp,
    signature: signatureFor()
  }, secret, now), true);
  assert.equal(verifyResendWebhookSignature(`${rawBody} `, {
    id: eventId,
    timestamp,
    signature: signatureFor()
  }, secret, now), false);
});

test('rejects invalid, expired, or incorrectly configured webhook signatures', () => {
  const now = Number(timestamp) * 1000;
  assert.equal(verifyResendWebhookSignature(rawBody, {
    id: eventId,
    timestamp: String(Number(timestamp) - 301),
    signature: signatureFor(rawBody, eventId, String(Number(timestamp) - 301))
  }, secret, now), false);
  assert.equal(verifyResendWebhookSignature(rawBody, {
    id: eventId,
    timestamp,
    signature: 'v1,invalid'
  }, secret, now), false);
  assert.equal(verifyResendWebhookSignature(rawBody, {
    id: eventId,
    timestamp,
    signature: signatureFor()
  }, 'not-a-resend-secret', now), false);
});
