'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Bell, Sparkles } from 'lucide-react';
import { supabase } from '@/lib/supabaseClient';

type MerchantUpdate = {
  id: string;
  title: string;
  content_type: 'update' | 'offer' | 'feature';
  target_audience?: 'all' | 'customer' | 'merchant' | 'rider';
  is_active?: boolean;
  starts_at?: string;
  ends_at?: string | null;
};

export default function MerchantUpdatesBanner() {
  const [updates, setUpdates] = useState<MerchantUpdate[]>([]);
  const [loadError, setLoadError] = useState(false);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const headers = new Headers();
        if (supabase) {
          const { data: { session } } = await supabase.auth.getSession();
          if (session?.access_token) headers.set('Authorization', `Bearer ${session.access_token}`);
        }
        const response = await fetch('/api/platform-updates', { headers, cache: 'no-store' });
        const result = await response.json() as { updates?: MerchantUpdate[]; audience?: string };
        if (!response.ok || (result.audience !== 'merchant' && result.audience !== 'admin')) {
          throw new Error('Merchant updates are unavailable.');
        }
        const now = Date.now();
        const visibleUpdates = (result.updates || []).filter(update => {
          const visibleAudience = update.target_audience === 'all' || update.target_audience === 'merchant';
          const started = !update.starts_at || new Date(update.starts_at).getTime() <= now;
          const notEnded = !update.ends_at || new Date(update.ends_at).getTime() > now;
          return visibleAudience && update.is_active !== false && started && notEnded;
        });
        if (active) {
          setUpdates(visibleUpdates);
        }
      } catch (error) {
        console.error('[MerchantUpdates] Could not load merchant notices:', error);
        if (active) setLoadError(true);
      }
    })();

    return () => {
      active = false;
    };
  }, []);

  const newestFeature = updates.find(update => update.content_type === 'feature');

  return (
    <aside
      role="status"
      aria-live="polite"
      className="relative z-40 border-b border-indigo-200 bg-indigo-50 px-4 py-3 text-indigo-950 sm:px-6"
    >
      <div className="mx-auto flex max-w-7xl items-center gap-3">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-indigo-100">
          {newestFeature ? <Sparkles className="h-4 w-4" /> : <Bell className="h-4 w-4" />}
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-[10px] font-black uppercase tracking-[0.16em]">
            Merchant updates{updates.length > 0 ? ` · ${updates.length} active` : ''}
          </p>
          <p className="mt-1 truncate text-sm font-medium leading-relaxed">
            {newestFeature
              ? `New feature: ${newestFeature.title}`
              : loadError
                ? 'View the merchant update board for feature releases and announcements.'
                : updates[0]?.title || 'See the latest feature releases and announcements for merchants.'}
          </p>
          <Link
            href="/merchant/updates"
            className="mt-1 inline-flex text-xs font-black uppercase tracking-wide text-indigo-900 underline decoration-indigo-500 underline-offset-2 hover:text-indigo-700"
          >
            Open notification board
          </Link>
        </div>
      </div>
    </aside>
  );
}
