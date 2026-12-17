import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { isSameOriginRequest } from '@/lib/adminAccess.server';
import {
  getReelStudioAccount,
  getReelStudioApplication,
  reelStudioUnavailable,
  verifyReelStudioMutation
} from '@/lib/merchantReelStudio.server';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const MAX_FILE_BYTES = 100 * 1024 * 1024;
const allowedTypes = new Map([
  ['image/jpeg', 'image'],
  ['image/png', 'image'],
  ['image/webp', 'image'],
  ['video/mp4', 'video'],
  ['video/webm', 'video'],
  ['video/quicktime', 'video'],
  ['audio/mpeg', 'audio'],
  ['audio/mp4', 'audio'],
  ['audio/ogg', 'audio'],
  ['audio/wav', 'audio'],
  ['audio/webm', 'audio']
]);

function isValidFileSignature(type: string, bytes: Uint8Array) {
  const ascii = (start: number, length: number) => String.fromCharCode(...bytes.slice(start, start + length));
  if (type === 'image/jpeg') return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (type === 'image/png') return bytes[0] === 0x89 && ascii(1, 3) === 'PNG';
  if (type === 'image/webp') return ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WEBP';
  if (type === 'video/mp4' || type === 'audio/mp4') return ascii(4, 4) === 'ftyp';
  if (type === 'video/quicktime') return ascii(4, 4) === 'ftyp' || ascii(4, 4) === 'moov';
  if (type === 'video/webm' || type === 'audio/webm') return bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3;
  if (type === 'audio/mpeg') {
    return ascii(0, 3) === 'ID3' || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0);
  }
  if (type === 'audio/ogg') return ascii(0, 4) === 'OggS';
  if (type === 'audio/wav') return ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WAVE';
  return false;
}

function safeFileName(name: string) {
  const safe = name.normalize('NFKC').replace(/[^\p{L}\p{N}._ -]/gu, '_').trim().slice(0, 180);
  return safe || 'media-file';
}

export async function POST(request: Request) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: 'A same-origin request is required.' }, { status: 403 });
  }
  const account = await getReelStudioAccount(request);
  if ('response' in account) return account.response;

  const declaredLength = Number(request.headers.get('content-length') || 0);
  if (declaredLength > MAX_FILE_BYTES + 1024 * 1024) {
    return NextResponse.json({ error: 'Media files must be 100 MB or smaller.' }, { status: 413 });
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json({ error: 'Upload a valid media file.' }, { status: 400 });
  }
  const applicationId = form.get('applicationId');
  const file = form.get('file');
  if (typeof applicationId !== 'string' || typeof file === 'string' || !file || !('arrayBuffer' in file)) {
    return NextResponse.json({ error: 'Choose a business and a media file.' }, { status: 400 });
  }
  if (file.size < 1 || file.size > MAX_FILE_BYTES) {
    return NextResponse.json({ error: 'Media files must be between 1 byte and 100 MB.' }, { status: 413 });
  }
  const mimeType = file.type.toLowerCase();
  const assetType = allowedTypes.get(mimeType);
  if (!assetType) return NextResponse.json({ error: 'Use a supported image, video, or audio format.' }, { status: 415 });

  const signature = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  if (!isValidFileSignature(mimeType, signature)) {
    return NextResponse.json({ error: 'The file content does not match its declared media type.' }, { status: 415 });
  }

  try {
    const { application, role } = await getReelStudioApplication(account.database, applicationId, account.user);
    if (!application || application.status !== 'approved') {
      return NextResponse.json({ error: 'That approved business is not linked to your merchant account.' }, { status: 403 });
    }
    const authorization = await verifyReelStudioMutation(account.database, applicationId, account.user, role, form.get('staffPin'));
    if (!authorization.ok) {
      return NextResponse.json({ error: authorization.error }, { status: authorization.status });
    }

    const fileName = safeFileName(file.name);
    const storagePath = `${application.id}/${randomUUID()}/${fileName}`;
    const { error: uploadError } = await account.database.storage.from('merchant-reel-media')
      .upload(storagePath, file, { contentType: mimeType, upsert: false });
    if (uploadError) throw uploadError;

    const { data: asset, error: insertError } = await account.database.from('merchant_reel_assets')
      .insert({
        application_id: application.id,
        asset_type: assetType,
        storage_path: storagePath,
        file_name: fileName,
        mime_type: mimeType,
        size_bytes: file.size,
        uploaded_by: account.user.email
      })
      .select('id,asset_type,file_name,mime_type,size_bytes,duration_seconds,width,height,created_at')
      .single();
    if (insertError) {
      const { error: cleanupError } = await account.database.storage.from('merchant-reel-media').remove([storagePath]);
      if (cleanupError) console.error('[Reelhouse] Could not clean up an incomplete media upload:', cleanupError);
      throw insertError;
    }

    const { error: eventError } = await account.database.from('merchant_reel_events').insert({
      application_id: application.id,
      actor: account.user.email,
      event_type: 'asset_uploaded',
      details: { asset_id: asset.id, asset_type: assetType }
    });
    if (eventError) {
      const [{ error: deleteError }, { error: removeError }] = await Promise.all([
        account.database.from('merchant_reel_assets').delete().eq('id', asset.id).eq('application_id', application.id),
        account.database.storage.from('merchant-reel-media').remove([storagePath])
      ]);
      if (deleteError || removeError) {
        console.error('[Reelhouse] Could not roll back an incomplete media upload:', { deleteError, removeError });
      }
      throw eventError;
    }

    const { data: preview, error: previewError } = await account.database.storage.from('merchant-reel-media')
      .createSignedUrl(storagePath, 3600);
    if (previewError) throw previewError;
    return NextResponse.json({
      asset: { ...asset, url: preview.signedUrl }
    }, { status: 201, headers: { 'Cache-Control': 'private, no-store, max-age=0' } });
  } catch (error) {
    return reelStudioUnavailable(error);
  }
}
