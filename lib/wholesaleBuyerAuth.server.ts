import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';

export function getWholesaleBuyerConfiguration() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  const publicKey = (
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  )?.trim();
  return url && serviceKey && publicKey ? { url, serviceKey, publicKey } : null;
}

export async function getWholesaleBuyerContext(request: Request) {
  const configuration = getWholesaleBuyerConfiguration();
  if (!configuration) return { response: NextResponse.json({ error: 'Wholesale buyer services are not configured.' }, { status: 503 }) };
  const accessToken = request.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!accessToken) return { response: NextResponse.json({ error: 'Sign in to use wholesale buyer accounts.' }, { status: 401 }) };
  const authClient = createClient(configuration.url, configuration.publicKey, {
    auth: { autoRefreshToken: false, persistSession: false }
  });
  const { data, error } = await authClient.auth.getUser(accessToken);
  if (error || !data.user) return { response: NextResponse.json({ error: 'Your sign-in session is invalid.' }, { status: 401 }) };
  const database = createClient(configuration.url, configuration.serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false }
  });
  return { configuration, database, user: data.user };
}
