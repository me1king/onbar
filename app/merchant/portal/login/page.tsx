import { redirect } from 'next/navigation';

export default function LegacyMerchantLoginRedirect() {
  redirect('/merchant/network');
}
