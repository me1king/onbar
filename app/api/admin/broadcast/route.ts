import { NextResponse } from "next/server";
import { createClient } from '@supabase/supabase-js';
import { verifySessionCookie } from "@/lib/adminAuth";
import { cookies } from "next/headers";
import { createMarketingUnsubscribeToken } from '@/lib/marketingUnsubscribe';
import { getTransactionalEmailConfig, sendTransactionalEmail } from '@/lib/jmsurfMail.server';
import {
    renderWaitlistLaunchEmail,
    renderWaitlistChannelsUpdateEmail,
    WAITLIST_CHANNELS_UPDATE_CAMPAIGN_NAME,
    WAITLIST_LAUNCH_GIFT_MESSAGE,
    WAITLIST_LAUNCH_MESSAGE,
    WAITLIST_LAUNCH_SUBJECT
} from '@/lib/lifecycleEmailPreviews';
import { getPublicBaseUrl } from '@/lib/utils';

async function getAdminSession() {
    const cookieStore = await cookies();
    const session = await verifySessionCookie(cookieStore.get('admin_session')?.value);
    return session && ['owner', 'admin'].includes(session.role) ? session : null;
}

function getAdminDatabase() {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
    if (!url || !serviceKey) return null;
    return createClient(url, serviceKey, {
        auth: { autoRefreshToken: false, persistSession: false }
    });
}

type AdminDatabase = NonNullable<ReturnType<typeof getAdminDatabase>>;
const WAITLIST_CHANNELS_UPDATE_CAMPAIGN_ID = 'c3f1e4b7-6d82-4a90-9c31-28d754ac10e6';

async function sendWaitlistChannelsUpdate(database: AdminDatabase, sentBy: string) {
    const { data: existingCampaign, error: existingCampaignError } = await database
        .from('message_campaigns')
        .select('id, status')
        .eq('name', WAITLIST_CHANNELS_UPDATE_CAMPAIGN_NAME)
        .limit(1)
        .maybeSingle();
    if (existingCampaignError) throw existingCampaignError;
    if (existingCampaign) {
        return NextResponse.json({
            error: 'The one-time waitlist channel update has already been attempted. Check the campaign delivery report before trying anything else.',
            campaignId: existingCampaign.id,
            campaignStatus: existingCampaign.status
        }, { status: 409 });
    }

    const { error: auditCheckError } = await database
        .from('message_campaign_deliveries')
        .select('id', { head: true, count: 'exact' })
        .limit(0);
    if (auditCheckError) {
        console.error('[AdminBroadcast] Waitlist channel update audit table is unavailable:', auditCheckError);
        return NextResponse.json({
            error: 'Apply supabase/CRM_CONSENT_MESSAGING_MIGRATION.sql before sending so every delivery is audited.'
        }, { status: 503 });
    }

    const allMembers: Array<{ email: string; full_name: string | null; status: string; unsubscribed_at: string | null }> = [];
    for (let offset = 0; ; offset += 500) {
        const { data, error } = await database
            .from('market_waitlist')
            .select('email, full_name, status, unsubscribed_at')
            .not('email', 'is', null)
            .order('id')
            .range(offset, offset + 499);
        if (error) throw error;
        allMembers.push(...(data || []));
        if (!data || data.length < 500) break;
    }

    const blockedEmails = new Set(
        allMembers
            .filter(member => member.status === 'UNSUBSCRIBED' || member.unsubscribed_at)
            .map(member => member.email.trim().toLowerCase())
    );
    const recipients = new Map<string, { email: string; fullName: string | null }>();
    for (const member of allMembers) {
        const email = member.email.trim().toLowerCase();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || blockedEmails.has(email)) continue;
        if (!recipients.has(email)) recipients.set(email, { email, fullName: member.full_name });
    }
    const orderedRecipients = [...recipients.values()].sort((left, right) => left.email.localeCompare(right.email));
    if (!orderedRecipients.length) {
        return NextResponse.json({ error: 'No active waitlist email addresses are eligible for this update.' }, { status: 409 });
    }

    const suppressedEmails = new Set<string>();
    for (let offset = 0; offset < orderedRecipients.length; offset += 500) {
        const batch = orderedRecipients.slice(offset, offset + 500).map(recipient => recipient.email);
        const { data, error } = await database.from('email_suppressions')
            .select('email')
            .in('email', batch);
        if (error) {
            console.error('[AdminBroadcast] Could not verify waitlist email suppressions:', error);
            return NextResponse.json({
                error: 'Could not verify bounces and complaints. Install EMAIL_COMMAND_CENTER_MIGRATION.sql before sending.'
            }, { status: 503 });
        }
        for (const item of data || []) suppressedEmails.add(item.email.trim().toLowerCase());
    }
    const eligibleRecipients = orderedRecipients.filter(recipient => !suppressedEmails.has(recipient.email));
    if (!eligibleRecipients.length) {
        return NextResponse.json({ error: 'Every active waitlist address is suppressed after a bounce or complaint.' }, { status: 409 });
    }

    const emailConfig = getTransactionalEmailConfig();
    if (!emailConfig.configured || !emailConfig.from) {
        return NextResponse.json({
            error: 'Email delivery requires a configured, verified sender on the server.'
        }, { status: 503 });
    }

    const { data: campaign, error: campaignError } = await database
        .from('message_campaigns')
        .insert({
            id: WAITLIST_CHANNELS_UPDATE_CAMPAIGN_ID,
            name: WAITLIST_CHANNELS_UPDATE_CAMPAIGN_NAME,
            status: 'Sending',
            sent_count: 0,
            failed_count: 0,
            open_count: 0,
            attributed_revenue: 0,
            channel: 'email',
            message: 'One-time service update: email is available while WhatsApp and SMS updates are being developed. This does not opt anyone into marketing emails.',
            sent_by: sentBy
        })
        .select('id')
        .single();
    if (campaignError?.code === '23505') {
        return NextResponse.json({ error: 'The one-time waitlist channel update has already been attempted. Check the campaign delivery report.' }, { status: 409 });
    }
    if (campaignError) throw campaignError;

    const origin = getPublicBaseUrl();
    let delivered = 0;
    let failed = 0;
    let deliveryAuditError: string | null = null;
    for (let offset = 0; offset < eligibleRecipients.length; offset += 50) {
        const batch = eligibleRecipients.slice(offset, offset + 50);
        const results = await Promise.all(batch.map(async (recipient, index) => {
            const unsubscribeUrl = `${origin}/newsletter/unsubscribe?token=${encodeURIComponent(createMarketingUnsubscribeToken(recipient.email))}`;
            const firstName = recipient.fullName?.trim().split(/\s+/)[0] || 'there';
            const email = renderWaitlistChannelsUpdateEmail({ firstName, unsubscribeUrl });
            try {
                const result = await sendTransactionalEmail({
                    from: emailConfig.from,
                    to: recipient.email,
                    subject: email.subject,
                    text: email.text,
                    html: email.html,
                    idempotencyKey: `waitlist-channels-${campaign.id}-${offset + index}`
                });
                return { error: null, messageId: result.messageId };
            } catch (error) {
                return {
                    error: error instanceof Error ? error.message : 'Email provider rejected the message.',
                    messageId: null
                };
            }
        }));
        delivered += results.filter(result => !result.error).length;
        failed += results.filter(result => Boolean(result.error)).length;
        const deliveryRows = batch.map((recipient, index) => ({
            campaign_id: campaign.id,
            recipient_email: recipient.email,
            status: results[index].error ? 'failed' : 'sent',
            error_message: results[index].error
        }));
        const { error: deliveryError } = await database.from('message_campaign_deliveries').insert(deliveryRows);
        if (deliveryError) {
            deliveryAuditError = deliveryError.message;
            console.error('[AdminBroadcast] Waitlist update email audit failed:', deliveryError);
            break;
        }
        await Promise.all(deliveryRows.flatMap((row, index) =>
            results[index].messageId
                ? [database.from('message_campaign_deliveries')
                    .update({ provider_message_id: results[index].messageId })
                    .eq('campaign_id', campaign.id)
                    .eq('recipient_email', row.recipient_email)
                    .then(({ error }) => {
                        if (error) console.error('[AdminBroadcast] Waitlist update sent but provider message ID could not be saved:', error);
                    })]
                : []
        ));
    }

    if (deliveryAuditError && delivered + failed < eligibleRecipients.length) {
        failed += eligibleRecipients.length - delivered - failed;
    }
    const campaignStatus = failed === 0 && !deliveryAuditError ? 'Sent' : delivered > 0 ? 'Partial' : 'Failed';
    const { error: updateError } = await database.from('message_campaigns')
        .update({ status: campaignStatus, sent_count: delivered, failed_count: failed, sent_at: new Date().toISOString() })
        .eq('id', campaign.id);
    if (updateError) {
        console.error('[AdminBroadcast] Could not save waitlist update campaign summary:', updateError);
        return NextResponse.json({ error: 'Emails were attempted, but the campaign summary could not be saved.', delivered, campaignId: campaign.id }, { status: 502 });
    }
    if (failed || deliveryAuditError) {
        return NextResponse.json({
            error: `Waitlist update only partially completed: ${delivered} sent, ${failed} failed${deliveryAuditError ? '; delivery audit failed' : ''}.`,
            delivered,
            failed,
            suppressed: suppressedEmails.size,
            campaignId: campaign.id
        }, { status: 502 });
    }
    return NextResponse.json({
        success: true,
        count: delivered,
        suppressed: suppressedEmails.size,
        campaignId: campaign.id
    });
}

export async function GET() {
    if (!await getAdminSession()) {
        return NextResponse.json({ error: 'Admin access required.' }, { status: 401 });
    }
    const adminDatabase = getAdminDatabase();
    if (!adminDatabase) {
        return NextResponse.json({ error: 'CRM database access is not configured on the server.' }, { status: 503 });
    }

    const [
        { data: segments, error: segmentError },
        { data: allReach, error: allReachError },
        { count: newsletterCount, error: newsletterError },
        { count: waitlistEmailCount, error: waitlistEmailError }
    ] = await Promise.all([
        adminDatabase.from('audience_segments').select('id, name').order('name'),
        adminDatabase.rpc('count_crm_marketing_recipients', { p_audience_segment_id: null }),
        adminDatabase.from('newsletter_subscribers').select('id', { count: 'exact', head: true }).eq('is_active', true),
        adminDatabase.from('market_waitlist').select('id', { count: 'exact', head: true })
            .eq('email_updates_consent', true).neq('status', 'UNSUBSCRIBED').is('unsubscribed_at', null)
    ]);
    const audienceLoadError = segmentError || allReachError || newsletterError || waitlistEmailError;
    if (audienceLoadError) {
        const error = audienceLoadError;
        console.error('[AdminBroadcast] Could not load consented audiences:', error);
        return NextResponse.json({
            error: `Could not load CRM audiences: ${error.message}`
        }, { status: 500 });
    }

    const segmentAudiences = await Promise.all((segments || []).map(async segment => {
        const { data, error } = await adminDatabase.rpc('count_crm_marketing_recipients', {
            p_audience_segment_id: segment.id
        });
        if (error) throw error;
        return { id: segment.id, name: segment.name, estimated_reach: Number(data) };
    })).catch(error => {
        console.error('[AdminBroadcast] Could not calculate segment reach:', error);
        return null;
    });
    if (!segmentAudiences) {
        return NextResponse.json({ error: 'Could not calculate consented audience reach.' }, { status: 500 });
    }

    return NextResponse.json({
        audiences: [
            { id: 'all', name: 'All opted-in customers', estimated_reach: Number(allReach) },
            ...segmentAudiences
        ],
        newsletter_count: newsletterCount || 0,
        waitlist_email_count: waitlistEmailCount || 0
    });
}

export async function POST(request: Request) {
    try {
        // SECURITY: Verify authorized admin session
        const session = await getAdminSession();
        if (!session) {
            return NextResponse.json({ error: "Unauthorized Access Detected" }, { status: 401 });
        }

        const body = await request.json() as {
            channel?: unknown;
            subject?: unknown;
            message?: unknown;
            audience?: unknown;
            emailAudience?: unknown;
            campaignTemplate?: unknown;
            schedule?: unknown;
        };
        const channel = body.channel;
        const subject = typeof body.subject === 'string' ? body.subject.trim() : '';
        const message = typeof body.message === 'string' ? body.message.trim() : '';
        const audience = typeof body.audience === 'string' ? body.audience : 'all';
        const emailAudience = body.emailAudience === 'waitlist_all'
            ? 'waitlist_all'
            : body.emailAudience === 'waitlist' ? 'waitlist' : 'newsletter';
        const campaignTemplate = body.campaignTemplate === 'waitlist_launch'
            ? 'waitlist_launch'
            : body.campaignTemplate === 'waitlist_channels_update' ? 'waitlist_channels_update' : null;
        const isChannelsUpdate = campaignTemplate === 'waitlist_channels_update';

        if (
            typeof channel !== 'string'
            || !['email', 'whatsapp', 'in_app'].includes(channel)
            || (!isChannelsUpdate && (!message || message.length > 5000))
            || subject.length > 200
        ) {
            return NextResponse.json({ error: "Choose a delivery channel and enter a message under 5,000 characters." }, { status: 400 });
        }
        if (body.campaignTemplate !== undefined && !['waitlist_launch', 'waitlist_channels_update'].includes(String(body.campaignTemplate))) {
            return NextResponse.json({ error: 'Choose a supported email campaign template.' }, { status: 400 });
        }
        if (campaignTemplate && (channel !== 'email' || emailAudience !== 'waitlist')) {
            if (!isChannelsUpdate || channel !== 'email' || emailAudience !== 'waitlist_all') {
                return NextResponse.json({ error: 'Choose the correct waitlist audience and email channel for this campaign.' }, { status: 400 });
            }
        }
        if (isChannelsUpdate && (channel !== 'email' || emailAudience !== 'waitlist_all')) {
            return NextResponse.json({ error: 'The one-time channels update can only be sent to active waitlist members by email.' }, { status: 400 });
        }
        if (
            audience !== 'all'
            && (channel !== 'in_app' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(audience))
        ) {
            return NextResponse.json({ error: "Choose a supported in-app customer segment." }, { status: 400 });
        }

        if (body.schedule === 'later') {
            return NextResponse.json({ error: "Scheduled campaigns are not available yet. Select Instant to send now." }, { status: 400 });
        }

        if (channel === 'whatsapp') {
            return NextResponse.json({ error: "WhatsApp delivery is not configured. Choose In-App or Email instead." }, { status: 501 });
        }

        if (isChannelsUpdate) {
            const adminDatabase = getAdminDatabase();
            if (!adminDatabase) {
                return NextResponse.json({ error: 'Waitlist email database access is not configured.' }, { status: 503 });
            }
            return await sendWaitlistChannelsUpdate(adminDatabase, session.email || 'owner');
        }

        if (channel === 'in_app') {
            const adminDatabase = getAdminDatabase();
            if (!adminDatabase) {
                return NextResponse.json({ error: "CRM database access is not configured on the server." }, { status: 503 });
            }

            const { data: recipientCount, error: countError } = await adminDatabase.rpc('count_crm_marketing_recipients', {
                p_audience_segment_id: audience === 'all' ? null : audience
            });
            if (countError) throw countError;
            const totalRecipients = Number(recipientCount) || 0;
            if (!totalRecipients) {
                return NextResponse.json({ error: 'No customers in this audience have opted in to promotional in-app notifications.' }, { status: 409 });
            }
            const recipients: { user_id: string }[] = [];
            for (let offset = 0; offset < totalRecipients; offset += 500) {
                const { data, error } = await adminDatabase.rpc('crm_marketing_recipients', {
                    p_audience_segment_id: audience === 'all' ? null : audience
                }).range(offset, offset + 499);
                if (error) throw error;
                recipients.push(...(data || []));
            }
            if (recipients.length !== totalRecipients) {
                throw new Error(`Recipient query returned ${recipients.length} of ${totalRecipients} opted-in customers.`);
            }

            const campaignName = subject || 'Onbar in-app campaign';
            const { data: campaign, error: campaignError } = await adminDatabase
                .from('message_campaigns')
                .insert({
                    name: campaignName,
                    status: 'Sending',
                    sent_count: 0,
                    open_count: 0,
                    attributed_revenue: 0,
                    channel: 'in_app',
                    message,
                    audience_segment_id: audience === 'all' ? null : audience,
                    sent_by: session.email || 'owner'
                })
                .select('id')
                .single();
            if (campaignError) throw campaignError;

            let delivered = 0;
            let failed = 0;
            let deliveryAuditError: string | null = null;
            const recipientChunks = Array.from({ length: Math.ceil(recipients.length / 300) }, (_, index) =>
                recipients.slice(index * 300, (index + 1) * 300)
            );

            for (const chunk of recipientChunks) {
                const notifications = chunk.map((recipient: { user_id: string }) => ({
                    user_id: recipient.user_id,
                    title: campaignName,
                    message,
                    icon: 'Bell',
                    style: 'info'
                }));
                const { data: insertedNotifications, error: notificationError } = await adminDatabase
                    .from('user_notifications')
                    .insert(notifications)
                    .select('id, user_id');
                if (notificationError) {
                    failed += chunk.length;
                    deliveryAuditError = notificationError.message;
                    console.error('[AdminBroadcast] In-app campaign delivery failed:', notificationError);
                    break;
                }

                delivered += insertedNotifications?.length || 0;
                const deliveryRows = (insertedNotifications || []).map(notification => ({
                    campaign_id: campaign.id,
                    user_id: notification.user_id,
                    notification_id: notification.id,
                    status: 'sent'
                }));
                if (deliveryRows.length) {
                    const { error: auditError } = await adminDatabase
                        .from('message_campaign_deliveries')
                        .insert(deliveryRows);
                    if (auditError) {
                        deliveryAuditError = auditError.message;
                        console.error('[AdminBroadcast] In-app delivery audit failed:', auditError);
                        break;
                    }
                }
            }

            if (deliveryAuditError && delivered + failed < totalRecipients) {
                failed += totalRecipients - delivered - failed;
            }
            const campaignStatus = failed === 0 && !deliveryAuditError
                ? 'Sent'
                : delivered > 0 ? 'Partial' : 'Failed';
            const { error: updateError } = await adminDatabase
                .from('message_campaigns')
                .update({
                    status: campaignStatus,
                    sent_count: delivered,
                    failed_count: failed,
                    sent_at: new Date().toISOString()
                })
                .eq('id', campaign.id);
            if (updateError) {
                console.error('[AdminBroadcast] Campaign summary could not be updated:', updateError);
                return NextResponse.json({
                    error: 'Notifications were created, but the campaign summary could not be saved.',
                    delivered,
                    campaignId: campaign.id
                }, { status: 502 });
            }
            if (failed || deliveryAuditError) {
                return NextResponse.json({
                    error: `Campaign only partially completed. Delivered ${delivered} of ${totalRecipients}; ${deliveryAuditError || 'some recipients failed'}.`,
                    delivered,
                    failed,
                    campaignId: campaign.id
                }, { status: 502 });
            }
            return NextResponse.json({ success: true, count: delivered, campaignId: campaign.id });
        }

        const adminDatabase = getAdminDatabase();
        if (!adminDatabase) return NextResponse.json({ error: 'Marketing database access is not configured.' }, { status: 503 });

        const subscribers: { email: string }[] = [];
        if (emailAudience === 'waitlist') {
            for (let offset = 0; ; offset += 500) {
                const { data, error } = await adminDatabase
                    .from('market_waitlist')
                    .select('email')
                    .eq('email_updates_consent', true)
                    .neq('status', 'UNSUBSCRIBED')
                    .is('unsubscribed_at', null)
                    .order('id')
                    .range(offset, offset + 499);
                if (error) throw error;
                subscribers.push(...(data || []));
                if (!data || data.length < 500) break;
            }
        } else {
            for (let offset = 0; ; offset += 500) {
                const { data, error } = await adminDatabase
                    .from('newsletter_subscribers')
                    .select('email')
                    .eq('is_active', true)
                    .order('id')
                    .range(offset, offset + 499);
                if (error) throw error;
                subscribers.push(...(data || []));
                if (!data || data.length < 500) break;
            }
        }

        const suppressedEmails = new Set<string>();
        if (channel === 'email' && subscribers.length) {
            for (let offset = 0; offset < subscribers.length; offset += 500) {
                const batch = subscribers.slice(offset, offset + 500).map(subscriber => subscriber.email.trim().toLowerCase());
                const { data: suppressed, error: suppressionError } = await adminDatabase
                    .from('email_suppressions')
                    .select('email')
                    .in('email', batch);
                if (suppressionError) {
                    console.error('[AdminBroadcast] Could not verify email suppression list:', suppressionError);
                    return NextResponse.json({
                        error: 'Could not verify the email suppression list. Install EMAIL_COMMAND_CENTER_MIGRATION.sql before sending campaigns.'
                    }, { status: 503 });
                }
                for (const item of suppressed || []) suppressedEmails.add(item.email.toLowerCase());
            }
        }
        const eligibleSubscribers = subscribers.filter(subscriber =>
            !suppressedEmails.has(subscriber.email.trim().toLowerCase())
        );

        if (!eligibleSubscribers.length) {
            return NextResponse.json({
                error: subscribers.length && suppressedEmails.size
                    ? 'All selected contacts are suppressed because of a previous bounce or complaint.'
                    : emailAudience === 'waitlist'
                    ? 'No waitlist members with active email-marketing consent are available.'
                    : 'No opted-in newsletter subscribers are available for this email campaign.'
            }, { status: 409 });
        }

        if (channel === 'email') {
            const emailConfig = getTransactionalEmailConfig();
            if (!emailConfig.configured || !emailConfig.from) {
                return NextResponse.json({ error: "Email delivery requires JMSURF_MAIL_KEY and JMSURF_FROM_EMAIL, or RESEND_API_KEY and RESEND_FROM_EMAIL, on the server." }, { status: 503 });
            }

            const campaignSubject = campaignTemplate === 'waitlist_launch' ? WAITLIST_LAUNCH_SUBJECT : subject;
            const campaignMessage = campaignTemplate === 'waitlist_launch'
                ? `${WAITLIST_LAUNCH_MESSAGE}\n\n${WAITLIST_LAUNCH_GIFT_MESSAGE}`
                : message;
            const { data: campaign, error: campaignError } = await adminDatabase
                .from('message_campaigns')
                .insert({
                    name: campaignSubject || 'Onbar email campaign',
                    status: 'Sending',
                    sent_count: 0,
                    open_count: 0,
                    attributed_revenue: 0,
                    channel: 'email',
                    message: campaignMessage,
                    sent_by: session.email || 'owner'
                })
                .select('id')
                .single();
            if (campaignError) throw campaignError;

            const escapeHtml = (value: string) => value.replace(/[&<>"']/g, character => ({
                '&': '&amp;',
                '<': '&lt;',
                '>': '&gt;',
                '"': '&quot;',
                "'": '&#39;'
            })[character] || character);
            const safeMessage = escapeHtml(message).replace(/\r?\n/g, '<br>');
            const origin = getPublicBaseUrl();
            let delivered = 0;
            let failed = 0;
            let deliveryAuditError: string | null = null;
            for (let offset = 0; offset < eligibleSubscribers.length; offset += 50) {
                const batch = eligibleSubscribers.slice(offset, offset + 50);
                const results = await Promise.all(batch.map(async (sub, index) => {
                    const unsubscribeUrl = `${origin}/newsletter/unsubscribe?token=${encodeURIComponent(createMarketingUnsubscribeToken(sub.email))}`;
                    try {
                        const launchEmail = campaignTemplate === 'waitlist_launch'
                            ? renderWaitlistLaunchEmail({
                                heroImageUrl: `${origin}/emails/waitlist-launch-hero.png`,
                                unsubscribeUrl
                            })
                            : null;
                        const result = await sendTransactionalEmail({
                            from: emailConfig.from,
                            to: sub.email,
                            subject: launchEmail?.subject || subject || (emailAudience === 'waitlist' ? 'Online Bar ticket update' : 'Update from Online Bar Nairobi'),
                            text: launchEmail?.text || `${message}\n\nYou received this because you opted in to Online Bar ${emailAudience === 'waitlist' ? 'event email updates' : 'newsletter emails'}. Unsubscribe: ${unsubscribeUrl}`,
                            idempotencyKey: `campaign-${campaign.id}-${offset + index}`,
                            html: launchEmail?.html || `
                            <div style="font-family: sans-serif; padding: 20px; color: #333;">
                                <h2 style="color: #ff6b00;">${emailAudience === 'waitlist' ? 'Online Bar Ticket Update' : 'Online Bar Nairobi Premium Update'}</h2>
                                <p>${safeMessage}</p>
                                <hr style="border: 1px solid #eee; margin: 20px 0;" />
                                <p style="font-size: 12px; color: #999;">You received this because you opted in to Online Bar ${emailAudience === 'waitlist' ? 'event email updates' : 'newsletter emails'}.</p>
                                <p style="font-size: 12px;"><a href="${unsubscribeUrl}">Unsubscribe from marketing emails</a></p>
                            </div>
                            `
                        });
                        return { error: null, messageId: result.messageId };
                    } catch (error) {
                        return {
                            error: { message: error instanceof Error ? error.message : 'Email provider rejected the message.' },
                            messageId: null
                        };
                    }
                }));
                const batchDelivered = results.filter(result => !result.error).length;
                const batchFailed = results.filter(result => Boolean(result.error)).length;
                delivered += batchDelivered;
                failed += batchFailed;
                const deliveryRows = batch.map((subscriber, index) => ({
                    campaign_id: campaign.id,
                    recipient_email: subscriber.email,
                    status: results[index].error ? 'failed' : 'sent',
                    error_message: results[index].error?.message || null
                }));
                const { error: deliveryError } = await adminDatabase
                    .from('message_campaign_deliveries')
                    .insert(deliveryRows);
                if (deliveryError) {
                    deliveryAuditError = deliveryError.message;
                    console.error('[AdminBroadcast] Email delivery audit failed:', deliveryError);
                    break;
                }
                const providerMessageUpdates = deliveryRows.flatMap((row, index) =>
                    results[index].messageId
                        ? [adminDatabase.from('message_campaign_deliveries')
                            .update({ provider_message_id: results[index].messageId })
                            .eq('campaign_id', campaign.id)
                            .eq('recipient_email', row.recipient_email)
                            .then(({ error }) => {
                                if (error) console.error('[AdminBroadcast] Email sent but provider message ID could not be saved:', error);
                            })]
                        : []
                );
                await Promise.all(providerMessageUpdates);
            }
            if (deliveryAuditError && delivered + failed < eligibleSubscribers.length) {
                failed += eligibleSubscribers.length - delivered - failed;
            }
            const campaignStatus = failed === 0 && !deliveryAuditError
                ? 'Sent'
                : delivered > 0 ? 'Partial' : 'Failed';
            const { error: updateError } = await adminDatabase
                .from('message_campaigns')
                .update({
                    status: campaignStatus,
                    sent_count: delivered,
                    failed_count: failed,
                    sent_at: new Date().toISOString()
                })
                .eq('id', campaign.id);
            if (updateError) {
                console.error('[AdminBroadcast] Email campaign summary could not be updated:', updateError);
                return NextResponse.json({
                    error: 'Emails were attempted, but the campaign summary could not be saved.',
                    delivered,
                    campaignId: campaign.id
                }, { status: 502 });
            }
            if (failed > 0 || deliveryAuditError) {
                console.error(`[AdminBroadcast] Email campaign partially completed: ${delivered} delivered, ${failed} failed.`);
                return NextResponse.json({
                    error: `Email campaign partially completed: ${delivered} delivered, ${failed} failed${deliveryAuditError ? `; delivery audit failed: ${deliveryAuditError}` : ''}.`,
                    delivered,
                    failed,
                    campaignId: campaign.id
                }, { status: 502 });
            }
            return NextResponse.json({
                success: true,
                count: delivered,
                suppressed: suppressedEmails.size,
                campaignId: campaign.id
            });
        }

        return NextResponse.json({ error: 'Unsupported campaign channel.' }, { status: 400 });

    } catch (error: unknown) {
        console.error("Broadcast Error:", error);
        return NextResponse.json({ error: (error as Error).message }, { status: 500 });
    }
}
