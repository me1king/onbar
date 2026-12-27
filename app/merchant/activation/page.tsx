import { redirect } from 'next/navigation';

export default function LegacyMerchantActivationRedirect() {
  redirect('/merchant/network');
}
