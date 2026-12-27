import { redirect } from 'next/navigation';

export default function LegacyMerchantWholesaleRedirect() {
  redirect('/merchant/network');
}
