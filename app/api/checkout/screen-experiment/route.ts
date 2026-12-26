import { NextResponse } from 'next/server';
import { createServerSupabaseClient } from '@/lib/serverSupabase';
import {
  CHECKOUT_SCREEN_EXPERIMENT_KEY,
  DEFAULT_CHECKOUT_SCREEN_EXPERIMENT,
  parseCheckoutScreenExperimentConfig
} from '@/lib/checkoutScreenExperiment';

export const dynamic = 'force-dynamic';

export async function GET() {
  const database = createServerSupabaseClient();
  if (!database) {
    return NextResponse.json({ error: 'Checkout experiment configuration is unavailable.' }, { status: 503 });
  }

  const { data, error } = await database.from('settings')
    .select('value')
    .eq('key', CHECKOUT_SCREEN_EXPERIMENT_KEY)
    .maybeSingle();
  if (error) {
    console.error('[CheckoutExperiment] Could not load public configuration:', error);
    return NextResponse.json({ error: 'Checkout experiment configuration could not be loaded.' }, { status: 503 });
  }
  if (!data) {
    return NextResponse.json({ experiment: DEFAULT_CHECKOUT_SCREEN_EXPERIMENT }, {
      headers: { 'Cache-Control': 'private, no-store, max-age=0' }
    });
  }

  const experiment = parseCheckoutScreenExperimentConfig(data.value);
  if (!experiment) {
    console.error('[CheckoutExperiment] Saved configuration is invalid.');
    return NextResponse.json({ error: 'Saved checkout experiment configuration is invalid.' }, { status: 503 });
  }
  return NextResponse.json({ experiment }, {
    headers: { 'Cache-Control': 'private, no-store, max-age=0' }
  });
}
