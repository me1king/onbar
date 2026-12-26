import { redirect } from 'next/navigation';
import { getAdminSession } from '@/lib/adminAccess.server';
import AdminLayoutClient from './layout-client';
import { Permissions } from '@/context/AdminContext';

export const metadata = {
  robots: 'noindex, nofollow',
  title: 'Online Bar | Admin',
};

export const dynamic = 'force-dynamic';

export default async function AdminLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  let sessionData = null;
  try {
    sessionData = await getAdminSession();
  } catch (err) {
    console.error("Layout Session Verification Error:", err);
  }

  if (!sessionData) {
    redirect('/lord/login');
  }

  const userEmail = sessionData.email || (sessionData.role === 'owner' ? 'Owner (PIN)' : 'Admin');

  return (
    <AdminLayoutClient
        role={sessionData.role as 'owner' | 'admin' | 'staff' | 'supplier' | 'viewer'}
        email={userEmail}
        permissions={sessionData.permissions as unknown as Permissions}
        supplier_id={sessionData.supplier_id}
    >
      {children}
    </AdminLayoutClient>
  );
}
