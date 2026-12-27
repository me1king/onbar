import { redirect } from 'next/navigation';

export default function LegacyMerchantPortalRedirect() {
  redirect('/merchant/network');
}
