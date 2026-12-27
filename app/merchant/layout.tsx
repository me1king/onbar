import MerchantUpdatesBanner from '@/components/merchant/MerchantUpdatesBanner';
import MerchantBillingBanner from '@/components/merchant/MerchantBillingBanner';

export default function MerchantLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <>
      <MerchantBillingBanner />
      <MerchantUpdatesBanner />
      {children}
    </>
  );
}
