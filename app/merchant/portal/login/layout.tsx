import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'OnBar Partner Workspace',
  description: 'Sign in to your approved OnBar business workspace.'
};

export default function PartnerWorkspaceLoginRedirectLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return children;
}
