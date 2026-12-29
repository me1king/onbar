export type MarketingCampaignDestination = 'product' | 'quiz';
export type MarketingCampaignChannel = 'instagram' | 'facebook' | 'x' | 'whatsapp' | 'email';

interface MarketingCampaignLinkOptions {
  origin: string;
  destination: MarketingCampaignDestination;
  productId: number;
  campaignName: string;
  channel: MarketingCampaignChannel;
}

export function buildMarketingCampaignLink({
  origin,
  destination,
  productId,
  campaignName,
  channel
}: MarketingCampaignLinkOptions) {
  const path = destination === 'quiz' ? '/find-your-pour' : `/product/${productId}`;
  const url = new URL(path, origin);
  const campaignSlug = campaignName
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 80);
  const medium = channel === 'email' ? 'email' : channel === 'whatsapp' ? 'messaging' : 'social';

  url.searchParams.set('utm_source', channel);
  url.searchParams.set('utm_medium', medium);
  url.searchParams.set('utm_campaign', campaignSlug || 'onlinebar-campaign');
  url.searchParams.set('utm_id', `${campaignSlug || 'onlinebar-campaign'}-${channel}`.slice(0, 80));
  url.searchParams.set('utm_content', `${destination}-product-${productId}`);
  return url.toString();
}
