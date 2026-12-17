import { NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { isSameOriginRequest } from '@/lib/adminAccess.server';
import {
  normalizeReelBrand,
  validateReelPost,
  validateReelProject
} from '@/lib/merchantReelStudio.mjs';
import {
  getReelStudioAccount,
  getReelStudioApplication,
  reelStudioUnavailable,
  verifyReelStudioMutation
} from '@/lib/merchantReelStudio.server';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
type ReelDatabase = SupabaseClient;

function requestError(error: string, status = 400) {
  return NextResponse.json({ error }, { status });
}

function projectAssetIds(project: Record<string, unknown>) {
  const ids = new Set<string>();
  const clips = Array.isArray(project.clips) ? project.clips : [];
  for (const clip of clips) {
    if (clip && typeof clip === 'object' && typeof (clip as { assetId?: unknown }).assetId === 'string') {
      ids.add((clip as { assetId: string }).assetId);
    }
  }
  for (const key of ['soundtrackAssetId', 'renderedAssetId']) {
    if (typeof project[key] === 'string') ids.add(project[key] as string);
  }
  return [...ids];
}

async function checkProjectAssets(database: ReelDatabase, applicationId: string, project: Record<string, unknown>) {
  const clips = Array.isArray(project.clips) ? project.clips : [];
  const clipAssetIds = [...new Set(clips.flatMap(clip =>
    clip && typeof clip === 'object' && typeof (clip as { assetId?: unknown }).assetId === 'string'
      ? [(clip as { assetId: string }).assetId]
      : []
  ))];
  const soundtrackId = typeof project.soundtrackAssetId === 'string' ? project.soundtrackAssetId : null;
  const renderedId = typeof project.renderedAssetId === 'string' ? project.renderedAssetId : null;
  const requiredIds = [...new Set([...clipAssetIds, ...(soundtrackId ? [soundtrackId] : []), ...(renderedId ? [renderedId] : [])])];
  if (!requiredIds.length) return null;

  const { data: assets, error } = await database.from('merchant_reel_assets')
    .select('id,asset_type')
    .eq('application_id', applicationId)
    .in('id', requiredIds);
  if (error) throw error;
  const assetById = new Map((assets || []).map(asset => [asset.id, asset.asset_type]));
  if (assetById.size !== requiredIds.length) return 'Every project asset must belong to this merchant business.';
  if (clipAssetIds.some(id => !['image', 'video'].includes(String(assetById.get(id))))) {
    return 'Timeline clips must use images or videos, not audio files.';
  }
  if (soundtrackId && assetById.get(soundtrackId) !== 'audio') {
    return 'Choose an audio catalog asset for the soundtrack.';
  }
  if (renderedId && assetById.get(renderedId) !== 'video') {
    return 'The rendered reel must be a video catalog asset.';
  }
  return null;
}

async function addEvent(
  database: ReelDatabase,
  applicationId: string,
  actor: string,
  eventType: string,
  details: Record<string, unknown>,
  postId: string | null = null
) {
  const { error } = await database.from('merchant_reel_events').insert({
    application_id: applicationId,
    post_id: postId,
    actor,
    event_type: eventType,
    details
  });
  if (error) throw error;
}

export async function GET(request: Request) {
  const account = await getReelStudioAccount(request);
  if ('response' in account) return account.response;
  const applicationId = new URL(request.url).searchParams.get('applicationId') || '';
  if (!uuidPattern.test(applicationId)) return requestError('Choose a valid business location.');

  try {
    const { application, role } = await getReelStudioApplication(account.database, applicationId, account.user);
    if (!application) return requestError('That business is not linked to your merchant account.', 403);
    if (application.status !== 'approved') return requestError('Only approved businesses can use Reelhouse.', 403);

    const [
      { data: rawAssets, error: assetError },
      { data: projects, error: projectError },
      { data: posts, error: postError },
      { data: brand, error: brandError }
    ] = await Promise.all([
      account.database.from('merchant_reel_assets')
        .select('id,asset_type,file_name,mime_type,size_bytes,duration_seconds,width,height,created_at,storage_path')
        .eq('application_id', applicationId)
        .order('created_at', { ascending: false })
        .limit(500),
      account.database.from('merchant_reel_projects')
        .select('id,name,project_data,created_by,updated_at,created_at')
        .eq('application_id', applicationId)
        .order('updated_at', { ascending: false })
        .limit(200),
      account.database.from('merchant_reel_posts')
        .select('id,project_id,title,caption,hashtags,platforms,scheduled_at,status,created_by,submitted_at,reviewed_by,reviewed_at,review_note,created_at')
        .eq('application_id', applicationId)
        .order('created_at', { ascending: false })
        .limit(200),
      account.database.from('merchant_reel_brand_settings')
        .select('brand_name,accent_color,watermark_position,logo_asset_id,end_card,default_hashtags,shop_url,updated_at')
        .eq('application_id', applicationId)
        .maybeSingle()
    ]);
    const queryError = assetError || projectError || postError || brandError;
    if (queryError) throw queryError;

    const assets = rawAssets || [];
    const signed = assets.length
      ? await account.database.storage.from('merchant-reel-media')
        .createSignedUrls(assets.map(asset => asset.storage_path), 3600)
      : { data: [], error: null };
    if (signed.error) throw signed.error;
    const assetsWithUrls = assets.map((asset, index) => {
      const signedUrl = signed.data?.[index]?.signedUrl;
      if (!signedUrl) throw new Error('A private media preview could not be created.');
      return {
        id: asset.id,
        asset_type: asset.asset_type,
        file_name: asset.file_name,
        mime_type: asset.mime_type,
        size_bytes: asset.size_bytes,
        duration_seconds: asset.duration_seconds,
        width: asset.width,
        height: asset.height,
        created_at: asset.created_at,
        url: signedUrl
      };
    });

    const publishedPosts = (posts || []).filter(post => post.status === 'approved' || post.status === 'scheduled');
    const metricsByPost = new Map<string, { attributedOrders: number; attributedSalesKsh: number }>();
    for (const post of publishedPosts) metricsByPost.set(post.id, { attributedOrders: 0, attributedSalesKsh: 0 });
    let orderAttributionAvailable = false;
    if (publishedPosts.length) {
      const { data: orders, error: ordersError } = await account.database.from('orders')
        .select('attribution_id,total_price,payment_verified_at')
        .in('attribution_id', publishedPosts.map(post => post.id))
        .not('payment_verified_at', 'is', null)
        .limit(5000);
      if (ordersError) {
        console.error('[Reelhouse] Attributed order metrics are unavailable:', ordersError);
      } else {
        orderAttributionAvailable = true;
        for (const order of orders || []) {
          if (typeof order.attribution_id !== 'string') continue;
          const current = metricsByPost.get(order.attribution_id);
          if (!current) continue;
          current.attributedOrders += 1;
          const amount = Number(order.total_price);
          if (Number.isFinite(amount) && amount >= 0) current.attributedSalesKsh += amount;
        }
      }
    }

    const postRows = (posts || []).map(post => ({
      ...post,
      metrics: metricsByPost.get(post.id) || { attributedOrders: 0, attributedSalesKsh: 0 }
    }));

    return NextResponse.json({
      application: {
        id: application.id,
        businessName: application.trading_name || application.business_name
      },
      role,
      assets: assetsWithUrls,
      projects: projects || [],
      posts: postRows,
      brand: brand || {
        brand_name: application.trading_name || application.business_name,
        accent_color: '#FFD23F',
        watermark_position: 'top-right',
        logo_asset_id: null,
        end_card: '',
        default_hashtags: '',
        shop_url: ''
      },
      analytics: {
        source: 'verified orders attributed through utm_id',
        orderAttributionAvailable,
        socialMetricsAvailable: false,
        note: 'Views, likes, and automatic social publishing require merchant social-account integrations, which are not connected in this deployment.'
      },
      platformIntegrations: [
        { id: 'instagram', label: 'Instagram Reels', connected: false },
        { id: 'youtube', label: 'YouTube Shorts', connected: false },
        { id: 'facebook', label: 'Facebook Reels', connected: false }
      ]
    }, { headers: { 'Cache-Control': 'private, no-store, max-age=0' } });
  } catch (error) {
    return reelStudioUnavailable(error);
  }
}

export async function POST(request: Request) {
  if (!isSameOriginRequest(request)) return requestError('A same-origin request is required.', 403);
  const account = await getReelStudioAccount(request);
  if ('response' in account) return account.response;

  let body: Record<string, unknown>;
  try {
    const raw = await request.text();
    if (new TextEncoder().encode(raw).byteLength > 256 * 1024) return requestError('The Reelhouse request is too large.', 413);
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return requestError('A valid Reelhouse action is required.');
    body = parsed as Record<string, unknown>;
  } catch {
    return requestError('A valid Reelhouse action is required.');
  }

  if (!uuidPattern.test(String(body.applicationId || ''))) return requestError('Choose a valid business location.');
  try {
    const { application, role } = await getReelStudioApplication(account.database, String(body.applicationId), account.user);
    if (!application) return requestError('That business is not linked to your merchant account.', 403);
    if (application.status !== 'approved') return requestError('Only approved businesses can use Reelhouse.', 403);
    const actor = role === 'owner' ? account.user.email : `${account.user.email} (${role})`;
    const authorization = await verifyReelStudioMutation(account.database, application.id, account.user, role, body.staffPin);
    if (!authorization.ok) return requestError(authorization.error, authorization.status);

    if (body.action === 'save_project') {
      if (typeof body.name !== 'string' || body.name.trim().length < 1 || body.name.trim().length > 160) {
        return requestError('Project names must be between 1 and 160 characters.');
      }
      const validation = validateReelProject(body.projectData);
      if (!validation.ok) return requestError(validation.error || 'The reel project is invalid.');
      const projectData = body.projectData as Record<string, unknown>;
      const assetError = await checkProjectAssets(account.database, application.id, projectData);
      if (assetError) return requestError(assetError, 400);

      let projectId: string | null = null;
      if (body.projectId !== undefined && body.projectId !== null) {
        if (!uuidPattern.test(String(body.projectId))) return requestError('Choose a valid reel project.');
        const { data: existing, error } = await account.database.from('merchant_reel_projects')
          .select('id')
          .eq('id', body.projectId)
          .eq('application_id', application.id)
          .maybeSingle();
        if (error) throw error;
        if (!existing) return requestError('That reel project was not found for this business.', 404);
        projectId = existing.id;
      }

      const saved = projectId
        ? await account.database.from('merchant_reel_projects')
          .update({ name: body.name.trim(), project_data: projectData, updated_by: actor, updated_at: new Date().toISOString() })
          .eq('id', projectId)
          .eq('application_id', application.id)
          .select('id,name,project_data,created_by,updated_at,created_at')
          .single()
        : await account.database.from('merchant_reel_projects')
          .insert({ application_id: application.id, name: body.name.trim(), project_data: projectData, created_by: actor, updated_by: actor })
          .select('id,name,project_data,created_by,updated_at,created_at')
          .single();
      if (saved.error) throw saved.error;
      await addEvent(account.database, application.id, actor, 'project_saved', { project_id: saved.data.id });
      return NextResponse.json({ project: saved.data }, { headers: { 'Cache-Control': 'no-store' } });
    }

    if (body.action === 'save_brand') {
      if (role !== 'owner') return requestError('Only the business owner can change brand settings.', 403);
      const normalized = normalizeReelBrand(body.brand);
      if (!normalized.ok || !normalized.value) {
        return requestError(normalized.error || 'The business brand settings are invalid.');
      }
      if (normalized.value.logoAssetId) {
        const { data: logo, error } = await account.database.from('merchant_reel_assets')
          .select('id,asset_type')
          .eq('id', normalized.value.logoAssetId)
          .eq('application_id', application.id)
          .maybeSingle();
        if (error) throw error;
        if (!logo || logo.asset_type !== 'image') return requestError('The brand logo must be an image in this business catalog.');
      }
      const { data, error } = await account.database.from('merchant_reel_brand_settings')
        .upsert({
          application_id: application.id,
          brand_name: normalized.value.brandName,
          accent_color: normalized.value.accentColor,
          watermark_position: normalized.value.watermarkPosition,
          logo_asset_id: normalized.value.logoAssetId,
          end_card: normalized.value.endCard,
          default_hashtags: normalized.value.defaultHashtags,
          shop_url: normalized.value.shopUrl,
          updated_by: actor,
          updated_at: new Date().toISOString()
        }, { onConflict: 'application_id' })
        .select('brand_name,accent_color,watermark_position,logo_asset_id,end_card,default_hashtags,shop_url,updated_at')
        .single();
      if (error) throw error;
      return NextResponse.json({ brand: data }, { headers: { 'Cache-Control': 'no-store' } });
    }

    if (body.action === 'create_post') {
      const validation = validateReelPost(body.post);
      if (!validation.ok) return requestError(validation.error || 'The publishing entry is invalid.');
      const post = body.post as Record<string, unknown>;
      const { data: project, error: projectError } = await account.database.from('merchant_reel_projects')
        .select('id,project_data')
        .eq('id', post.projectId)
        .eq('application_id', application.id)
        .maybeSingle();
      if (projectError) throw projectError;
      if (!project) return requestError('Save this reel project before adding it to publishing.', 404);
      const savedProject = project.project_data as Record<string, unknown>;
      const assetError = await checkProjectAssets(account.database, application.id, savedProject);
      if (assetError) return requestError(assetError);
      if (typeof savedProject.renderedAssetId !== 'string') {
        return requestError('Export the reel and save its video to your catalog before submitting it for review.');
      }
      const { data, error } = await account.database.from('merchant_reel_posts')
        .insert({
          application_id: application.id,
          project_id: post.projectId,
          title: (post.title as string).trim(),
          caption: typeof post.caption === 'string' ? post.caption.trim() : '',
          hashtags: typeof post.hashtags === 'string' ? post.hashtags.trim() : '',
          platforms: post.platforms,
          scheduled_at: post.scheduledAt || null,
          status: 'draft',
          created_by: actor
        })
        .select('id,project_id,title,caption,hashtags,platforms,scheduled_at,status,created_at')
        .single();
      if (error) throw error;
      await addEvent(account.database, application.id, actor, 'post_created', { post_id: data.id }, data.id);
      return NextResponse.json({ post: data }, { status: 201, headers: { 'Cache-Control': 'no-store' } });
    }

    if (body.action === 'submit_post') {
      if (!uuidPattern.test(String(body.postId || ''))) return requestError('Choose a valid publishing entry.');
      const { data: post, error: postError } = await account.database.from('merchant_reel_posts')
        .select('id,project_id,status')
        .eq('id', body.postId)
        .eq('application_id', application.id)
        .maybeSingle();
      if (postError) throw postError;
      if (!post || post.status !== 'draft') return requestError('Only saved drafts can be submitted for review.', 409);

      const { data: project, error: projectError } = await account.database.from('merchant_reel_projects')
        .select('project_data')
        .eq('id', post.project_id)
        .eq('application_id', application.id)
        .maybeSingle();
      if (projectError) throw projectError;
      const projectData = project?.project_data as Record<string, unknown> | undefined;
      const assetError = projectData ? await checkProjectAssets(account.database, application.id, projectData) : 'The saved reel project could not be loaded.';
      if (assetError) return requestError(assetError);
      if (typeof projectData?.renderedAssetId !== 'string') return requestError('Export the reel again before submitting it for review.');

      const scheduledAt = body.scheduledAt === null || body.scheduledAt === '' ? null : body.scheduledAt;
      if (scheduledAt !== null && typeof scheduledAt !== 'string') return requestError('Choose a valid schedule time.');
      if (typeof scheduledAt === 'string') {
        const time = Date.parse(scheduledAt);
        const now = Date.now();
        if (!Number.isFinite(time) || time < now - 60_000 || time > now + 366 * 24 * 60 * 60 * 1000) {
          return requestError('Choose a schedule time within the next year.');
        }
      }
      const { error } = await account.database.from('merchant_reel_posts')
        .update({
          status: 'pending_review',
          submitted_at: new Date().toISOString(),
          scheduled_at: scheduledAt,
          updated_at: new Date().toISOString()
        })
        .eq('id', post.id)
        .eq('application_id', application.id)
        .eq('status', 'draft');
      if (error) throw error;
      await addEvent(account.database, application.id, actor, 'post_submitted', { post_id: post.id }, post.id);
      return NextResponse.json({ submitted: true, message: 'Submitted to OnlineBar Admin for review. Approval does not publish to social platforms.' });
    }

    if (body.action === 'cancel_post') {
      if (role !== 'owner') return requestError('Only the business owner can cancel publishing entries.', 403);
      if (!uuidPattern.test(String(body.postId || ''))) return requestError('Choose a valid publishing entry.');
      const { data, error } = await account.database.from('merchant_reel_posts')
        .update({ status: 'cancelled', reviewed_by: null, reviewed_at: null, updated_at: new Date().toISOString() })
        .eq('id', body.postId)
        .eq('application_id', application.id)
        .in('status', ['draft', 'pending_review', 'approved', 'scheduled'])
        .select('id')
        .maybeSingle();
      if (error) throw error;
      if (!data) return requestError('This entry is already closed and cannot be cancelled.', 409);
      await addEvent(account.database, application.id, actor, 'post_cancelled', { post_id: data.id }, data.id);
      return NextResponse.json({ cancelled: true });
    }

    return requestError('Choose a supported Reelhouse action.');
  } catch (error) {
    return reelStudioUnavailable(error);
  }
}

export async function DELETE(request: Request) {
  if (!isSameOriginRequest(request)) return requestError('A same-origin request is required.', 403);
  const account = await getReelStudioAccount(request);
  if ('response' in account) return account.response;
  const params = new URL(request.url).searchParams;
  const applicationId = params.get('applicationId') || '';
  const assetId = params.get('assetId') || '';
  if (!uuidPattern.test(applicationId) || !uuidPattern.test(assetId)) return requestError('Choose a valid catalog asset.');

  try {
    const { application, role } = await getReelStudioApplication(account.database, applicationId, account.user);
    if (!application || application.status !== 'approved') return requestError('That approved business is not linked to your account.', 403);
    const authorization = await verifyReelStudioMutation(account.database, applicationId, account.user, role, params.get('staffPin'));
    if (!authorization.ok) return requestError(authorization.error, authorization.status);
    const { data: asset, error: assetError } = await account.database.from('merchant_reel_assets')
      .select('id,storage_path')
      .eq('id', assetId)
      .eq('application_id', applicationId)
      .maybeSingle();
    if (assetError) throw assetError;
    if (!asset) return requestError('That media asset was not found.', 404);

    const [{ data: projects, error: projectError }, { data: brand, error: brandError }] = await Promise.all([
      account.database.from('merchant_reel_projects').select('project_data').eq('application_id', applicationId),
      account.database.from('merchant_reel_brand_settings').select('logo_asset_id').eq('application_id', applicationId).maybeSingle()
    ]);
    if (projectError) throw projectError;
    if (brandError) throw brandError;
    const referenced = (projects || []).some(row =>
      projectAssetIds(row.project_data as Record<string, unknown>).includes(assetId)
    ) || brand?.logo_asset_id === assetId;
    if (referenced) return requestError('This asset is used by a reel or brand setting. Remove those references before deleting it.', 409);

    const { error: storageError } = await account.database.storage.from('merchant-reel-media').remove([asset.storage_path]);
    if (storageError) throw storageError;
    const { error: deleteError } = await account.database.from('merchant_reel_assets')
      .delete()
      .eq('id', assetId)
      .eq('application_id', applicationId);
    if (deleteError) throw deleteError;
    await addEvent(account.database, applicationId, role === 'owner' ? account.user.email : `${account.user.email} (${role})`, 'asset_deleted', { asset_id: assetId });
    return NextResponse.json({ deleted: true });
  } catch (error) {
    return reelStudioUnavailable(error);
  }
}
