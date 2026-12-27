import { redirect } from 'next/navigation';

export default function LegacyMerchantAccountRegistrationRedirect() {
  redirect('/merchant/onboarding');
}
