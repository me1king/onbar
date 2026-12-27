import { createHmac, timingSafeEqual } from 'node:crypto';

export function hasValidWhatsAppSignature(rawBody, suppliedSignature, appSecret) {
    if (typeof appSecret !== 'string' || !appSecret.trim()
        || typeof suppliedSignature !== 'string'
        || !/^sha256=[a-f0-9]{64}$/i.test(suppliedSignature)) {
        return false;
    }

    const expected = createHmac('sha256', appSecret.trim()).update(rawBody).digest();
    const supplied = Buffer.from(suppliedSignature.slice('sha256='.length), 'hex');
    return expected.length === supplied.length && timingSafeEqual(expected, supplied);
}

export function hasMatchingWebhookToken(suppliedToken, expectedToken) {
    if (typeof suppliedToken !== 'string' || typeof expectedToken !== 'string'
        || !expectedToken.trim()) {
        return false;
    }
    const supplied = Buffer.from(suppliedToken);
    const expected = Buffer.from(expectedToken.trim());
    return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

export function getWhatsAppInboundMessages(body) {
    if (typeof body !== 'object' || body === null || !('entry' in body) || !Array.isArray(body.entry)) {
        return [];
    }

    const messages = [];
    for (const entry of body.entry) {
        if (typeof entry !== 'object' || entry === null || !('changes' in entry) || !Array.isArray(entry.changes)) continue;
        for (const change of entry.changes) {
            const value = typeof change === 'object' && change !== null && 'value' in change
                ? change.value
                : null;
            if (typeof value !== 'object' || value === null || !('messages' in value) || !Array.isArray(value.messages)) continue;
            for (const message of value.messages) {
                if (typeof message !== 'object' || message === null) continue;
                const id = 'id' in message && typeof message.id === 'string' ? message.id : '';
                const senderPhone = 'from' in message && typeof message.from === 'string' ? message.from : '';
                const type = 'type' in message && typeof message.type === 'string' ? message.type : '';
                if (!id || id.length > 200 || !/^\d{5,40}$/.test(senderPhone) || !type || type.length > 40) continue;

                const textValue = type === 'text' && 'text' in message ? message.text : null;
                const text = typeof textValue === 'object' && textValue !== null && 'body' in textValue
                    && typeof textValue.body === 'string'
                    ? textValue.body.slice(0, 4096)
                    : null;
                const timestamp = 'timestamp' in message && typeof message.timestamp === 'string'
                    ? Number(message.timestamp)
                    : NaN;
                const receivedAt = Number.isSafeInteger(timestamp) && timestamp > 0 && timestamp <= 8_640_000_000
                    ? new Date(timestamp * 1000).toISOString()
                    : null;

                messages.push({
                    message_id: id,
                    sender_phone: senderPhone,
                    message_type: type,
                    message_text: text,
                    provider_sent_at: receivedAt
                });
            }
        }
    }
    return messages;
}
