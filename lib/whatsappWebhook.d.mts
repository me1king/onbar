export function hasValidWhatsAppSignature(rawBody: string, suppliedSignature: string | null, appSecret: string | undefined): boolean;
export function hasMatchingWebhookToken(suppliedToken: string | null, expectedToken: string | undefined): boolean;
export function getWhatsAppInboundMessages(body: unknown): Array<{
    message_id: string;
    sender_phone: string;
    message_type: string;
    message_text: string | null;
    provider_sent_at: string | null;
}>;
