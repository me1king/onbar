export const MAILHOUSE_TASTE_CATEGORIES = [
  'whiskey',
  'wine',
  'gin',
  'beer',
  'vodka',
  'tequila'
] as const;

export type MailhouseTasteCategory = typeof MAILHOUSE_TASTE_CATEGORIES[number];

export const MAILHOUSE_MIN_INTEREST_AUDIENCE_SIZE = 3;
export const MAILHOUSE_MIN_TASTE_AFFINITY = 60;

export function isMailhouseTasteAudienceSafe(size: number) {
  return Number.isSafeInteger(size) && size >= MAILHOUSE_MIN_INTEREST_AUDIENCE_SIZE;
}

export type MailhouseTasteProfile = {
  id: string;
  email: string;
  taste_dna: unknown;
};

export type MailhouseUserConsent = {
  user_id: string;
  analytics: boolean;
  personalization: boolean;
  marketing: boolean;
};

export function getMailhouseTasteCategories(value: unknown): MailhouseTasteCategory[] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return [];
  const tasteDna = value as Record<string, unknown>;
  return MAILHOUSE_TASTE_CATEGORIES.filter(category =>
    typeof tasteDna[category] === 'number'
    && Number.isFinite(tasteDna[category])
    && tasteDna[category] >= MAILHOUSE_MIN_TASTE_AFFINITY
    && tasteDna[category] <= 100
  );
}

export function buildMailhouseTasteAudiences(
  profiles: MailhouseTasteProfile[],
  consents: MailhouseUserConsent[],
  optedInEmails: string[]
): Map<MailhouseTasteCategory, Set<string>> {
  const audiences = new Map<MailhouseTasteCategory, Set<string>>(
    MAILHOUSE_TASTE_CATEGORIES.map(category => [category, new Set<string>()])
  );
  const allowedEmails = new Set(optedInEmails.map(email => email.trim().toLowerCase()));
  const consentedUsers = new Set(consents
    .filter(consent => typeof consent.user_id === 'string'
      && consent.analytics === true
      && consent.personalization === true
      && consent.marketing === true)
    .map(consent => consent.user_id));

  for (const profile of profiles) {
    const email = profile.email.trim().toLowerCase();
    if (!allowedEmails.has(email) || !consentedUsers.has(profile.id)) continue;
    for (const category of getMailhouseTasteCategories(profile.taste_dna)) {
      audiences.get(category)?.add(email);
    }
  }
  return audiences;
}
