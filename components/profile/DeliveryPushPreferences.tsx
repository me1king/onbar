'use client';

import { useEffect, useState } from 'react';
import { Bell, BellOff, Loader2 } from 'lucide-react';
import { supabase } from '@/lib/supabaseClient';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';

function decodeVapidKey(value: string): ArrayBuffer {
  const padding = '='.repeat((4 - value.length % 4) % 4);
  const base64 = (value + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = window.atob(base64);
  const bytes = new Uint8Array(raw.length);
  for (let index = 0; index < raw.length; index += 1) bytes[index] = raw.charCodeAt(index);
  if (bytes.length !== 65 || bytes[0] !== 4) {
    throw new Error('Delivery alerts are misconfigured. Ask the store to check its VAPID public key.');
  }
  return bytes.buffer;
}

function isAppleMobileDevice() {
  return /iphone|ipad|ipod/i.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

function isStandaloneApp() {
  return window.matchMedia('(display-mode: standalone)').matches
    || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

function hasSameApplicationServerKey(existingKey: ArrayBuffer | null, expectedKey: ArrayBuffer) {
  if (!existingKey) return false;
  const existing = new Uint8Array(existingKey);
  const expected = new Uint8Array(expectedKey);
  return existing.length === expected.length
    && existing.every((byte, index) => byte === expected[index]);
}

export default function DeliveryPushPreferences() {
  const [supported, setSupported] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const [requiresHomeScreen, setRequiresHomeScreen] = useState(false);
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const [pushConfigured, setPushConfigured] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    async function load() {
      const browserSupported = 'Notification' in window
        && 'serviceWorker' in navigator
        && 'PushManager' in window
        && window.isSecureContext;
      setRequiresHomeScreen(isAppleMobileDevice() && !isStandaloneApp());
      if (!active) return;
      setSupported(browserSupported);
      if (!browserSupported) return;
      if (!supabase) {
        setSignedIn(false);
        return;
      }

      const { data: { session } } = await supabase.auth.getSession();
      if (!active) return;
      setSignedIn(Boolean(session));

      const configResponse = await fetch('/api/push/config', { cache: 'no-store' });
      const config = await configResponse.json() as { configured?: boolean; publicKey?: string | null; error?: string };
      if (!configResponse.ok) throw new Error(config.error || 'Push alert setup could not be checked.');
      if (!active) return;
      const configured = config.configured === true && Boolean(config.publicKey);
      setPushConfigured(configured);
      if (!configured || !session) return;

      const registration = await navigator.serviceWorker.getRegistration('/sw.js');
      const subscription = await registration?.pushManager.getSubscription();
      const subscriptionUrl = subscription
        ? `/api/push/subscriptions?endpoint=${encodeURIComponent(subscription.endpoint)}`
        : '/api/push/subscriptions';
      const response = await fetch(subscriptionUrl, {
        headers: { Authorization: `Bearer ${session.access_token}` },
        cache: 'no-store'
      });
      if (!active) return;
      if (response.ok) {
        const result = await response.json() as { enabled?: boolean };
        setEnabled(result.enabled === true);
      } else {
        const result = await response.json() as { error?: string };
        setError(result.error || 'Push preference could not be loaded.');
      }
    }
    void load().catch(loadError => {
      console.error('[DeliveryPushPreferences] Could not load push status:', loadError);
      if (active) {
        setError(loadError instanceof Error ? loadError.message : 'Delivery alert setup could not be checked.');
      }
    });
    return () => { active = false; };
  }, []);

  const toggle = async () => {
    if (requiresHomeScreen && !enabled) {
      setError('On iPhone or iPad, add Online Bar to your Home Screen, open that app, and enable alerts there.');
      return;
    }
    if (!supported || !supabase) {
      setError('Sign in on a supported browser to manage delivery alerts.');
      return;
    }
    if (signedIn !== true) {
      setError('Sign in to your Online Bar account before enabling delivery alerts.');
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      if (!enabled && !navigator.onLine) throw new Error('This device is offline. Reconnect, then enable delivery alerts again.');
      const permissionRequest = !enabled && Notification.permission === 'default'
        ? Notification.requestPermission()
        : null;
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) throw new Error('Sign in again to manage delivery alerts.');
      const headers = {
        Authorization: `Bearer ${session.access_token}`,
        'Content-Type': 'application/json'
      };

      if (enabled) {
        const registration = await navigator.serviceWorker.getRegistration('/sw.js');
        const subscription = await registration?.pushManager.getSubscription();
        if (!subscription) {
          throw new Error('This browser no longer has an active push subscription. Check its notification settings, then enable alerts again.');
        }
        const response = await fetch('/api/push/subscriptions', {
          method: 'DELETE',
          headers,
          body: JSON.stringify({ endpoint: subscription.endpoint })
        });
        const result = await response.json() as { error?: string };
        if (!response.ok) throw new Error(result.error || 'Push alerts could not be disabled.');
        await subscription?.unsubscribe();
        setEnabled(false);
        return;
      }

      const configResponse = await fetch('/api/push/config', { cache: 'no-store' });
      const config = await configResponse.json() as { configured?: boolean; publicKey?: string | null; error?: string };
      if (!configResponse.ok || !config.configured || !config.publicKey) {
        setPushConfigured(false);
        throw new Error(config.error || 'Delivery alerts are not set up yet. The store needs to configure web-push keys on its server.');
      }
      setPushConfigured(true);

      if (Notification.permission === 'denied') {
        throw new Error('Notifications are blocked in browser settings. Allow them there, then try again.');
      }
      const permission = Notification.permission === 'granted'
        ? 'granted'
        : await (permissionRequest || Notification.requestPermission());
      if (permission !== 'granted') throw new Error('Notification permission was not granted.');

      await navigator.serviceWorker.register('/sw.js');
      const registration = await navigator.serviceWorker.ready;
      if (!registration.active) throw new Error('The notification service worker is not active. Reload this page and try again.');
      const applicationServerKey = decodeVapidKey(config.publicKey);
      let subscription = await registration.pushManager.getSubscription();
      let previousEndpoint: string | null = null;
      if (subscription && !hasSameApplicationServerKey(
        subscription.options.applicationServerKey,
        applicationServerKey
      )) {
        previousEndpoint = subscription.endpoint;
        await subscription.unsubscribe();
        subscription = null;
      }
      if (!subscription) {
        subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey
        });
      }
      const response = await fetch('/api/push/subscriptions', {
        method: 'POST',
        headers,
        body: JSON.stringify({ subscription: subscription.toJSON() })
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) {
        await subscription.unsubscribe();
        throw new Error(result.error || 'Push alerts could not be enabled.');
      }
      setEnabled(true);
      if (previousEndpoint && previousEndpoint !== subscription.endpoint) {
        try {
          const cleanupResponse = await fetch('/api/push/subscriptions', {
            method: 'DELETE',
            headers,
            body: JSON.stringify({ endpoint: previousEndpoint })
          });
          if (!cleanupResponse.ok) {
            console.error('[DeliveryPushPreferences] Could not remove the previous push endpoint:', await cleanupResponse.text());
            setNotice('Alerts are enabled on this device, but an older inactive device subscription could not be removed.');
          }
        } catch (cleanupError) {
          console.error('[DeliveryPushPreferences] Could not remove the previous push endpoint:', cleanupError);
          setNotice('Alerts are enabled on this device, but an older inactive device subscription could not be removed.');
        }
      }
    } catch (toggleError) {
      const message = toggleError instanceof Error ? toggleError.message : '';
      console.error('[DeliveryPushPreferences] Could not update push subscription:', toggleError);
      setError(/push service error/i.test(message)
        ? 'The browser could not contact its push provider. On iPhone/iPad, use the installed Home Screen app; otherwise check the device connection, browser updates, and VPN or network restrictions, then retry.'
        : message || 'Delivery alerts could not be updated.');
    } finally {
      setBusy(false);
    }
  };

  const sendTest = async () => {
    if (!supabase) return;
    setTesting(true);
    setError(null);
    setNotice(null);
    try {
      if (Notification.permission !== 'granted') {
        throw new Error('Notifications are blocked in browser settings. Allow them for Online Bar, then try the test again.');
      }
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) throw new Error('Sign in again to test delivery alerts.');
      const registration = await navigator.serviceWorker.getRegistration('/sw.js');
      const subscription = await registration?.pushManager.getSubscription();
      if (!subscription) {
        setEnabled(false);
        throw new Error('This browser has no active push subscription. Enable delivery alerts on this device first.');
      }
      const response = await fetch('/api/push/test', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${session.access_token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ endpoint: subscription.endpoint }),
        cache: 'no-store'
      });
      const result = await response.json() as { sent?: boolean; partialFailure?: boolean; error?: string };
      if (!response.ok) throw new Error(result.error || 'Test alert could not be sent.');
      setNotice(result.partialFailure
        ? 'Test alert was accepted for some subscribed devices; another device failed.'
        : 'Test alert sent. Provider acceptance does not guarantee the device displayed it.');
    } catch (testError) {
      setError(testError instanceof Error ? testError.message : 'Test alert could not be sent.');
    } finally {
      setTesting(false);
    }
  };

  return (
    <Card className="mb-10 flex flex-col gap-5 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:flex-row sm:items-center sm:justify-between sm:p-7">
      <div className="flex items-start gap-4">
        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
          {enabled ? <Bell className="h-5 w-5" /> : <BellOff className="h-5 w-5" />}
        </div>
        <div>
          <h2 className="text-sm font-black uppercase tracking-wide text-foreground">Delivery push alerts</h2>
          <p className="mt-1 max-w-2xl text-sm text-slate-500">
            Get private, generic order-status alerts on this device. You can turn them off here or in browser settings.
          </p>
          <p className="mt-1 text-xs text-slate-500">
            iPhone and iPad require Online Bar to be installed on the Home Screen before web push can be enabled. Native widgets and lock-screen live tracking require a separate native app.
          </p>
          {requiresHomeScreen && (
            <p className="mt-2 text-xs font-semibold text-amber-700">
              Open this page in Safari, tap Share, choose Add to Home Screen, then launch Online Bar from the new Home Screen icon and enable alerts here.
            </p>
          )}
          {supported && signedIn === false && (
            <p className="mt-2 text-xs font-semibold text-amber-700">Sign in to your Online Bar account to enable alerts for your orders.</p>
          )}
          {supported && signedIn && pushConfigured === false && (
            <p className="mt-2 text-xs font-semibold text-amber-700">Delivery alerts are temporarily unavailable because the store has not finished server setup.</p>
          )}
          {error && <p role="alert" className="mt-2 text-xs font-semibold text-rose-700">{error}</p>}
          {notice && <p role="status" className="mt-2 text-xs font-semibold text-emerald-700">{notice}</p>}
          {!supported && <p className="mt-2 text-xs text-amber-700">This browser does not support web push notifications.</p>}
        </div>
      </div>
      <div className="flex shrink-0 flex-wrap gap-2">
        {enabled && (
          <Button type="button" onClick={() => void sendTest()} disabled={testing || busy} variant="outline" className="h-11 rounded-xl">
            {testing ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
            Send test
          </Button>
        )}
        <Button
          type="button"
          onClick={() => void toggle()}
          disabled={!supported || busy || testing || signedIn !== true || (requiresHomeScreen && !enabled) || (!enabled && pushConfigured !== true)}
          variant={enabled ? 'outline' : 'default'}
          className="h-11 rounded-xl"
        >
          {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
          {enabled ? 'Turn off alerts' : requiresHomeScreen ? 'Install to enable' : 'Enable alerts'}
        </Button>
      </div>
    </Card>
  );
}
