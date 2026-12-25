import { redirect } from 'next/navigation';

export default function AbTestingPage() {
  redirect('/lord/drink-quiz#experiments');
}
