'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { X } from 'lucide-react';

const DISMISSED_KEY = 'onlinebar_merchant_updates_dismissed';

export default function MerchantUpdatesBanner() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    try {
      setVisible(sessionStorage.getItem(DISMISSED_KEY) !== 'true');
    } catch (error) {
      console.warn('[MerchantUpdates] Session storage is unavailable; the notice will remain visible.', error);
      setVisible(true);
    }
  }, []);

  if (!visible) return null;

  return (
    <aside
      role="status"
      aria-live="polite"
      className="relative z-40 border-b border-emerald-200 bg-emerald-50 px-4 py-3 text-emerald-950 sm:px-6"
    >
      <div className="mx-auto flex max-w-7xl items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-[10px] font-black uppercase tracking-[0.16em]">New merchant features</p>
          <p className="mt-1 text-sm font-medium leading-relaxed">
            Supplier orders, events and consent-based customer groups, expense and stock tools, staff shifts, and crate tracking are rolling out. Shared M-Pesa bills are also in rollout.
          </p>
          <Link
            href="/updates"
            className="mt-2 inline-flex text-xs font-black uppercase tracking-wide text-emerald-900 underline decoration-emerald-500 underline-offset-2 hover:text-emerald-700"
          >
            View features and setup notes
          </Link>
        </div>
        <button
          type="button"
          aria-label="Dismiss merchant feature notice"
          onClick={() => {
            try {
              sessionStorage.setItem(DISMISSED_KEY, 'true');
            } catch (error) {
              console.warn('[MerchantUpdates] Could not persist notice dismissal.', error);
            }
            setVisible(false);
          }}
          className="rounded-full p-2 text-emerald-800 transition-colors hover:bg-emerald-100"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    </aside>
  );
}
