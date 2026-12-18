import { redirect } from 'next/navigation';

export default function MerchantPaymentsRedirect() {
  redirect('/admin/merchant-payments');
}
