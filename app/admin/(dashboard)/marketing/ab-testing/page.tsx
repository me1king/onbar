import { redirect } from 'next/navigation';

export default function AbTestingPage() {
  redirect('/admin/drink-quiz#experiments');
}
