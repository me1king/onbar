import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import test from 'node:test';
import {
    getWhatsAppInboundMessages,
    hasMatchingWebhookToken,
    hasValidWhatsAppSignature
} from '../lib/whatsappWebhook.mjs';

const secret = 'test-app-secret';
const rawBody = '{"entry":[]}';

function sign(body, appSecret = secret) {
    return `sha256=${createHmac('sha256', appSecret).update(body).digest('hex')}`;
}

test('verifies the exact raw Meta webhook body signature', () => {
    assert.equal(hasValidWhatsAppSignature(rawBody, sign(rawBody), secret), true);
    assert.equal(hasValidWhatsAppSignature(`${rawBody} `, sign(rawBody), secret), false);
    assert.equal(hasValidWhatsAppSignature(rawBody, sign(rawBody), 'wrong-secret'), false);
    assert.equal(hasValidWhatsAppSignature(rawBody, 'invalid', secret), false);
    assert.equal(hasValidWhatsAppSignature(rawBody, sign(rawBody), undefined), false);
});

test('matches webhook verification tokens without accepting missing configuration', () => {
    assert.equal(hasMatchingWebhookToken('long-random-token', 'long-random-token'), true);
    assert.equal(hasMatchingWebhookToken('wrong-token', 'long-random-token'), false);
    assert.equal(hasMatchingWebhookToken('ONLINEBAR_VERIFY_TOKEN', undefined), false);
});

test('extracts and bounds valid inbound messages across all provider entries', () => {
    const messages = getWhatsAppInboundMessages({
        entry: [
            { changes: [{ value: { messages: [
                { id: 'wamid.1', from: '254712345678', type: 'text', text: { body: 'Hello' }, timestamp: '1760000000' },
                { id: 'wamid.2', from: '254712345678', type: 'image', image: { id: 'media-id' } },
                { id: 'invalid', from: 'bad-phone', type: 'text', text: { body: 'Ignore' } }
            ] } }] },
            { changes: [{ value: { messages: [
                { id: 'wamid.3', from: '254700000001', type: 'text', text: { body: 'x'.repeat(5000) }, timestamp: 'bad' },
                { id: 'wamid.4', from: '254700000002', type: 'text', text: { body: 'Too old' }, timestamp: '9007199254' }
            ] } }] }
        ]
    });

    assert.equal(messages.length, 4);
    assert.equal(messages[0].message_text, 'Hello');
    assert.equal(messages[0].provider_sent_at, new Date(1760000000 * 1000).toISOString());
    assert.equal(messages[1].message_text, null);
    assert.equal(messages[2].message_text.length, 4096);
    assert.equal(messages[2].provider_sent_at, null);
    assert.equal(messages[3].provider_sent_at, null);
});

test('ignores malformed provider payloads', () => {
    assert.deepEqual(getWhatsAppInboundMessages(null), []);
    assert.deepEqual(getWhatsAppInboundMessages({ entry: [{ changes: [{ value: { statuses: [] } }] }] }), []);
});
