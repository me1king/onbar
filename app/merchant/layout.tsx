'use client';

import { usePathname } from 'next/navigation';
import './marketplace.css';
import MerchantUpdatesBanner from '@/components/merchant/MerchantUpdatesBanner';
import MerchantBillingBanner from '@/components/merchant/MerchantBillingBanner';

export default function MerchantLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const pathname = usePathname();
  const isMarketplaceRoute = pathname === '/merchant/register'
    || pathname === '/merchant/onboarding'
    || pathname === '/merchant/network'
    || pathname?.startsWith('/merchant/dashboard')
    || pathname?.startsWith('/merchant/portal');
  const isMerchantWorkspace = pathname?.startsWith('/merchant')
    && !pathname.startsWith('/merchant/portal');
  const content = isMarketplaceRoute ? <div className="mm-shell">{children}</div> : children;
  return (
    <>
      {isMerchantWorkspace && <MerchantBillingBanner />}
      {isMerchantWorkspace && <MerchantUpdatesBanner />}
      {content}
    </>
  );
}
