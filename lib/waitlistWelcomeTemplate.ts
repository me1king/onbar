export type WaitlistWelcomeTemplate = {
  subject: string;
  previewText: string;
  headline: string;
  intro: string;
  giftMessage: string;
  ctaLabel: string;
  footer: string;
};

export const DEFAULT_WAITLIST_WELCOME_TEMPLATE: WaitlistWelcomeTemplate = {
  subject: 'Your Online Bar account is ready—and a mystery gift awaits',
  previewText: 'Welcome to Online Bar. Your first paid order comes with a mystery gift.',
  headline: 'You’re in, {{firstName}}.',
  intro: 'Your waitlist membership is linked to your account. Your first paid order comes with a mystery gift, included at no extra charge.',
  giftMessage: 'Your first paid order comes with a mystery gift, included at no extra charge. The gift is a surprise—we’re keeping it under wraps for now.',
  ctaLabel: 'Start shopping',
  footer: 'Online Bar · Nairobi, Kenya · 18+ for alcohol products. Please drink responsibly.'
};

const TEMPLATE_FIELD_LIMITS: Record<keyof WaitlistWelcomeTemplate, number> = {
  subject: 180,
  previewText: 200,
  headline: 180,
  intro: 2000,
  giftMessage: 1000,
  ctaLabel: 60,
  footer: 240
};

export function parseWaitlistWelcomeTemplate(value: unknown): WaitlistWelcomeTemplate | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const template = {} as WaitlistWelcomeTemplate;
  for (const [field, maxLength] of Object.entries(TEMPLATE_FIELD_LIMITS) as Array<[keyof WaitlistWelcomeTemplate, number]>) {
    if (typeof raw[field] !== 'string') return null;
    const text = raw[field].trim();
    if (!text || text.length > maxLength) return null;
    template[field] = text;
  }
  return template;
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

function personalize(value: string, firstName: string) {
  return value.replaceAll('{{firstName}}', firstName);
}

export function renderWaitlistWelcomeEmail(input: {
  template: WaitlistWelcomeTemplate;
  firstName: string;
  shopUrl: string;
}) {
  const { template } = input;
  const headline = personalize(template.headline, input.firstName);
  const intro = personalize(template.intro, input.firstName);
  const giftMessage = personalize(template.giftMessage, input.firstName);
  const text = [
    headline,
    intro,
    giftMessage,
    `${template.ctaLabel}: ${input.shopUrl}`,
    template.footer
  ].join('\n\n');
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${escapeHtml(template.subject)}</title></head><body style="margin:0;background:#f3f4f6;font-family:Arial,Helvetica,sans-serif;color:#14213a"><div style="display:none;max-height:0;overflow:hidden;opacity:0">${escapeHtml(template.previewText)}</div><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="padding:24px 12px"><tr><td align="center"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;background:#fff;border-radius:18px;overflow:hidden"><tr><td style="background:#0b1020;padding:20px 28px;color:#fff;font:bold 16px Arial,sans-serif;letter-spacing:2px">ONLINE <span style="color:#f59e0b">BAR</span></td></tr><tr><td style="padding:30px 28px"><p style="margin:0;color:#d97706;font:bold 12px Arial,sans-serif;letter-spacing:2px">WELCOME TO ONLINE BAR</p><h1 style="margin:12px 0;color:#14213a;font:bold 30px/1.2 Arial,sans-serif">${escapeHtml(headline)}</h1><p style="color:#475467;font:16px/1.65 Arial,sans-serif;white-space:pre-line">${escapeHtml(intro)}</p><div style="margin:22px 0;padding:18px;border:1px solid #ffc943;border-radius:14px;background:#fff7e6;color:#713d12;font:15px/1.6 Arial,sans-serif;white-space:pre-line">${escapeHtml(giftMessage)}</div><p style="text-align:center;margin:26px 0"><a href="${escapeHtml(input.shopUrl)}" style="display:inline-block;background:#f59e0b;color:#111827;font:bold 15px Arial,sans-serif;text-decoration:none;padding:15px 28px;border-radius:12px">${escapeHtml(template.ctaLabel)}</a></p><p style="color:#667085;font:12px/1.6 Arial,sans-serif">${escapeHtml(template.footer)}</p></td></tr></table></td></tr></table></body></html>`;
  return { subject: template.subject, text, html };
}
