import {
  MAILHOUSE_CAMPAIGN_PALETTES,
  MAILHOUSE_CAMPAIGN_THEMES,
  type MailhouseCampaignTheme
} from '@/lib/mailhouseThemes';

export const MAILHOUSE_EMAIL_FLOW_SETTINGS_KEY = 'mailhouse_email_flow_templates';

export const MAILHOUSE_EMAIL_FLOWS = [
  { id: 'customer_welcome', category: 'Customers', label: 'New customer welcome', description: 'Account welcome message for an opted-in waitlist member.' },
  { id: 'order_status', category: 'Orders & payments', label: 'Order received and updates', description: 'Order confirmation, payment received, dispatch and delivery updates.' },
  { id: 'payment_failed', category: 'Orders & payments', label: 'Payment failed', description: 'Payment attention message and retry guidance.' },
  { id: 'admin_order_alert', category: 'Orders & payments', label: 'New order alert to admins', description: 'Internal order notification.' },
  { id: 'admin_operations_alert', category: 'Orders & payments', label: 'Operations alert to admins', description: 'Low-stock and general system notifications.' },
  { id: 'support_received', category: 'Customer support', label: 'Support message received', description: 'New website enquiry delivered to the support team.' },
  { id: 'support_customer_ack', category: 'Customer support', label: 'Support receipt to customer', description: 'Confirmation that a customer enquiry was received.' },
  { id: 'support_reply', category: 'Customer support', label: 'Support reply to customer', description: 'A reply sent from the Admin message workspace.' },
  { id: 'direct_customer_message', category: 'Customer support', label: 'Direct customer message', description: 'One-to-one service messages sent from Email Command Center.' },
  { id: 'rider_welcome', category: 'Riders', label: 'Rider onboarding', description: 'Rider approval, sign-in link and first PIN.' },
  { id: 'rider_pin_reset', category: 'Riders', label: 'Rider PIN reset', description: 'Security notice and temporary rider PIN.' },
  { id: 'merchant_application_received', category: 'Merchants', label: 'Merchant application received', description: 'Application receipt and secure document upload link.' },
  { id: 'merchant_welcome', category: 'Merchants', label: 'Merchant approved / welcome', description: 'Approval notice and vendor workspace access.' },
  { id: 'merchant_documents_request', category: 'Merchants', label: 'Merchant documents requested', description: 'Follow-up request for required verification documents.' },
  { id: 'merchant_internal_alert', category: 'Merchants', label: 'New merchant application alert', description: 'Internal notice for the merchant review team.' },
  { id: 'waitlist_invitation', category: 'Customers', label: 'Waitlist invitation', description: 'Opted-in waitlist event and account invitation.' },
  { id: 'affiliate_invitation', category: 'Partners', label: 'Affiliate invitation', description: 'Affiliate program invitation and acceptance link.' },
  { id: 'cart_recovery', category: 'Customers', label: 'Saved cart reminder', description: 'Reminder to return to an abandoned cart.' },
  { id: 'customer_recommendations', category: 'Customers', label: 'Product recommendations', description: 'Opted-in drink quiz and taste recommendations.' },
  { id: 'drink_of_day', category: 'Customers', label: 'Drink of the day', description: 'Daily product feature and shop link.' },
  { id: 'engraving_update', category: 'Orders & payments', label: 'Engraving production update', description: 'Customer update about an opted-in engraved order.' },
  { id: 'ticket_confirmation', category: 'Events & tickets', label: 'Ticket confirmation', description: 'Ticket purchase details and secure ticket attachments.' },
  { id: 'ticket_transfer', category: 'Events & tickets', label: 'Ticket transfer', description: 'Approved ticket transfer and one-time claim link.' }
] as const;

export type MailhouseEmailFlowId = typeof MAILHOUSE_EMAIL_FLOWS[number]['id'];
export const MAILHOUSE_EMAIL_FONT_FAMILIES = ['Arial', 'Georgia', 'Verdana', 'Tahoma', 'Trebuchet MS'] as const;
export type MailhouseEmailFontFamily = typeof MAILHOUSE_EMAIL_FONT_FAMILIES[number];
export type MailhouseEmailBackgroundStyle = 'solid' | 'gradient';

export interface MailhouseEmailFlowTemplate {
  enabled: boolean;
  subject: string;
  previewText: string;
  headline: string;
  intro: string;
  body: string;
  ctaLabel: string;
  ctaUrl: string;
  imageUrl: string;
  footer: string;
  theme: MailhouseCampaignTheme | 'custom';
  colors: {
    background: string;
    panel: string;
    foreground: string;
    muted: string;
    accent: string;
    buttonText: string;
  };
  fontFamily: MailhouseEmailFontFamily;
  padding: number;
  backgroundStyle: MailhouseEmailBackgroundStyle;
}

export type MailhouseEmailFlowTemplates = Record<MailhouseEmailFlowId, MailhouseEmailFlowTemplate>;

const DEFAULT_COLORS = MAILHOUSE_CAMPAIGN_PALETTES.amber;
const CONTENT_TOKEN = '{{content}}';
const EMAIL_FLOW_COLOR_KEYS = ['background', 'panel', 'foreground', 'muted', 'accent', 'buttonText'] as const;

export function createDefaultMailhouseEmailFlowTemplate(): MailhouseEmailFlowTemplate {
  return {
    enabled: false,
    subject: '',
    previewText: '',
    headline: '',
    intro: '',
    body: CONTENT_TOKEN,
    ctaLabel: '',
    ctaUrl: '',
    imageUrl: '',
    footer: '',
    theme: 'amber',
    colors: { ...DEFAULT_COLORS },
    fontFamily: 'Arial',
    padding: 24,
    backgroundStyle: 'solid'
  };
}

export function createDefaultMailhouseEmailFlowTemplates(): MailhouseEmailFlowTemplates {
  return Object.fromEntries(MAILHOUSE_EMAIL_FLOWS.map(flow => [
    flow.id,
    createDefaultMailhouseEmailFlowTemplate()
  ])) as MailhouseEmailFlowTemplates;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function boundedText(value: unknown, maximum: number, allowEmpty = true): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (text.length > maximum || (!allowEmpty && !text)) return null;
  return text;
}

function safeHttpsUrl(value: unknown, maximum: number): string | null {
  const text = boundedText(value, maximum);
  if (text === null || !text) return text;
  try {
    const url = new URL(text);
    return url.protocol === 'https:' && !url.username && !url.password ? url.toString() : null;
  } catch {
    return null;
  }
}

export function parseMailhouseEmailFlowTemplate(value: unknown): MailhouseEmailFlowTemplate | null {
  if (!isRecord(value) || typeof value.enabled !== 'boolean' || !isRecord(value.colors)) return null;
  const subject = boundedText(value.subject, 180);
  const previewText = boundedText(value.previewText, 240);
  const headline = boundedText(value.headline, 180);
  const intro = boundedText(value.intro, 4000);
  const body = boundedText(value.body, 12000, false);
  const ctaLabel = boundedText(value.ctaLabel, 80);
  const ctaUrl = safeHttpsUrl(value.ctaUrl, 1000);
  const imageUrl = safeHttpsUrl(value.imageUrl, 1000);
  const footer = boundedText(value.footer, 1000);
  const fontFamily = MAILHOUSE_EMAIL_FONT_FAMILIES.includes(value.fontFamily as MailhouseEmailFontFamily)
    ? value.fontFamily as MailhouseEmailFontFamily
    : null;
  const theme = value.theme === 'custom' || MAILHOUSE_CAMPAIGN_THEMES.includes(value.theme as MailhouseCampaignTheme)
    ? value.theme as MailhouseEmailFlowTemplate['theme']
    : null;
  const padding = typeof value.padding === 'number' && Number.isInteger(value.padding)
    && value.padding >= 16 && value.padding <= 48 && value.padding % 4 === 0
    ? value.padding
    : null;
  const backgroundStyle = value.backgroundStyle === 'solid' || value.backgroundStyle === 'gradient'
    ? value.backgroundStyle
    : null;
  const colors = {} as MailhouseEmailFlowTemplate['colors'];
  for (const key of EMAIL_FLOW_COLOR_KEYS) {
    const color = value.colors[key];
    if (typeof color !== 'string' || !/^#[0-9a-f]{6}$/i.test(color)) return null;
    colors[key] = color.toLowerCase();
  }
  if ([subject, previewText, headline, intro, body, ctaLabel, ctaUrl, imageUrl, footer, fontFamily, theme, padding, backgroundStyle].includes(null)) {
    return null;
  }
  if (Boolean(ctaLabel) !== Boolean(ctaUrl)) return null;
  if (/[\r\n]/.test(subject || '')) return null;
  return {
    enabled: value.enabled,
    subject: subject as string,
    previewText: previewText as string,
    headline: headline as string,
    intro: intro as string,
    body: body as string,
    ctaLabel: ctaLabel as string,
    ctaUrl: ctaUrl as string,
    imageUrl: imageUrl as string,
    footer: footer as string,
    theme: theme as MailhouseEmailFlowTemplate['theme'],
    colors,
    fontFamily: fontFamily as MailhouseEmailFontFamily,
    padding: padding as number,
    backgroundStyle: backgroundStyle as MailhouseEmailBackgroundStyle
  };
}

export function parseMailhouseEmailFlowTemplates(value: unknown): MailhouseEmailFlowTemplates | null {
  const raw = isRecord(value) && isRecord(value.templates) ? value.templates : value;
  if (!isRecord(raw)) return null;
  const defaults = createDefaultMailhouseEmailFlowTemplates();
  for (const flow of MAILHOUSE_EMAIL_FLOWS) {
    if (raw[flow.id] === undefined) continue;
    const template = parseMailhouseEmailFlowTemplate(raw[flow.id]);
    if (!template) return null;
    defaults[flow.id] = template;
  }
  return defaults;
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, character => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  })[character] || character);
}

function stripOuterHtml(value: string) {
  return value
    .replace(/<!doctype[^>]*>/gi, '')
    .replace(/<head\b[^>]*>[\s\S]*?<\/head>/gi, '')
    .replace(/<\/?html\b[^>]*>/gi, '')
    .replace(/<\/?body\b[^>]*>/gi, '')
    .trim();
}

function renderTextBlock(value: string, accent: string) {
  const escaped = escapeHtml(value)
    .replace(/(https:\/\/[^\s<]+)/g, url => `<a href="${url}" style="color:${accent};text-decoration:underline">${url}</a>`)
    .replace(/\r?\n/g, '<br>');
  return escaped;
}

function textFromHtml(value: string) {
  return value.replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p\s*>/gi, '\n\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .trim();
}

export function renderMailhouseEmailFlow(
  template: MailhouseEmailFlowTemplate,
  original: { subject: string; html: string; text?: string },
  force = false
) {
  if (!template.enabled && !force) return { subject: original.subject, html: original.html, text: original.text };
  const contentHtml = stripOuterHtml(original.html);
  const contentText = original.text || textFromHtml(contentHtml);
  const bodyParts = template.body.split(CONTENT_TOKEN);
  const bodyHtml = bodyParts.map(part => renderTextBlock(part, template.colors.accent)).join(contentHtml);
  const bodyText = bodyParts.join(contentText);
  const subject = template.subject || original.subject;
  const preheader = template.previewText
    ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">${escapeHtml(template.previewText)}</div>`
    : '';
  const image = template.imageUrl
    ? `<tr><td><img src="${escapeHtml(template.imageUrl)}" alt="" width="600" style="display:block;width:100%;max-width:600px;height:auto"></td></tr>`
    : '';
  const backgroundImage = template.backgroundStyle === 'gradient'
    ? `background-image:linear-gradient(135deg,${template.colors.background},${template.colors.accent}33);`
    : '';
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${escapeHtml(subject)}</title></head><body style="margin:0;background-color:${template.colors.background};${backgroundImage}font-family:${template.fontFamily},Arial,sans-serif;color:${template.colors.foreground}">${preheader}<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:${template.colors.background};${backgroundImage}"><tr><td align="center" style="padding:20px 12px"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:600px;background-color:${template.colors.panel};border-radius:16px;overflow:hidden;font-family:${template.fontFamily},Arial,sans-serif;color:${template.colors.foreground}">${image}<tr><td style="padding:${template.padding}px">${template.headline ? `<h1 style="margin:0 0 16px;color:${template.colors.foreground};font-family:${template.fontFamily},Arial,sans-serif;font-size:28px;line-height:1.2">${escapeHtml(template.headline)}</h1>` : ''}${template.intro ? `<p style="margin:0 0 18px;color:${template.colors.muted};font-family:${template.fontFamily},Arial,sans-serif;font-size:15px;line-height:1.7">${renderTextBlock(template.intro, template.colors.accent)}</p>` : ''}<div style="color:${template.colors.foreground};font-family:${template.fontFamily},Arial,sans-serif;font-size:15px;line-height:1.7">${bodyHtml}</div>${template.ctaUrl && template.ctaLabel ? `<p style="margin:24px 0;text-align:center"><a href="${escapeHtml(template.ctaUrl)}" style="display:inline-block;padding:14px 24px;border-radius:10px;background:${template.colors.accent};color:${template.colors.buttonText};font-family:${template.fontFamily},Arial,sans-serif;font-size:15px;font-weight:700;text-decoration:none">${escapeHtml(template.ctaLabel)}</a></p>` : ''}${template.footer ? `<p style="margin:22px 0 0;border-top:1px solid ${template.colors.muted}33;padding-top:16px;color:${template.colors.muted};font-family:${template.fontFamily},Arial,sans-serif;font-size:12px;line-height:1.6">${renderTextBlock(template.footer, template.colors.accent)}</p>` : ''}</td></tr></table></td></tr></table></body></html>`;
  const text = [
    template.previewText,
    template.headline,
    template.intro,
    bodyText,
    template.ctaLabel && template.ctaUrl ? `${template.ctaLabel}: ${template.ctaUrl}` : '',
    template.footer
  ].filter(Boolean).join('\n\n');
  return { subject, html, text };
}
