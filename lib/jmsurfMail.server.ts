import 'server-only';

import { Resend } from 'resend';

export interface TransactionalEmail {
  from?: string;
  to: string;
  subject: string;
  html: string;
  text?: string;
  replyTo?: string;
  idempotencyKey?: string;
  attachments?: Array<{
    filename: string;
    content: Buffer | Uint8Array | string;
    contentType?: string;
    contentId?: string;
  }>;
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

  const resend = new Resend(resendKey);
  const result = await resend.emails.send({
    from,
    to: email.to,
    subject: email.subject,
    html: email.html,
    ...(email.text ? { text: email.text } : {}),
    ...(email.replyTo ? { replyTo: email.replyTo } : {}),
    ...(email.attachments?.length ? {
      attachments: email.attachments.map(attachment => ({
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
