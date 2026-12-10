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
