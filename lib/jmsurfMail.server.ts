import 'server-only';

import { Resend } from 'resend';
import { createServerSupabaseClient } from '@/lib/serverSupabase';
import {
  MAILHOUSE_EMAIL_FLOW_SETTINGS_KEY,
  parseMailhouseEmailFlowTemplates,
  renderMailhouseEmailFlow,
  type MailhouseEmailFlowId
} from '@/lib/mailhouseEmailFlows';

export interface TransactionalEmail {
  from?: string;
  to: string;
  subject: string;
  html: string;
  text?: string;
  flowId?: MailhouseEmailFlowId;
  replyTo?: string;
  idempotencyKey?: string;
  attachments?: Array<{
    filename: string;
    content: Buffer | Uint8Array | string;
    contentType?: string;
    contentId?: string;
  }>;
}

async function applyMailhouseFlow(email: TransactionalEmail): Promise<TransactionalEmail> {
  if (!email.flowId) return email;
  const database = createServerSupabaseClient();
  if (!database) {
    console.error(`[MailhouseFlows] Could not load "${email.flowId}" styling: server database is not configured.`);
    return email;
  }
  const { data, error } = await database.from('settings')
    .select('value')
    .eq('key', MAILHOUSE_EMAIL_FLOW_SETTINGS_KEY)
    .maybeSingle();
  if (error) {
    console.error(`[MailhouseFlows] Could not load "${email.flowId}" styling:`, error);
    return email;
  }
  if (!data) return email;
  const templates = parseMailhouseEmailFlowTemplates(data.value);
  if (!templates) {
    console.error('[MailhouseFlows] Saved email flow settings are invalid; sending the original email design.');
    return email;
  }
  const template = templates[email.flowId];
  if (!template.enabled) return email;
  return { ...email, ...renderMailhouseEmailFlow(template, email) };
}

export function getTransactionalEmailConfig() {
  const resendKey = process.env.RESEND_API_KEY?.trim();
  const resendFrom = process.env.RESEND_FROM_EMAIL?.trim();
  if (resendKey && resendFrom) {
    return { provider: 'Resend' as const, from: resendFrom, configured: true };
  }

  return {
    provider: null,
    from: resendFrom || '',
    configured: false
  };
}

export function withTransactionalEmailSenderName(from: string, name: string) {
  const mailbox = from.match(/<([^<>]+)>/)?.[1] || from.trim();
  if (!/^[^<>\s@]+@[^<>\s@]+$/.test(mailbox)) return from;
  const safeName = name.replace(/[<>"]/g, '').trim();
  return safeName ? `${safeName} <${mailbox}>` : from;
}

export async function sendTransactionalEmail(email: TransactionalEmail) {
  const resendKey = process.env.RESEND_API_KEY?.trim();
  const resendFrom = process.env.RESEND_FROM_EMAIL?.trim();
  const config = getTransactionalEmailConfig();
  if (!config.configured || !resendKey || !resendFrom) {
    throw new Error('Email is not configured. Set RESEND_API_KEY and RESEND_FROM_EMAIL in the deployment environment.');
  }
  const from = email.from?.trim() || config.from;
  if (!from || !/^(?:[^<>]+<[^<>@\s]+@[^<>@\s]+>|[^<>\s@]+@[^<>\s@]+)$/.test(from)) {
    throw new Error('Email sender is missing or invalid. Configure a verified RESEND_FROM_EMAIL.');
  }

  const preparedEmail = await applyMailhouseFlow(email);
  const resend = new Resend(resendKey);
  const result = await resend.emails.send({
    from,
    to: preparedEmail.to,
    subject: preparedEmail.subject,
    html: preparedEmail.html,
    ...(preparedEmail.text ? { text: preparedEmail.text } : {}),
    ...(preparedEmail.replyTo ? { replyTo: preparedEmail.replyTo } : {}),
    ...(preparedEmail.attachments?.length ? {
      attachments: preparedEmail.attachments.map(attachment => ({
        ...attachment,
        content: typeof attachment.content === 'string' || Buffer.isBuffer(attachment.content)
          ? attachment.content
          : Buffer.from(attachment.content)
      }))
    } : {})
  }, email.idempotencyKey ? { idempotencyKey: email.idempotencyKey } : undefined);
  if (result.error) throw result.error;
  return { provider: 'Resend' as const, messageId: result.data?.id };
}
