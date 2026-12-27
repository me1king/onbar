import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import {
    getWhatsAppInboundMessages,
    hasMatchingWebhookToken,
    hasValidWhatsAppSignature
} from '@/lib/whatsappWebhook.mjs';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const MAX_WEBHOOK_BYTES = 1024 * 1024;

export async function GET(request: Request) {
    const url = new URL(request.url);
    const mode = url.searchParams.get('hub.mode');
    const token = url.searchParams.get('hub.verify_token');
    const challenge = url.searchParams.get('hub.challenge');
    const verifyToken = process.env.WHATSAPP_VERIFY_TOKEN;

    if (!verifyToken) {
        return NextResponse.json({ error: 'WhatsApp webhook verification is not configured.' }, { status: 503 });
    }
    if (mode === 'subscribe' && challenge !== null && hasMatchingWebhookToken(token, verifyToken)) {
        return new NextResponse(challenge, { status: 200 });
    }
    return new NextResponse('Verification failed: Token mismatch', { status: 403 });
}

export async function POST(request: Request) {
    const appSecret = process.env.WHATSAPP_APP_SECRET;
    if (!appSecret) {
        return NextResponse.json({ error: 'WhatsApp webhook signature verification is not configured.' }, { status: 503 });
    }
    const contentLength = Number(request.headers.get('content-length'));
    if (Number.isFinite(contentLength) && contentLength > MAX_WEBHOOK_BYTES) {
        return NextResponse.json({ error: 'WhatsApp webhook payload is too large.' }, { status: 413 });
    }

    let rawBody: string;
    try {
        rawBody = await request.text();
    } catch (error) {
        console.error('[WhatsAppWebhook] Could not read signed callback body:', error);
        return NextResponse.json({ error: 'WhatsApp webhook payload could not be read.' }, { status: 400 });
    }
    if (Buffer.byteLength(rawBody, 'utf8') > MAX_WEBHOOK_BYTES) {
        return NextResponse.json({ error: 'WhatsApp webhook payload is too large.' }, { status: 413 });
    }
    if (!hasValidWhatsAppSignature(rawBody, request.headers.get('x-hub-signature-256'), appSecret)) {
        return NextResponse.json({ error: 'Invalid WhatsApp webhook signature.' }, { status: 401 });
    }

    let body: unknown;
    try {
        body = JSON.parse(rawBody);
    } catch {
        return NextResponse.json({ error: 'Invalid WhatsApp webhook payload.' }, { status: 400 });
    }

    const messages = getWhatsAppInboundMessages(body);
    if (messages.length === 0) return NextResponse.json({ received: true });

    const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
    if (!url || !serviceKey) {
        return NextResponse.json({ error: 'WhatsApp message storage is not configured.' }, { status: 503 });
    }
    const database = createClient(url, serviceKey, {
        auth: { autoRefreshToken: false, persistSession: false }
    });
    const { error } = await database
        .from('whatsapp_inbound_messages')
        .upsert(messages, { onConflict: 'message_id', ignoreDuplicates: true });
    if (error) {
        console.error('[WhatsAppWebhook] Could not persist inbound messages:', error);
        return NextResponse.json({ error: 'WhatsApp messages could not be stored.' }, { status: 503 });
    }

    return NextResponse.json({ received: true, stored: messages.length });
}
