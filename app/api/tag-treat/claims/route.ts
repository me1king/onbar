import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { isSameOriginRequest } from '@/lib/adminAccess.server';
import { createTagTreatClients, getTagTreatOrderAccess, TAG_TREAT_CAMPAIGN_ID } from '@/lib/tagTreat.server';

export const dynamic = 'force-dynamic';

const maximumProofBytes = 5 * 1024 * 1024;
const allowedTypes = new Map([
  ['image/jpeg', 'jpg'],
  ['image/png', 'png'],
  ['image/webp', 'webp']
]);

function isValidImageSignature(bytes: Uint8Array, contentType: string) {
  if (contentType === 'image/jpeg') return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (contentType === 'image/png') {
    return bytes.subarray(0, 8).join(',') === '137,80,78,71,13,10,26,10';
  }
  return contentType === 'image/webp'
    && String.fromCharCode(...bytes.subarray(0, 4)) === 'RIFF'
    && String.fromCharCode(...bytes.subarray(8, 12)) === 'WEBP';
}

export async function POST(request: Request) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: 'Same-origin request required.' }, { status: 403 });
  }
  const clients = createTagTreatClients();
  if (!clients) return NextResponse.json({ error: 'Tag & Treat is not configured on the server.' }, { status: 503 });

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json({ error: 'Submit a valid Tag & Treat proof form.' }, { status: 400 });
  }
  const orderId = Number(form.get('orderId'));
  const sessionId = String(form.get('sessionId') || '').trim();
  const platform = String(form.get('platform') || '');
  const socialHandle = String(form.get('socialHandle') || '').trim();
  const purchaseReason = String(form.get('purchaseReason') || '');
  const repostPermission = form.get('repostPermission') === 'true';
  const ageConfirmed = form.get('ageConfirmed') === 'true';
  const file = form.get('proof');
  if (!Number.isSafeInteger(orderId) || orderId <= 0 || sessionId.length > 160) {
    return NextResponse.json({ error: 'A valid completed order is required.' }, { status: 400 });
  }
  if (!['instagram', 'facebook', 'whatsapp'].includes(platform)
    || socialHandle.length < 1 || socialHandle.length > 80
    || !/^[\w.@-]+$/.test(socialHandle)
    || !['recommendation', 'price_or_offer', 'selection', 'delivery', 'other'].includes(purchaseReason)
    || !ageConfirmed) {
    return NextResponse.json({ error: 'Choose a platform, enter your social handle, answer the short survey, and confirm you are 18 or older.' }, { status: 400 });
  }
  if (!(file instanceof File) || file.size < 1 || file.size > maximumProofBytes
    || !allowedTypes.has(file.type)) {
    return NextResponse.json({ error: 'Upload a JPEG, PNG, or WebP screenshot no larger than 5 MB.' }, { status: 400 });
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!isValidImageSignature(bytes, file.type)) {
    return NextResponse.json({ error: 'The screenshot file does not match its image format.' }, { status: 400 });
  }

  const access = await getTagTreatOrderAccess(request, clients.database, clients.auth, orderId, sessionId);
  if (!access.ok) return NextResponse.json({ error: access.error }, { status: access.status });
  if (!['Paid', 'Delivered', 'Completed'].includes(access.order.status)) {
    return NextResponse.json({ error: 'Submit proof after your payment is confirmed.' }, { status: 409 });
  }
  const customerKey = access.order.tag_treat_customer_key;
  if (!customerKey) {
    return NextResponse.json({ error: 'This order is not part of the Tag & Treat pilot.' }, { status: 409 });
  }
  const { data: cohort, error: cohortError } = await clients.database.from('tag_treat_cohorts')
    .select('id,arm,first_order_id')
    .eq('campaign_id', TAG_TREAT_CAMPAIGN_ID)
    .eq('customer_key', customerKey)
    .maybeSingle();
  if (cohortError || !cohort) {
    console.error('[TagTreat] Could not verify the customer cohort:', cohortError);
    return NextResponse.json({ error: 'This order is not enrolled in the Tag & Treat pilot.' }, { status: 409 });
  }
  if (cohort.arm !== 'treatment' || Number(cohort.first_order_id) !== orderId) {
    return NextResponse.json({ error: 'Only invited pilot customers can submit proof for their qualifying order.' }, { status: 403 });
  }

  const { data: existingClaim, error: existingClaimError } = await clients.database.from('tag_treat_claims')
    .select('id,status,proof_path')
    .eq('cohort_id', cohort.id)
    .maybeSingle();
  if (existingClaimError) {
    console.error('[TagTreat] Could not check for an existing proof claim:', existingClaimError);
    return NextResponse.json({ error: 'Your existing claim could not be checked.' }, { status: 503 });
  }
  if (existingClaim && existingClaim.status !== 'rejected') {
    return NextResponse.json({ error: 'A proof claim has already been submitted for this order.' }, { status: 409 });
  }

  const extension = allowedTypes.get(file.type)!;
  const proofPath = `${cohort.id}/${randomUUID()}.${extension}`;
  const { error: uploadError } = await clients.database.storage.from('tag-treat-proofs').upload(proofPath, bytes, {
    contentType: file.type,
    cacheControl: '0',
    upsert: false
  });
  if (uploadError) {
    console.error('[TagTreat] Could not store the submitted screenshot:', uploadError);
    return NextResponse.json({
      error: /tag-treat-proofs|bucket/i.test(uploadError.message)
        ? 'Private proof storage is not installed. Apply supabase/TAG_AND_TREAT_PILOT_MIGRATION.sql.'
        : 'The screenshot could not be saved. Please try again.'
    }, { status: 503 });
  }

  const submission = {
    cohort_id: cohort.id,
    source_order_id: orderId,
    platform,
    social_handle: socialHandle,
    proof_path: proofPath,
    purchase_reason: purchaseReason,
    repost_permission: repostPermission,
    status: 'pending',
    reward_code: null,
    reward_expires_at: null,
    rejection_reason: null,
    reviewed_at: null,
    reviewed_by: null
  };
  const saveResult = existingClaim
    ? await clients.database.from('tag_treat_claims')
      .update(submission)
      .eq('id', existingClaim.id)
      .eq('status', 'rejected')
      .select('id')
      .maybeSingle()
    : await clients.database.from('tag_treat_claims')
      .insert(submission)
      .select('id')
      .maybeSingle();
  if (saveResult.error || !saveResult.data) {
    const { error: cleanupError } = await clients.database.storage.from('tag-treat-proofs').remove([proofPath]);
    if (cleanupError) console.error('[TagTreat] Could not clean up an unlinked proof image:', cleanupError);
    console.error('[TagTreat] Could not save the proof claim:', saveResult.error);
    return NextResponse.json({
      error: /tag_treat_claims|schema cache|does not exist/i.test(saveResult.error?.message || '')
        ? 'The Tag & Treat pilot is not installed. Apply supabase/TAG_AND_TREAT_PILOT_MIGRATION.sql.'
        : 'Your proof claim could not be saved. Please try again.'
    }, { status: 503 });
  }
  if (existingClaim?.proof_path) {
    const { error: removeError } = await clients.database.storage.from('tag-treat-proofs').remove([existingClaim.proof_path]);
    if (removeError) console.error('[TagTreat] Could not remove the replaced proof image:', removeError);
  }
  return NextResponse.json({ ok: true, claimId: saveResult.data.id, status: 'pending' }, {
    status: 201,
    headers: { 'Cache-Control': 'private, no-store, max-age=0' }
  });
}
