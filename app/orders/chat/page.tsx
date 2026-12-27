'use client';

import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Loader2, MessageSquare, RefreshCw, Send } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { supabase } from '@/lib/supabaseClient';
import {
  ORDER_CHAT_QUICK_REPLIES,
  type OrderChatRole
} from '@/lib/orderChat.mjs';

type Merchant = { id: string; business_name: string };
type ChatMessage = {
  id: string;
  authorRole: OrderChatRole;
  body: string;
  createdAt: string;
};
type ChatResponse = {
  role: OrderChatRole;
  merchant: Merchant;
  messages: ChatMessage[];
  hasMore: boolean;
  nextCursor: string | null;
};

class OrderChatRequestError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = 'OrderChatRequestError';
  }
}

async function getJson<T>(path: string, token: string): Promise<T> {
  const response = await fetch(path, {
    headers: { Authorization: `Bearer ${token}` },
    cache: 'no-store'
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new OrderChatRequestError(result.error || 'Order chat could not be loaded.', response.status);
  return result as T;
}

function mergeMessages(existing: ChatMessage[], incoming: ChatMessage[]) {
  const messages = new Map(existing.map(message => [message.id, message]));
  for (const message of incoming) messages.set(message.id, message);
  return [...messages.values()].sort((left, right) => Number(left.id) - Number(right.id));
}

export default function OrderChatPage() {
  const [orderId, setOrderId] = useState('');
  const [token, setToken] = useState('');
  const [role, setRole] = useState<OrderChatRole | null>(null);
  const [merchants, setMerchants] = useState<Merchant[]>([]);
  const [applicationId, setApplicationId] = useState('');
  const [merchant, setMerchant] = useState<Merchant | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [draft, setDraft] = useState('');
  const [loading, setLoading] = useState(true);
  const [popupMode, setPopupMode] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const bottomRef = useRef<HTMLDivElement>(null);

  const loadThread = useCallback(async (accessToken: string, id: string, selectedApplicationId: string) => {
    const result = await getJson<ChatResponse>(
      `/api/order-chat?orderId=${encodeURIComponent(id)}&applicationId=${encodeURIComponent(selectedApplicationId)}`,
      accessToken
    );
    setRole(result.role);
    setMerchant(result.merchant);
    setMessages(result.messages || []);
    setHasMore(Boolean(result.hasMore));
    setApplicationId(selectedApplicationId);
  }, []);

  useEffect(() => {
    let active = true;
    const initialize = async () => {
      const params = new URLSearchParams(window.location.search);
      const id = params.get('orderId') || '';
      const selectedApplicationId = params.get('applicationId') || '';
      setPopupMode(params.get('popup') === '1');
      if (!/^[1-9]\d{0,15}$/.test(id) || !Number.isSafeInteger(Number(id))) {
        setError('This order chat link is incomplete or invalid.');
        setLoading(false);
        return;
      }
      if (!supabase) {
        setError('Customer sign-in is unavailable.');
        setLoading(false);
        return;
      }
      setOrderId(id);
      const { data: { session }, error: sessionError } = await supabase.auth.getSession();
      if (!active) return;
      if (sessionError || !session) {
        setError('Sign in to the customer or merchant account connected to this order.');
        setLoading(false);
        return;
      }
      setToken(session.access_token);
      try {
        if (selectedApplicationId) {
          try {
            await loadThread(session.access_token, id, selectedApplicationId);
            if (!active) return;
          } catch (loadError) {
            if (!(loadError instanceof OrderChatRequestError) || loadError.status !== 404) throw loadError;
            const result = await getJson<{ merchants: Merchant[] }>(
              `/api/order-chat?orderId=${encodeURIComponent(id)}`,
              session.access_token
            );
            if (!active) return;
            if (result.merchants?.length) {
              setMerchants(result.merchants);
              setNotice('That saved link no longer matches an available merchant. Choose the business that handled your order.');
            } else {
              setError('No merchant has been assigned to this order chat yet. Please contact OnlineBar support if this continues.');
            }
          }
        } else {
          const result = await getJson<{ merchants: Merchant[] }>(
            `/api/order-chat?orderId=${encodeURIComponent(id)}`,
            session.access_token
          );
          if (!active) return;
          setMerchants(result.merchants || []);
        }
      } catch (loadError) {
        if (active) setError(loadError instanceof Error ? loadError.message : 'Order chat could not be loaded.');
      } finally {
        if (active) setLoading(false);
      }
    };
    void initialize();
    return () => { active = false; };
  }, [loadThread]);

  useEffect(() => {
    if (!token || !orderId || !applicationId) return;
    const refresh = async () => {
      try {
        const result = await getJson<ChatResponse>(
          `/api/order-chat?orderId=${encodeURIComponent(orderId)}&applicationId=${encodeURIComponent(applicationId)}`,
          token
        );
        setMessages(current => mergeMessages(current, result.messages || []));
        setHasMore(current => current || Boolean(result.hasMore));
        setError('');
      } catch {
        setError('New messages could not be checked. Retrying shortly.');
      }
    };
    const intervalId = window.setInterval(() => { void refresh(); }, 5000);
    return () => window.clearInterval(intervalId);
  }, [applicationId, orderId, token]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages]);

  const openConversation = async (selectedApplicationId: string) => {
    if (!token || !orderId) return;
    setLoading(true);
    setError('');
    setNotice('');
    try {
      await loadThread(token, orderId, selectedApplicationId);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Order chat could not be loaded.');
    } finally {
      setLoading(false);
    }
  };

  const loadOlder = async () => {
    if (!token || !orderId || !applicationId || !messages.length || loadingOlder) return;
    setLoadingOlder(true);
    setError('');
    try {
      const cursor = messages[0].id;
      const result = await getJson<ChatResponse>(
        `/api/order-chat?orderId=${encodeURIComponent(orderId)}&applicationId=${encodeURIComponent(applicationId)}&beforeId=${encodeURIComponent(cursor)}`,
        token
      );
      setMessages(current => mergeMessages(current, result.messages || []));
      setHasMore(Boolean(result.hasMore));
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Earlier messages could not be loaded.');
    } finally {
      setLoadingOlder(false);
    }
  };

  const sendMessage = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!token || !orderId || !applicationId || !draft.trim() || sending) return;
    setSending(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch('/api/order-chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ orderId: Number(orderId), applicationId, text: draft })
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        setError(result.error || 'Your message could not be sent.');
        return;
      }
      setMessages(current => mergeMessages(current, [result.message as ChatMessage]));
      setDraft('');
      setNotice('Message sent.');
    } catch {
      setError('Your message could not be sent. Check your connection and try again.');
    } finally {
      setSending(false);
    }
  };

  const quickReplies = role ? ORDER_CHAT_QUICK_REPLIES[role] : [];
  const canSelectMerchant = !applicationId && merchants.length > 0;

  return (
    <main className={popupMode
      ? 'min-h-full bg-slate-50 px-3 py-3 text-slate-900 sm:px-4'
      : 'min-h-screen bg-slate-50 px-4 py-8 text-slate-900 sm:px-6'}>
      <div className="mx-auto max-w-3xl space-y-5">
        {!popupMode && <Link
          href={role === 'merchant'
            ? `/merchant/network?applicationId=${encodeURIComponent(applicationId)}&orderId=${encodeURIComponent(orderId)}`
            : '/profile'}
          className="inline-flex items-center gap-2 text-sm font-bold text-slate-600 hover:text-slate-900"
        >
          <ArrowLeft size={16} /> {role === 'merchant' ? 'Back to merchant orders' : 'Back to your account'}
        </Link>}

        {!popupMode && <header className="rounded-3xl bg-slate-900 p-6 text-white sm:p-8">
          <div className="flex items-start gap-4">
            <div className="rounded-2xl bg-white/10 p-3"><MessageSquare size={24} /></div>
            <div>
              <p className="text-xs font-black uppercase tracking-[0.2em] text-amber-300">Order support</p>
              <h1 className="mt-2 text-2xl font-black sm:text-3xl">Chat about order {orderId ? `#${orderId}` : ''}</h1>
              <p className="mt-2 text-sm leading-6 text-slate-300">
                {merchant ? `Private conversation with ${merchant.business_name}.` : 'Message the merchant connected to your order.'}
              </p>
            </div>
          </div>
        </header>}

        {loading && <div className="flex items-center gap-2 text-sm text-slate-500"><Loader2 className="animate-spin" size={18} /> Loading order chat…</div>}
        {!loading && error && <p role="alert" className="rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">{error}</p>}

        {!loading && canSelectMerchant && (
          <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-7">
            <h2 className="text-lg font-black">Choose a merchant</h2>
            <p className="mt-1 text-sm text-slate-600">These businesses handled items in this order. Each conversation is private to you and that merchant.</p>
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              {merchants.map(item => (
                <Button key={item.id} variant="outline" className="h-auto justify-between gap-3 whitespace-normal py-4 text-left" onClick={() => void openConversation(item.id)}>
                  <span>{item.business_name}</span>
                  <MessageSquare size={17} className="shrink-0" />
                </Button>
              ))}
            </div>
          </section>
        )}

        {!loading && !applicationId && !merchants.length && !error && (
          <div className="rounded-2xl border border-slate-200 bg-white p-6 text-sm leading-6 text-slate-600">
            Chat opens when a merchant has been assigned to this order. If the order has been confirmed and this message remains, please contact OnlineBar support.
          </div>
        )}
        {!loading && notice && canSelectMerchant && (
          <p role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">{notice}</p>
        )}

        {!loading && applicationId && merchant && role && (
          <section className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm">
            <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-5 py-4">
              <div>
                <p className="font-black">{merchant.business_name}</p>
                <p className="text-xs text-slate-500">Order #{orderId} · Private order conversation</p>
              </div>
              {merchants.length > 1 && (
                <Button variant="ghost" size="sm" onClick={() => {
                  setApplicationId('');
                  setMerchant(null);
                  setRole(null);
                  setMessages([]);
                }}>Change merchant</Button>
              )}
            </div>

            <div className="max-h-[55vh] min-h-64 space-y-3 overflow-y-auto bg-slate-50 p-4 sm:p-6">
              {hasMore && (
                <div className="text-center">
                  <Button variant="ghost" size="sm" disabled={loadingOlder} onClick={() => void loadOlder()}>
                    {loadingOlder ? <Loader2 className="mr-2 animate-spin" size={15} /> : <RefreshCw className="mr-2" size={15} />}
                    Load earlier messages
                  </Button>
                </div>
              )}
              {!messages.length && (
                <p className="py-12 text-center text-sm text-slate-500">Start the conversation with {merchant.business_name}.</p>
              )}
              {messages.map(message => {
                const ownMessage = message.authorRole === role;
                return (
                  <div key={message.id} className={`flex ${ownMessage ? 'justify-end' : 'justify-start'}`}>
                    <article className={`max-w-[85%] rounded-2xl px-4 py-3 shadow-sm ${ownMessage ? 'bg-slate-900 text-white' : 'border border-slate-200 bg-white text-slate-800'}`}>
                      <p className={`mb-1 text-[10px] font-black uppercase tracking-wide ${ownMessage ? 'text-amber-300' : 'text-slate-500'}`}>
                        {ownMessage ? 'You' : role === 'customer' ? 'Merchant' : 'Customer'}
                      </p>
                      <p className="whitespace-pre-wrap break-words text-sm leading-6">{message.body}</p>
                      <time className={`mt-2 block text-[10px] ${ownMessage ? 'text-slate-300' : 'text-slate-400'}`} dateTime={message.createdAt}>
                        {new Date(message.createdAt).toLocaleString()}
                      </time>
                    </article>
                  </div>
                );
              })}
              <div ref={bottomRef} />
            </div>

            <div className="space-y-4 border-t border-slate-100 p-4 sm:p-5">
              <div>
                <p className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-500">Quick replies · choose to edit</p>
                <div className="flex flex-wrap gap-2">
                  {quickReplies.map(reply => (
                    <button key={reply.id} type="button" onClick={() => setDraft(reply.text)}
                      className="rounded-full border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:border-slate-400">
                      {reply.text}
                    </button>
                  ))}
                </div>
              </div>
              <form onSubmit={sendMessage} className="space-y-3">
                <Textarea
                  value={draft}
                  onChange={event => setDraft(event.target.value)}
                  maxLength={1000}
                  rows={3}
                  placeholder="Write a message about this order…"
                  aria-label="Message"
                />
                <div className="flex items-center justify-between gap-3">
                  <span className="text-xs text-slate-400">{draft.length}/1,000</span>
                  <Button type="submit" disabled={sending || !draft.trim()}>
                    {sending ? <Loader2 className="mr-2 animate-spin" size={16} /> : <Send className="mr-2" size={16} />}
                    Send message
                  </Button>
                </div>
              </form>
              {notice && <p role="status" className="text-sm text-emerald-700">{notice}</p>}
              {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
              <p className="text-xs text-slate-400">Messages refresh automatically. Do not share payment details or sensitive personal information in chat.</p>
            </div>
          </section>
        )}
      </div>
    </main>
  );
}
