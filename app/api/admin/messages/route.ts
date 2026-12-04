import { createHash } from 'crypto';
import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { cookies } from 'next/headers';
import { verifySessionCookie } from '@/lib/adminAuth';
import { isSameOriginRequest } from '@/lib/adminAccess.server';
import { getTransactionalEmailConfig, sendTransactionalEmail, withTransactionalEmailSenderName } from '@/lib/jmsurfMail.server';

export const dynamic = 'force-dynamic';

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, character => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  })[character] || character);
}

async function getAdminDatabase() {
  const cookieStore = await cookies();
  const session = await verifySessionCookie(cookieStore.get('admin_session')?.value);
  const canManageMessages = session?.role === 'owner' || session?.role === 'admin'
    || session?.permissions?.can_manage_customer_care === true
    || session?.permissions?.can_manage_communications === true;
  if (!session || !canManageMessages) {
    return { response: NextResponse.json({ error: 'Customer message access required.' }, { status: 403 }) };
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !serviceKey) {
    return { response: NextResponse.json({ error: 'Admin database access is not configured.' }, { status: 503 }) };
  }

  return {
    client: createClient(url, serviceKey, {
      auth: { autoRefreshToken: false, persistSession: false }
    }),
    session
  };
}

export async function GET() {
  const result = await getAdminDatabase();
  if ('response' in result) return result.response;

  const { data, error } = await result.client
    .from('messages')
    .select('id, user_id, name, email, subject, message, status, admin_response, created_at')
    .order('created_at', { ascending: false })
    .limit(500);

  if (error) {
    console.error('[AdminMessages] Could not load customer messages:', error);
    return NextResponse.json({ error: `Could not load customer messages: ${error.message}` }, { status: 500 });
  }
  return NextResponse.json({ messages: data || [] }, {
    headers: { 'Cache-Control': 'no-store, max-age=0' }
  });
}

export async function PATCH(request: Request) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: 'Same-origin request required.' }, { status: 403 });
  }
  const result = await getAdminDatabase();
  if ('response' in result) return result.response;

  let body: { id?: unknown; action?: unknown; status?: unknown; response?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'A valid message update is required.' }, { status: 400 });
  }

  const id = Number(body.id);
  if (!Number.isSafeInteger(id) || id < 1) {
    return NextResponse.json({ error: 'A valid message ID is required.' }, { status: 400 });
  }

  let update: { status: string; admin_response?: string };
  let replyProvider: string | null = null;
  if (body.action === 'status' && ['New', 'Read'].includes(String(body.status))) {
    update = { status: String(body.status) };
  } else if (body.action === 'reply' && typeof body.response === 'string') {
    const response = body.response.trim();
    if (!response || response.length > 4000) {
      return NextResponse.json({ error: 'The reply must be between 1 and 4,000 characters.' }, { status: 400 });
    }

    const { data: customerMessage, error: messageError } = await result.client
      .from('messages')
      .select('id,name,email,subject')
      .eq('id', id)
      .maybeSingle();
    if (messageError) {
      console.error('[AdminMessages] Could not load the customer address for a reply:', messageError);
      return NextResponse.json({ error: 'Could not load the customer message for a reply.' }, { status: 503 });
    }
    if (!customerMessage) return NextResponse.json({ error: 'Customer message not found.' }, { status: 404 });
    const destination = typeof customerMessage.email === 'string' ? customerMessage.email.trim() : '';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(destination)) {
      return NextResponse.json({ error: 'This customer message does not have a valid reply email address.' }, { status: 409 });
    }

    const emailConfig = getTransactionalEmailConfig();
    if (!emailConfig.configured) {
      return NextResponse.json({
        error: 'Support replies cannot be emailed yet. Configure JMSURF_MAIL_KEY and JMSURF_FROM_EMAIL, or RESEND_API_KEY and RESEND_FROM_EMAIL.'
      }, { status: 503 });
    }

    const safeName = escapeHtml(typeof customerMessage.name === 'string' && customerMessage.name.trim()
      ? customerMessage.name.trim()
      : 'there');
    const safeResponse = escapeHtml(response).replace(/\r?\n/g, '<br>');
    const originalSubject = typeof customerMessage.subject === 'string'
      ? customerMessage.subject.replace(/[\r\n]+/g, ' ').trim().slice(0, 160)
      : 'your message';
    const replySubject = /^re:/i.test(originalSubject) ? originalSubject : `Re: ${originalSubject}`;
    const idempotencyHash = createHash('sha256')
      .update(`${destination}\n${replySubject}\n${response}`)
      .digest('hex')
      .slice(0, 32);
    try {
      const sent = await sendTransactionalEmail({
        from: withTransactionalEmailSenderName(emailConfig.from, 'Online Bar Support'),
        to: destination,
        subject: replySubject,
        text: `Hi ${typeof customerMessage.name === 'string' && customerMessage.name.trim() ? customerMessage.name.trim() : 'there'},\n\n${response}\n\nOnline Bar Support`,
        html: `<div style="font-family:Arial,sans-serif;line-height:1.6;color:#172033"><h2>Online Bar Support</h2><p>Hi ${safeName},</p><p>${safeResponse}</p><p>Reply to this email if you need more help.</p></div>`,
        idempotencyKey: `support-reply-${id}-${idempotencyHash}`
      });
      replyProvider = sent.provider;
    } catch (sendError) {
      console.error('[AdminMessages] Could not send customer support reply:', sendError);
      return NextResponse.json({
        error: sendError instanceof Error ? sendError.message : 'The email provider could not send the support reply.'
      }, { status: 502 });
    }

    update = { status: 'Replied', admin_response: response };
  } else {
    return NextResponse.json({ error: 'The message update is invalid.' }, { status: 400 });
  }

  const { data, error } = await result.client
    .from('messages')
    .update(update)
    .eq('id', id)
    .select('id')
    .maybeSingle();
  if (error) {
    console.error('[AdminMessages] Could not update customer message:', error);
    return NextResponse.json({
      error: replyProvider
        ? 'The reply email was accepted by the provider, but the support inbox could not save it. Retry the same reply safely.'
        : `Could not update customer message: ${error.message}`
    }, { status: 500 });
  }
  if (!data) {
    return NextResponse.json({
      error: replyProvider
        ? 'The reply email was accepted by the provider, but the support message disappeared before it could be updated.'
        : 'Customer message not found.'
    }, { status: replyProvider ? 409 : 404 });
  }
  return NextResponse.json({
    success: true,
    ...(replyProvider ? { sent: true, provider: replyProvider } : {})
  });
}

export async function DELETE(request: Request) {
  const cookieStore = await cookies();
  const session = await verifySessionCookie(cookieStore.get('admin_session')?.value);
  if (!session || !['owner', 'admin'].includes(session.role)) {
    return NextResponse.json({ error: 'Admin access is required to delete customer messages.' }, { status: 403 });
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !serviceKey) {
    return NextResponse.json({ error: 'Admin database access is not configured.' }, { status: 503 });
  }

  const id = Number(new URL(request.url).searchParams.get('id'));
  if (!Number.isSafeInteger(id) || id < 1) {
    return NextResponse.json({ error: 'A valid message ID is required.' }, { status: 400 });
  }
  const client = createClient(url, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false }
  });
  const { data, error } = await client.from('messages').delete().eq('id', id).select('id').maybeSingle();
  if (error) {
    console.error('[AdminMessages] Could not delete customer message:', error);
    return NextResponse.json({ error: `Could not delete customer message: ${error.message}` }, { status: 500 });
  }
  if (!data) return NextResponse.json({ error: 'Customer message not found.' }, { status: 404 });
  return NextResponse.json({ success: true });
}
