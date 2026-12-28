import { NextResponse } from 'next/server';
import { isSameOriginRequest } from '@/lib/adminAccess.server';
import { createServerSupabaseClient } from '@/lib/serverSupabase';
import { getPublicBaseUrl } from '@/lib/utils';
import { getTransactionalEmailConfig, sendTransactionalEmail } from '@/lib/jmsurfMail.server';
import { normalizeTicketPhoneNumber } from '@/lib/ticketing/phone';

export const dynamic = 'force-dynamic';

const categories = ['Order & payment', 'Delivery', 'Product question', 'Wholesale', 'Other'];

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, character => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  })[character] || character);
}

function requestAddress(request: Request) {
  const realIp = request.headers.get('x-real-ip')?.trim();
  if (realIp) return realIp.slice(0, 100);
  const forwardedFor = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  return forwardedFor ? forwardedFor.slice(0, 100) : 'unknown';
}

async function getNotificationRecipient(database: NonNullable<ReturnType<typeof createServerSupabaseClient>>) {
  const configuredAdminEmail = process.env.ADMIN_EMAIL?.trim();
  if (configuredAdminEmail) return configuredAdminEmail;

  const { data, error } = await database.from('settings')
    .select('value')
    .eq('key', 'contact')
    .eq('is_published', true)
    .maybeSingle();
  if (error) throw error;

  const email = data?.value?.email;
  return typeof email === 'string' ? email.trim() : '';
}

export async function POST(request: Request) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: 'Message submissions must come from this website.' }, { status: 403 });
  }

  const contentLength = Number(request.headers.get('content-length') || 0);
  if (contentLength > 12_000) {
    return NextResponse.json({ error: 'Your message is too large. Please shorten it and try again.' }, { status: 413 });
  }

  let body: {
    name?: unknown;
    email?: unknown;
    subject?: unknown;
    message?: unknown;
    category?: unknown;
    website?: unknown;
    orderId?: unknown;
    customerPhone?: unknown;
  };
  try {
    body = await request.json() as typeof body;
  } catch {
    return NextResponse.json({ error: 'Please complete the contact form and try again.' }, { status: 400 });
  }

  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const subject = typeof body.subject === 'string' ? body.subject.trim() : '';
  const message = typeof body.message === 'string' ? body.message.trim() : '';
  const category = typeof body.category === 'string' ? body.category : '';
  const website = typeof body.website === 'string' ? body.website.trim() : '';
  const rawOrderId = typeof body.orderId === 'string'
    ? body.orderId.trim()
    : typeof body.orderId === 'number' && Number.isSafeInteger(body.orderId)
      ? String(body.orderId)
      : '';
  const customerPhone = typeof body.customerPhone === 'string' ? body.customerPhone.trim() : '';
  const hasOrderLink = rawOrderId.length > 0 || customerPhone.length > 0;
  const orderId = rawOrderId && /^\d+$/.test(rawOrderId) && Number.isSafeInteger(Number(rawOrderId))
    && Number(rawOrderId) > 0
    ? Number(rawOrderId)
    : null;

  if (website) {
    return NextResponse.json({ error: 'Please submit the form without filling in hidden fields.' }, { status: 400 });
  }
  if (
    name.length < 1 || name.length > 120
    || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
    || subject.length < 3 || subject.length > 160
    || message.length < 10 || message.length > 4000
    || !categories.includes(category)
  ) {
    return NextResponse.json({ error: 'Check your name, email, topic, subject, and message before sending.' }, { status: 400 });
  }
  if (hasOrderLink && (!orderId || !customerPhone || customerPhone.length > 24)) {
    return NextResponse.json({ error: 'To link an order, enter a valid order number and the phone used at checkout.' }, { status: 400 });
  }
  const normalizedSubmittedPhone = hasOrderLink ? normalizeTicketPhoneNumber(customerPhone) : null;
  if (hasOrderLink && !normalizedSubmittedPhone) {
    return NextResponse.json({ error: 'Enter the checkout phone in a valid international or local format.' }, { status: 400 });
  }

  const database = createServerSupabaseClient();
  if (!database) {
    return NextResponse.json({ error: 'The support form is temporarily unavailable. Please try WhatsApp or email us directly.' }, { status: 503 });
  }

  const { data: allowed, error: rateLimitError } = await database.rpc('allow_rider_login_attempt', {
    identity_input: `contact-message:${requestAddress(request)}`
  });
  if (rateLimitError) {
    console.error('[ContactMessage] Could not check message rate limit:', rateLimitError);
    return NextResponse.json({ error: 'The support form is temporarily unavailable. Please try again shortly.' }, { status: 503 });
  }
  if (!allowed) {
    return NextResponse.json({ error: 'Too many messages were sent from this connection. Please try again in 15 minutes.' }, { status: 429 });
  }

  if (hasOrderLink && orderId && normalizedSubmittedPhone) {
    const { data: order, error: orderError } = await database.from('orders')
      .select('id,customer_phone')
      .eq('id', orderId)
      .maybeSingle();
    if (orderError) {
      console.error('[ContactMessage] Could not verify the requested order link:', orderError);
      return NextResponse.json({ error: 'The order could not be verified right now. Please try again shortly.' }, { status: 503 });
    }
    if (!order || normalizeTicketPhoneNumber(String(order.customer_phone || '')) !== normalizedSubmittedPhone) {
      return NextResponse.json({ error: 'That order number and checkout phone could not be matched.' }, { status: 404 });
    }
  }

  const ticketRecord = {
      customer_name: name,
      customer_email: email,
      subject,
      description: message,
      category,
      priority: 'Medium',
      status: 'Open',
      ...(hasOrderLink && orderId ? { order_id: orderId } : {})
  };
  const { data: ticket, error: ticketError } = await database.from('support_tickets')
    .insert(ticketRecord)
    .select('id')
    .single();

  if (ticketError || !ticket) {
    console.error('[ContactMessage] Could not save support ticket:', ticketError);
    if (ticketError?.code === 'PGRST204' || ticketError?.code === '42703') {
      return NextResponse.json({
        error: 'Order-linked support is not installed yet. Apply supabase/ORDER_LINKED_SUPPORT_MIGRATION.sql.'
      }, { status: 503 });
    }
    return NextResponse.json({ error: 'Your message could not be saved. Please try again or contact us directly.' }, { status: 503 });
  }

  let emailSent = false;
  let emailWarning: string | undefined;
  const emailConfig = getTransactionalEmailConfig();
  try {
    const recipient = await getNotificationRecipient(database);
    if (!recipient || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient)) {
      emailWarning = 'The support ticket is saved in the admin panel, but the notification recipient is not configured.';
    } else if (!emailConfig.configured) {
      emailWarning = 'The support ticket is saved in the admin panel, but email alerts are not configured yet.';
    } else {
      await sendTransactionalEmail({
        from: emailConfig.from,
        to: recipient,
        flowId: 'support_received',
        replyTo: email,
        subject: `New website enquiry: ${subject}`,
        html: `<div style="font-family:Arial,sans-serif;max-width:640px;margin:auto;padding:24px;color:#152238">
          <p style="font-size:12px;font-weight:bold;letter-spacing:2px;color:#e79a00;text-transform:uppercase">Online Bar · New support enquiry</p>
          <h1 style="font-size:24px;margin:12px 0">A customer sent a message</h1>
          <p><b>Ticket:</b> ${escapeHtml(ticket.id)}</p>
          <p><b>Topic:</b> ${escapeHtml(category)}</p>
          <p><b>From:</b> ${escapeHtml(name)} &lt;${escapeHtml(email)}&gt;</p>
          ${orderId ? `<p><b>Order:</b> #${orderId}</p>` : ''}
          <p><b>Subject:</b> ${escapeHtml(subject)}</p>
          <div style="white-space:pre-wrap;background:#f5f7fa;border-radius:12px;padding:16px;margin:20px 0">${escapeHtml(message)}</div>
          <a href="${escapeHtml(getPublicBaseUrl())}/lord/support" style="display:inline-block;background:#f5a000;color:#101827;text-decoration:none;font-weight:bold;padding:12px 18px;border-radius:10px">Open support workspace</a>
        </div>`,
        text: `Online Bar · New support enquiry\nTicket: ${ticket.id}\nTopic: ${category}\nFrom: ${name} <${email}>\n${orderId ? `Order: #${orderId}\n` : ''}Subject: ${subject}\n\n${message}\n\nOpen support workspace: ${getPublicBaseUrl()}/lord/support`,
        idempotencyKey: `support-ticket-${ticket.id}`
      });
      emailSent = true;
    }
  } catch (error) {
    console.error('[ContactMessage] Ticket saved, but admin email alert failed:', error);
    emailWarning = 'The support ticket is saved in the admin panel, but its email alert could not be sent.';
  }

  let customerAcknowledgementSent = false;
  let customerAcknowledgementWarning: string | undefined;
  if (emailConfig.configured && emailConfig.from) {
    const safeSubject = subject.replace(/[\r\n]+/g, ' ').slice(0, 150);
    try {
      await sendTransactionalEmail({
        from: emailConfig.from,
        to: email,
        flowId: 'support_customer_ack',
        subject: `We received your message: ${safeSubject}`,
        text: `Hi ${name},\n\nWe received your message and our support team will follow up as soon as possible.\n\nTicket reference: ${ticket.id}\nSubject: ${safeSubject}`,
        html: `<p>Hi ${escapeHtml(name)},</p><p>We received your message and our support team will follow up as soon as possible.</p><p><strong>Ticket reference:</strong> ${escapeHtml(ticket.id)}<br><strong>Subject:</strong> ${escapeHtml(safeSubject)}</p>`,
        idempotencyKey: `support-customer-ack-${ticket.id}`
      });
      customerAcknowledgementSent = true;
    } catch (error) {
      console.error('[ContactMessage] Ticket saved, but customer acknowledgement failed:', error);
      customerAcknowledgementWarning = 'Your message is saved, but the receipt confirmation email could not be sent.';
    }
  } else {
    customerAcknowledgementWarning = 'Your message is saved, but email is not configured, so no receipt confirmation was sent.';
  }

  return NextResponse.json({
    success: true,
    ticketId: ticket.id,
    emailSent,
    emailWarning,
    customerAcknowledgementSent,
    customerAcknowledgementWarning
  });
}
