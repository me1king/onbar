/**
 * @param {'customer' | 'merchant' | 'rider'} audience
 */
export function visibleUpdateAudiences(audience) {
  return ['all', audience];
}

/**
 * @param {{ marketing?: unknown; in_app_marketing?: unknown } | null | undefined} consent
 */
export function canViewCustomerOffer(consent) {
  return consent?.marketing === true && consent?.in_app_marketing === true;
}

/**
 * @param {{ content_type?: string; starts_at?: string | null; created_at: string }} update
 */
export function platformUpdateDate(update) {
  return update.content_type === 'feature' && update.starts_at
    ? update.starts_at
    : update.created_at;
}
