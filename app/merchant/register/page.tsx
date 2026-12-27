import { redirect } from 'next/navigation';

export default function LegacyMerchantRegistrationRedirect() {
  redirect('/merchant/onboarding');
}
