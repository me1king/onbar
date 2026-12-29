import 'server-only';

import { createClient, type User } from '@supabase/supabase-js';
import { sendTransactionalEmail } from '@/lib/jmsurfMail.server';
import {
  DEFAULT_WAITLIST_WELCOME_TEMPLATE,
  parseWaitlistWelcomeTemplate,
  renderWaitlistWelcomeEmail
} from '@/lib/waitlistWelcomeTemplate';
import { buildCampaignTrackingLink } from '@/lib/campaignAttribution.mjs';

function getServiceDatabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !serviceKey) {
    throw new Error('Waitlist lifecycle database access is not configured.');
  }
  return createClient(url, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false }
  });
}

export async function recordWaitlistAccountConversion(user: User, origin: string) {
  const email = user.email?.trim().toLowerCase();
  if (!email) return { converted: false as const };

  const database = getServiceDatabase();
  const { data: members, error: memberError } = await database
    .from('market_waitlist')
    .select('id,full_name,email,status,email_updates_consent,unsubscribed_at,created_at')
    .eq('email', email)
    .order('created_at', { ascending: true })
    .limit(20);
  if (memberError) throw memberError;

  const createdAt = new Date(user.created_at);
  const member = (members || []).find(candidate => {
    const waitlistAt = new Date(candidate.created_at);
    return Number.isFinite(createdAt.getTime())
      && Number.isFinite(waitlistAt.getTime())
      && createdAt.getTime() >= waitlistAt.getTime();
  });
  if (!member) return { converted: false as const };

  const accountCreatedAt = createdAt.toISOString();
  const { error: linkError } = await database.from('market_waitlist')
    .update({
      user_id: user.id,
      converted_to_user: user.id,
      account_created_at: accountCreatedAt,
      status: member.status === 'UNSUBSCRIBED' ? 'UNSUBSCRIBED' : 'CONVERTED',
      updated_at: new Date().toISOString()
    })
    .eq('id', member.id);
  if (linkError) throw linkError;

  const emailAllowed = member.email_updates_consent === true
    && member.status !== 'UNSUBSCRIBED'
    && !member.unsubscribed_at;
  const { error: createEventError } = await database.from('waitlist_lifecycle_events')
    .upsert({
      waitlist_id: member.id,
      user_id: user.id,
      event_type: 'account_created',
      welcome_email_status: emailAllowed ? 'pending' : 'skipped',
      metadata: { accountCreatedAt }
    }, {
      onConflict: 'user_id,event_type',
      ignoreDuplicates: true
    });
  if (createEventError) throw createEventError;

  const { data: event, error: eventError } = await database.from('waitlist_lifecycle_events')
    .select('id,welcome_email_status')
    .eq('user_id', user.id)
    .eq('event_type', 'account_created')
    .single();
  if (eventError) throw eventError;

  if (!emailAllowed && event.welcome_email_status === 'pending') {
    const { error } = await database.from('waitlist_lifecycle_events')
      .update({ welcome_email_status: 'skipped', welcome_email_error: null })
      .eq('id', event.id);
    if (error) throw error;
    return { converted: true as const, emailStatus: 'skipped' as const };
  }

  if (emailAllowed && ['pending', 'failed'].includes(event.welcome_email_status)) {
    const { data: suppression, error: suppressionError } = await database.from('email_suppressions')
      .select('email')
      .eq('email', email)
      .maybeSingle();
    if (suppressionError) {
      console.error('[WaitlistLifecycle] Could not verify email suppression status:', suppressionError);
      const { error } = await database.from('waitlist_lifecycle_events')
        .update({
          welcome_email_status: 'failed',
          welcome_email_error: 'Email suppression status could not be verified.'
        })
        .eq('id', event.id);
      if (error) console.error('[WaitlistLifecycle] Could not record the suppression check failure:', error);
      return { converted: true as const, emailStatus: 'failed' as const };
    }
    if (suppression) {
      const { error } = await database.from('waitlist_lifecycle_events')
        .update({
          welcome_email_status: 'skipped',
          welcome_email_error: 'Recipient address is suppressed.'
        })
        .eq('id', event.id);
      if (error) throw error;
      return { converted: true as const, emailStatus: 'skipped' as const };
    }

    const firstName = (member.full_name || user.user_metadata?.full_name || 'there')
      .toString()
      .trim()
      .split(/\s+/)[0] || 'there';
    const shopUrl = buildCampaignTrackingLink({
      origin,
      destination: '/shop',
      source: 'email',
      medium: 'email',
      campaign: 'customer-welcome',
      content: 'welcome-cta',
      id: 'customer-welcome'
    });
    try {
      const { data: templateSetting, error: templateError } = await database.from('settings')
        .select('value')
        .eq('key', 'waitlist_welcome_template')
        .maybeSingle();
      if (templateError) throw templateError;
      const template = templateSetting
        ? parseWaitlistWelcomeTemplate(templateSetting.value)
        : DEFAULT_WAITLIST_WELCOME_TEMPLATE;
      if (!template) throw new Error('The saved waitlist welcome template is invalid.');
      const renderedEmail = renderWaitlistWelcomeEmail({ template, firstName, shopUrl });
      await sendTransactionalEmail({
        to: email,
        flowId: 'customer_welcome',
        ...renderedEmail,
        idempotencyKey: `waitlist-welcome-${event.id}`
      });
      const { error: sentError } = await database.from('waitlist_lifecycle_events')
        .update({
          welcome_email_status: 'sent',
          welcome_email_sent_at: new Date().toISOString(),
          welcome_email_error: null
        })
        .eq('id', event.id);
      if (sentError) throw sentError;
      return { converted: true as const, emailStatus: 'sent' as const };
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Welcome email delivery failed.';
      console.error('[WaitlistLifecycle] Account was linked, but the welcome email could not be sent:', error);
      const { error: saveError } = await database.from('waitlist_lifecycle_events')
        .update({
          welcome_email_status: 'failed',
          welcome_email_error: message.slice(0, 500)
        })
        .eq('id', event.id);
      if (saveError) {
        console.error('[WaitlistLifecycle] Could not record the welcome email failure:', saveError);
      }
      return { converted: true as const, emailStatus: 'failed' as const };
    }
  }

  return { converted: true as const, emailStatus: event.welcome_email_status };
}
