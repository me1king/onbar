'use client';

import { useEffect, useState } from 'react';
import { MessageSquare, X } from 'lucide-react';

export default function OrderChatPopup({ orderId }: { orderId: number }) {
  const [open, setOpen] = useState(false);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open]);

  const closePopup = () => {
    setOpen(false);
    setLoaded(false);
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        className="inline-flex items-center gap-1 text-[9px] font-black uppercase text-primary underline"
      >
        <MessageSquare className="h-3 w-3" />
        Message merchant
      </button>
      {open && (
        <div
          className="fixed inset-0 z-[1400] flex items-center justify-center bg-slate-950/65 p-2 backdrop-blur-sm sm:p-5"
          onClick={closePopup}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby={`order-chat-title-${orderId}`}
            onClick={event => event.stopPropagation()}
            className="flex h-[min(92vh,900px)] w-full max-w-4xl flex-col overflow-hidden rounded-3xl border border-white/30 bg-white shadow-2xl"
          >
            <header className="flex shrink-0 items-center justify-between gap-4 border-b border-slate-100 bg-white px-4 py-3 sm:px-6">
              <div>
                <p className="text-[10px] font-black uppercase tracking-[0.18em] text-amber-800">Order support</p>
                <h2 id={`order-chat-title-${orderId}`} className="text-base font-black text-slate-950">Chat about order #{orderId}</h2>
              </div>
              <button
                type="button"
                onClick={closePopup}
                aria-label="Close order chat"
                className="rounded-full border border-slate-200 p-2 text-slate-600 transition hover:bg-slate-100"
              >
                <X size={18} />
              </button>
            </header>
            <div className="relative min-h-0 flex-1 bg-slate-50">
              {!loaded && (
                <div role="status" className="absolute inset-0 z-10 flex items-center justify-center bg-white text-sm font-semibold text-slate-500">
                  Opening your private order chat…
                </div>
              )}
              <iframe
                title={`Chat about order ${orderId}`}
                src={`/orders/chat?orderId=${encodeURIComponent(String(orderId))}&popup=1`}
                onLoad={() => setLoaded(true)}
                className="h-full w-full border-0"
              />
            </div>
          </section>
        </div>
      )}
    </>
  );
}
