'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Lock, Mail, Key } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect } from 'react';
import { logAuditAction } from '@/lib/auditService';

function AdminLoginContent() {
  const searchParams = useSearchParams();
  const [mode, setMode] = useState<'pin' | 'staff_pin' | 'email'>('pin');
  const [password, setPassword] = useState('');
  const [email, setEmail] = useState('');

  useEffect(() => {
      const modeParam = searchParams?.get('mode');
      if (modeParam === 'email') {
          setMode('email');
      } else if (typeof window !== 'undefined') {
          const savedMode = localStorage.getItem('ob_admin_mode');
          if (savedMode === 'email' || savedMode === 'pin' || savedMode === 'staff_pin') {
              setMode(savedMode as 'pin' | 'email' | 'staff_pin');
          }

          const savedEmail = localStorage.getItem('ob_admin_email');
          if (savedEmail) setEmail(savedEmail);
      }
  }, [searchParams]);

  const [status, setStatus] = useState<{ type: 'idle' | 'error'; message: string }>({
    type: 'idle',
    message: '',
  });
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    setIsSubmitting(true);
    setStatus({ type: 'idle', message: '' });

    try {
      const response = await fetch('/api/admin/login', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
            mode,
            password,
            email: mode === 'pin' ? undefined : email
        }),
      });

      const payload = await response.json();

      if (!response.ok) {
        throw new Error(payload.error || 'Login failed.');
      }

      // Persist login metadata
      localStorage.setItem('ob_admin_mode', mode);
      if (mode === 'email') localStorage.setItem('ob_admin_email', email);

      const adminEmail = mode === 'pin' ? 'owner@onlinebar.co.ke' : email;
      await logAuditAction(adminEmail, 'OS_SESSION_START', { mode, ip: payload.ip || 'logged' });

      // Wait a moment for the cookie to be set before redirecting
      await new Promise(resolve => setTimeout(resolve, 100));
      window.location.href = '/lord';
    } catch (error: unknown) {
      setStatus({
        type: 'error',
        message: error instanceof Error ? error.message : 'Login failed. Try again.',
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center px-4 py-12 sm:px-6 lg:px-8">
      <div className="max-w-md w-full space-y-8 bg-white p-10 rounded-[2.5rem] border border-slate-100 shadow-2xl">
        <div className="text-center">
          <div className="mx-auto h-12 w-12 rounded-2xl bg-primary/10 flex items-center justify-center text-primary mb-4">
              <Lock className="h-6 w-6" />
          </div>
          <h1 className="text-3xl font-black text-foreground uppercase tracking-tighter">Control Center</h1>
          <p className="mt-2 text-sm text-slate-500 font-medium italic">
            Authorize your access to continue.
          </p>
        </div>

        {searchParams?.get('reason') === 'no-access' && (
          <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-center text-sm text-amber-900" role="alert">
            This account has no admin sections assigned. Contact an owner or sign in with an authorized account.
          </div>
        )}
        {searchParams?.get('reason') === 'access-revoked' && (
          <div className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-center text-sm text-rose-800" role="alert">
            Staff access was suspended or all devices were signed out. Sign in again if your access is still active.
          </div>
        )}

        <div className="grid grid-cols-3 gap-1 p-1 bg-slate-50 rounded-2xl border border-slate-100">
            <button
                onClick={() => setMode('pin')}
                className={cn(
                    "flex-1 py-3 text-[10px] font-black uppercase tracking-widest rounded-xl transition-all",
                    mode === 'pin' ? "bg-white text-foreground shadow-sm" : "text-slate-400 hover:text-slate-600"
                )}
            >
                Owner PIN
            </button>
            <button
                onClick={() => setMode('staff_pin')}
                className={cn(
                    "py-3 text-[10px] font-black uppercase tracking-widest rounded-xl transition-all",
                    mode === 'staff_pin' ? "bg-white text-foreground shadow-sm" : "text-slate-400 hover:text-slate-600"
                )}
            >
                Staff PIN
            </button>
            <button
                onClick={() => setMode('email')}
                className={cn(
                    "py-3 text-[10px] font-black uppercase tracking-widest rounded-xl transition-all",
                    mode === 'email' ? "bg-white text-foreground shadow-sm" : "text-slate-400 hover:text-slate-600"
                )}
            >
                Password
            </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-6">
          {mode !== 'pin' && (
              <div className="space-y-2">
                <label className="text-[10px] font-black uppercase tracking-widest text-slate-400 ml-1">Staff Email</label>
                <div className="relative">
                    <Input
                        type="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="staff@onlinebar.co.ke"
                        className="h-14 rounded-2xl border-slate-100 bg-slate-50/50 pl-12"
                        disabled={isSubmitting}
                        required
                    />
                    <Mail className="absolute left-4 top-1/2 -translate-y-1/2 h-5 w-5 text-slate-300" />
                </div>
              </div>
          )}

          <div className="space-y-2">
            <label className="text-[10px] font-black uppercase tracking-widest text-slate-400 ml-1">
                {mode === 'pin' ? 'Owner PIN' : mode === 'staff_pin' ? 'Staff PIN' : 'Password'}
            </label>
            <div className="relative">
                <Input
                type="password"
                value={password}
                onChange={(event) => setPassword(mode === 'staff_pin' ? event.target.value.replace(/\D/g, '').slice(0, 12) : event.target.value)}
                placeholder={mode === 'staff_pin' ? 'Your staff PIN' : mode === 'pin' ? '••••••••' : 'Your Password'}
                className="h-14 rounded-2xl border-slate-100 bg-slate-50/50 pl-12"
                autoComplete={mode === 'staff_pin' ? 'one-time-code' : 'current-password'}
                inputMode={mode === 'staff_pin' ? 'numeric' : undefined}
                maxLength={mode === 'staff_pin' ? 12 : undefined}
                disabled={isSubmitting}
                required
                />
                <Key className="absolute left-4 top-1/2 -translate-y-1/2 h-5 w-5 text-slate-300" />
            </div>
          </div>

          <Button
            type="submit"
            className="w-full h-16 rounded-[1.5rem] bg-primary text-white font-black uppercase tracking-widest text-[11px] shadow-2xl shadow-primary/20 hover:bg-primary/90 transition-all active:scale-95"
            disabled={isSubmitting}
          >
            {isSubmitting ? 'Authenticating...' : 'Enter Dashboard'}
          </Button>
        </form>

        {status.message && (
          <div className="rounded-2xl bg-rose-50 p-4 border border-rose-100 text-center animate-shake">
            <p className="text-[10px] text-rose-600 font-black uppercase tracking-widest">
              ⚠️ {status.message}
            </p>
          </div>
        )}

        <div className="text-center pt-6 border-t border-slate-100 flex flex-col gap-4">
          <Link
            href="/rider/dashboard"
            className="text-[10px] font-black text-slate-400 hover:text-primary uppercase tracking-widest transition-colors"
          >
            Runner Terminal Access
          </Link>
          <Link
            href="/"
            className="text-[10px] font-black text-primary uppercase tracking-widest hover:underline"
          >
            ← Back to shop
          </Link>
        </div>
      </div>
    </div>
  );
}

export default function AdminLoginPage() {
    return (
        <Suspense fallback={<div className="min-h-screen bg-slate-50 flex items-center justify-center"><div className="animate-spin rounded-full h-10 w-10 border-b-2 border-primary"></div></div>}>
            <AdminLoginContent />
        </Suspense>
    );
}
