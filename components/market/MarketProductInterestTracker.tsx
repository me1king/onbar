'use client';

import { useEffect, useRef } from 'react';
import { isAllowed } from '@/lib/consentService';
import { supabase } from '@/lib/supabaseClient';

type MarketProductInterestTrackerProps = {
  merchantSlug: string;
  productId: string;
  variantId: string;
};

export default function MarketProductInterestTracker({
  merchantSlug,
  productId,
  variantId
}: MarketProductInterestTrackerProps) {
  const visitIdentity = useRef<{ signature: string; key: string } | null>(null);

  useEffect(() => {
    const signature = `${merchantSlug}:${productId}:${variantId}`;
    if (!visitIdentity.current || visitIdentity.current.signature !== signature) {
      visitIdentity.current = { signature, key: crypto.randomUUID() };
    }
    const visitKey = visitIdentity.current.key;
    let active = true;
    let finished = false;
    let maxScrollPercent = 0;
    let activeTimeMs = 0;
    let visibleSince = document.visibilityState === 'visible' ? Date.now() : null;

    const updateScrollDepth = () => {
      const scrollableHeight = document.documentElement.scrollHeight - window.innerHeight;
      const percent = scrollableHeight <= 0
        ? 100
        : Math.round((window.scrollY / scrollableHeight) * 100);
      maxScrollPercent = Math.max(maxScrollPercent, Math.min(100, Math.max(0, percent)));
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden' && visibleSince !== null) {
        activeTimeMs += Date.now() - visibleSince;
        visibleSince = null;
      } else if (document.visibilityState === 'visible' && visibleSince === null) {
        visibleSince = Date.now();
      }
    };

    const recordStart = async () => {
      if (!supabase || !isAllowed('analytics') || !isAllowed('merchant_personalization')) return false;
      const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
      if (sessionError) throw sessionError;
      if (!sessionData.session?.access_token || !active) return false;

      const response = await fetch('/api/market/customer-interest', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionData.session.access_token}`
        },
        body: JSON.stringify({
          action: 'start',
          merchantSlug,
          productId,
          variantId,
          visitKey
        })
      });
      if (!response.ok) {
        const result = await response.json().catch(() => ({})) as { error?: string };
        throw new Error(result.error || 'Product interest tracking could not start.');
      }
      return true;
    };

    let startPromise: Promise<boolean>;
    try {
      updateScrollDepth();
      startPromise = recordStart().catch((error: unknown) => {
        console.error('[MarketProductInterestTracker] Could not start product interest tracking:', error);
        return false;
      });
    } catch (error) {
      console.error('[MarketProductInterestTracker] Could not start product interest tracking:', error);
      startPromise = Promise.resolve(false);
    }

    const finish = () => {
      if (finished) return;
      finished = true;
      handleVisibilityChange();
      const finalActiveTimeMs = Math.min(600000, Math.max(0, Math.round(activeTimeMs)));
      void startPromise.then(async started => {
        if (!started || !supabase || !isAllowed('analytics') || !isAllowed('merchant_personalization')) return;
        const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
        if (sessionError) throw sessionError;
        if (!sessionData.session?.access_token) return;
        const response = await fetch('/api/market/customer-interest', {
          method: 'POST',
          keepalive: true,
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${sessionData.session.access_token}`
          },
          body: JSON.stringify({
            action: 'finish',
            merchantSlug,
            productId,
            variantId,
            visitKey,
            maxScrollPercent,
            activeTimeMs: finalActiveTimeMs
          })
        });
        if (!response.ok) {
          const result = await response.json().catch(() => ({})) as { error?: string };
          throw new Error(result.error || 'Product interest tracking could not finish.');
        }
      }).catch(error => {
        console.error('[MarketProductInterestTracker] Could not finish product interest tracking:', error);
      });
    };

    window.addEventListener('scroll', updateScrollDepth, { passive: true });
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', finish);
    return () => {
      active = false;
      window.removeEventListener('scroll', updateScrollDepth);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', finish);
      finish();
    };
  }, [merchantSlug, productId, variantId]);

  return null;
}
