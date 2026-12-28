import { NextResponse } from 'next/server';
import { getAdminSession, hasAdminPermission, isSameOriginRequest } from '@/lib/adminAccess.server';
import { createServerSupabaseClient } from '@/lib/serverSupabase';
import { getTransactionalEmailConfig, sendTransactionalEmail } from '@/lib/jmsurfMail.server';
import {
  MAILHOUSE_EMAIL_FLOWS,
  MAILHOUSE_EMAIL_FLOW_SETTINGS_KEY,
  createDefaultMailhouseEmailFlowTemplates,
  parseMailhouseEmailFlowTemplate,
  parseMailhouseEmailFlowTemplates,
  renderMailhouseEmailFlow,
  type MailhouseEmailFlowId
} from '@/lib/mailhouseEmailFlows';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

type AdminDatabase = NonNullable<ReturnType<typeof createServerSupabaseClient>>;

async function authorize() {
  const session = await getAdminSession();
  if (!session) return { response: NextResponse.json({ error: 'Admin access is required.' }, { status: 401 }) };
  if (!hasAdminPermission(session, 'can_manage_marketing')
    && !hasAdminPermission(session, 'can_manage_communications')) {
    return { response: NextResponse.json({ error: 'Marketing or communications permission is required.' }, { status: 403 }) };
  }
  const database = createServerSupabaseClient();
  if (!database) return { response: NextResponse.json({ error: 'Mailhouse database access is not configured.' }, { status: 503 }) };
  return { database, session };
}

async function loadTemplates(database: AdminDatabase) {
  const { data, error } = await database.from('settings')
    .select('value')
    .eq('key', MAILHOUSE_EMAIL_FLOW_SETTINGS_KEY)
    .maybeSingle();
  if (error) return { templates: null, error };
  const templates = data
    ? parseMailhouseEmailFlowTemplates(data.value)
    : createDefaultMailhouseEmailFlowTemplates();
  if (!templates) return { templates: null, error: new Error('Saved Mailhouse email flows are invalid.') };
  return { templates, error: null };
}

function validFlowId(value: unknown): value is MailhouseEmailFlowId {
  return typeof value === 'string' && MAILHOUSE_EMAIL_FLOWS.some(flow => flow.id === value);
}

export async function GET() {
  const access = await authorize();
  if ('response' in access) return access.response;
  const loaded = await loadTemplates(access.database);
  if (loaded.error || !loaded.templates) {
    console.error('[MailhouseFlows] Could not load email flows:', loaded.error);
    return NextResponse.json({ error: 'Mailhouse email flows could not be loaded.' }, { status: 503 });
  }
  return NextResponse.json({
    flows: MAILHOUSE_EMAIL_FLOWS,
    templates: loaded.templates
  }, { headers: { 'Cache-Control': 'private, no-store, max-age=0' } });
}

export async function PUT(request: Request) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: 'Same-origin request required.' }, { status: 403 });
  }
  const access = await authorize();
  if ('response' in access) return access.response;

  let body: Record<string, unknown>;
  try {
    const parsed: unknown = await request.json();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return NextResponse.json({ error: 'A valid email flow template is required.' }, { status: 400 });
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'A valid email flow template is required.' }, { status: 400 });
  }
  if (!validFlowId(body.flowId)) {
    return NextResponse.json({ error: 'Choose a valid Mailhouse email flow.' }, { status: 400 });
  }
  const template = parseMailhouseEmailFlowTemplate(body.template);
  if (!template) {
    return NextResponse.json({
      error: 'Check required text, HTTPS links/images, colour values, font, and padding in this template.'
    }, { status: 400 });
  }

  const loaded = await loadTemplates(access.database);
  if (loaded.error || !loaded.templates) {
    console.error('[MailhouseFlows] Could not load current templates before save:', loaded.error);
    return NextResponse.json({ error: 'Current email flow settings could not be verified.' }, { status: 503 });
  }
  const templates = { ...loaded.templates, [body.flowId]: template };
  const { error } = await access.database.from('settings').upsert({
    key: MAILHOUSE_EMAIL_FLOW_SETTINGS_KEY,
    value: { templates },
    is_published: true,
    updated_at: new Date().toISOString()
  }, { onConflict: 'key' });
  if (error) {
    console.error('[MailhouseFlows] Could not save email flow:', error);
    return NextResponse.json({ error: 'Mailhouse email flow could not be saved.' }, { status: 503 });
  }
  return NextResponse.json({ saved: true, flowId: body.flowId, template }, {
    headers: { 'Cache-Control': 'private, no-store, max-age=0' }
  });
}

export async function POST(request: Request) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: 'Same-origin request required.' }, { status: 403 });
  }
  const access = await authorize();
  if ('response' in access) return access.response;
  let body: Record<string, unknown>;
  try {
    const parsed: unknown = await request.json();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return NextResponse.json({ error: 'A valid flow test request is required.' }, { status: 400 });
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'A valid flow test request is required.' }, { status: 400 });
  }
  if (!validFlowId(body.flowId)) {
    return NextResponse.json({ error: 'Choose a valid Mailhouse email flow.' }, { status: 400 });
  }
  const template = parseMailhouseEmailFlowTemplate(body.template);
  if (!template) {
    return NextResponse.json({ error: 'Complete the flow template before sending a test.' }, { status: 400 });
  }
  const recipient = typeof body.testEmail === 'string' ? body.testEmail.trim().toLowerCase() : '';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient)) {
    return NextResponse.json({ error: 'Enter a valid test recipient email address.' }, { status: 400 });
  }
  const emailConfig = getTransactionalEmailConfig();
  if (!emailConfig.configured || !emailConfig.from) {
    return NextResponse.json({ error: 'Configure RESEND_API_KEY and a verified RESEND_FROM_EMAIL before testing a flow.' }, { status: 503 });
  }

  const flow = MAILHOUSE_EMAIL_FLOWS.find(item => item.id === body.flowId);
  if (!flow) return NextResponse.json({ error: 'Mailhouse email flow not found.' }, { status: 404 });
  const { data: log, error: logError } = await access.database.from('email_command_center_messages').insert({
    recipient_email: recipient,
    subject: `[TEST] ${template.subject || flow.label}`,
    message: `Mailhouse flow preview: ${flow.label}.`,
    category: 'studio_test',
    status: 'sending',
    sent_by: access.session.email || access.session.role
  }).select('id').single();
  if (logError) {
    console.error('[MailhouseFlows] Could not create test email audit:', logError);
    return NextResponse.json({ error: 'The flow test could not be logged. Run the required email migrations.' }, { status: 503 });
  }

  const sampleEmail = {
    subject: flow.label,
    text: 'This sample represents the current message content for this email flow. Keep {{content}} in the template to retain dynamic order, application, or secure-link details.',
    html: '<p style="margin:0 0 12px">This sample represents the current message content for this email flow.</p><p>Keep <strong>{{content}}</strong> in the body to retain dynamic order, application, or secure-link details.</p>'
  };
  const rendered = renderMailhouseEmailFlow(template, sampleEmail, true);
  try {
    const result = await sendTransactionalEmail({
      from: emailConfig.from,
      to: recipient,
      subject: `[TEST] ${rendered.subject}`,
      text: rendered.text,
      html: rendered.html,
      idempotencyKey: `mailhouse-flow-test-${log.id}`
    });
    const { error: updateError } = await access.database.from('email_command_center_messages')
      .update({ status: 'sent', provider_message_id: result.messageId || null, updated_at: new Date().toISOString() })
      .eq('id', log.id)
      .eq('status', 'sending');
    if (updateError) {
      console.error('[MailhouseFlows] Test email sent but audit update failed:', updateError);
      return NextResponse.json({
        error: 'Resend accepted the test, but its delivery record could not be updated. Check Email Command Center before retrying.',
        sent: true
      }, { status: 502 });
    }
    return NextResponse.json({
      sent: true,
      provider: result.provider,
      messageId: result.messageId,
      destination: recipient
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : 'Resend could not send the flow test.';
    const { error: updateError } = await access.database.from('email_command_center_messages')
      .update({ status: 'failed', error_message: detail.slice(0, 1000), updated_at: new Date().toISOString() })
      .eq('id', log.id);
    if (updateError) console.error('[MailhouseFlows] Failed test email audit update:', updateError);
    return NextResponse.json({ error: detail }, { status: 502 });
  }
}
