import { randomUUID } from 'crypto';
import { createClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { verifyRiderSession } from '@/lib/riderSession.server';

export const dynamic = 'force-dynamic';

const MAX_FILE_SIZE = 5 * 1024 * 1024;
const EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp'
};

function hasExpectedSignature(type: string, bytes: Uint8Array) {
  if (type === 'image/jpeg') return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (type === 'image/png') {
    return bytes.length >= 8
      && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
      && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a;
  }
  if (type === 'image/webp') {
    return bytes.length >= 12
      && String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF'
      && String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP';
  }
  return false;
}

export async function POST(request: Request) {
  const session = verifyRiderSession(request.headers.get('authorization')?.replace(/^Bearer\s+/i, ''));
  if (!session) return NextResponse.json({ error: 'Rider session expired. Sign in again.' }, { status: 401 });

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json({ error: 'Choose a valid delivery proof image.' }, { status: 400 });
  }
  const orderId = Number(form.get('orderId'));
  const proof = form.get('proof');
  if (!Number.isSafeInteger(orderId) || orderId <= 0 || !(proof instanceof File)) {
    return NextResponse.json({ error: 'Choose an image and a valid delivery order.' }, { status: 400 });
  }
  const extension = EXTENSIONS[proof.type];
  if (!extension || proof.size <= 0 || proof.size > MAX_FILE_SIZE) {
    return NextResponse.json({ error: 'Use a JPEG, PNG, or WebP image up to 5 MB.' }, { status: 400 });
  }
  const bytes = new Uint8Array(await proof.arrayBuffer());
  if (!hasExpectedSignature(proof.type, bytes)) {
    return NextResponse.json({ error: 'The uploaded file does not match its image type.' }, { status: 400 });
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !serviceKey) return NextResponse.json({ error: 'Private delivery proof storage is not configured.' }, { status: 503 });
  const database = createClient(url, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false }
  });

  const { data: rider, error: riderError } = await database.from('rider_status')
    .select('verification_status')
    .eq('rider_phone', session.phone)
    .maybeSingle();
  if (riderError) {
    console.error('[RiderProof] Could not verify rider status:', riderError);
    return NextResponse.json({ error: 'Rider authorization could not be verified.' }, { status: 503 });
  }
  if (!rider || rider.verification_status !== 'Verified') {
    return NextResponse.json({ error: 'Only verified riders can upload delivery proof.' }, { status: 403 });
  }

  const { data: order, error: orderError } = await database.from('orders')
    .select('id,status,rider_phone')
    .eq('id', orderId)
    .maybeSingle();
  if (orderError) {
    console.error('[RiderProof] Could not verify delivery assignment:', orderError);
    return NextResponse.json({ error: 'Delivery assignment could not be verified.' }, { status: 503 });
  }
  if (!order || order.rider_phone !== session.phone) {
    return NextResponse.json({ error: 'This order is not assigned to your rider account.' }, { status: 404 });
  }
  if (order.status !== 'Out for Delivery') {
    return NextResponse.json({ error: 'Proof can only be uploaded during an active delivery.' }, { status: 409 });
  }

  const { data: attempt, error: attemptError } = await database.from('delivery_attempts')
    .select('id,proof_path')
    .eq('order_id', orderId)
    .eq('rider_phone', session.phone)
    .eq('status', 'in_progress')
    .maybeSingle();
  if (attemptError) {
    console.error('[RiderProof] Could not load active delivery attempt:', attemptError);
    return NextResponse.json({
      error: /delivery_attempts|schema cache/i.test(attemptError.message)
        ? 'Delivery attempt tracking is not installed. Apply supabase/DELIVERY_ATTEMPTS_AND_RESOLUTION_MIGRATION.sql.'
        : 'The active delivery attempt could not be verified.'
    }, { status: 503 });
  }
  if (!attempt) return NextResponse.json({ error: 'Start a delivery attempt before adding a proof photo.' }, { status: 409 });

  const path = `${orderId}/${attempt.id}/${randomUUID()}.${extension}`;
  const { error: uploadError } = await database.storage.from('delivery-proof').upload(path, proof, {
    contentType: proof.type,
    upsert: false
  });
  if (uploadError) {
    console.error('[RiderProof] Private proof upload failed:', uploadError);
    return NextResponse.json({
      error: /bucket|not found|delivery-proof/i.test(uploadError.message)
        ? 'Private proof storage is not installed. Apply supabase/DELIVERY_ATTEMPTS_AND_RESOLUTION_MIGRATION.sql.'
        : 'The proof image could not be uploaded.'
    }, { status: 503 });
  }

  let updateQuery = database.from('delivery_attempts')
    .update({ proof_path: path, updated_at: new Date().toISOString() })
    .eq('id', attempt.id)
    .eq('status', 'in_progress');
  updateQuery = attempt.proof_path
    ? updateQuery.eq('proof_path', attempt.proof_path)
    : updateQuery.is('proof_path', null);
  const { data: savedAttempt, error: saveError } = await updateQuery.select('id').maybeSingle();
  if (saveError || !savedAttempt) {
    const { error: cleanupError } = await database.storage.from('delivery-proof').remove([path]);
    if (cleanupError) console.error('[RiderProof] Failed to remove unlinked proof upload:', cleanupError);
    if (saveError) console.error('[RiderProof] Could not attach photo to delivery attempt:', saveError);
    return NextResponse.json({
      error: saveError ? 'The proof image could not be linked to the active attempt.' : 'The delivery attempt changed. Refresh and try again.'
    }, { status: saveError ? 503 : 409 });
  }

  let warning: string | undefined;
  if (attempt.proof_path) {
    const { error: removeError } = await database.storage.from('delivery-proof').remove([attempt.proof_path]);
    if (removeError) {
      console.error('[RiderProof] New proof saved but old private image could not be removed:', removeError);
      warning = 'Photo saved, but the previous private photo could not be removed.';
    }
  }
  return NextResponse.json({ uploaded: true, ...(warning ? { warning } : {}) }, {
    headers: { 'Cache-Control': 'no-store' }
  });
}
