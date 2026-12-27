import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'OnBar Merchant Onboarding',
  description: 'Apply to join the OnBar local merchant network.'
};

export default function MerchantOnboardingRedirectLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return children;
}
