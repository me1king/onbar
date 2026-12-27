import { NextResponse } from 'next/server';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import {
  isMerchantBusinessType,
  merchantBusinessTypes
} from '@/lib/merchantApplications';
import { isValidMerchantOperatingHours } from '@/lib/merchantAvailability';
import { isSameOriginRequest } from '@/lib/adminAccess.server';

export const dynamic = 'force-dynamic';

const draftFields = new Set([
  'businessName', 'tradingName', 'email', 'phone', 'ownerName', 'ownerRole',
  'address', 'locationDescription', 'county', 'town', 'latitude', 'longitude',
  'operatingAreas', 'cuisineOrCategory', 'preparationCapacity', 'deliveryRadiusKm',
  'collectionAvailable', 'hours', 'selectedGoods', 'offeredGoodsPrices'
]);

function getConfiguration() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  const publicKey = (
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
    || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  )?.trim();
  return url && serviceKey && publicKey ? { url, serviceKey, publicKey } : null;
}

async function getVerifiedOwner(request: Request) {
  const config = getConfiguration();
  if (!config) return { response: NextResponse.json({ error: 'Merchant draft saving is not configured.' }, { status: 503 }) };
  const token = request.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) return { response: NextResponse.json({ error: 'Sign in with a verified account to save a private draft.' }, { status: 401 }) };

  const auth = createClient(config.url, config.publicKey, {
    auth: { autoRefreshToken: false, persistSession: false }
  });
  const { data, error } = await auth.auth.getUser(token);
  const user = data.user;
  if (error || !user || !(user.email_confirmed_at || user.phone_confirmed_at)) {
    return { response: NextResponse.json({ error: 'Verify your OnlineBar account before saving a private draft.' }, { status: 401 }) };
  }

  return {
    user,
    database: createClient(config.url, config.serviceKey, {
      auth: { autoRefreshToken: false, persistSession: false }
    })
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validateFormData(value: unknown) {
  if (!isRecord(value) || Object.keys(value).some(key => !draftFields.has(key))) return false;
  if (JSON.stringify(value).length > 50_000) return false;
  for (const [key, field] of Object.entries(value)) {
    if (key === 'collectionAvailable') {
      if (typeof field !== 'boolean') return false;
    } else if (key === 'selectedGoods') {
      if (!Array.isArray(field) || field.length > 50
        || !field.every(id => Number.isSafeInteger(id) && Number(id) > 0)
        || new Set(field).size !== field.length) return false;
    } else if (key === 'offeredGoodsPrices') {
      if (!isRecord(field) || Object.keys(field).length > 50
        || Object.values(field).some(price => typeof price !== 'string' || price.length > 20)) return false;
    } else if (key === 'hours') {
      if (!isRecord(field) || JSON.stringify(field).length > 5_000
        || !isValidMerchantOperatingHours(field)) return false;
    } else if (typeof field !== 'string' || field.length > 1_000) {
      return false;
    }
  }
  return true;
}

async function findDraft(database: SupabaseClient, userId: string) {
  return database.from('merchant_application_drafts')
    .select('business_type,current_step,form_data,updated_at')
    .eq('account_user_id', userId)
    .maybeSingle();
}

export async function GET(request: Request) {
  const owner = await getVerifiedOwner(request);
  if ('response' in owner) return owner.response;
  const { data, error } = await findDraft(owner.database, owner.user.id);
  if (error) {
    console.error('[MerchantApplicationDraft] Could not load private draft:', error);
    return NextResponse.json({
      error: /merchant_application_drafts|schema cache/i.test(error.message)
        ? 'Cross-device draft saving is not installed yet. Apply supabase/MERCHANT_ONBOARDING_GROWTH_MIGRATION.sql.'
        : 'Your saved application could not be loaded.'
    }, { status: 503 });
  }
  return NextResponse.json({ draft: data ? {
    businessType: data.business_type,
    currentStep: data.current_step,
    formData: data.form_data,
    updatedAt: data.updated_at
  } : null }, {
    headers: { 'Cache-Control': 'private, no-store, max-age=0' }
  });
}

export async function PUT(request: Request) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: 'Same-origin request required.' }, { status: 403 });
  }
  const owner = await getVerifiedOwner(request);
  if ('response' in owner) return owner.response;

  let body: Record<string, unknown>;
  try {
    const parsed: unknown = await request.json();
    if (!isRecord(parsed)) throw new Error();
    body = parsed;
  } catch {
    return NextResponse.json({ error: 'Provide a valid merchant draft.' }, { status: 400 });
  }
  if (!isMerchantBusinessType(body.businessType)
    || !merchantBusinessTypes.includes(body.businessType)
    || !Number.isInteger(body.currentStep) || Number(body.currentStep) < 0
    || Number(body.currentStep) > (body.businessType === 'bar' ? 7 : 3)
    || body.privacyAcknowledged !== true
    || !validateFormData(body.formData)
    || (body.expectedUpdatedAt !== null && body.expectedUpdatedAt !== undefined
      && (typeof body.expectedUpdatedAt !== 'string' || !Number.isFinite(Date.parse(body.expectedUpdatedAt))))) {
    return NextResponse.json({
      error: 'Accept the private draft notice and provide valid application progress. Uploaded documents and alcohol identity details are not stored in drafts.'
    }, { status: 400 });
  }

  const { database } = owner;
  const { data: current, error: readError } = await findDraft(database, owner.user.id);
  if (readError) {
    console.error('[MerchantApplicationDraft] Could not check the current private draft:', readError);
    return NextResponse.json({ error: 'Your saved application could not be updated.' }, { status: 503 });
  }
  const expectedUpdatedAt = typeof body.expectedUpdatedAt === 'string' ? body.expectedUpdatedAt : null;
  if (current && (!expectedUpdatedAt || Date.parse(current.updated_at) !== Date.parse(expectedUpdatedAt))) {
    return NextResponse.json({
      error: 'This draft changed in another tab or device. Reload the saved draft before continuing.'
    }, { status: 409 });
  }
  if (!current && expectedUpdatedAt) {
    return NextResponse.json({
      error: 'This draft changed in another tab or device. Reload the page before continuing.'
    }, { status: 409 });
  }

  const updatedAt = new Date(Math.max(Date.now(), current ? Date.parse(current.updated_at) + 1 : 0)).toISOString();
  const values = {
    account_user_id: owner.user.id,
    business_type: body.businessType,
    current_step: Number(body.currentStep),
    form_data: body.formData,
    privacy_acknowledged_at: new Date().toISOString(),
    updated_at: updatedAt
  };
  const write = current
    ? await database.from('merchant_application_drafts')
      .update(values)
      .eq('account_user_id', owner.user.id)
      .eq('updated_at', current.updated_at)
      .select('updated_at')
      .maybeSingle()
    : await database.from('merchant_application_drafts')
      .insert(values)
      .select('updated_at')
      .maybeSingle();
  if (write.error || !write.data) {
    if (write.error?.code === '23505') {
      return NextResponse.json({
        error: 'This draft changed in another tab or device. Reload the saved draft before continuing.'
      }, { status: 409 });
    }
    console.error('[MerchantApplicationDraft] Could not save private draft:', write.error);
    return NextResponse.json({ error: 'Your application progress could not be saved. Try again.' }, { status: 503 });
  }

  return NextResponse.json({ saved: true, savedAt: write.data.updated_at }, {
    headers: { 'Cache-Control': 'private, no-store, max-age=0' }
  });
}

export async function DELETE(request: Request) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: 'Same-origin request required.' }, { status: 403 });
  }
  const owner = await getVerifiedOwner(request);
  if ('response' in owner) return owner.response;
  const { error } = await owner.database.from('merchant_application_drafts')
    .delete()
    .eq('account_user_id', owner.user.id);
  if (error) {
    console.error('[MerchantApplicationDraft] Could not remove submitted private draft:', error);
    return NextResponse.json({ error: 'Your application was submitted, but its saved draft could not be cleared. Contact OnBar support.' }, { status: 503 });
  }
  return NextResponse.json({ deleted: true }, {
    headers: { 'Cache-Control': 'private, no-store, max-age=0' }
  });
}
