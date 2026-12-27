import { redirect } from 'next/navigation';

export default function RetiredMerchantLoyaltyRedirect() {
  redirect('/merchant/network');
}
