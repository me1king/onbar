import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { cookies } from 'next/headers';
import { verifySessionCookie } from '@/lib/adminAuth';
import { isSameOriginRequest } from '@/lib/adminAccess.server';
import { createMarketingUnsubscribeToken } from '@/lib/marketingUnsubscribe';
import { getTransactionalEmailConfig, sendTransactionalEmail } from '@/lib/jmsurfMail.server';
import type { CustomerNotificationChannel } from '@/lib/customerMessaging';
import { renderWaitlistCampaignEmail } from '@/lib/lifecycleEmailPreviews';

export const dynamic = 'force-dynamic';

const statuses = ['WAITLIST', 'INVITED', 'NOTIFIED', 'CONVERTED', 'UNSUBSCRIBED'] as const;
const rewardPaths = ['wine', 'adventure', 'music'] as const;
const fields = 'id,full_name,email,phone,country,county,city,area,landmark,location_verified,location_accuracy_m,service_area_status,email_updates_consent,email_updates_consent_at,sms_consent,sms_consent_at,whatsapp_consent,whatsapp_consent_at,preferred_contact_method,product_interests,reward_path,order_frequency,age_group,age_confirmed,age_confirmed_at,referral_code,referred_by_code,campaign,landing_page,consent_version,source,status,user_id,converted_to_user,account_created_at,first_order_id,first_order_at,gift_order_item_id,notified_at,created_at,updated_at,unsubscribed_at';

async function loadReferralAnalytics(database: ReturnType<typeof getDatabase>) {
  if (!database) throw new Error('Waitlist database access is not configured.');
  const members: Array<{
    id: string;
    full_name: string | null;
    email: string;
    referral_code: string | null;
    referred_by_code: string | null;
    converted_to_user: string | null;
    country: string;
    county: string;
    city: string;
    area: string;
  }> = [];
  const credits: Array<{
    id: string;
    referrer_id: string;
    invitee_id: string;
    token_amount: number;
    generation: number;
    created_at: string;
  }> = [];

  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await database.from('market_waitlist')
      .select('id,full_name,email,referral_code,referred_by_code,converted_to_user,country,county,city,area')
      .order('created_at', { ascending: true })
      .order('id', { ascending: true })
      .range(offset, offset + 999);
    if (error) throw error;
    members.push(...data);
    if (data.length < 1000) break;
  }

  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await database.from('waitlist_referral_credits')
      .select('id,referrer_id,invitee_id,token_amount,generation,created_at')
      .order('created_at', { ascending: true })
      .order('id', { ascending: true })
      .range(offset, offset + 999);
    if (error) throw error;
    credits.push(...data);
    if (data.length < 1000) break;
  }

  const memberById = new Map(members.map(member => [member.id, member]));
  const convertedUserIds = [...new Set(members
    .map(member => member.converted_to_user)
    .filter((userId): userId is string => Boolean(userId)))];
  const turnoverByUser = new Map<string, number>();
  for (let start = 0; start < convertedUserIds.length; start += 200) {
    const userIds = convertedUserIds.slice(start, start + 200);
    for (let offset = 0; ; offset += 1000) {
      const { data, error } = await database.from('orders')
        .select('user_id,total_price')
        .in('user_id', userIds)
        .in('status', ['Delivered', 'Completed'])
        .order('id', { ascending: true })
        .range(offset, offset + 999);
      if (error) throw error;
      for (const order of data) {
        const amount = Number(order.total_price || 0);
        if (Number.isFinite(amount) && amount > 0) {
          turnoverByUser.set(order.user_id, (turnoverByUser.get(order.user_id) || 0) + amount);
        }
      }
      if (data.length < 1000) break;
    }
  }

  const leaderboard = new Map<string, {
    referrerId: string;
    name: string;
    referralCode: string;
    directReferrals: number;
    networkReferrals: number;
    positiveTurnoverReferrals: number;
    turnover: number;
    pointsEarned: number;
  }>();
  const referralCredits = credits.map(credit => {
    const referrer = memberById.get(credit.referrer_id);
    const invitee = memberById.get(credit.invitee_id);
    const turnover = invitee?.converted_to_user
      ? turnoverByUser.get(invitee.converted_to_user) || 0
      : 0;
    const aggregate = leaderboard.get(credit.referrer_id) || {
      referrerId: credit.referrer_id,
      name: referrer?.full_name || referrer?.email || credit.referrer_id,
      referralCode: referrer?.referral_code || '',
      directReferrals: 0,
      networkReferrals: 0,
      positiveTurnoverReferrals: 0,
      turnover: 0,
      pointsEarned: 0
    };
    aggregate.networkReferrals += 1;
    if (credit.generation === 1) aggregate.directReferrals += 1;
    if (turnover > 0) aggregate.positiveTurnoverReferrals += 1;
    aggregate.turnover += turnover;
    aggregate.pointsEarned += Number(credit.token_amount || 0);
    leaderboard.set(credit.referrer_id, aggregate);
    return {
      id: credit.id,
      referrerId: credit.referrer_id,
      referrerName: aggregate.name,
      inviteeId: credit.invitee_id,
      inviteeName: invitee?.full_name || invitee?.email || credit.invitee_id,
      inviteeEmail: invitee?.email || '',
      depth: credit.generation,
      points: credit.token_amount,
      turnover,
      country: invitee?.country || '',
      county: invitee?.county || '',
      city: invitee?.city || '',
      area: invitee?.area || '',
      createdAt: credit.created_at
    };
  });

  const referrers = [...leaderboard.values()]
    .sort((left, right) =>
      right.positiveTurnoverReferrals - left.positiveTurnoverReferrals
      || right.turnover - left.turnover
      || right.directReferrals - left.directReferrals
    );
  const knownReferralCodes = new Set(members
    .flatMap(member => member.referral_code ? [member.referral_code.toLowerCase()] : []));
  const directReferralInvitees = members.filter(member =>
    member.referred_by_code && knownReferralCodes.has(member.referred_by_code.toLowerCase())
  );
  const creditedDirectInvitees = new Set(credits
    .filter(credit => credit.generation === 1)
    .map(credit => credit.invitee_id));
  const uncreditedDirectReferrals = directReferralInvitees
    .filter(invitee => !creditedDirectInvitees.has(invitee.id)).length;
  return { referrers, credits: referralCredits, uncreditedDirectReferrals };
}

async function loadWaitlistStats(database: ReturnType<typeof getDatabase>) {
  if (!database) throw new Error('Waitlist database access is not configured.');
  const stats = {
    total: 0,
    inArea: 0,
    outsideArea: 0,
    unknownArea: 0,
    emailOptIns: 0,
    smsOptIns: 0,
    whatsappOptIns: 0,
    totalAreaCount: 0,
    areas: [] as Array<{ country: string; county: string; city: string; area: string; total: number; inArea: number }>,
    interests: [] as Array<{ name: string; count: number }>,
    ageGroups: [
      { group: '18_20', label: '18–20', count: 0 },
      { group: '21_24', label: '21–24', count: 0 },
      { group: '25_34', label: '25–34', count: 0 },
      { group: '35_44', label: '35–44', count: 0 },
      { group: '45_plus', label: '45+', count: 0 }
    ],
    rewardPaths: [
      { path: 'wine', label: 'Wine tastings & curated gifts', count: 0 },
      { path: 'adventure', label: 'Hosted adventures for two', count: 0 },
      { path: 'music', label: 'Soul Fest ticket draw', count: 0 }
    ]
  };
  const areaCounts = new Map<string, { country: string; county: string; city: string; area: string; total: number; inArea: number }>();
  const interestCounts = new Map<string, number>();
  const ageGroups = new Map(stats.ageGroups.map(group => [group.group, group]));
  const { data: siteContent, error: contentError } = await database.from('waitlist_site_content')
    .select('campaign_settings')
    .eq('id', 'default')
    .maybeSingle();
  if (contentError) {
    console.warn('[AdminWaitlist] Could not read experience card labels; using standard labels:', contentError);
  } else {
    const campaign = siteContent?.campaign_settings as { experiences?: unknown } | null;
    if (Array.isArray(campaign?.experiences)) {
      const labelByPath = new Map(campaign.experiences.flatMap(experience => {
        if (!experience || typeof experience !== 'object') return [];
        const item = experience as { id?: unknown; title?: unknown };
        return typeof item.id === 'string' && typeof item.title === 'string'
          ? [[item.id, item.title] as const]
          : [];
      }));
      for (const path of stats.rewardPaths) path.label = labelByPath.get(path.path) || path.label;
    }
  }
  const rewardPaths = new Map(stats.rewardPaths.map(path => [path.path, path]));

  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await database.from('market_waitlist')
      .select('country,county,city,area,service_area_status,email_updates_consent,sms_consent,whatsapp_consent,status,age_group,reward_path,product_interests')
      .order('created_at', { ascending: true })
      .order('id', { ascending: true })
      .range(offset, offset + 999);
    if (error) throw error;

    for (const member of data) {
      stats.total += 1;
      if (member.service_area_status === 'in_area') stats.inArea += 1;
      else if (member.service_area_status === 'outside_area') stats.outsideArea += 1;
      else stats.unknownArea += 1;

      if (member.status !== 'UNSUBSCRIBED') {
        if (member.email_updates_consent) stats.emailOptIns += 1;
        if (member.sms_consent) stats.smsOptIns += 1;
        if (member.whatsapp_consent) stats.whatsappOptIns += 1;
      }

      const areaKey = JSON.stringify([member.country, member.county, member.city, member.area]);
      const area = areaCounts.get(areaKey) || {
        country: member.country || '',
        county: member.county || '',
        city: member.city || '',
        area: member.area || '',
        total: 0,
        inArea: 0
      };
      area.total += 1;
      if (member.service_area_status === 'in_area') area.inArea += 1;
      areaCounts.set(areaKey, area);

      const ageGroup = ageGroups.get(member.age_group || '');
      if (ageGroup) ageGroup.count += 1;
      const rewardPath = rewardPaths.get(member.reward_path || '');
      if (rewardPath) rewardPath.count += 1;
      for (const interest of member.product_interests || []) {
        interestCounts.set(interest, (interestCounts.get(interest) || 0) + 1);
      }
    }

    if (data.length < 1000) break;
  }

  stats.totalAreaCount = areaCounts.size;
  stats.areas = [...areaCounts.values()]
    .sort((left, right) => right.total - left.total || left.area.localeCompare(right.area))
    .slice(0, 500);
  stats.interests = [...interestCounts]
    .map(([name, count]) => ({ name, count }))
    .sort((left, right) => right.count - left.count || left.name.localeCompare(right.name));
  return stats;
}

async function loadPreciseDemandLocations(database: ReturnType<typeof getDatabase>) {
  if (!database) throw new Error('Waitlist database access is not configured.');
  const cells = new Map<string, { latitude: number; longitude: number; signups: number; accuracyTotalM: number }>();
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await database.from('waitlist_demand_locations')
      .select('latitude,longitude,accuracy_m')
      .order('latitude', { ascending: true })
      .order('longitude', { ascending: true })
      .range(offset, offset + 999);
    if (error) {
      if (error.code === '42P01' || error.code === 'PGRST205') {
        console.warn('[AdminWaitlist] Precise demand map is not enabled; apply WAITLIST_DEMAND_GPS_MIGRATION.sql.');
        return { locations: [], preciseLocationOptIns: 0, setupRequired: true };
      }
      throw error;
    }

    for (const row of data) {
      const latitude = Number(row.latitude);
      const longitude = Number(row.longitude);
      const accuracyM = Number(row.accuracy_m);
      if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90
        || !Number.isFinite(longitude) || longitude < -180 || longitude > 180
        || !Number.isFinite(accuracyM) || accuracyM <= 0) continue;
      const key = `${latitude.toFixed(3)}|${longitude.toFixed(3)}`;
      const cell = cells.get(key) || { latitude, longitude, signups: 0, accuracyTotalM: 0 };
      cell.signups += 1;
      cell.accuracyTotalM += accuracyM;
      cells.set(key, cell);
    }
    if (data.length < 1000) break;
  }

  const locations = [...cells.values()].map(cell => ({
    latitude: cell.latitude,
    longitude: cell.longitude,
    signups: cell.signups,
    averageAccuracyM: Math.round(cell.accuracyTotalM / cell.signups)
  }));
  return {
    locations,
    preciseLocationOptIns: locations.reduce((total, cell) => total + cell.signups, 0),
    setupRequired: false
  };
}

async function authorize() {
  const cookieStore = await cookies();
  const session = await verifySessionCookie(cookieStore.get('admin_session')?.value);
  if (!session) return { session: null, response: NextResponse.json({ error: 'Admin access is required.' }, { status: 401 }) };
  const allowed = ['owner', 'admin'].includes(session.role.toLowerCase())
    || session.permissions.can_manage_communications === true
    || session.permissions.can_manage_customer_care === true;
  if (!allowed) return { session: null, response: NextResponse.json({ error: 'Waitlist contact access is required.' }, { status: 403 }) };
  return { session, response: null };
}

function getDatabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  return url && key
    ? createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } })
    : null;
}

function renderWaitlistJoinInvitation(message: string, name: string, signupUrl: string) {
  const personalizedMessage = message
    .replaceAll('{{name}}', name || 'there')
    .replaceAll('{{signup_link}}', signupUrl)
    .replace(/\bADD DATE\b|\bADD TIME\b|ADD PRIVATE VENUE DETAILS/gi, '');
  const cleanedMessage = personalizedMessage.trim();
  return cleanedMessage.includes(signupUrl)
    ? cleanedMessage
    : `${cleanedMessage}\n\nCreate your Online Bar account: ${signupUrl}`;
}

async function sendWaitlistJoinInvitation(input: {
  member: { id: string; full_name: string | null; email: string };
  subject: string;
  message: string;
  origin: string;
  campaignId: string;
}) {
  const config = getTransactionalEmailConfig();
  if (!config.configured || !config.from) {
    throw new Error('Email delivery is not configured. Set up a verified sender before inviting waitlist members.');
  }

  const signup = new URL('/auth', input.origin);
  signup.searchParams.set('mode', 'signup');
  signup.searchParams.set('email', input.member.email);
  signup.searchParams.set('next', '/shop');
  const signupUrl = signup.toString();
  const firstName = input.member.full_name?.trim().split(/\s+/)[0] || 'there';
  const personalizedSubject = input.subject.replaceAll('{{name}}', firstName);
  const personalizedMessage = renderWaitlistJoinInvitation(input.message, firstName, signupUrl);
  const deliveredMessage = personalizedMessage;
  const unsubscribeUrl = `${input.origin}/newsletter/unsubscribe?token=${encodeURIComponent(createMarketingUnsubscribeToken(input.member.email))}`;
  const emailResult = await sendTransactionalEmail({
    from: config.from,
    to: input.member.email,
    flowId: 'waitlist_invitation',
    subject: personalizedSubject,
    text: `${deliveredMessage}\n\nYou received this because you opted in to Online Bar event email updates. Unsubscribe: ${unsubscribeUrl}`,
    html: renderWaitlistCampaignEmail({
      subject: personalizedSubject,
      message: deliveredMessage,
      signupUrl,
      unsubscribeUrl,
      buttonLabel: 'Create account & start shopping'
    }),
    idempotencyKey: `waitlist-invite-${input.campaignId}-${input.member.id}`
  });

  return emailResult;
}

function normalizeWaitlistPhone(phone: string, country: string) {
  let digits = phone.replace(/\D/g, '');
  if (digits.startsWith('0') && country.toLowerCase() === 'kenya') digits = `254${digits.slice(1)}`;
  if (digits.length < 8 || digits.length > 15) throw new Error('The saved phone number is not valid for this channel.');
  return digits;
}

async function sendWaitlistSms(phone: string, message: string, country: string) {
  const accountSid = process.env.TWILIO_ACCOUNT_SID?.trim();
  const authToken = process.env.TWILIO_AUTH_TOKEN?.trim();
  const from = process.env.TWILIO_PHONE_NUMBER?.trim();
  if (!accountSid || !authToken || !from) {
    throw new Error('SMS is not configured. Set TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN and TWILIO_PHONE_NUMBER.');
  }
  if (message.length > 1500) throw new Error('The invitation is too long to send by SMS. Shorten the message and try again.');
  const recipient = normalizeWaitlistPhone(phone, country);
  const response = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(accountSid)}/Messages.json`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${Buffer.from(`${accountSid}:${authToken}`).toString('base64')}`,
      'Content-Type': 'application/x-www-form-urlencoded'
    },
    body: new URLSearchParams({ To: `+${recipient}`, From: from, Body: message }),
    cache: 'no-store'
  });
  if (!response.ok) {
    console.error('[AdminWaitlist] SMS provider rejected an invitation:', response.status);
    throw new Error('SMS provider rejected the invitation.');
  }
}

async function sendWaitlistWhatsApp(phone: string, name: string, message: string, country: string) {
  const token = process.env.WHATSAPP_TOKEN?.trim();
  const phoneId = process.env.WHATSAPP_PHONE_ID?.trim();
  const templateName = process.env.WHATSAPP_WAITLIST_INVITE_TEMPLATE_NAME?.trim();
  const templateLanguage = process.env.WHATSAPP_WAITLIST_INVITE_TEMPLATE_LANGUAGE?.trim() || 'en';
  if (!token || !phoneId || !templateName) {
    throw new Error('WhatsApp invitations need WHATSAPP_TOKEN, WHATSAPP_PHONE_ID and an approved WHATSAPP_WAITLIST_INVITE_TEMPLATE_NAME.');
  }
  if (!/^[a-z0-9_]{1,512}$/.test(templateName) || !/^[a-z]{2}(?:_[A-Z]{2})?$/.test(templateLanguage)) {
    throw new Error('The configured waitlist WhatsApp template name or language is invalid.');
  }
  if (message.length > 1024) throw new Error('The invitation is too long for the configured WhatsApp template. Shorten the message and try again.');
  const recipient = normalizeWaitlistPhone(phone, country);
  const response = await fetch(`https://graph.facebook.com/v23.0/${encodeURIComponent(phoneId)}/messages`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      to: recipient,
      type: 'template',
      template: {
        name: templateName,
        language: { code: templateLanguage },
        components: [{
          type: 'body',
          parameters: [
            { type: 'text', text: name || 'there' },
            { type: 'text', text: message }
          ]
        }]
      }
    }),
    cache: 'no-store'
  });
  if (!response.ok) {
    console.error('[AdminWaitlist] WhatsApp provider rejected an invitation:', response.status);
    throw new Error('WhatsApp provider rejected the invitation. Confirm the approved template matches the configured language and variables.');
  }
}

type WaitlistInviteMember = {
  id: string;
  full_name: string | null;
  email: string;
  phone: string | null;
  country: string;
  status: string;
  email_updates_consent: boolean;
  sms_consent: boolean;
  whatsapp_consent: boolean;
  unsubscribed_at: string | null;
};

async function recordWaitlistInvitation(
  database: NonNullable<ReturnType<typeof getDatabase>>,
  input: { campaignId: string; memberId: string; channel: CustomerNotificationChannel; sent: boolean; subject: string; error?: string }
) {
  const { error } = await database.from('waitlist_invitation_deliveries').insert({
    campaign_id: input.campaignId,
    waitlist_id: input.memberId,
    channel: input.channel,
    delivery_status: input.sent ? 'sent' : 'failed',
    subject: input.subject,
    error_message: input.error?.slice(0, 500) || null
  });
  if (error) throw error;
}

async function sendWaitlistInvitationToMember(input: {
  database: NonNullable<ReturnType<typeof getDatabase>>;
  member: WaitlistInviteMember;
  subject: string;
  message: string;
  origin: string;
  campaignId: string;
}) {
  const { database, member } = input;
  const emailAllowed = Boolean(
    member.email
    && member.email.includes('@')
    && member.email_updates_consent
    && member.status !== 'UNSUBSCRIBED'
    && !member.unsubscribed_at
  );
  const channels: CustomerNotificationChannel[] = [
    ...(emailAllowed ? ['email' as const] : [])
  ];
  const result = {
    sent: [] as CustomerNotificationChannel[],
    failed: [] as CustomerNotificationChannel[],
    trackingFailed: [] as CustomerNotificationChannel[],
    statusUpdateFailed: false
  };
  const signup = new URL('/auth', input.origin);
  signup.searchParams.set('mode', 'signup');
  signup.searchParams.set('next', '/shop');
  if (member.email) signup.searchParams.set('email', member.email);
  const signupUrl = signup.toString();
  const firstName = member.full_name?.trim().split(/\s+/)[0] || 'there';
  const personalizedSubject = input.subject.replaceAll('{{name}}', firstName);
  const renderedMessage = renderWaitlistJoinInvitation(input.message, firstName, signupUrl);
  const channelNotice = '\n\nWe’re sending this through Gmail for now while we finish setting up SMS and WhatsApp. Thanks for your patience.';
  const smsMessage = `${renderedMessage}${channelNotice}\n\nReply STOP to opt out of SMS updates.`;
  const whatsappMessage = `${renderedMessage}${channelNotice}`;

  for (const channel of channels) {
    try {
      if (channel === 'email') {
        const { data: suppression, error: suppressionError } = await database.from('email_suppressions')
          .select('email')
          .eq('email', member.email.trim().toLowerCase())
          .maybeSingle();
        if (suppressionError) {
          throw new Error('Email suppression status could not be verified. Check Email Command Center setup.');
        }
        if (suppression) throw new Error('This address is suppressed and cannot receive email.');
        await sendWaitlistJoinInvitation({
          member,
          subject: personalizedSubject,
          message: input.message,
          origin: input.origin,
          campaignId: input.campaignId
        });
      } else {
        if (!member.phone) throw new Error('No phone number is saved for this opted-in channel.');
        if (channel === 'sms') await sendWaitlistSms(member.phone, smsMessage, member.country);
        if (channel === 'whatsapp') {
          await sendWaitlistWhatsApp(member.phone, member.full_name || 'there', whatsappMessage, member.country);
        }
      }
      result.sent.push(channel);
    } catch (error) {
      const detail = error instanceof Error ? error.message : 'Delivery failed.';
      console.error(`[AdminWaitlist] ${channel} invitation failed for signup ${member.id}:`, error);
      try {
        await recordWaitlistInvitation(database, {
          campaignId: input.campaignId,
          memberId: member.id,
          channel,
          sent: false,
          subject: personalizedSubject,
          error: detail
        });
      } catch (trackingError) {
        console.error(`[AdminWaitlist] Could not record ${channel} invitation result for signup ${member.id}:`, trackingError);
        result.trackingFailed.push(channel);
      }
      result.failed.push(channel);
      continue;
    }

    try {
      await recordWaitlistInvitation(database, {
        campaignId: input.campaignId,
        memberId: member.id,
        channel,
        sent: true,
        subject: personalizedSubject
      });
    } catch (trackingError) {
      console.error(`[AdminWaitlist] ${channel} invitation was sent but its result could not be recorded for signup ${member.id}:`, trackingError);
      result.trackingFailed.push(channel);
    }
  }

  if (result.sent.length && member.status === 'WAITLIST') {
    const updatedAt = new Date().toISOString();
    const { data, error } = await database.from('market_waitlist')
      .update({ status: 'INVITED', notified_at: updatedAt, updated_at: updatedAt })
      .eq('id', member.id)
      .eq('status', 'WAITLIST')
      .select('id')
      .maybeSingle();
    if (error || !data) {
      result.statusUpdateFailed = true;
      console.error('[AdminWaitlist] Invitation sent but waitlist status could not be updated:', error || 'The member status changed before the invitation update.');
    }
  }
  return result;
}

function missingMigration(error: { code?: string; message?: string }) {
  return error.code === '42703' || error.code === 'PGRST204' || error.code === 'PGRST202'
    || /get_waitlist_intelligence|full_name|service_area_status|reward_path|market_waitlist/i.test(error.message || '');
}

export async function GET(request: Request) {
  const { response } = await authorize();
  if (response) return response;
  const database = getDatabase();
  if (!database) return NextResponse.json({ error: 'Waitlist database access is not configured.' }, { status: 503 });

  const params = new URL(request.url).searchParams;
  const search = (params.get('search') || '').replace(/[,%()_*]/g, '').trim().slice(0, 80);
  const status = params.get('status') || 'all';
  if (status !== 'all' && !statuses.includes(status as typeof statuses[number])) {
    return NextResponse.json({ error: 'Choose a valid waitlist status filter.' }, { status: 400 });
  }
  const rewardPath = params.get('rewardPath') || 'all';
  if (rewardPath !== 'all' && !rewardPaths.includes(rewardPath as typeof rewardPaths[number])) {
    return NextResponse.json({ error: 'Choose a valid waitlist experience filter.' }, { status: 400 });
  }
  const requestedPage = Number.parseInt(params.get('page') || '0', 10);
  const page = Number.isFinite(requestedPage) ? Math.min(100_000, Math.max(0, requestedPage)) : 0;
  const pageSize = 30;
  let query = database.from('market_waitlist').select(fields).order('created_at', { ascending: false })
    .range(page * pageSize, page * pageSize + pageSize - 1);
  if (status !== 'all' && statuses.includes(status as typeof statuses[number])) query = query.eq('status', status);
  if (rewardPath !== 'all') query = query.eq('reward_path', rewardPath);
  if (search) {
    const term = `%${search}%`;
    query = query.or(`full_name.ilike.${term},email.ilike.${term},phone.ilike.${term},city.ilike.${term},area.ilike.${term}`);
  }

  const [list, statsResult] = await Promise.all([
    query,
    loadWaitlistStats(database)
      .then(stats => ({ stats, error: null }))
      .catch(error => ({ stats: null, error }))
  ]);
  const { count: invitationsSent, error: invitationCountError } = await database
    .from('waitlist_invitation_deliveries')
    .select('id', { count: 'exact', head: true })
    .eq('delivery_status', 'sent');
  if (invitationCountError) {
    console.error('[AdminWaitlist] Could not load invitation delivery count:', invitationCountError);
  }
  const { count: eligibleInvitationCount, error: eligibleInvitationCountError } = await database
    .from('market_waitlist')
    .select('id', { count: 'exact', head: true })
    .eq('status', 'WAITLIST')
    .eq('email_updates_consent', true)
    .is('unsubscribed_at', null);
  if (eligibleInvitationCountError) {
    console.error('[AdminWaitlist] Could not count eligible invitation recipients:', eligibleInvitationCountError);
  }
  if (list.error || statsResult.error) {
    const error = list.error || statsResult.error;
    console.error('[AdminWaitlist] Could not load waitlist data:', error);
    const migrationInstructions = /account_created_at|first_order_id|first_order_at|gift_order_item_id/i.test(error.message || '')
      ? 'Apply supabase/WAITLIST_ACCOUNT_GIFT_MIGRATION.sql to the shared Supabase project, then refresh.'
      : 'Run supabase/WAITLIST_SITE_MIGRATION.sql from the WAITLIST repository after DEMAND_INTELLIGENCE_MIGRATION.sql, then refresh.';
    return NextResponse.json({
      error: missingMigration(error)
        ? migrationInstructions
        : 'Waitlist data could not be loaded. Check Supabase connectivity and permissions.'
    }, { status: 503 });
  }
  let referralAnalytics;
  try {
    referralAnalytics = await loadReferralAnalytics(database);
  } catch (error) {
    console.error('[AdminWaitlist] Could not load referral points and turnover:', error);
    return NextResponse.json({
      error: 'Waitlist referral analytics could not be loaded. Apply the latest supabase/WAITLIST_SITE_MIGRATION.sql to the shared Supabase project and confirm orders can be read.'
    }, { status: 503 });
  }
  let demandLocations;
  try {
    demandLocations = await loadPreciseDemandLocations(database);
  } catch (error) {
    console.error('[AdminWaitlist] Could not load aggregated precise demand locations:', error);
    return NextResponse.json({ error: 'Aggregated demand locations could not be loaded. Check waitlist location table access.' }, { status: 503 });
  }
  return NextResponse.json({
    contacts: list.data || [],
    stats: statsResult.stats || {},
    referralAnalytics,
    demandLocations: demandLocations.locations,
    preciseLocationOptIns: demandLocations.preciseLocationOptIns,
    demandLocationSetupRequired: demandLocations.setupRequired,
    invitationsSent: invitationCountError ? null : invitationsSent || 0,
    eligibleInvitationCount: eligibleInvitationCountError ? null : eligibleInvitationCount || 0,
    invitationTrackingSetupRequired: Boolean(invitationCountError),
    page,
    pageSize,
    hasMore: (list.data || []).length === pageSize
  }, { headers: { 'Cache-Control': 'private, no-store, max-age=0' } });
}

export async function PATCH(request: Request) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: 'Same-origin request required.' }, { status: 403 });
  }
  const { response } = await authorize();
  if (response) return response;
  let body: { id?: unknown; status?: unknown; invitationSubject?: unknown; invitationMessage?: unknown };
  try {
    body = await request.json() as typeof body;
  } catch {
    return NextResponse.json({ error: 'A valid waitlist update is required.' }, { status: 400 });
  }
  if (typeof body.id !== 'string' || !/^[0-9a-f-]{36}$/i.test(body.id)
    || typeof body.status !== 'string' || !statuses.includes(body.status as typeof statuses[number])) {
    return NextResponse.json({ error: 'Choose a valid signup and status.' }, { status: 400 });
  }
  const database = getDatabase();
  if (!database) return NextResponse.json({ error: 'Waitlist database access is not configured.' }, { status: 503 });
  if (body.status === 'INVITED') {
    return NextResponse.json({
      error: 'Status changes do not send invitations. Use the Waitlist Invitations page and press the send button.'
    }, { status: 409 });
  }

  const updatedAt = new Date().toISOString();
  const updates: { status: string; updated_at: string; notified_at?: string; unsubscribed_at?: string | null } = {
    status: body.status,
    updated_at: updatedAt
  };
  if (body.status === 'NOTIFIED') updates.notified_at = updatedAt;
  updates.unsubscribed_at = body.status === 'UNSUBSCRIBED' ? updatedAt : null;
  const { data, error } = await database.from('market_waitlist')
    .update(updates)
    .eq('id', body.id)
    .select('id,status,notified_at,unsubscribed_at,updated_at')
    .maybeSingle();
  if (error) {
    console.error('[AdminWaitlist] Could not update signup status:', error);
    return NextResponse.json({ error: 'Waitlist status could not be updated.' }, { status: 503 });
  }
  if (!data) return NextResponse.json({ error: 'That waitlist signup was not found.' }, { status: 404 });
  return NextResponse.json({ contact: data }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(request: Request) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: 'Same-origin request required.' }, { status: 403 });
  }
  const { response } = await authorize();
  if (response) return response;

  let body: { action?: unknown; id?: unknown; subject?: unknown; message?: unknown };
  try {
    body = await request.json() as typeof body;
  } catch {
    return NextResponse.json({ error: 'A valid invitation campaign is required.' }, { status: 400 });
  }
  const subject = typeof body.subject === 'string' ? body.subject.trim() : '';
  const message = typeof body.message === 'string' ? body.message.trim() : '';
  const isSingleInvitation = body.action === 'send_waitlist_invitation'
    || body.action === 'send_halloween_invitation';
  const isBulkInvitation = body.action === 'send_waitlist_invitations'
    || body.action === 'send_halloween_invitations';
  if ((!isSingleInvitation && !isBulkInvitation)
    || !subject || subject.length > 200 || !message || message.length > 5000) {
    return NextResponse.json({ error: 'Enter an invitation subject and message under 5,000 characters.' }, { status: 400 });
  }

  const database = getDatabase();
  if (!database) return NextResponse.json({ error: 'Waitlist database access is not configured.' }, { status: 503 });
  const { error: trackingSetupError } = await database
    .from('waitlist_invitation_deliveries')
    .select('id,subject', { head: true, count: 'exact' })
    .limit(0);
  if (trackingSetupError) {
    console.error('[AdminWaitlist] Invitation delivery tracking is not ready:', trackingSetupError);
    return NextResponse.json({
      error: 'Apply supabase/WAITLIST_INVITATION_DELIVERIES_MIGRATION.sql before sending invitations so delivery counts can be recorded.'
    }, { status: 503 });
  }

  if (isSingleInvitation) {
    if (typeof body.id !== 'string' || !/^[0-9a-f-]{36}$/i.test(body.id)) {
      return NextResponse.json({ error: 'Choose a valid waitlist member to invite.' }, { status: 400 });
    }
    const { data: member, error } = await database.from('market_waitlist')
      .select('id,full_name,email,phone,country,status,email_updates_consent,sms_consent,whatsapp_consent,unsubscribed_at,user_id,converted_to_user')
      .eq('id', body.id)
      .maybeSingle();
    if (error) {
      console.error('[AdminWaitlist] Could not load the selected Halloween invitee:', error);
      return NextResponse.json({ error: 'The selected waitlist member could not be loaded.' }, { status: 503 });
    }
    if (!member) return NextResponse.json({ error: 'That waitlist member was not found.' }, { status: 404 });
    if (member.status === 'CONVERTED' || member.user_id || member.converted_to_user) {
      return NextResponse.json({ error: 'This waitlist member already has a linked account.' }, { status: 409 });
    }
    if (member.status === 'UNSUBSCRIBED' || member.unsubscribed_at || !member.email_updates_consent) {
      return NextResponse.json({ error: 'This member has no active email consent, so no invitation was sent.' }, { status: 409 });
    }
    const hasValidEmail = Boolean(member.email && member.email.includes('@'));
    if (!hasValidEmail) {
      return NextResponse.json({ error: 'This waitlist member does not have a valid email address saved, so no invitation was sent.' }, { status: 409 });
    }
    const delivery = await sendWaitlistInvitationToMember({
      database,
      member,
      subject,
      message,
      origin: new URL(request.url).origin,
      campaignId: crypto.randomUUID()
    });
    if (!delivery.sent.length) {
      return NextResponse.json({
        error: `No invitation could be delivered. Failed channels: ${delivery.failed.join(', ') || 'none configured'}.`,
        invited: 0,
        sent: 0,
        failed: delivery.failed.length,
        trackingFailedChannels: delivery.trackingFailed,
        statusUpdateFailed: delivery.statusUpdateFailed
      }, { status: 503 });
    }
    return NextResponse.json({
      invited: 1,
      sent: delivery.sent.length,
      sentChannels: delivery.sent,
      failed: delivery.failed.length,
      failedChannels: delivery.failed,
      trackingFailedChannels: delivery.trackingFailed,
      statusUpdateFailed: delivery.statusUpdateFailed
    }, {
      status: delivery.failed.length || delivery.statusUpdateFailed ? 207 : 200,
      headers: { 'Cache-Control': 'no-store' }
    });
  }

  const members: WaitlistInviteMember[] = [];
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await database.from('market_waitlist')
      .select('id,full_name,email,phone,country,status,email_updates_consent,sms_consent,whatsapp_consent,unsubscribed_at')
      .eq('status', 'WAITLIST')
      .order('id')
      .range(offset, offset + 499);
    if (error) {
      console.error('[AdminWaitlist] Could not load eligible Halloween invitees:', error);
      return NextResponse.json({ error: 'Eligible waitlist members could not be loaded.' }, { status: 503 });
    }
    members.push(...(data || []).filter(member => Boolean(
      member.email
      && member.email.includes('@')
      && member.email_updates_consent
      && member.status !== 'UNSUBSCRIBED'
      && !member.unsubscribed_at
    )));
    if (!data || data.length < 500) break;
  }
  if (!members.length) {
    return NextResponse.json({ error: 'There are no New waitlist members with active email consent ready to receive an invite.' }, { status: 409 });
  }

  const campaignId = crypto.randomUUID();
  let invited = 0;
  let failed = 0;
  let sent = 0;
  let trackingFailed = 0;
  let statusUpdateFailed = 0;
  for (let offset = 0; offset < members.length; offset += 20) {
    const batch = members.slice(offset, offset + 20);
    const results = await Promise.all(batch.map(member => sendWaitlistInvitationToMember({
      database,
      member,
      subject,
      message,
      origin: new URL(request.url).origin,
      campaignId
    })));
    invited += results.filter(result => result.sent.length > 0).length;
    sent += results.reduce((total, result) => total + result.sent.length, 0);
    failed += results.reduce((total, result) => total + result.failed.length, 0);
    trackingFailed += results.reduce((total, result) => total + result.trackingFailed.length, 0);
    statusUpdateFailed += results.filter(result => result.statusUpdateFailed).length;
  }
  return NextResponse.json({ invited, sent, failed, trackingFailed, statusUpdateFailed, eligible: members.length }, {
    status: failed || statusUpdateFailed ? 207 : 200,
    headers: { 'Cache-Control': 'no-store' }
  });
}
