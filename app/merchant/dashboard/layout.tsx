import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'OnBar Partner Workspace',
  description: 'Manage your approved OnBar business and local customer orders.'
};

export default function MerchantDashboardRouteLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return children;
}
