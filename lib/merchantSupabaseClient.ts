'use client';

import { createClient } from '@supabase/supabase-js';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
const supabaseKey = (
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
)?.trim();

const merchantAuthStorageKey = 'onlinebar-merchant-auth';
const legacyAuthStorageKey = 'onlinebar-midnight-market-auth';

if (typeof window !== 'undefined') {
  try {
    const legacySession = window.localStorage.getItem(legacyAuthStorageKey);
    if (legacySession && !window.localStorage.getItem(merchantAuthStorageKey)) {
      window.localStorage.setItem(merchantAuthStorageKey, legacySession);
    }
    window.localStorage.removeItem(legacyAuthStorageKey);
  } catch (error) {
    console.warn('[MerchantAuth] Could not migrate the existing merchant sign-in:', error);
  }
}

export const merchantSupabase = supabaseUrl && supabaseKey
  ? createClient(supabaseUrl, supabaseKey, {
    auth: {
      storageKey: merchantAuthStorageKey,
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: true
    }
  })
  : null;
