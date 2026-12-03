import { NextResponse } from 'next/server';
import { getAdminSession, hasAdminPermission, isSameOriginRequest } from '@/lib/adminAccess.server';
import { getSupportedAudioFormat, hasValidAudioSignature } from '@/lib/audioFileValidation';
import { createServerSupabaseClient } from '@/lib/serverSupabase';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const BUCKET = 'onlinebar-assets';
const MAX_TRACK_BYTES = 20 * 1024 * 1024;
const STORAGE_PATH = 'christmas-music/storefront-track';

async function uploadChristmasMusic(request: Request) {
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

    let form: FormData;
    try {
        form = await request.formData();
    } catch {
        return NextResponse.json({ error: 'Choose a Christmas music file to upload.' }, { status: 400 });
    }

    const file = form.get('file');
    if (!(file instanceof File)) {
        return NextResponse.json({ error: 'Choose a Christmas music file to upload.' }, { status: 400 });
    }

    const format = getSupportedAudioFormat(file.type, file.name);
    if (!format) {
        return NextResponse.json({ error: 'Choose an MP3, M4A, OGG, or WAV audio file.' }, { status: 400 });
    }
    if (file.size === 0 || file.size > MAX_TRACK_BYTES) {
        return NextResponse.json({ error: 'The music track must be greater than 0 bytes and no larger than 20 MB.' }, { status: 400 });
    }

    const bytes = new Uint8Array(await file.arrayBuffer());
    if (!hasValidAudioSignature(format.contentType, bytes)) {
        return NextResponse.json({ error: 'The audio contents do not match the selected file type.' }, { status: 400 });
    }

    const path = `${STORAGE_PATH}.${format.extension}`;
    const { error } = await database.storage.from(BUCKET).upload(path, bytes, {
        cacheControl: '3600',
        contentType: format.contentType,
        upsert: true
    });
    if (error) {
        console.error('[ChristmasMusic] Could not upload the track:', error);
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
        return NextResponse.json({ error: 'The Christmas track could not be uploaded. Please try again.' }, { status: 503 });
    }

    const publicUrl = database.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
    if (!publicUrl) {
        return NextResponse.json({ error: 'Storage did not return a public music URL.' }, { status: 503 });
    }

    return NextResponse.json({ url: `${publicUrl}?v=${Date.now()}` });
}

export async function POST(request: Request) {
    try {
        return await uploadChristmasMusic(request);
    } catch (error) {
        console.error('[ChristmasMusic] Unexpected upload failure:', error);
        return NextResponse.json({ error: 'The Christmas track could not be uploaded. Please try again.' }, { status: 500 });
    }
}
