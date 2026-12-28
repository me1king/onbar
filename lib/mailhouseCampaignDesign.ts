import { MAILHOUSE_TASTE_CATEGORIES, type MailhouseTasteCategory } from '@/lib/mailhouseAudience';
import { MAILHOUSE_CAMPAIGN_THEMES, type MailhouseCampaignTheme } from '@/lib/mailhouseThemes';

const AUDIENCES = ['newsletter', 'waitlist', 'taste'] as const;

export interface MailhouseCampaignDesign {
  audience: 'newsletter' | 'waitlist' | 'taste';
  tasteCategory: MailhouseTasteCategory | '';
  subject: string;
  previewText: string;
  headline: string;
  story: string;
  offer: string;
  ctaLabel: string;
  ctaUrl: string;
  heroImageUrl: string;
  businessAddress: string;
  theme: MailhouseCampaignTheme;
  productIds: number[];
  alcoholNotice: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function stringValue(value: unknown) {
  return typeof value === 'string' ? value.trim() : '';
}

function boundedText(value: unknown, maxLength: number) {
  return stringValue(value).slice(0, maxLength);
}

function validHttpsUrl(value: string, origin?: string) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:'
      && !url.username
      && !url.password
      && (!origin || url.origin === new URL(origin).origin);
  } catch {
    return false;
  }
}

export function parseMailhouseCampaignDesign(
  value: unknown,
  publicOrigin: string,
  allowIncomplete = false
): MailhouseCampaignDesign | null {
  if (!isRecord(value)) return null;

  const audience = AUDIENCES.includes(value.audience as typeof AUDIENCES[number])
    ? value.audience as MailhouseCampaignDesign['audience']
    : null;
  const tasteCategory = MAILHOUSE_TASTE_CATEGORIES.includes(value.tasteCategory as MailhouseTasteCategory)
    ? value.tasteCategory as MailhouseTasteCategory
    : '';
  const theme = MAILHOUSE_CAMPAIGN_THEMES.includes(value.theme as MailhouseCampaignTheme)
    ? value.theme as MailhouseCampaignTheme
    : null;
  const productIds = Array.isArray(value.productIds)
    ? value.productIds.slice(0, 3).map(Number)
    : [];
  const subject = boundedText(value.subject, 180);
  const previewText = boundedText(value.previewText, 200);
  const headline = boundedText(value.headline, 180);
  const story = boundedText(value.story, 4000);
  const offer = boundedText(value.offer, 240);
  const ctaLabel = boundedText(value.ctaLabel, 60);
  const ctaUrl = boundedText(value.ctaUrl, 1000);
  const heroImageUrl = boundedText(value.heroImageUrl, 1000);
  const businessAddress = boundedText(value.businessAddress, 240);

  if (!audience || (!allowIncomplete && audience === 'taste' && !tasteCategory) || !theme
    || (!allowIncomplete && (!subject || !headline || !story || !ctaLabel || !ctaUrl || !businessAddress))
    || productIds.some(id => !Number.isSafeInteger(id) || id < 1)
    || typeof value.alcoholNotice !== 'boolean') return null;
  if (ctaUrl && !validHttpsUrl(ctaUrl, publicOrigin)) return null;
  if (heroImageUrl && !validHttpsUrl(heroImageUrl)) return null;

  return {
    audience,
    tasteCategory,
    subject,
    previewText,
    headline,
    story,
    offer,
    ctaLabel,
    ctaUrl,
    heroImageUrl,
    businessAddress,
    theme,
    productIds,
    alcoholNotice: value.alcoholNotice
  };
}

export function getMailhouseCampaignDesignIssues(value: unknown, publicOrigin: string): string[] {
  if (!isRecord(value)) return ['Campaign design'];

  const issues: string[] = [];
  const subject = stringValue(value.subject);
  const previewText = stringValue(value.previewText);
  const headline = stringValue(value.headline);
  const story = stringValue(value.story);
  const offer = stringValue(value.offer);
  const ctaLabel = stringValue(value.ctaLabel);
  const ctaUrl = stringValue(value.ctaUrl);
  const heroImageUrl = stringValue(value.heroImageUrl);
  const businessAddress = stringValue(value.businessAddress);

  if (!AUDIENCES.includes(value.audience as typeof AUDIENCES[number])) issues.push('Audience');
  if (value.audience === 'taste'
    && !MAILHOUSE_TASTE_CATEGORIES.includes(value.tasteCategory as MailhouseTasteCategory)) {
    issues.push('Customer interest');
  }
  if (!MAILHOUSE_CAMPAIGN_THEMES.includes(value.theme as MailhouseCampaignTheme)) issues.push('Theme');

  if (!subject) issues.push('Email subject');
  else if (subject.length > 180 || /[\r\n]/.test(subject)) issues.push('Email subject (maximum 180 characters, no line breaks)');
  if (previewText.length > 200) issues.push('Inbox preview text (maximum 200 characters)');
  if (!headline) issues.push('Email headline');
  else if (headline.length > 180) issues.push('Email headline (maximum 180 characters)');
  if (!story) issues.push('Campaign story');
  else if (story.length > 4000) issues.push('Campaign story (maximum 4,000 characters)');
  if (offer.length > 240) issues.push('Offer/message ribbon (maximum 240 characters)');
  if (!ctaLabel) issues.push('Button text');
  else if (ctaLabel.length > 60) issues.push('Button text (maximum 60 characters)');
  if (!ctaUrl) issues.push('Button URL');
  else if (ctaUrl.length > 1000 || !validHttpsUrl(ctaUrl, publicOrigin)) {
    issues.push('Button URL (must be an HTTPS link on the Online Bar domain)');
  }
  if (heroImageUrl && (heroImageUrl.length > 1000 || !validHttpsUrl(heroImageUrl))) {
    issues.push('Hero image URL (must be a valid HTTPS link)');
  }
  if (!businessAddress) issues.push('Business postal address');
  else if (businessAddress.length > 240) issues.push('Business postal address (maximum 240 characters)');
  if (!Array.isArray(value.productIds) || value.productIds.length > 3
    || value.productIds.some(id => !Number.isSafeInteger(Number(id)) || Number(id) < 1)) {
    issues.push('Product selection (choose up to 3 valid products)');
  }
  if (typeof value.alcoholNotice !== 'boolean') issues.push('Responsible-drinking notice setting');

  return [...new Set(issues)];
}
