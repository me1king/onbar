import { redirect } from 'next/navigation';

export default function LordReportsPage() {
  redirect('/admin/reports#split-payment-usage');
}
