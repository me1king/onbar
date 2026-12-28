import { POST as receiveResendWebhook } from '../jmsurf-mail/route';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request: Request) {
  return receiveResendWebhook(request);
}
