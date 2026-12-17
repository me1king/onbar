import { NextResponse } from 'next/server';
import { getAdminSession, hasAdminPermission, isSameOriginRequest } from '@/lib/adminAccess.server';
import { createServerSupabaseClient } from '@/lib/serverSupabase';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function unavailable(error: { code?: string; message?: string }) {
  console.error('[AdminReelhouse] Request failed:', error);
  const missingSchema = ['42P01', 'PGRST202', 'PGRST205'].includes(error.code || '')
    || /merchant_reel_(assets|projects|posts|brand_settings|events)|merchant-reel-media|schema cache/i.test(error.message || '');
  return NextResponse.json({
    error: missingSchema
      ? 'Reelhouse storage is not installed. Apply supabase/MERCHANT_REEL_STUDIO_MIGRATION.sql.'
      : 'The Reelhouse review queue could not be loaded or updated.'
  }, { status: 503 });
}

async function getAccess() {
  const session = await getAdminSession();
  if (!session) return { response: NextResponse.json({ error: 'Admin access required.' }, { status: 401 }) };
  if (!hasAdminPermission(session, 'can_manage_marketing')) {
    return { response: NextResponse.json({ error: 'Marketing permission is required.' }, { status: 403 }) };
  }
  const actor = session.email?.trim().toLowerCase();
  if (!actor) return { response: NextResponse.json({ error: 'A named admin account is required for review records.' }, { status: 403 }) };
  const database = createServerSupabaseClient();
  if (!database) return { response: NextResponse.json({ error: 'Admin database access is not configured.' }, { status: 503 }) };
  return { database, actor };
}

export async function GET() {
  const access = await getAccess();
  if ('response' in access) return access.response;

  try {
    const [
      { data: posts, error: postError },
      { data: approvedApplications, error: applicationsListError }
    ] = await Promise.all([
      access.database.from('merchant_reel_posts')
      .select('id,application_id,project_id,title,caption,hashtags,platforms,scheduled_at,status,created_by,submitted_at,reviewed_by,reviewed_at,review_note,created_at')
      .order('created_at', { ascending: false })
      .limit(500),
      access.database.from('merchant_applications')
        .select('id,business_name,trading_name')
        .eq('status', 'approved')
        .order('business_name', { ascending: true })
        .limit(500)
    ]);
    if (postError) throw postError;
    if (applicationsListError) throw applicationsListError;
    const postRows = posts || [];
    const applicationIds = [...new Set(postRows.map(post => post.application_id))];
    const projectIds = [...new Set(postRows.map(post => post.project_id))];
    const [
      { data: applications, error: applicationsError },
      { data: projects, error: projectsError },
      { data: events, error: eventsError }
    ] = await Promise.all([
      applicationIds.length
        ? access.database.from('merchant_applications').select('id,business_name,trading_name').in('id', applicationIds)
        : Promise.resolve({ data: [], error: null }),
      projectIds.length
        ? access.database.from('merchant_reel_projects').select('id,application_id,name,project_data').in('id', projectIds)
        : Promise.resolve({ data: [], error: null }),
      applicationIds.length
        ? access.database.from('merchant_reel_events')
          .select('id,application_id,post_id,actor,event_type,details,created_at')
          .in('application_id', applicationIds)
          .order('created_at', { ascending: false })
          .limit(1000)
        : Promise.resolve({ data: [], error: null })
    ]);
    const queryError = applicationsError || projectsError || eventsError;
    if (queryError) throw queryError;

    const projectRows = projects || [];
    const renderedAssetIds = [...new Set(projectRows.flatMap(project => {
      const data = project.project_data as Record<string, unknown>;
      return typeof data.renderedAssetId === 'string' && uuidPattern.test(data.renderedAssetId)
        ? [data.renderedAssetId]
        : [];
    }))];
    const { data: assets, error: assetsError } = renderedAssetIds.length
      ? await access.database.from('merchant_reel_assets')
        .select('id,application_id,storage_path,file_name,mime_type')
        .in('id', renderedAssetIds)
      : { data: [], error: null };
    if (assetsError) throw assetsError;
    const assetRows = assets || [];
    const signed = assetRows.length
      ? await access.database.storage.from('merchant-reel-media')
        .createSignedUrls(assetRows.map(asset => asset.storage_path), 3600)
      : { data: [], error: null };
    if (signed.error) throw signed.error;
    const assetById = new Map(assetRows.map((asset, index) => [
      asset.id,
      {
        id: asset.id,
        fileName: asset.file_name,
        mimeType: asset.mime_type,
        url: signed.data?.[index]?.signedUrl || null
      }
    ]));
    const projectById = new Map(projectRows.map(project => [project.id, {
      ...project,
      renderedAsset: assetById.get((project.project_data as Record<string, unknown>).renderedAssetId as string) || null
    }]));
    const applicationById = new Map((applications || []).map(application => [application.id, application]));

    return NextResponse.json({
      applications: approvedApplications || [],
      posts: postRows.map(post => ({
        ...post,
        application: applicationById.get(post.application_id) || null,
        project: projectById.get(post.project_id) || null
      })),
      events: events || []
    }, { headers: { 'Cache-Control': 'private, no-store, max-age=0' } });
  } catch (error) {
    return unavailable(error as { code?: string; message?: string });
  }
}

export async function POST(request: Request) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: 'A same-origin request is required.' }, { status: 403 });
  }
  const access = await getAccess();
  if ('response' in access) return access.response;
  let body: Record<string, unknown>;
  try {
    const raw = await request.text();
    if (new TextEncoder().encode(raw).byteLength > 16_384) {
      return NextResponse.json({ error: 'The review request is too large.' }, { status: 413 });
    }
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return NextResponse.json({ error: 'A valid review action is required.' }, { status: 400 });
    }
    body = value as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'A valid review action is required.' }, { status: 400 });
  }

  if (!uuidPattern.test(String(body.postId || ''))
    || !['approved', 'rejected'].includes(String(body.decision))
    || typeof body.note !== 'string'
    || body.note.trim().length > 1000
    || (body.decision === 'rejected' && body.note.trim().length < 5)) {
    return NextResponse.json({ error: 'Choose a decision and provide a rejection reason of at least five characters.' }, { status: 400 });
  }

  try {
    const { data: post, error: queryError } = await access.database.from('merchant_reel_posts')
      .select('id,application_id,scheduled_at,status')
      .eq('id', body.postId)
      .maybeSingle();
    if (queryError) throw queryError;
    if (!post || post.status !== 'pending_review') {
      return NextResponse.json({ error: 'This publishing entry is no longer waiting for review.' }, { status: 409 });
    }
    const decision = body.decision as 'approved' | 'rejected';
    const { data: updated, error: updateError } = await access.database.from('merchant_reel_posts')
      .update({
        status: decision === 'rejected' ? 'rejected' : (post.scheduled_at ? 'scheduled' : 'approved'),
        reviewed_by: access.actor,
        reviewed_at: new Date().toISOString(),
        review_note: body.note.trim() || null,
        updated_at: new Date().toISOString()
      })
      .eq('id', post.id)
      .eq('status', 'pending_review')
      .select('id,status,reviewed_by,reviewed_at,review_note')
      .maybeSingle();
    if (updateError) throw updateError;
    if (!updated) return NextResponse.json({ error: 'This publishing entry was reviewed by someone else.' }, { status: 409 });

    const { error: eventError } = await access.database.from('merchant_reel_events').insert({
      application_id: post.application_id,
      post_id: post.id,
      actor: access.actor,
      event_type: decision === 'approved' ? 'post_approved' : 'post_rejected',
      details: { decision, note: body.note.trim() }
    });
    if (eventError) throw eventError;
    return NextResponse.json({
      post: updated,
      message: decision === 'approved'
        ? 'Approved and placed in the merchant workspace. This does not publish to any social platform.'
        : 'Rejected with the review note saved for the merchant.'
    }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return unavailable(error as { code?: string; message?: string });
  }
}
