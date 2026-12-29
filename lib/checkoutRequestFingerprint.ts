import { createHmac } from 'node:crypto';

export type CheckoutFingerprintInput = {
  userId: string | null;
  items: Array<{
    productId: number;
    quantity: number;
    size: string;
    addonIds: string[];
    engraving?: {
      text: string;
      font: 'classic' | 'modern' | 'signature';
      finish: 'matte_black' | 'brushed_steel';
      giftPackage: boolean;
      giftMessage: string | null;
      spellingApproved: true;
    };
  }>;
  customerName: string;
  customerPhone: string;
  customerEmail: string | null;
  paymentMethod: 'Paystack' | 'PayHero' | 'Daraja' | 'COD';
  sessionId: string;
  analyticsSessionId?: string | null;
  checkoutScreenExperimentId?: string | null;
  checkoutScreenVariant?: 'A' | 'B' | null;
  checkoutScreenVisitorId?: string | null;
  deliveryZoneId: string | null;
  coordinates: { lat: number; lng: number } | null;
  deliveryBuilding: string | null;
  deliveryLandmark: string | null;
  deliveryInstructions: string | null;
  notificationPreferences: {
    inApp: boolean;
    whatsapp: boolean;
    sms: boolean;
    email: boolean;
  } | null;
  couponCode: string | null;
  merchantOfferCode: string | null;
  usePoints: boolean;
  referralCode: string | null;
  attributionId: string | null;
  lastTouchSource?: string | null;
  lastTouchMedium?: string | null;
  lastTouchCampaign?: string | null;
  lastTouchId?: string | null;
  lastTouchContent?: string | null;
  isGift: boolean;
  alcoholAgeConfirmed: boolean;
  giftMessage: string | null;
  giftRecipient: string | null;
  giftOccasion: string | null;
};

export function createCheckoutRequestFingerprint(
  input: CheckoutFingerprintInput,
  secret: string
) {
  const items = input.items
    .map(item => ({ ...item, addonIds: [...item.addonIds].sort() }))
    .sort((left, right) => left.productId - right.productId
      || left.size.localeCompare(right.size)
      || left.quantity - right.quantity
      || JSON.stringify(left).localeCompare(JSON.stringify(right)));
  return createHmac('sha256', secret)
    .update(JSON.stringify({ ...input, items }))
    .digest('hex');
}
