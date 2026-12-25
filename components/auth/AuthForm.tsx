'use client';

import React, { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabaseClient';
import { OB_OS } from '@/lib/onlineBarOS';
import {
    Mail,
    Lock,
    Loader2,
    Smartphone,
    MapPin,
    AlertCircle,
    ArrowRight,
    Eye,
    EyeOff,
    UserRound,
    Check
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

type AuthMethod = 'email' | 'phone';
const AUTH_REQUEST_TIMEOUT_MS = 15_000;

function withRequestTimeout<T>(request: PromiseLike<T>, action: string): Promise<T> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const timeoutRequest = new Promise<never>((_, reject) => {
    timeout = setTimeout(() => {
      reject(new Error(`${action} is taking too long. Check your connection and try again.`));
    }, AUTH_REQUEST_TIMEOUT_MS);
  });

  return Promise.race([Promise.resolve(request), timeoutRequest]).finally(() => {
    if (timeout) clearTimeout(timeout);
  });
}

interface AuthFormProps {
    initialMode?: 'signin' | 'signup';
    onSuccess?: (userId: string) => void;
    returnTo?: string;
}

interface AuthError {
  message: string;
  details?: string;
  code?: string;
  hint?: string;
  name?: string;
}

export default function AuthForm({ initialMode = 'signin', onSuccess, returnTo }: AuthFormProps) {
  const [method, setAuthMethod] = useState<AuthMethod>('email');
  const [isSignUp, setIsSignUp] = useState(initialMode === 'signup');
  const [signupStep, setSignupStep] = useState<1 | 2>(1);
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [ageConfirmed, setAgeConfirmed] = useState(false);

  // Form State
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [address, setAddress] = useState('');

  const [message, setMessage] = useState<{ type: 'success' | 'error' | 'idle', text: string }>({ type: 'idle', text: '' });
  const [loading, setLoading] = useState(false);
  const [cooldown, setCooldown] = useState(0);

  useEffect(() => {
    const invitedEmail = new URLSearchParams(window.location.search).get('email')?.trim();
    if (invitedEmail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(invitedEmail)) {
      setEmail(current => current || invitedEmail.toLowerCase());
    }
  }, []);

  const syncWaitlistConversion = async (accessToken?: string) => {
    if (!accessToken) return;
    try {
      const response = await fetch('/api/waitlist/account-conversion', {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}` },
        cache: 'no-store'
      });
      if (!response.ok) {
        const result = await response.json() as { error?: string };
        throw new Error(result.error || 'Waitlist account conversion could not be recorded.');
      }
    } catch (error) {
      console.error('[AuthForm] Account is ready, but waitlist conversion could not be recorded:', error);
    }
  };

  useEffect(() => {
    if (cooldown > 0) {
      const timer = setTimeout(() => setCooldown(cooldown - 1), 1000);
      return () => clearTimeout(timer);
    }
  }, [cooldown]);

  useEffect(() => {
    setIsSignUp(initialMode === 'signup');
    setSignupStep(1);
  }, [initialMode]);

  useEffect(() => {
    if (!isSignUp) return;
    try {
      const saved = sessionStorage.getItem('ob_checkout_profile_draft')
        || localStorage.getItem('ob_checkout_profile_draft');
      if (!saved) return;
      sessionStorage.setItem('ob_checkout_profile_draft', saved);
      localStorage.removeItem('ob_checkout_profile_draft');
      const parsed: unknown = JSON.parse(saved);
      if (typeof parsed !== 'object' || parsed === null) return;
      const draft = parsed as Record<string, unknown>;
      if (draft.userId !== null && draft.userId !== undefined) return;
      if (typeof draft.customerName === 'string') setFullName(current => current || (draft.customerName as string));
      if (typeof draft.customerPhone === 'string') setPhoneNumber(current => current || (draft.customerPhone as string));
      if (typeof draft.customerEmail === 'string') setEmail(current => current || (draft.customerEmail as string));
      const savedAddress = [
        draft.deliveryBuilding,
        draft.deliveryLandmark
      ].filter((value): value is string => typeof value === 'string' && value.trim().length > 0).join(', ');
      if (savedAddress) setAddress(current => current || savedAddress);
    } catch (error) {
      console.warn('[AuthForm] Could not restore checkout details for account creation:', error);
    }
  }, [isSignUp]);

  const handleIdentityStitching = async (userId: string) => {
      try {
          const anonId = localStorage.getItem('ob_anonymous_id');
          if (anonId) {
              await OB_OS.stitchIdentity(anonId, userId);
          }
          await OB_OS.refreshSession(userId);
      } catch (_err) {
          console.warn("[OB_OS] Identity Stitching Failure (Non-critical):", _err);
      }
  };

  const registerReferral = async (accessToken: string | undefined, referralCode: unknown) => {
    if (!accessToken || typeof referralCode !== 'string' || !referralCode.trim()) return true;
    try {
      const response = await fetch('/api/member/referrals', {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}` }
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error || 'Referral rewards could not be synchronized.');
      return true;
    } catch (error) {
      console.error('[AuthForm] Referral rewards could not be synchronized:', error);
      setMessage({
        type: 'error',
        text: 'Your account is ready, but referral points are still syncing. Please sign in again or contact support if they do not appear.'
      });
      return false;
    }
  };

  const handleEmailAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;
    if (isSignUp) {
      const normalizedPhone = phoneNumber.trim().replace(/[\s()-]/g, '');
      if (!fullName.trim()) {
        setMessage({ type: 'error', text: 'Tell us your name.' });
        return;
      }
      if (password.length < 8) {
        setMessage({ type: 'error', text: 'Password needs at least 8 characters.' });
        return;
      }
      if (!/^(\+?254|0)[17]\d{8}$/.test(normalizedPhone)) {
        setMessage({ type: 'error', text: 'Enter a Kenyan mobile number, like 0712 345 678.' });
        return;
      }
      if (!address.trim()) {
        setMessage({ type: 'error', text: 'Add your delivery area.' });
        return;
      }
      if (!ageConfirmed) {
        setMessage({ type: 'error', text: 'Confirm that you are 18 or over to create an account.' });
        return;
      }
    }

    setLoading(true);
    setMessage({ type: 'idle', text: '' });

    try {
      if (!supabase) throw new Error('Supabase not configured. Check your environment variables.');

      if (isSignUp) {
        const referralCode = typeof window !== 'undefined'
          ? sessionStorage.getItem('ob_referral_code')
          : null;
        let nextPath = returnTo || '/profile';
        if (!returnTo && typeof window !== 'undefined') {
          try {
            const savedRedirect = sessionStorage.getItem('ob_auth_redirect') || '';
            const target = new URL(savedRedirect, window.location.origin);
            const inviteToken = target.searchParams.get('invite') || '';
            if (target.origin === window.location.origin && target.pathname === '/affiliate/register'
              && /^[A-Za-z0-9_-]{40,60}$/.test(inviteToken)) {
              nextPath = `${target.pathname}${target.search}`;
            }
          } catch (redirectError) {
            console.error('[AuthForm] Could not validate the saved sign-up destination:', redirectError);
          }
        }
        const emailRedirectTo = typeof window !== 'undefined'
          ? `${window.location.origin}/auth/callback?next=${encodeURIComponent(nextPath)}`
          : undefined;
        const { data, error } = await withRequestTimeout(supabase.auth.signUp({
          email: email.trim().toLowerCase(),
          password,
          options: {
              emailRedirectTo,
              data: {
                  full_name: fullName.trim() || null,
                  phone_number: phoneNumber.trim() || null,
                  address: address.trim() || null,
                  age_confirmed: ageConfirmed,
                  ...(referralCode ? { referred_by_code: referralCode } : {})
              }
          }
        }), 'Account creation');

        if (error) {
            let errorText = error.message || "Uplink Failure";
            const userExists = error.message?.includes("already registered") || error.code === '23505' || error.message?.includes("user_already_exists");
            if (userExists) errorText = "Identity already exists on the grid. Switch to Login mode below.";
            setMessage({ type: 'error', text: errorText });
            setLoading(false);
            return;
        }

        if (data.user) {
            void handleIdentityStitching(data.user.id);
            void OB_OS.track('USER_REGISTERED', { userId: data.user.id, anonymousId: localStorage.getItem('ob_anonymous_id') || undefined })
              .catch(trackError => console.warn('[AuthForm] Registration analytics could not be recorded:', trackError));

            if (data.session) {
                setMessage({ type: 'success', text: 'Registration Successful! Establishing profile...' });
                void syncWaitlistConversion(data.session.access_token);
                void registerReferral(data.session.access_token, data.user.user_metadata?.referred_by_code);
                if (onSuccess) setTimeout(() => onSuccess(data.user!.id), 500);
            } else {
                setMessage({ type: 'success', text: 'Identity Reserved! Please check your email inbox to confirm your account.' });
            }
        }
      } else {
        const { data, error } = await withRequestTimeout(supabase.auth.signInWithPassword({
            email: email.trim().toLowerCase(),
            password
        }), 'Sign-in');

        if (error) {
            let errorText = error.message || "Uplink Failure";
            if (error.message?.includes("Invalid login credentials")) errorText = "Email or password is incorrect.";
            setMessage({ type: 'error', text: errorText });
            setLoading(false);
            return;
        }

        if (data.user) {
            void handleIdentityStitching(data.user.id);
            void OB_OS.track('USER_LOGIN', { userId: data.user.id })
              .catch(trackError => console.warn('[AuthForm] Sign-in analytics could not be recorded:', trackError));
            void syncWaitlistConversion(data.session?.access_token);
            void registerReferral(data.session?.access_token, data.user.user_metadata?.referred_by_code);
            setMessage({ type: 'success', text: 'Signed in. Opening your account...' });
            if (onSuccess) {
                setTimeout(() => onSuccess(data.user!.id), 500);
            }
        }
      }
    } catch (error: unknown) {
      const err = error as AuthError;
      console.error("[OB_OS] Auth Node Failure:", err);

      let errorText = err.message || "Uplink Failure";
      const isFetchError = errorText.toLowerCase().includes('failed to fetch') || err.name === 'AuthRetryableFetchError';

      if (isFetchError) {
          errorText = "Network error: Could not reach Supabase. Check your connection and Supabase project URL/key configuration, then try again.";
      }
      if (errorText.toLowerCase().includes('taking too long')) {
          errorText = err.message || 'Sign-in timed out. Check your connection and try again.';
      }

      if (err.code === 'over_email_send_rate_limit') {
          errorText = "Too many email requests. Please wait before trying again.";
          setCooldown(60);
      }

      const userExists = err.message?.includes("already registered") || err.code === '23505' || err.message?.includes("user_already_exists");
      if (userExists) {
          errorText = "Identity already exists on the grid. Switch to Login mode below.";
      }

      if (err.message?.includes("Invalid login credentials")) {
          errorText = "Email or password is incorrect.";
      }

      setMessage({ type: 'error', text: errorText });
    } finally {
      setLoading(false);
    }
  };

  const [isRecovering, setIsRecovering] = useState(false);

  const handleRecovery = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email) {
        setMessage({ type: 'error', text: 'Enter your registered protocol email address.' });
        return;
    }
    setLoading(true);
    setMessage({ type: 'idle', text: '' });
    try {
        if (!supabase) throw new Error('Supabase not configured.');
        const { error } = await withRequestTimeout(supabase.auth.resetPasswordForEmail(email.trim().toLowerCase(), {
            redirectTo: `${window.location.origin}/auth/callback?type=recovery`
        }), 'Recovery email request');
        if (error) throw error;
        setMessage({ type: 'success', text: 'Account Recovery Key transmitted! Check your email inbox.' });
    } catch (err: unknown) {
        setMessage({ type: 'error', text: (err as Error).message || 'Recovery transmission failed.' });
    } finally {
        setLoading(false);
    }
  };

  const continueSignup = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setMessage({ type: 'idle', text: '' });
    setSignupStep(2);
  };

  const switchAuthMode = (signup: boolean) => {
    setIsSignUp(signup);
    setSignupStep(1);
    setAgeConfirmed(false);
    setAuthMethod('email');
    setIsRecovering(false);
    setMessage({ type: 'idle', text: '' });
  };

  return (
    <div className="mx-auto w-full max-w-[380px] rounded-3xl border border-slate-100 bg-white p-6 shadow-[0_24px_60px_rgba(15,23,42,0.12)] sm:p-7">
      <div className="text-xl font-extrabold tracking-tight text-slate-900">
        ONLINE<span className="text-amber-500">BAR</span>
      </div>

      <header className="mb-5 mt-4">
        <h1 className="text-[28px] font-extrabold leading-tight tracking-tight text-slate-900">
          {isRecovering ? 'Forgot password?' : isSignUp ? (signupStep === 1 ? 'Join the bar 🥂' : 'Where do we deliver? 🛵') : 'Welcome back'}
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          {isRecovering
            ? 'Enter your email and we’ll send a password reset link.'
            : isSignUp
              ? signupStep === 1 ? 'Create your account in two quick steps.' : 'Almost there. Add your delivery details.'
              : 'Sign in to order and track your drinks.'}
        </p>
      </header>

      {!isRecovering && (
        <div role="tablist" aria-label="Sign-in method" className="mb-5 flex rounded-xl bg-slate-100 p-1">
          <button
            type="button"
            role="tab"
            aria-selected={method === 'email'}
            onClick={() => { setAuthMethod('email'); setMessage({ type: 'idle', text: '' }); }}
            className={cn(
              'flex-1 rounded-lg px-3 py-2 text-sm font-semibold transition',
              method === 'email' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            )}
          >
            Email
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={method === 'phone'}
            aria-label="Phone sign-in, coming soon"
            onClick={() => { setAuthMethod('phone'); setMessage({ type: 'idle', text: '' }); }}
            className={cn(
              'flex-1 rounded-lg px-3 py-2 text-sm font-semibold transition',
              method === 'phone' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            )}
          >
            Phone <span className="text-xs text-slate-500">· soon</span>
          </button>
        </div>
      )}

      {isSignUp && !isRecovering && method === 'email' && (
        <div className="mb-5" aria-label={`Sign-up step ${signupStep} of 2`}>
          <div className="h-1.5 overflow-hidden rounded-full bg-slate-100">
            <div className={cn('h-full rounded-full bg-amber-400 transition-all', signupStep === 1 ? 'w-1/2' : 'w-full')} />
          </div>
        </div>
      )}

      {isRecovering ? (
        <form onSubmit={handleRecovery} className="space-y-4">
          <label htmlFor="auth-email" className="block text-sm font-semibold text-slate-800">Email</label>
          <div className="relative">
            <Input
              id="auth-email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={event => setEmail(event.target.value)}
              placeholder="you@example.com"
              className="h-12 rounded-xl border-slate-300 pr-10 text-base"
            />
            <Mail className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
          </div>
          <Button type="submit" disabled={loading} className="h-12 w-full rounded-xl bg-amber-400 font-extrabold text-slate-900 hover:bg-amber-500">
            {loading ? <Loader2 className="h-5 w-5 animate-spin" /> : 'Send reset link'}
          </Button>
          <button
            type="button"
            onClick={() => { setIsRecovering(false); setMessage({ type: 'idle', text: '' }); }}
            className="w-full py-2 text-sm font-semibold text-amber-800 hover:underline"
          >
            Back to sign in
          </button>
        </form>
      ) : method === 'phone' ? (
        <div className="space-y-4 rounded-xl bg-amber-50 p-4 text-sm text-slate-800" role="status">
          <p><strong>Coming soon.</strong> Phone sign-in isn’t ready yet. Use your email to sign in for now.</p>
          <Button
            type="button"
            onClick={() => setAuthMethod('email')}
            className="h-12 w-full rounded-xl bg-amber-400 font-extrabold text-slate-900 hover:bg-amber-500"
          >
            Use email instead
          </Button>
        </div>
      ) : isSignUp ? signupStep === 1 ? (
        <form onSubmit={continueSignup} className="space-y-3">
          <label htmlFor="auth-name" className="block text-sm font-semibold text-slate-800">Full name</label>
          <div className="relative">
            <Input
              id="auth-name"
              autoComplete="name"
              maxLength={120}
              required
              value={fullName}
              onChange={event => setFullName(event.target.value)}
              placeholder="Jane Wanjiku"
              className="h-12 rounded-xl border-slate-300 pl-10 text-base"
            />
            <UserRound className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
          </div>
          <label htmlFor="auth-email" className="block pt-1 text-sm font-semibold text-slate-800">Email</label>
          <div className="relative">
            <Input
              id="auth-email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={event => setEmail(event.target.value)}
              placeholder="you@example.com"
              className="h-12 rounded-xl border-slate-300 pr-10 text-base"
            />
            <Mail className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
          </div>
          <label htmlFor="auth-password" className="block pt-1 text-sm font-semibold text-slate-800">Password</label>
          <div className="relative">
            <Input
              id="auth-password"
              type={passwordVisible ? 'text' : 'password'}
              autoComplete="new-password"
              minLength={8}
              required
              value={password}
              onChange={event => setPassword(event.target.value)}
              placeholder="At least 8 characters"
              className="h-12 rounded-xl border-slate-300 px-10 pr-12 text-base"
            />
            <Lock className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
            <button type="button" onClick={() => setPasswordVisible(visible => !visible)} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500" aria-label={passwordVisible ? 'Hide password' : 'Show password'}>
              {passwordVisible ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
          <Button type="submit" className="mt-2 h-[50px] w-full rounded-xl bg-amber-400 font-extrabold text-slate-900 hover:bg-amber-500">
            Continue <ArrowRight className="ml-2 h-4 w-4" aria-hidden="true" />
          </Button>
        </form>
      ) : (
        <form onSubmit={handleEmailAuth} className="space-y-3">
          <label htmlFor="auth-phone" className="block text-sm font-semibold text-slate-800">Phone number</label>
          <div className="relative">
            <Input
              id="auth-phone"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              maxLength={40}
              required
              value={phoneNumber}
              onChange={event => setPhoneNumber(event.target.value)}
              placeholder="0712 345 678"
              className="h-12 rounded-xl border-slate-300 pl-10 text-base"
            />
            <Smartphone className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
          </div>
          <label htmlFor="auth-address" className="block pt-1 text-sm font-semibold text-slate-800">Delivery area</label>
          <div className="relative">
            <Input
              id="auth-address"
              autoComplete="address-level2"
              maxLength={300}
              required
              value={address}
              onChange={event => setAddress(event.target.value)}
              placeholder="e.g. Kilimani"
              className="h-12 rounded-xl border-slate-300 pl-10 text-base"
            />
            <MapPin className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
          </div>
          <label className="flex items-start gap-2 py-2 text-sm text-slate-700">
            <input
              type="checkbox"
              required
              checked={ageConfirmed}
              onChange={event => setAgeConfirmed(event.target.checked)}
              className="mt-1 h-4 w-4 accent-amber-500"
            />
            I’m 18 or over
          </label>
          <div className="flex gap-3 pt-1">
            <Button type="button" variant="outline" onClick={() => setSignupStep(1)} className="h-[50px] flex-1 rounded-xl border-slate-300">
              Back
            </Button>
            <Button type="submit" disabled={loading || cooldown > 0} className="h-[50px] flex-[2] rounded-xl bg-amber-400 font-extrabold text-slate-900 hover:bg-amber-500">
              {loading ? <Loader2 className="h-5 w-5 animate-spin" /> : 'Create account'}
            </Button>
          </div>
        </form>
      ) : (
        <form onSubmit={handleEmailAuth} className="space-y-3">
          <label htmlFor="auth-email" className="block text-sm font-semibold text-slate-800">Email</label>
          <div className="relative">
            <Input
              id="auth-email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={event => setEmail(event.target.value)}
              placeholder="you@example.com"
              className="h-12 rounded-xl border-slate-300 pr-10 text-base"
            />
            <Mail className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
          </div>
          <div className="flex items-center justify-between pt-1">
            <label htmlFor="auth-password" className="text-sm font-semibold text-slate-800">Password</label>
            <button type="button" onClick={() => { setIsRecovering(true); setMessage({ type: 'idle', text: '' }); }} className="text-sm font-semibold text-amber-800 hover:underline">
              Forgot password?
            </button>
          </div>
          <div className="relative">
            <Input
              id="auth-password"
              type={passwordVisible ? 'text' : 'password'}
              autoComplete="current-password"
              required
              value={password}
              onChange={event => setPassword(event.target.value)}
              placeholder="Your password"
              className="h-12 rounded-xl border-slate-300 px-10 pr-12 text-base"
            />
            <Lock className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
            <button type="button" onClick={() => setPasswordVisible(visible => !visible)} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500" aria-label={passwordVisible ? 'Hide password' : 'Show password'}>
              {passwordVisible ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
          <Button type="submit" disabled={loading || cooldown > 0} className="mt-2 h-[50px] w-full rounded-xl bg-amber-400 font-extrabold text-slate-900 hover:bg-amber-500">
            {loading ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" /> Signing in…</> : cooldown > 0 ? `Try again in ${cooldown}s` : 'Sign in'}
          </Button>
        </form>
      )}

      {message.text && (
        <div role={message.type === 'error' ? 'alert' : 'status'} className={cn(
          'mt-4 rounded-xl border px-3 py-2 text-sm',
          message.type === 'error' ? 'border-rose-200 bg-rose-50 text-rose-800' : 'border-emerald-200 bg-emerald-50 text-emerald-800'
        )}>
          <div className="flex items-start gap-2">
            {message.type === 'error'
              ? <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              : <Check className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />}
            <p>{message.text}</p>
          </div>
          {message.text.includes('already exists') && (
            <button type="button" onClick={() => switchAuthMode(false)} className="mt-2 font-semibold underline">
              Sign in instead
            </button>
          )}
        </div>
      )}

      {method === 'email' && !isRecovering && (
        <>
          <div className="my-5 flex items-center gap-3 text-xs text-slate-400">
            <span className="h-px flex-1 bg-slate-200" />
            OR CONTINUE WITH
            <span className="h-px flex-1 bg-slate-200" />
          </div>
          <button
            type="button"
            disabled={loading}
            onClick={async () => {
              if (!supabase) {
                setMessage({ type: 'error', text: 'Google sign-in is not configured. Use email instead.' });
                return;
              }
              setLoading(true);
              try {
                const redirectUrl = new URL('/auth/callback', window.location.origin);
                redirectUrl.searchParams.set('next', returnTo || '/profile');
                const referralCode = sessionStorage.getItem('ob_referral_code');
                if (isSignUp && referralCode) redirectUrl.searchParams.set('ref', referralCode);
                const { error } = await withRequestTimeout(supabase.auth.signInWithOAuth({
                  provider: 'google',
                  options: { redirectTo: redirectUrl.toString() }
                }), 'Google sign-in');
                if (error) throw error;
              } catch (error: unknown) {
                setMessage({ type: 'error', text: (error as Error).message || 'Google sign-in could not be started.' });
              } finally {
                setLoading(false);
              }
            }}
            className="flex h-12 w-full items-center justify-center gap-3 rounded-xl border border-slate-300 bg-white text-sm font-semibold text-slate-800 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : (
              <svg className="h-5 w-5" viewBox="0 0 24 24" aria-hidden="true">
                <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" fill="#4285F4"/>
                <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853"/>
                <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l3.66-2.84z" fill="#FBBC05"/>
                <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335"/>
              </svg>
            )}
            Continue with Google
          </button>
        </>
      )}

      {!isRecovering && method === 'email' && (
        <button
          type="button"
          onClick={() => switchAuthMode(!isSignUp)}
          className="mt-5 w-full py-2 text-sm font-semibold text-amber-800 hover:underline"
        >
          {isSignUp ? 'Already have an account? Sign in' : 'New here? Create account'}
        </button>
      )}

      <p className="mt-4 text-center text-xs text-slate-500">
        18+ only for alcohol products. Phone sign-in is coming soon.
      </p>
    </div>
  );
}
