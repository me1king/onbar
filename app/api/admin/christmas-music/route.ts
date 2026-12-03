import { NextResponse } from 'next/server';
import { getAdminSession, hasAdminPermission, isSameOriginRequest } from '@/lib/adminAccess.server';
import { getSupportedAudioFormat, hasValidAudioSignature } from '@/lib/audioFileValidation';
import { createServerSupabaseClient } from '@/lib/serverSupabase';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const BUCKET = 'onlinebar-assets';
const MAX_TRACK_BYTES = 20 * 1024 * 1024;
const STORAGE_PATH = 'christmas-music/storefront-track';

function isByteArray(value: unknown): value is number[] {
    return Array.isArray(value)
        && value.length <= 12
        && value.every(byte => Number.isInteger(byte) && byte >= 0 && byte <= 255);
}

async function createChristmasMusicUpload(request: Request) {
    if (!isSameOriginRequest(request)) {
        return NextResponse.json({ error: 'Same-origin request required.' }, { status: 403 });
    }

    const session = await getAdminSession();
    if (!session) return NextResponse.json({ error: 'Admin access is required.' }, { status: 401 });
    if (!hasAdminPermission(session, 'can_manage_settings')) {
        return NextResponse.json({ error: 'Website settings management access is required.' }, { status: 403 });
    }

    const database = createServerSupabaseClient();
    if (!database) {
        return NextResponse.json({
            error: 'Christmas music upload is not configured. Set the Supabase URL and service-role key on the server.'
        }, { status: 503 });
    }

    let body: { fileName?: unknown; fileType?: unknown; fileSize?: unknown; signature?: unknown };
    try {
        body = await request.json() as typeof body;
    } catch {
        return NextResponse.json({ error: 'Valid Christmas music file details are required.' }, { status: 400 });
    }

    if (typeof body.fileName !== 'string' || body.fileName.length > 255 || typeof body.fileType !== 'string') {
        return NextResponse.json({ error: 'Choose a supported Christmas music file.' }, { status: 400 });
    }
    const format = getSupportedAudioFormat(body.fileType, body.fileName);
    if (!format) {
        return NextResponse.json({ error: 'Choose an MP3, M4A, OGG, or WAV audio file.' }, { status: 400 });
    }
    if (typeof body.fileSize !== 'number' || !Number.isSafeInteger(body.fileSize)
        || body.fileSize <= 0 || body.fileSize > MAX_TRACK_BYTES) {
        return NextResponse.json({ error: 'The music track must be greater than 0 bytes and no larger than 20 MB.' }, { status: 400 });
    }
    if (!isByteArray(body.signature) || !hasValidAudioSignature(format.contentType, Uint8Array.from(body.signature))) {
        return NextResponse.json({ error: 'The audio contents do not match the selected file type.' }, { status: 400 });
    }

    const path = `${STORAGE_PATH}.${format.extension}`;
    const { data: signedUpload, error } = await database.storage.from(BUCKET).createSignedUploadUrl(path, { upsert: true });
    if (error) {
        console.error('[ChristmasMusic] Could not create a signed upload URL:', error);
        const message = error.message.toLowerCase();
        if (message.includes('row-level security') || message.includes('permission denied')) {
            return NextResponse.json({
                error: 'Server storage credentials are not authorized. Check that SUPABASE_SERVICE_ROLE_KEY is correct and redeploy.'
            }, { status: 503 });
        }
        if (/mime type .* (is )?not supported/i.test(error.message)) {
            return NextResponse.json({
                error: 'Supabase Storage is blocking audio uploads. Run supabase/CHRISTMAS_MUSIC_STORAGE_MIGRATION.sql in the Supabase SQL Editor, then retry.'
            }, { status: 503 });
        }
        return NextResponse.json({ error: 'A secure Christmas music upload could not be prepared. Please try again.' }, { status: 503 });
    }

    const publicUrl = database.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
    if (!publicUrl) {
        return NextResponse.json({ error: 'Storage did not return a public music URL.' }, { status: 503 });
    }

    return NextResponse.json({
        path: signedUpload.path,
        token: signedUpload.token,
        url: `${publicUrl}?v=${Date.now()}`
    });
}

export async function POST(request: Request) {
    try {
        return await createChristmasMusicUpload(request);
    } catch (error) {
        console.error('[ChristmasMusic] Unexpected upload failure:', error);
        return NextResponse.json({ error: 'The Christmas track could not be uploaded. Please try again.' }, { status: 500 });
    }
}
