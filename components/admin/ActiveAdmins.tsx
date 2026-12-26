'use client';

import * as React from 'react';
import { Activity, ExternalLink, GlassWater } from 'lucide-react';
import { Card } from '@/components/ui/card';
import Link from 'next/link';
import { useAdmin } from '@/context/AdminContext';

interface AdminSession {
    id: string;
    email: string;
    is_online: boolean;
    current_route: string | null;
    presence_last_seen_at: string | null;
}

export default function ActiveAdmins() {
    const { permissions } = useAdmin();
    const [activeAdmins, setActiveAdmins] = React.useState<AdminSession[]>([]);
    const [loading, setLoading] = React.useState(true);
    const [error, setError] = React.useState('');

    const fetchAdmins = React.useCallback(async () => {
        if (!permissions.can_manage_staff) {
            setLoading(false);
            return;
        }
        try {
            const response = await fetch('/api/admin/staff', { cache: 'no-store' });
            const result = await response.json() as { staff?: AdminSession[]; error?: string };
            if (!response.ok) throw new Error(result.error || 'Staff presence could not be loaded.');
            setActiveAdmins((result.staff || []).filter(staff => staff.is_online));
            setError('');
        } catch (err) {
            console.error('[ActiveStaff] Could not load live staff presence:', err);
            setError(err instanceof Error ? err.message : 'Staff presence could not be loaded.');
        } finally {
            setLoading(false);
        }
    }, [permissions.can_manage_staff]);

    React.useEffect(() => {
        if (!permissions.can_manage_staff) return;
        void fetchAdmins();
        const interval = window.setInterval(() => void fetchAdmins(), 30_000);
        return () => clearInterval(interval);
    }, [fetchAdmins, permissions.can_manage_staff]);

    if (!permissions.can_manage_staff) return null;

    return (
        <Card className="p-8 rounded-[3rem] bg-white border border-slate-100 shadow-sm space-y-8 relative overflow-hidden group text-left">
            <div className="relative z-10 space-y-8">
                <div className="flex items-center justify-between">
                    <div className="flex items-center gap-3">
                        <div className="h-10 w-10 rounded-xl bg-primary/10 flex items-center justify-center text-primary shadow-sm"><GlassWater size={20} /></div>
                        <h3 className="text-[10px] font-black uppercase text-muted-foreground tracking-[0.4em]">Staff Online Now</h3>
                    </div>
                    <div className="flex items-center gap-2 px-3 py-1 bg-emerald-50 text-emerald-600 rounded-full text-[9px] font-black uppercase border border-emerald-100">
                        <div className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" /> {loading && activeAdmins.length === 0 ? 'Checking' : activeAdmins.length} Online
                    </div>
                </div>

                <div className="space-y-4">
                    {error && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-xs text-rose-700">{error}</p>}
                    {activeAdmins.length === 0 ? (
                        <p className="py-6 text-center text-[10px] font-black text-slate-300 uppercase italic">
                            {loading ? 'Checking live staff sessions…' : error ? 'Presence is unavailable.' : 'No staff are currently online.'}
                        </p>
                    ) : activeAdmins.map((admin) => (
                        <div key={admin.id} className="p-4 rounded-2xl bg-slate-50 border border-slate-100 flex items-center justify-between group/session transition-all hover:bg-white hover:shadow-lg">
                            <div className="flex items-center gap-4">
                                <div className="h-10 w-10 rounded-xl bg-white border border-slate-200 flex items-center justify-center text-foreground font-black text-[10px] uppercase shadow-sm">
                                    {admin.email.substring(0, 2)}
                                </div>
                                <div className="min-w-0">
                                    <p className="text-xs font-black text-foreground uppercase truncate">{admin.email}</p>
                                    <div className="flex items-center gap-2 mt-1">
                                        <p className="text-[8px] font-bold text-slate-400 uppercase tracking-widest truncate">
                                            At: {admin.current_route || 'Page not detected'}
                                        </p>
                                    </div>
                                </div>
                            </div>
                            <div className="flex items-center gap-4">
                                <p className="text-[8px] font-black text-slate-300 uppercase">
                                    {admin.presence_last_seen_at
                                        ? new Date(admin.presence_last_seen_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                                        : ''}
                                </p>
                                <Link href={`/lord/staff/${admin.id}`} aria-label={`View activity for ${admin.email}`}>
                                    <ExternalLink size={14} className="text-primary" />
                                </Link>
                            </div>
                        </div>
                    ))}
                </div>
            </div>
            <Activity className="absolute -bottom-10 -right-10 h-48 w-48 text-primary/5 rotate-12 -z-0" />
        </Card>
    );
}
