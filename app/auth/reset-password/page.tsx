'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Lock, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { supabase } from '@/lib/supabaseClient';

export default function ResetPasswordPage() {
  const [ready, setReady] = useState(false);
  const [checking, setChecking] = useState(true);
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [returnPath, setReturnPath] = useState('/auth?mode=signin');
  const [message, setMessage] = useState('');
  const [isError, setIsError] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const requestedNext = new URLSearchParams(window.location.search).get('next');
    if (requestedNext === '/lord/login?mode=email') setReturnPath(requestedNext);

    const client = supabase;
    if (!client) {
      setMessage('Password recovery is not configured. Contact an administrator.');
      setIsError(true);
      setChecking(false);
      return;
    }

    let active = true;
    const { data: { subscription } } = client.auth.onAuthStateChange((event, session) => {
      if (active && event === 'PASSWORD_RECOVERY' && session?.user) setReady(true);
    });

    const establishRecoverySession = async () => {
      const code = new URLSearchParams(window.location.search).get('code');
      if (code) {
        const { error } = await client.auth.exchangeCodeForSession(code);
        if (error) throw error;
      }
      const { data, error } = await client.auth.getSession();
      if (error) throw error;
      if (!active) return;
      if (data.session?.user) {
        setReady(true);
      } else {
        setMessage('This password reset link is invalid or expired. Request a new one.');
        setIsError(true);
      }
    };

    void establishRecoverySession().catch(error => {
      console.error('[PasswordRecovery] Could not establish the recovery session:', error);
      if (active) {
        setMessage(error instanceof Error ? error.message : 'Could not verify this reset link.');
        setIsError(true);
      }
    }).finally(() => {
      if (active) setChecking(false);
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);

  const updatePassword = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const client = supabase;
    if (!client) return;
    if (password.length < 8) {
      setMessage('Use at least 8 characters for the new password.');
      setIsError(true);
      return;
    }
    if (password !== confirmPassword) {
      setMessage('The passwords do not match.');
      setIsError(true);
      return;
    }

    setSaving(true);
    setMessage('');
    setIsError(false);
    try {
      const { error } = await client.auth.updateUser({ password });
      if (error) throw error;
      setPassword('');
      setConfirmPassword('');
      setReady(false);
      setMessage('Password updated. Sign in with your new password.');
    } catch (error) {
      console.error('[PasswordRecovery] Could not update the password:', error);
      setMessage(error instanceof Error ? error.message : 'Could not update the password.');
      setIsError(true);
    } finally {
      setSaving(false);
    }
  };

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-50 px-4 py-12">
      <section className="w-full max-w-md space-y-6 rounded-3xl border border-slate-100 bg-white p-6 shadow-xl sm:p-8">
        <header>
          <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-primary/10 text-primary">
            <Lock className="h-6 w-6" />
          </div>
          <h1 className="text-2xl font-black text-slate-900">Set a new password</h1>
          <p className="mt-2 text-sm text-slate-600">Choose a new password with at least 8 characters.</p>
        </header>

        {checking && (
          <p className="flex items-center gap-2 text-sm text-slate-600" role="status">
            <Loader2 className="h-4 w-4 animate-spin" /> Verifying reset link…
          </p>
        )}

        {ready && (
          <form onSubmit={updatePassword} className="space-y-4">
            <Input
              type="password"
              autoComplete="new-password"
              minLength={8}
              maxLength={128}
              required
              value={password}
              onChange={event => setPassword(event.target.value)}
              placeholder="New password"
              aria-label="New password"
            />
            <Input
              type="password"
              autoComplete="new-password"
              minLength={8}
              maxLength={128}
              required
              value={confirmPassword}
              onChange={event => setConfirmPassword(event.target.value)}
              placeholder="Confirm new password"
              aria-label="Confirm new password"
            />
            <Button type="submit" disabled={saving} className="w-full">
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Update password'}
            </Button>
          </form>
        )}

        {message && (
          <p role={isError ? 'alert' : 'status'} className={`rounded-xl p-3 text-sm ${isError ? 'bg-rose-50 text-rose-800' : 'bg-emerald-50 text-emerald-800'}`}>
            {message}
          </p>
        )}

        {!checking && !ready && !isError && message && (
          <Link className="block text-center text-sm font-bold text-primary underline" href={returnPath}>
            Continue to sign in
          </Link>
        )}
      </section>
    </main>
  );
}
