import { createHash, timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { getAdminSession, hasAdminPermission, isSameOriginRequest } from '@/lib/adminAccess.server';
import { createServerSupabaseClient } from '@/lib/serverSupabase';
import { getTransactionalEmailConfig, sendTransactionalEmail } from '@/lib/jmsurfMail.server';
import { createMarketingUnsubscribeToken } from '@/lib/marketingUnsubscribe';
import { getPublicBaseUrl } from '@/lib/utils';
import { isStorefrontProductVisible } from '@/lib/productVisibility';
import {
  buildMailhouseTasteAudiences,
  isMailhouseTasteAudienceSafe,
  MAILHOUSE_TASTE_CATEGORIES,
  type MailhouseTasteCategory,
  type MailhouseTasteProfile,
  type MailhouseUserConsent
} from '@/lib/mailhouseAudience';
import {
  DEFAULT_WAITLIST_WELCOME_TEMPLATE,
  parseWaitlistWelcomeTemplate
} from '@/lib/waitlistWelcomeTemplate';
import { MAILHOUSE_CAMPAIGN_PALETTES } from '@/lib/mailhouseThemes';
import {
  getMailhouseCampaignDesignIssues,
  parseMailhouseCampaignDesign,
  type MailhouseCampaignDesign as StudioDesign
} from '@/lib/mailhouseCampaignDesign';
import { normalizeMailhouseScheduledAt } from '@/lib/mailhouseSchedule.mjs';
import { buildCampaignTrackingLink, normalizeCampaignLabel } from '@/lib/campaignAttribution.mjs';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PRODUCT_COLUMNS = 'id,name,price,description,short_description,image_url,category,sub_category,stock,sizes,size_label,variant_prices,variant_stock,is_bite,is_snack,is_souvenir,status,hide_product,is_available_now';
type AdminDatabase = NonNullable<ReturnType<typeof createServerSupabaseClient>>;

async function loadNewsletterRows(database: AdminDatabase) {
  const rows: { email: string }[] = [];
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await database.from('newsletter_subscribers')
      .select('email').eq('is_active', true).not('consented_at', 'is', null).order('id').range(offset, offset + 999);
    if (error) return { rows: null, error };
    rows.push(...(data || []));
    if (!data || data.length < 1000) return { rows, error: null };
  }
}

async function loadWaitlistRows(database: AdminDatabase) {
  const rows: { email: string }[] = [];
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await database.from('market_waitlist')
      .select('email').eq('email_updates_consent', true).or('status.is.null,status.neq.UNSUBSCRIBED')
      .is('unsubscribed_at', null).not('email', 'is', null).order('id').range(offset, offset + 999);
    if (error) return { rows: null, error };
    rows.push(...(data || []));
    if (!data || data.length < 1000) return { rows, error: null };
  }
}

async function loadSuppressedEmails(database: AdminDatabase, emails: string[]) {
  const suppressed = new Set<string>();
  for (let offset = 0; offset < emails.length; offset += 500) {
    const { data, error } = await database.from('email_suppressions')
      .select('email').in('email', emails.slice(offset, offset + 500));
    if (error) return { suppressed: null, error };
    for (const item of data || []) suppressed.add(item.email.trim().toLowerCase());
  }
  return { suppressed, error: null };
}

async function loadTasteAudiences(
  database: AdminDatabase,
  optedInEmails: string[]
): Promise<{ audiences: Map<MailhouseTasteCategory, Set<string>>; error: unknown | null }> {
  if (!optedInEmails.length) {
    return { audiences: buildMailhouseTasteAudiences([], [], []), error: null };
  }

  const profiles: MailhouseTasteProfile[] = [];
  const emails = [...new Set(optedInEmails.map(email => email.trim().toLowerCase()))];
  for (let offset = 0; offset < emails.length; offset += 500) {
    const { data, error } = await database.from('profiles')
      .select('id,email,taste_dna')
      .in('email', emails.slice(offset, offset + 500));
    if (error) return { audiences: buildMailhouseTasteAudiences([], [], []), error };
    profiles.push(...(data || []).filter((profile): profile is typeof profiles[number] =>
      typeof profile.id === 'string' && typeof profile.email === 'string'
    ));
  }

  const profileIds = [...new Set(profiles.map(profile => profile.id))];
  const consents: MailhouseUserConsent[] = [];
  for (let offset = 0; offset < profileIds.length; offset += 500) {
    const { data, error } = await database.from('user_consent')
      .select('user_id,analytics,personalization,marketing')
      .in('user_id', profileIds.slice(offset, offset + 500));
    if (error) return { audiences: buildMailhouseTasteAudiences([], [], []), error };
    consents.push(...(data || []));
  }
  return { audiences: buildMailhouseTasteAudiences(profiles, consents, emails), error: null };
}

type StudioProduct = {
  id: number;
  name: string;
  price: number | string;
  description?: string | null;
  short_description?: string | null;
  image_url?: string | null;
  category?: string | null;
  sub_category?: string | null;
  stock?: number | null;
  variant_prices?: Record<string, number | string> | null;
  variant_stock?: Record<string, number> | null;
  is_bite?: boolean | null;
  is_snack?: boolean | null;
  is_souvenir?: boolean | null;
  status?: string | null;
  hide_product?: boolean | null;
  is_available_now?: boolean | null;
};

function authorize() {
  return getAdminSession().then(session => {
    if (!session) return { response: NextResponse.json({ error: 'Admin access is required.' }, { status: 401 }) };
    if (!hasAdminPermission(session, 'can_manage_communications')
      && !hasAdminPermission(session, 'can_manage_marketing')) {
      return { response: NextResponse.json({ error: 'Marketing or communications permission is required.' }, { status: 403 }) };
    }
    const database = createServerSupabaseClient();
    if (!database) return { response: NextResponse.json({ error: 'Email database access is not configured.' }, { status: 503 }) };
    return { session, database };
  });
}

function isAuthorizedScheduler(request: Request) {
  const secret = process.env.EMAIL_CAMPAIGN_SCHEDULER_SECRET?.trim();
  const authorization = request.headers.get('authorization') || '';
  if (!secret || secret.length < 32 || !authorization.startsWith('Bearer ')) return false;
  const supplied = Buffer.from(authorization.slice(7));
  const expected = Buffer.from(secret);
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[character] || character);
}

function cleanText(value: unknown, maxLength: number) {
  return typeof value === 'string' ? value.trim().slice(0, maxLength) : '';
}

function variantFor(product: StudioProduct) {
  const prices = product.variant_prices || {};
  const stocks = product.variant_stock || {};
  for (const [size, rawPrice] of Object.entries(prices)) {
    const price = Number(rawPrice);
    const stock = Number(stocks[size] || 0);
    if (Number.isFinite(price) && price >= 0 && stock > 0) return { price, size };
  }
  if (Object.keys(prices).length || Object.keys(stocks).length) return null;
  const price = Number(product.price);
  return Number.isFinite(price) && price >= 0 && Number(product.stock || 0) > 0
    ? { price, size: '' }
    : null;
}

function renderCampaign(input: {
  design: StudioDesign;
  products: Array<{ product: StudioProduct; price: number; size: string }>;
  origin: string;
  recipientName?: string;
  unsubscribeUrl: string;
  isTest?: boolean;
  trackingCampaignId?: string;
}) {
  const palette = MAILHOUSE_CAMPAIGN_PALETTES[input.design.theme];
  const name = input.recipientName || 'there';
  const campaignSlug = normalizeCampaignLabel(input.design.subject, 120) || 'mailhouse-campaign';
  const trackedUrl = (destination: string, content: string) => {
    if (!input.trackingCampaignId) return new URL(destination, input.origin).toString();
    const url = new URL(destination, input.origin);
    if (url.origin !== new URL(input.origin).origin) {
      throw new Error('Email campaign links must remain on this site.');
    }
    return buildCampaignTrackingLink({
      origin: input.origin,
      destination: `${url.pathname}${url.search}${url.hash}`,
      source: 'email',
      medium: 'email',
      campaign: campaignSlug,
      content,
      id: input.trackingCampaignId
    });
  };
  const productsHtml = input.products.map(({ product, price, size }) => {
    const productUrl = trackedUrl(`/shop/${encodeURIComponent(String(product.id))}`, `product-${product.id}`);
    const image = product.image_url
      ? `<img src="${escapeHtml(product.image_url)}" width="160" alt="" style="display:block;width:160px;max-width:100%;height:auto;border-radius:12px">`
      : '';
    return `<tr><td style="padding:18px;border-top:1px solid #e7e5e4"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td width="170" valign="top">${image}</td><td valign="top" style="padding-left:16px"><h2 style="margin:0 0 8px;font-size:19px;color:${palette.foreground}">${escapeHtml(product.name)}</h2><p style="margin:0 0 8px;color:${palette.muted};font-size:13px">${escapeHtml(product.short_description || product.description || product.category || '')}</p>${size ? `<p style="margin:0 0 8px;color:${palette.muted};font-size:12px">${escapeHtml(size)}</p>` : ''}<p style="margin:0 0 12px;font-weight:700;color:${palette.foreground}">KSh ${Math.round(price).toLocaleString('en-KE')}</p><a href="${escapeHtml(productUrl)}" style="color:${palette.accent};font-weight:700">View product</a></td></tr></table></td></tr>`;
  }).join('');
  const storyHtml = escapeHtml(input.design.story).replace(/\r?\n/g, '<br>');
  const heroHtml = input.design.heroImageUrl
    ? `<img src="${escapeHtml(input.design.heroImageUrl)}" alt="" width="600" style="display:block;width:100%;max-width:600px;height:auto">`
    : '';
  const testBanner = input.isTest
    ? '<tr><td style="padding:10px;text-align:center;background:#fef3c7;color:#78350f;font-weight:700">TEST EMAIL — not sent to subscribers</td></tr>'
    : '';
  const ctaUrl = input.design.ctaUrl ? trackedUrl(input.design.ctaUrl, 'campaign-cta') : '';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${escapeHtml(input.design.subject)}</title></head><body style="margin:0;background:${palette.background};font-family:Arial,Helvetica,sans-serif;color:${palette.foreground}"><div style="display:none;max-height:0;overflow:hidden;opacity:0">${escapeHtml(input.design.previewText)}</div><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:20px 8px;background:${palette.background}"><tr><td align="center"><table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;background:${palette.panel};border-radius:18px;overflow:hidden">${testBanner}<tr><td style="padding:14px 22px;background:${palette.accent};color:${palette.buttonText};font-size:12px;font-weight:700;letter-spacing:2px">ONLINE BAR · ${escapeHtml(input.design.offer || 'A NOTE FOR YOU')}</td></tr>${heroHtml ? `<tr><td>${heroHtml}</td></tr>` : ''}<tr><td style="padding:28px 24px 12px"><p style="margin:0 0 14px;color:${palette.muted};font-size:14px">Hello ${escapeHtml(name)},</p><h1 style="margin:0 0 14px;font-size:30px;line-height:1.15">${escapeHtml(input.design.headline)}</h1><p style="margin:0;color:${palette.muted};font-size:16px;line-height:1.7">${storyHtml}</p></td></tr>${input.design.offer ? `<tr><td style="padding:12px 24px"><div style="padding:14px;border:2px dashed ${palette.accent};text-align:center;font-weight:700;color:${palette.foreground}">${escapeHtml(input.design.offer)}</div></td></tr>` : ''}${productsHtml}${input.design.ctaUrl && input.design.ctaLabel ? `<tr><td align="center" style="padding:24px"><a href="${escapeHtml(ctaUrl)}" style="display:inline-block;padding:15px 24px;border-radius:10px;background:${palette.accent};color:${palette.buttonText};font-weight:700;text-decoration:none">${escapeHtml(input.design.ctaLabel)}</a></td></tr>` : ''}<tr><td style="padding:16px 24px;border-top:1px solid #ffffff22;color:${palette.muted};font-size:11px;line-height:1.6;text-align:center">${input.design.alcoholNotice ? '18+ only. Please drink responsibly.<br>' : ''}You received this message because you opted in to Online Bar marketing emails. <a href="${escapeHtml(input.unsubscribeUrl)}" style="color:${palette.accent}">Unsubscribe</a><br>${escapeHtml(input.design.businessAddress)}<br>Online Bar Kenya · onlinebar.co.ke</td></tr></table></td></tr></table></body></html>`;
}

function missingStudioMigration(error: { code?: string; message?: string } | null) {
  return Boolean(error && (
    error.code === '42703' || error.code === 'PGRST204' || error.code === 'PGRST205'
    || /email_subject|preview_text|html_content|design_config|scheduled_at|schedule_claimed_at|error_message/i.test(error.message || '')
  ));
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function GET(request: Request) {
  const access = await authorize();
  if ('response' in access) return access.response;
  const { database } = access;
  const requestUrl = new URL(request.url);
  const reportCampaignId = requestUrl.searchParams.get('campaignId');
  if (reportCampaignId) {
    if (!UUID_PATTERN.test(reportCampaignId)) {
      return NextResponse.json({ error: 'A valid campaign ID is required.' }, { status: 400 });
    }
    const pageValue = Number(requestUrl.searchParams.get('page') || 0);
    const page = Number.isSafeInteger(pageValue) && pageValue >= 0 ? Math.min(pageValue, 10_000) : 0;
    const pageSize = 50;
    const [campaignResult, deliveryResult] = await Promise.all([
      database.from('message_campaigns')
        .select('id,name,email_subject,status,recipient_count,sent_count,failed_count,error_message')
        .eq('id', reportCampaignId).eq('channel', 'email').maybeSingle(),
      database.from('message_campaign_deliveries')
        .select('id,recipient_email,status,error_message,provider_message_id,provider_delivery_status,provider_updated_at,created_at', { count: 'exact' })
        .eq('campaign_id', reportCampaignId)
        .order('created_at', { ascending: false })
        .range(page * pageSize, page * pageSize + pageSize - 1)
    ]);
    if (campaignResult.error || deliveryResult.error) {
      const error = campaignResult.error || deliveryResult.error;
      console.error('[Mailhouse] Campaign send report could not be loaded:', error);
      return NextResponse.json({
        error: missingStudioMigration(error)
          ? 'Run the Mailhouse campaign migrations before viewing send reports.'
          : 'Campaign send report could not be loaded.'
      }, { status: 503 });
    }
    if (!campaignResult.data) {
      return NextResponse.json({ error: 'Campaign was not found.' }, { status: 404 });
    }
    return NextResponse.json({
      campaign: campaignResult.data,
      deliveries: deliveryResult.data || [],
      total: deliveryResult.count || 0,
      page,
      pageSize
    }, { headers: { 'Cache-Control': 'private, no-store, max-age=0' } });
  }
  const [newsletterResult, waitlistResult, productsResult, campaignsResult, welcomeTemplateResult] = await Promise.all([
    loadNewsletterRows(database),
    loadWaitlistRows(database),
    database.from('products').select(PRODUCT_COLUMNS)
      .or('hide_product.is.null,hide_product.eq.false')
      .or('is_available_now.is.null,is_available_now.eq.true')
      .or('status.is.null,status.not.in.(draft,hidden,inactive,archived,deleted)')
      .order('created_at', { ascending: false }).limit(300),
    database.from('message_campaigns')
      .select('id,name,status,email_subject,preview_text,design_config,recipient_count,sent_count,failed_count,open_count,attributed_revenue,created_at,updated_at,sent_at,scheduled_at,schedule_claimed_at,error_message')
      .eq('channel', 'email').order('created_at', { ascending: false }).limit(500),
    database.from('settings').select('value').eq('key', 'waitlist_welcome_template').maybeSingle()
  ]);
  if (newsletterResult.error || waitlistResult.error || productsResult.error) {
    const error = newsletterResult.error || waitlistResult.error || productsResult.error;
    console.error('[Mailhouse] Could not load contacts or products:', error);
    return NextResponse.json({ error: 'Could not load subscribed audiences and live catalogue. Check the email and product migrations.' }, { status: 503 });
  }
  if (campaignsResult.error) {
    console.error('[Mailhouse] Campaign schema is unavailable:', campaignsResult.error);
    const schedulerSchemaMissing = /scheduled_at|schedule_claimed_at|error_message/i.test(campaignsResult.error.message || '');
    return NextResponse.json({
      error: missingStudioMigration(campaignsResult.error)
        ? schedulerSchemaMissing
          ? 'Run supabase/MAILHOUSE_CAMPAIGN_STUDIO_MIGRATION.sql, then supabase/MAILHOUSE_CAMPAIGN_SCHEDULER_MIGRATION.sql before using the studio.'
          : 'Run supabase/MAILHOUSE_CAMPAIGN_STUDIO_MIGRATION.sql in Supabase before using the studio.'
        : 'Campaign history could not be loaded.'
    }, { status: 503 });
  }
  if (welcomeTemplateResult.error) {
    console.error('[Mailhouse] Waitlist welcome template could not be loaded:', welcomeTemplateResult.error);
    return NextResponse.json({ error: 'Waitlist welcome template could not be loaded from settings.' }, { status: 503 });
  }
  const { data: testMessages, error: testMessagesError } = await database.from('email_command_center_messages')
    .select('id,recipient_email,subject,status,provider_message_id,error_message,created_at,updated_at')
    .eq('category', 'studio_test')
    .order('created_at', { ascending: false })
    .limit(10);
  if (testMessagesError) {
    console.error('[Mailhouse] Test email history could not be loaded:', testMessagesError);
    return NextResponse.json({
      error: missingStudioMigration(testMessagesError)
        ? 'Run the Mailhouse campaign studio migration before viewing test email status.'
        : 'Test email status could not be loaded.'
    }, { status: 503 });
  }
  const testMessageIds = [...new Set((testMessages || [])
    .map(message => message.provider_message_id)
    .filter((messageId): messageId is string => Boolean(messageId)))];
  const latestTestEventByMessage = new Map<string, { event_type: string; provider_created_at: string | null }>();
  let testHistoryWarning: string | undefined;
  if (testMessageIds.length) {
    const { data: testEvents, error: testEventsError } = await database.from('jmsurf_email_webhook_events')
        .select('provider_message_id,event_type,provider_created_at')
        .in('provider_message_id', testMessageIds)
        .order('provider_created_at', { ascending: false, nullsFirst: false })
        .order('received_at', { ascending: false });
    if (testEventsError) {
        console.error('[Mailhouse] Resend test delivery events could not be loaded:', testEventsError);
        testHistoryWarning = 'Resend delivery events are unavailable. Apply JMSURF_EMAIL_WEBHOOK_MIGRATION.sql to see delivery confirmation.';
    } else {
        for (const event of testEvents || []) {
          if (!latestTestEventByMessage.has(event.provider_message_id)) {
            latestTestEventByMessage.set(event.provider_message_id, event);
          }
        }
    }
  }
  const welcomeTemplate = welcomeTemplateResult.data
    ? parseWaitlistWelcomeTemplate(welcomeTemplateResult.data.value)
    : DEFAULT_WAITLIST_WELCOME_TEMPLATE;
  if (!welcomeTemplate) {
    console.error('[Mailhouse] Saved waitlist welcome template is invalid.');
    return NextResponse.json({ error: 'The saved waitlist welcome template is invalid. Update it in Mailhouse Studio.' }, { status: 503 });
  }
  const allEmails = [...new Set([...(newsletterResult.rows || []), ...(waitlistResult.rows || [])]
    .map(item => item.email.trim().toLowerCase()).filter(email => EMAIL_PATTERN.test(email)))];
  const suppressionResult = await loadSuppressedEmails(database, allEmails);
  if (suppressionResult.error) {
    console.error('[Mailhouse] Could not load email suppressions:', suppressionResult.error);
    return NextResponse.json({ error: 'Could not verify bounce and complaint suppressions. Check EMAIL_COMMAND_CENTER_MIGRATION.sql.' }, { status: 503 });
  }
  const suppressed = suppressionResult.suppressed || new Set<string>();
  const newsletter = new Set((newsletterResult.rows || []).map(item => item.email.trim().toLowerCase()).filter(email => EMAIL_PATTERN.test(email) && !suppressed.has(email)));
  const waitlist = new Set((waitlistResult.rows || []).map(item => item.email.trim().toLowerCase()).filter(email => EMAIL_PATTERN.test(email) && !suppressed.has(email)));
  const tasteAudienceResult = await loadTasteAudiences(database, [...newsletter]);
  if (tasteAudienceResult.error) {
    console.error('[Mailhouse] Could not load consented customer taste audiences:', tasteAudienceResult.error);
  }
  const tasteAudienceCounts = Object.fromEntries(MAILHOUSE_TASTE_CATEGORIES.flatMap(category => {
    const count = tasteAudienceResult.audiences.get(category)?.size || 0;
    return isMailhouseTasteAudienceSafe(count) ? [[category, count]] : [];
  })) as Partial<Record<MailhouseTasteCategory, number>>;
  const campaigns = campaignsResult.data || [];
  const campaignIds = campaigns.map(campaign => campaign.id);
  let deliveries: Array<{ campaign_id: string; status: string; provider_message_id: string | null }> = [];
  const engagementEvents: Array<{ provider_message_id: string; event_type: string }> = [];
  if (campaignIds.length) {
    const deliveryResult = await database.from('message_campaign_deliveries')
      .select('campaign_id,status,provider_message_id')
      .in('campaign_id', campaignIds)
      .limit(10_000);
    if (deliveryResult.error) {
      console.error('[Mailhouse] Campaign delivery results could not be loaded:', deliveryResult.error);
      return NextResponse.json({
        error: /provider_message_id/i.test(deliveryResult.error.message || '')
          ? 'Run supabase/JMSURF_EMAIL_WEBHOOK_MIGRATION.sql to connect provider engagement events.'
          : missingStudioMigration(deliveryResult.error)
          ? 'Run supabase/MAILHOUSE_CAMPAIGN_STUDIO_MIGRATION.sql in Supabase before loading campaign metrics.'
          : 'Campaign delivery results could not be loaded.'
      }, { status: 503 });
    }
    deliveries = deliveryResult.data || [];
    const messageIds = [...new Set(deliveries.map(delivery => delivery.provider_message_id).filter((id): id is string => Boolean(id)))];
    for (let offset = 0; offset < messageIds.length; offset += 500) {
      const { data, error } = await database.from('jmsurf_email_webhook_events')
        .select('provider_message_id,event_type')
        .in('provider_message_id', messageIds.slice(offset, offset + 500))
        .in('event_type', ['email.opened', 'email.clicked']);
      if (error) {
        console.error('[Mailhouse] Provider engagement events could not be loaded:', error);
        return NextResponse.json({ error: 'Provider engagement events could not be loaded. Check JMSURF_EMAIL_WEBHOOK_MIGRATION.sql.' }, { status: 503 });
      }
      engagementEvents.push(...(data || []));
    }
  }
  const resultsByCampaign = new Map<string, { sent: number; failed: number; opened: number; clicked: number }>();
  const campaignByProviderId = new Map(deliveries
    .filter(delivery => delivery.provider_message_id)
    .map(delivery => [delivery.provider_message_id as string, delivery.campaign_id]));
  for (const delivery of deliveries) {
    const stats = resultsByCampaign.get(delivery.campaign_id) || { sent: 0, failed: 0, opened: 0, clicked: 0 };
    if (delivery.status === 'sent') stats.sent++;
    if (delivery.status === 'failed') stats.failed++;
    resultsByCampaign.set(delivery.campaign_id, stats);
  }
  const openedMessages = new Set<string>();
  const clickedMessages = new Set<string>();
  for (const event of engagementEvents) {
    if (event.event_type === 'email.opened') openedMessages.add(event.provider_message_id);
    if (event.event_type === 'email.clicked') clickedMessages.add(event.provider_message_id);
  }
  for (const messageId of openedMessages) {
    const campaignId = campaignByProviderId.get(messageId);
    const stats = campaignId ? resultsByCampaign.get(campaignId) : null;
    if (stats) stats.opened++;
  }
  for (const messageId of clickedMessages) {
    const campaignId = campaignByProviderId.get(messageId);
    const stats = campaignId ? resultsByCampaign.get(campaignId) : null;
    if (stats) stats.clicked++;
  }
  return NextResponse.json({
    provider: getTransactionalEmailConfig(),
    schedulerConfigured: Boolean((process.env.EMAIL_CAMPAIGN_SCHEDULER_SECRET || '').trim().length >= 32),
    audienceCounts: { newsletter: newsletter.size, waitlist: waitlist.size },
    tasteAudienceCounts,
    tasteAudienceWarning: tasteAudienceResult.error
      ? 'Taste-based targeting is temporarily unavailable. Only newsletter and waitlist campaigns can be sent.'
      : undefined,
    welcomeTemplate,
    products: ((productsResult.data || []) as unknown as StudioProduct[])
      .filter(isStorefrontProductVisible)
      .filter(product => Boolean(variantFor(product)))
      .map(product => ({ ...product, price: Number(product.price), stock: Number(product.stock || 0) })),
    testMessages: (testMessages || []).map(message => {
      const event = message.provider_message_id
        ? latestTestEventByMessage.get(message.provider_message_id)
        : undefined;
      return {
        ...message,
        status: event?.event_type.replace(/^email\./, '') || message.status,
        updated_at: event?.provider_created_at || message.updated_at
      };
    }),
    testHistoryWarning,
    campaigns: campaigns.map(campaign => ({
      ...campaign,
      metrics: resultsByCampaign.get(campaign.id) || { sent: campaign.sent_count || 0, failed: campaign.failed_count || 0, opened: 0, clicked: 0 }
    }))
  }, { headers: { 'Cache-Control': 'private, no-store, max-age=0' } });
}

export async function POST(request: Request) {
  const schedulerRequest = isAuthorizedScheduler(request);
  if (!schedulerRequest && !isSameOriginRequest(request)) {
    return NextResponse.json({ error: 'Same-origin request required.' }, { status: 403 });
  }
  let database: AdminDatabase;
  let sentBy: string;
  if (schedulerRequest) {
    const serviceDatabase = createServerSupabaseClient();
    if (!serviceDatabase) {
      return NextResponse.json({ error: 'Email database access is not configured.' }, { status: 503 });
    }
    database = serviceDatabase;
    sentBy = 'Scheduled Mailhouse';
  } else {
    const access = await authorize();
    if ('response' in access) return access.response;
    database = access.database;
    sentBy = access.session.email || access.session.role;
  }
  let body: Record<string, unknown>;
  try {
    const value: unknown = await request.json();
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return NextResponse.json({ error: 'A valid campaign request is required.' }, { status: 400 });
    }
    body = value as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'A valid campaign request is required.' }, { status: 400 });
  }
  const action = body.action;
  if (!['save_welcome_template', 'save_draft', 'send_test', 'send_campaign', 'schedule_campaign', 'cancel_scheduled_campaign', 'send_scheduled_campaign'].includes(String(action))) {
    return NextResponse.json({ error: 'Choose a valid Mailhouse action.' }, { status: 400 });
  }
  if (schedulerRequest !== (action === 'send_scheduled_campaign')) {
    return NextResponse.json({ error: 'Scheduled campaign execution is not authorized.' }, { status: 403 });
  }
  if (action === 'save_welcome_template') {
    const template = parseWaitlistWelcomeTemplate(body.template);
    if (!template) {
      return NextResponse.json({ error: 'Complete each waitlist welcome template field within its length limit.' }, { status: 400 });
    }
    const { error } = await database.from('settings').upsert({
      key: 'waitlist_welcome_template',
      value: template,
      is_published: true,
      updated_at: new Date().toISOString()
    }, { onConflict: 'key' });
    if (error) {
      console.error('[Mailhouse] Waitlist welcome template could not be saved:', error);
      return NextResponse.json({ error: 'Waitlist welcome template could not be saved.' }, { status: 503 });
    }
    return NextResponse.json({ saved: true, welcomeTemplate: template }, { headers: { 'Cache-Control': 'private, no-store' } });
  }
  if (action === 'cancel_scheduled_campaign') {
    const campaignId = cleanText(body.campaignId, 36);
    if (!UUID_PATTERN.test(campaignId)) {
      return NextResponse.json({ error: 'A valid scheduled campaign is required.' }, { status: 400 });
    }
    const { data: cancelled, error } = await database.from('message_campaigns')
      .update({
        status: 'Draft',
        scheduled_at: null,
        schedule_claimed_at: null,
        error_message: null,
        updated_at: new Date().toISOString()
      })
      .eq('id', campaignId).eq('channel', 'email').eq('status', 'Scheduled')
      .select('id').maybeSingle();
    if (error) {
      console.error('[Mailhouse] Scheduled campaign could not be cancelled:', error);
      return NextResponse.json({ error: 'Scheduled campaign could not be cancelled.' }, { status: 503 });
    }
    if (!cancelled) {
      return NextResponse.json({ error: 'This campaign has already started or is no longer scheduled.' }, { status: 409 });
    }
    return NextResponse.json({ cancelled: true, campaignId });
  }
  let scheduledCampaign: {
    id: string;
    status: string;
    design_config: unknown;
    schedule_claimed_at: string | null;
  } | null = null;
  if (action === 'send_scheduled_campaign') {
    const campaignId = cleanText(body.campaignId, 36);
    if (!UUID_PATTERN.test(campaignId)) {
      return NextResponse.json({ error: 'A valid scheduled campaign is required.' }, { status: 400 });
    }
    const { data, error } = await database.from('message_campaigns')
      .select('id,status,design_config,schedule_claimed_at')
      .eq('id', campaignId).eq('channel', 'email').maybeSingle();
    if (error) {
      console.error('[Mailhouse] Scheduled campaign could not be loaded:', error);
      return NextResponse.json({ error: 'Scheduled campaign could not be loaded.' }, { status: 503 });
    }
    if (!data || data.status !== 'Sending' || !data.schedule_claimed_at
      || Date.now() - Date.parse(data.schedule_claimed_at) > 30 * 60 * 1000) {
      return NextResponse.json({ error: 'Scheduled campaign is not currently claimed for sending.' }, { status: 409 });
    }
    scheduledCampaign = data;
  }
  const designInput = scheduledCampaign ? scheduledCampaign.design_config : body.design;
  const isSavingDraft = action === 'save_draft';
  const isSendingTest = action === 'send_test';
  if (!isSavingDraft && !isSendingTest) {
    const issues = getMailhouseCampaignDesignIssues(designInput, getPublicBaseUrl());
    if (issues.length) {
      return NextResponse.json({
        error: `Fix these campaign fields before sending: ${issues.join(', ')}.`
      }, { status: 400 });
    }
  }
  const design = parseMailhouseCampaignDesign(designInput, getPublicBaseUrl(), isSavingDraft || isSendingTest);
  if (!design) {
    return NextResponse.json({
      error: isSavingDraft
        ? 'Draft contains invalid settings. Check the audience, theme, product selection, and HTTPS links.'
        : 'Campaign design contains invalid settings. Refresh the studio and check the campaign fields.'
    }, { status: 400 });
  }
  const { data: rawProducts, error: productError } = !isSavingDraft && design.productIds.length
    ? await database.from('products').select(PRODUCT_COLUMNS).in('id', design.productIds)
    : { data: [], error: null };
  if (productError) {
    console.error('[Mailhouse] Product selection could not be verified:', productError);
    return NextResponse.json({ error: 'Could not verify selected products against the live catalogue.' }, { status: 503 });
  }
  const selectedProducts = ((rawProducts || []) as unknown as StudioProduct[])
    .filter(isStorefrontProductVisible)
    .map(product => ({ product, variant: variantFor(product) }))
    .filter((entry): entry is { product: StudioProduct; variant: NonNullable<ReturnType<typeof variantFor>> } => Boolean(entry.variant));
  if (!isSavingDraft && selectedProducts.length !== design.productIds.length) {
    return NextResponse.json({ error: 'A selected product is no longer available. Refresh the catalogue and select available products.' }, { status: 409 });
  }

  const origin = getPublicBaseUrl();
  const testPreviewDesign = (): StudioDesign => ({
    ...design,
    subject: design.subject || 'Campaign preview',
    headline: design.headline || 'Campaign headline preview',
    story: design.story || 'This test email previews your current campaign design.',
    businessAddress: design.businessAddress || 'Add your business postal address before sending to your audience.'
  });
  const htmlFor = (email: string, name: string, isTest = false, trackingCampaignId?: string) => renderCampaign({
    design: isTest ? testPreviewDesign() : design,
    products: selectedProducts.map(({ product, variant }) => ({ product, price: variant.price, size: variant.size })),
    origin,
    recipientName: name,
    unsubscribeUrl: `${origin}/newsletter/unsubscribe?token=${encodeURIComponent(createMarketingUnsubscribeToken(email))}`,
    isTest,
    trackingCampaignId
  });
  const trackedTextUrl = (destination: string, content: string, trackingCampaignId?: string) => {
    const url = new URL(destination, origin);
    if (url.origin !== new URL(origin).origin) {
      throw new Error('Email campaign links must remain on this site.');
    }
    if (!trackingCampaignId) return url.toString();
    return buildCampaignTrackingLink({
      origin,
      destination: `${url.pathname}${url.search}${url.hash}`,
      source: 'email',
      medium: 'email',
      campaign: normalizeCampaignLabel(design.subject, 120) || 'mailhouse-campaign',
      content,
      id: trackingCampaignId
    });
  };
  const textFor = (email: string, isTest = false, trackingCampaignId?: string) => [
    isTest ? '[TEST EMAIL — not sent to subscribers]' : '',
    design.headline || (isTest ? 'Campaign headline preview' : ''),
    design.story || (isTest ? 'This test email previews your current campaign design.' : ''),
    design.offer,
    design.businessAddress || (isTest ? 'Add your business postal address before sending to your audience.' : ''),
    ...selectedProducts.map(({ product, variant }) => `${product.name}${variant.size ? ` (${variant.size})` : ''} — KSh ${Math.round(variant.price).toLocaleString('en-KE')} ${trackedTextUrl(`/shop/${product.id}`, `product-${product.id}`, trackingCampaignId)}`),
    `${design.ctaLabel}: ${design.ctaUrl ? trackedTextUrl(design.ctaUrl, 'campaign-cta', trackingCampaignId) : ''}`,
    `${origin}/newsletter/unsubscribe?token=${encodeURIComponent(createMarketingUnsubscribeToken(email))}`
  ].filter(Boolean).join('\n\n');

  if (action === 'save_draft') {
    const draftValues = {
      name: design.subject,
      email_subject: design.subject,
      preview_text: design.previewText,
      html_content: htmlFor('preview@example.com', 'there'),
      design_config: design,
      status: 'Draft',
      sent_count: 0,
      failed_count: 0,
      recipient_count: 0,
      open_count: 0,
      attributed_revenue: 0,
      channel: 'email',
      message: design.story,
      sent_by: sentBy,
      scheduled_at: null,
      schedule_claimed_at: null,
      error_message: null,
      updated_at: new Date().toISOString()
    };
    const draftId = cleanText(body.draftId, 36);
    if (draftId && !UUID_PATTERN.test(draftId)) {
      return NextResponse.json({ error: 'A valid draft is required.' }, { status: 400 });
    }
    const draftResult = draftId
      ? await database.from('message_campaigns').update(draftValues)
        .eq('id', draftId).eq('channel', 'email').eq('status', 'Draft')
        .select('id').maybeSingle()
      : await database.from('message_campaigns').insert(draftValues).select('id').single();
    const { data: draft, error } = draftResult;
    if (error) {
      console.error('[Mailhouse] Could not save campaign draft:', error);
      return NextResponse.json({
        error: missingStudioMigration(error)
          ? 'Run supabase/MAILHOUSE_CAMPAIGN_STUDIO_MIGRATION.sql, then supabase/MAILHOUSE_CAMPAIGN_SCHEDULER_MIGRATION.sql before saving drafts.'
          : 'Campaign draft could not be saved.'
      }, { status: 503 });
    }
    if (!draft) {
      return NextResponse.json({ error: 'Draft is no longer editable. Open it again from the Drafts folder.' }, { status: 409 });
    }
    return NextResponse.json({ saved: true, campaignId: draft.id });
  }

  if (action === 'schedule_campaign') {
    const scheduledAt = normalizeMailhouseScheduledAt(body.scheduledAt);
    if (!scheduledAt) {
      return NextResponse.json({
        error: 'Choose a send time at least 5 minutes from now and within the next 90 days.'
      }, { status: 400 });
    }
    const config = getTransactionalEmailConfig();
    if (!config.configured || !config.from) {
      return NextResponse.json({ error: 'Configure RESEND_API_KEY and a verified RESEND_FROM_EMAIL before scheduling email.' }, { status: 503 });
    }
    const scheduledValues = {
      name: design.subject,
      email_subject: design.subject,
      preview_text: design.previewText,
      html_content: htmlFor('preview@example.com', 'there'),
      design_config: design,
      status: 'Scheduled',
      sent_count: 0,
      failed_count: 0,
      recipient_count: 0,
      open_count: 0,
      attributed_revenue: 0,
      channel: 'email',
      message: design.story,
      sent_by: sentBy,
      scheduled_at: scheduledAt,
      schedule_claimed_at: null,
      error_message: null,
      updated_at: new Date().toISOString()
    };
    const draftId = cleanText(body.draftId, 36);
    if (draftId && !UUID_PATTERN.test(draftId)) {
      return NextResponse.json({ error: 'A valid draft is required.' }, { status: 400 });
    }
    const scheduledResult = draftId
      ? await database.from('message_campaigns').update(scheduledValues)
        .eq('id', draftId).eq('channel', 'email').eq('status', 'Draft')
        .select('id').maybeSingle()
      : await database.from('message_campaigns').insert(scheduledValues).select('id').single();
    const { data: scheduled, error } = scheduledResult;
    if (error) {
      console.error('[Mailhouse] Campaign could not be scheduled:', error);
      return NextResponse.json({
        error: missingStudioMigration(error)
          ? 'Run supabase/MAILHOUSE_CAMPAIGN_SCHEDULER_MIGRATION.sql before scheduling campaigns.'
          : 'Campaign could not be scheduled.'
      }, { status: 503 });
    }
    if (!scheduled) {
      return NextResponse.json({ error: 'Draft is no longer editable. Open it again from the Drafts folder.' }, { status: 409 });
    }
    return NextResponse.json({ scheduled: true, campaignId: scheduled.id, scheduledAt });
  }

  if (action === 'send_test') {
    const testEmail = cleanText(body.testEmail, 254).toLowerCase();
    if (!EMAIL_PATTERN.test(testEmail)) {
      return NextResponse.json({ error: 'Enter a valid address for the test email.' }, { status: 400 });
    }
    const config = getTransactionalEmailConfig();
    if (!config.configured || !config.from) {
      return NextResponse.json({ error: 'Configure RESEND_API_KEY and a verified RESEND_FROM_EMAIL in the server environment before sending tests.' }, { status: 503 });
    }
    const testSubject = `[TEST] ${design.subject || 'Campaign preview'}`;
    const { data: log, error: logError } = await database.from('email_command_center_messages').insert({
      recipient_email: testEmail,
      subject: testSubject,
      message: 'Mailhouse campaign preview test.',
      category: 'studio_test',
      status: 'sending',
      sent_by: sentBy
    }).select('id').single();
    if (logError) {
      console.error('[Mailhouse] Could not create test message audit:', logError);
      return NextResponse.json({ error: 'The test email audit record could not be created. Run the required email migrations.' }, { status: 503 });
    }
    try {
      const result = await sendTransactionalEmail({
        from: config.from,
        to: testEmail,
        subject: testSubject,
        text: textFor(testEmail, true),
        html: htmlFor(testEmail, 'there', true),
        idempotencyKey: `mailhouse-test-${log.id}`
      });
      const { error: updateError } = await database.from('email_command_center_messages')
        .update({ status: 'sent', provider_message_id: result.messageId || null, updated_at: new Date().toISOString() })
        .eq('id', log.id)
        .eq('status', 'sending');
      if (updateError) {
        console.error('[Mailhouse] Test email sent but audit update failed:', updateError);
        return NextResponse.json({ error: 'Test email was sent, but its delivery record could not be updated. Check Email Command Center before retrying.', sent: true }, { status: 502 });
      }
      return NextResponse.json({
        sent: true,
        provider: result.provider,
        messageId: result.messageId,
        destination: testEmail
      });
    } catch (error) {
      const detail = error instanceof Error ? error.message : 'Email provider could not send the test.';
      const { error: updateError } = await database.from('email_command_center_messages')
        .update({ status: 'failed', error_message: detail.slice(0, 1000), updated_at: new Date().toISOString() })
        .eq('id', log.id);
      if (updateError) console.error('[Mailhouse] Failed test email audit update:', updateError);
      return NextResponse.json({ error: detail }, { status: 502 });
    }
  }

  const config = getTransactionalEmailConfig();
  if (!config.configured || !config.from) {
    return NextResponse.json({ error: 'Configure RESEND_API_KEY and a verified RESEND_FROM_EMAIL in the server environment before sending campaigns.' }, { status: 503 });
  }
  const subscriberResult = design.audience === 'waitlist'
    ? await loadWaitlistRows(database)
    : await loadNewsletterRows(database);
  if (subscriberResult.error || !subscriberResult.rows) {
    console.error('[Mailhouse] Could not query the opted-in audience:', subscriberResult.error);
    return NextResponse.json({ error: 'The selected consented audience could not be verified.' }, { status: 503 });
  }
  const deduplicatedEmails = [...new Set(subscriberResult.rows
    .map(item => item.email.trim().toLowerCase())
    .filter(email => EMAIL_PATTERN.test(email)))];
  if (!deduplicatedEmails.length) {
    return NextResponse.json({ error: 'There are no active opted-in contacts in this audience.' }, { status: 409 });
  }
  const suppressionCheck = await loadSuppressedEmails(database, deduplicatedEmails);
  if (suppressionCheck.error) {
    console.error('[Mailhouse] Could not check bounce/complaint suppressions:', suppressionCheck.error);
    return NextResponse.json({ error: 'Could not verify email suppressions. No campaign was sent.' }, { status: 503 });
  }
  const suppressedEmails = suppressionCheck.suppressed || new Set<string>();
  const unsuppressedEmails = deduplicatedEmails.filter(email => !suppressedEmails.has(email));
  let recipients = unsuppressedEmails;
  if (design.audience === 'taste') {
    const tasteCategory = design.tasteCategory;
    if (!tasteCategory) {
      return NextResponse.json({ error: 'Choose a valid customer interest before sending.' }, { status: 400 });
    }
    const tasteAudienceResult = await loadTasteAudiences(database, unsuppressedEmails);
    if (tasteAudienceResult.error) {
      console.error('[Mailhouse] Could not verify consented customer taste audience:', tasteAudienceResult.error);
      return NextResponse.json({ error: 'Could not verify analytics, personalization, and marketing consent for this audience. No campaign was sent.' }, { status: 503 });
    }
    recipients = [...(tasteAudienceResult.audiences.get(tasteCategory)?.values() || [])];
    if (!isMailhouseTasteAudienceSafe(recipients.length)) {
      return NextResponse.json({ error: 'This taste audience is too small to send safely. Choose another interest or the full opted-in newsletter.' }, { status: 409 });
    }
  }
  if (!recipients.length) return NextResponse.json({ error: 'Every contact in this audience is suppressed.' }, { status: 409 });

  const draftId = action === 'send_campaign' ? cleanText(body.draftId, 36) : '';
  if (draftId && !UUID_PATTERN.test(draftId)) {
    return NextResponse.json({ error: 'A valid draft is required.' }, { status: 400 });
  }
  const campaignValues = {
    name: design.subject,
    email_subject: design.subject,
    preview_text: design.previewText,
    html_content: htmlFor('preview@example.com', 'there'),
    design_config: design,
    status: 'Sending',
    sent_count: 0,
    failed_count: 0,
    recipient_count: recipients.length,
    open_count: 0,
    attributed_revenue: 0,
    channel: 'email',
    message: design.story,
    sent_by: sentBy,
    error_message: null,
    updated_at: new Date().toISOString()
  };
  let campaignId: string | null = scheduledCampaign?.id || null;
  let campaignError: { message: string } | null = null;
  if (scheduledCampaign) {
    const { data, error } = await database.from('message_campaigns')
      .update({ ...campaignValues, status: 'Sending', recipient_count: recipients.length })
      .eq('id', scheduledCampaign.id).eq('status', 'Sending')
      .select('id').maybeSingle();
    campaignId = data?.id || null;
    campaignError = error || null;
    if (!campaignId && !campaignError) {
      return NextResponse.json({ error: 'Scheduled campaign is no longer available to send.' }, { status: 409 });
    }
  } else if (draftId) {
    const { data, error } = await database.from('message_campaigns')
      .update({
        ...campaignValues,
        status: 'Sending',
        recipient_count: recipients.length,
        scheduled_at: null,
        schedule_claimed_at: null
      })
      .eq('id', draftId).eq('channel', 'email').eq('status', 'Draft')
      .select('id').maybeSingle();
    campaignId = data?.id || null;
    campaignError = error || null;
    if (!campaignId && !campaignError) {
      return NextResponse.json({ error: 'Draft is no longer available to send.' }, { status: 409 });
    }
  } else {
    const { data, error } = await database.from('message_campaigns')
      .insert({ ...campaignValues, status: 'Sending', recipient_count: recipients.length, schedule_claimed_at: null })
      .select('id').single();
    campaignId = data?.id || null;
    campaignError = error || null;
  }
  if (campaignError || !campaignId) {
    console.error('[Mailhouse] Could not create campaign record:', campaignError);
    return NextResponse.json({ error: 'Campaign could not be recorded; no emails were sent.' }, { status: 503 });
  }

  let delivered = 0;
  let failed = 0;
  let auditError: string | null = null;
  for (let offset = 0; offset < recipients.length; offset += 50) {
    const batch = recipients.slice(offset, offset + 50);
    const existingResult = await database.from('message_campaign_deliveries')
      .select('id,recipient_email,status,provider_message_id')
      .eq('campaign_id', campaignId)
      .in('recipient_email', batch);
    if (existingResult.error) {
      auditError = existingResult.error.message;
      failed += batch.length;
      console.error('[Mailhouse] Existing delivery results could not be loaded:', existingResult.error);
      break;
    }
    const existingByEmail = new Map((existingResult.data || [])
      .filter(row => row.recipient_email)
      .map(row => [row.recipient_email as string, row]));
    const alreadyAccepted = batch.filter(email => {
      const existing = existingByEmail.get(email);
      return existing?.status === 'sent' && Boolean(existing.provider_message_id);
    });
    delivered += alreadyAccepted.length;
    const pendingBatch = batch.filter(email => !alreadyAccepted.includes(email));
    const results = await Promise.all(pendingBatch.map(async email => {
      try {
        const result = await sendTransactionalEmail({
          from: config.from,
          to: email,
          subject: design.subject,
          text: textFor(email, false, campaignId),
          html: htmlFor(email, 'there', false, campaignId),
          idempotencyKey: `mailhouse-${campaignId}-${createHash('sha256').update(email).digest('hex').slice(0, 40)}`
        });
        return { error: null, messageId: result.messageId };
      } catch (error) {
        return { error: error instanceof Error ? error.message : 'Email provider rejected the message.', messageId: null };
      }
    }));
    delivered += results.filter(result => !result.error).length;
    failed += results.filter(result => Boolean(result.error)).length;
    const deliveryRows = pendingBatch.map((email, index) => ({
      campaign_id: campaignId,
      recipient_email: email,
      status: results[index].error ? 'failed' : 'sent',
      error_message: results[index].error,
      provider_message_id: results[index].messageId || null,
      created_at: new Date().toISOString()
    }));
    const existingRows = deliveryRows.filter(row => existingByEmail.has(row.recipient_email));
    const newRows = deliveryRows.filter(row => !existingByEmail.has(row.recipient_email));
    const insertResult = newRows.length
      ? await database.from('message_campaign_deliveries').insert(newRows)
      : { error: null };
    const updateResults = await Promise.all(existingRows.map(row =>
      database.from('message_campaign_deliveries')
        .update({
          status: row.status,
          error_message: row.error_message,
          provider_message_id: row.provider_message_id,
          created_at: row.created_at
        })
        .eq('id', existingByEmail.get(row.recipient_email)?.id)
    ));
    const deliveryError = insertResult.error || updateResults.find(result => result.error)?.error;
    if (deliveryError) {
      auditError = deliveryError.message;
      console.error('[Mailhouse] Delivery log write failed after send attempt:', deliveryError);
      break;
    }
  }
  if (auditError && delivered + failed < recipients.length) failed += recipients.length - delivered - failed;
  const status = auditError || failed ? delivered ? 'Partial' : 'Failed' : 'Sent';
  const { error: campaignUpdateError } = await database.from('message_campaigns').update({
    status,
    sent_count: delivered,
    failed_count: failed,
    sent_at: new Date().toISOString(),
    schedule_claimed_at: null,
    error_message: auditError || (failed ? `${failed} email(s) were not accepted by Resend.` : null),
    updated_at: new Date().toISOString()
  }).eq('id', campaignId);
  if (campaignUpdateError) {
    console.error('[Mailhouse] Campaign was attempted but summary update failed:', campaignUpdateError);
    return NextResponse.json({ error: 'Emails were attempted but the campaign summary could not be saved. Check campaign history before retrying.', delivered, campaignId }, { status: 502 });
  }
  if (auditError || failed) {
    const result = {
      sent: delivered > 0,
      provider: 'Resend',
      status,
      error: `Campaign partially completed: ${delivered} sent, ${failed} failed${auditError ? `; delivery audit issue: ${auditError}` : ''}.`,
      delivered, failed, campaignId
    };
    return NextResponse.json(result, { status: action === 'send_scheduled_campaign' ? 200 : 502 });
  }
  return NextResponse.json({ sent: true, provider: 'Resend', status: 'Sent', delivered, failed, campaignId });
}
