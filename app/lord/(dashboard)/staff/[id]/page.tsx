'use client';

import * as React from 'react';
import { useParams, useRouter } from 'next/navigation';
import {
  ShieldCheck,
  Lock,
  Clock,
  History,
  Activity,
  ArrowLeft,
  Loader2,
  ShieldAlert,
  Database,
  Globe,
  Smartphone,
  DollarSign,
  TrendingUp,
  Package,
  Mail,
  Copy
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { cn, formatPrice } from '@/lib/utils';

interface StaffProfile {
    id: string;
    email: string;
    role: string;
    status: string;
    is_online: boolean;
    current_route: string | null;
    presence_last_seen_at: string | null;
    last_activity_at: string;
    completed_tasks: number;
    overdue_tasks: number;
    sla_rating: number;
    created_at: string;
    access_suspended: boolean;
}

interface StaffPageActivity {
    session_id: string;
    route: string;
    started_at: string;
    last_seen_at: string;
    ended_at: string | null;
    active_seconds: number;
}

interface AuditLog {
    id: string;
    action: string;
    ip_address: string;
    device_info: string;
    created_at: string;
    details: Record<string, unknown>;
}

interface StaffOrder {
    id: number;
    total_price: number;
    created_at: string;
    status: string;
}

export default function StaffProfilePage() {
    const params = useParams();
    const id = params?.id as string;
    const router = useRouter();
    const [staff, setStaff] = React.useState<StaffProfile | null>(null);
    const [logs, setLogs] = React.useState<AuditLog[]>([]);
    const [orders, setOrders] = React.useState<StaffOrder[]>([]);
    const [activity, setActivity] = React.useState<StaffPageActivity[]>([]);
    const [loading, setLoading] = React.useState(true);
    const [error, setError] = React.useState('');
    const [auditLogsVisible, setAuditLogsVisible] = React.useState(true);
    const [controlAction, setControlAction] = React.useState('');
    const [controlMessage, setControlMessage] = React.useState<{ type: 'success' | 'error'; text: string } | null>(null);
    const [newPin, setNewPin] = React.useState('');

    const fetchData = React.useCallback(async () => {
        if (!id) {
            setError('A staff member ID is required.');
            setLoading(false);
            return;
        }
        setLoading(true);
        setError('');
        try {
            const response = await fetch(`/api/admin/staff?id=${encodeURIComponent(id)}`, { cache: 'no-store' });
            const result = await response.json() as {
                staff?: StaffProfile;
                logs?: AuditLog[];
                activity?: StaffPageActivity[];
                orders?: StaffOrder[];
                auditLogsVisible?: boolean;
                error?: string;
            };
            if (!response.ok) throw new Error(result.error || 'Staff profile could not be loaded.');
            if (!result.staff) throw new Error('Staff profile response was incomplete.');
            setStaff(result.staff);
            setLogs(result.logs || []);
            setActivity(result.activity || []);
            setOrders(result.orders || []);
            setAuditLogsVisible(result.auditLogsVisible !== false);
        } catch (cause) {
            console.error('[StaffProfile] Could not load staff profile:', cause);
            setStaff(null);
            setError(cause instanceof Error ? cause.message : 'Staff profile could not be loaded.');
        } finally {
            setLoading(false);
        }
    }, [id]);

    React.useEffect(() => {
        fetchData();
    }, [fetchData]);

    const totalSales = React.useMemo(() => {
        return orders.filter(o => o.status === 'Delivered' || o.status === 'Completed').reduce((sum, o) => sum + (o.total_price || 0), 0);
    }, [orders]);

    const runSecurityAction = async (action: 'suspend' | 'restore' | 'revoke_sessions' | 'reset_pin' | 'send_password_reset') => {
        const prompts: Record<typeof action, string> = {
            suspend: 'Suspend this staff member and revoke all active sessions?',
            restore: "Restore this staff member's access? They will need to sign in again.",
            revoke_sessions: 'Sign this staff member out of all devices?',
            reset_pin: 'Generate a new unique 8-digit PIN and revoke all active sessions?',
            send_password_reset: 'Send a password reset link to this staff member and revoke all active sessions?'
        };
        if (!window.confirm(prompts[action])) return;

        setControlAction(action);
        setControlMessage(null);
        setNewPin('');
        try {
            const response = await fetch('/api/admin/staff', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ action, id })
            });
            const result = await response.json() as {
                success?: boolean;
                error?: string;
                temporaryPin?: string;
                staff?: { access_suspended?: boolean };
            };
            if (!response.ok) throw new Error(result.error || 'Staff security action failed.');
            const accessSuspended = result.staff?.access_suspended;
            if (typeof accessSuspended === 'boolean') {
                setStaff(current => current ? { ...current, access_suspended: accessSuspended } : current);
            }
            if (result.temporaryPin) setNewPin(result.temporaryPin);
            const messages: Record<typeof action, string> = {
                suspend: 'Staff access suspended. Existing sessions have been revoked.',
                restore: 'Staff access restored. The staff member must sign in again.',
                revoke_sessions: 'All staff sessions have been revoked.',
                reset_pin: 'A new PIN was generated and all sessions were revoked. Copy the PIN now; it will not be shown again.',
                send_password_reset: 'Password reset email sent. Existing sessions have been revoked.'
            };
            setControlMessage({ type: 'success', text: messages[action] });
        } catch (cause) {
            setControlMessage({
                type: 'error',
                text: cause instanceof Error ? cause.message : 'Staff security action failed.'
            });
        } finally {
            setControlAction('');
        }
    };

    if (loading) return (
        <div className="min-h-screen flex flex-col items-center justify-center gap-4 bg-white">
            <Loader2 className="animate-spin text-primary" />
            <p className="text-[10px] font-black uppercase text-slate-400 tracking-widest">Opening Personnel File...</p>
        </div>
    );

    if (!staff) return (
        <div className="min-h-screen flex flex-col items-center justify-center p-8 text-center bg-white">
            <ShieldAlert className="h-12 w-12 text-rose-500 mb-4" />
            <h1 className="text-2xl font-black uppercase text-foreground">{error.includes('was not found') ? 'Staff Node Not Found' : 'Staff Profile Could Not Load'}</h1>
            {error && <p role="alert" className="mt-3 max-w-lg text-sm text-rose-700">{error}</p>}
            <Button onClick={() => router.push('/lord/staff')} variant="ghost" className="mt-4">Return to Directory</Button>
        </div>
    );

    return (
        <div className="p-8 space-y-10 bg-slate-50 min-h-screen text-left selection:bg-primary/20">
            <header className="flex items-center gap-6 border-b border-slate-200 pb-8">
                <Button onClick={() => router.back()} variant="outline" size="icon" className="h-12 w-12 rounded-xl bg-white border-slate-200">
                    <ArrowLeft size={20} />
                </Button>
                <div>
                    <div className="flex items-center gap-3 mb-1 text-left">
                        <span className={cn(
                            "px-2 py-0.5 rounded-md text-[7px] font-black uppercase tracking-widest",
                            staff.is_online ? "bg-emerald-500 text-white animate-pulse" : "bg-slate-200 text-slate-500"
                        )}>{staff.is_online ? 'Online' : 'Offline'}</span>
                        <p className="text-[10px] font-black text-primary uppercase tracking-[0.3em]">{staff.role.replace('_', ' ')} Node</p>
                    </div>
                    <h1 className="text-4xl font-black text-foreground uppercase tracking-tighter leading-none">{staff.email.split('@')[0]}</h1>
                </div>
            </header>

            <div className="grid lg:grid-cols-12 gap-10">

                {/* LEFT: ACCOUNTABILITY */}
                <div className="lg:col-span-4 space-y-8">
                    <Card className="p-10 rounded-[3.5rem] bg-white border border-slate-100 shadow-sm space-y-10 text-left">
                        <div className="flex justify-between items-start">
                            <div className="h-16 w-16 rounded-[2rem] bg-primary flex items-center justify-center text-white font-black text-2xl shadow-xl shadow-primary/20">
                                {staff.email.substring(0, 2).toUpperCase()}
                            </div>
                            <div className="text-right">
                                <p className="text-[9px] font-black text-slate-400 uppercase tracking-widest">SLA Performance</p>
                                <p className="text-2xl font-black text-emerald-500">{staff.sla_rating}%</p>
                            </div>
                        </div>

                        <div className="space-y-6">
                            <div className="space-y-1">
                                <p className="text-[8px] font-black uppercase text-slate-400">Authorized Email</p>
                                <p className="text-sm font-black text-foreground">{staff.email}</p>
                            </div>
                            <div className="space-y-1">
                                <p className="text-[8px] font-black uppercase text-slate-400">Node Established</p>
                                <p className="text-sm font-black text-foreground">{new Date(staff.created_at).toLocaleDateString()}</p>
                            </div>
                            <div className="space-y-1">
                                <p className="text-[8px] font-black uppercase text-slate-400">Access</p>
                                <p className={cn('text-sm font-black', staff.access_suspended ? 'text-rose-600' : 'text-emerald-600')}>
                                    {staff.access_suspended ? 'Suspended' : 'Active'}
                                </p>
                            </div>
                        </div>

                        <div className="grid grid-cols-2 gap-4 pt-6 border-t border-slate-50">
                            <div className="space-y-1">
                                <p className="text-[8px] font-black text-slate-400 uppercase">Completed</p>
                                <p className="text-xl font-black text-foreground">{staff.completed_tasks}</p>
                            </div>
                            <div className="space-y-1 text-right">
                                <p className="text-[8px] font-black text-slate-400 uppercase">Overdue</p>
                                <p className="text-xl font-black text-rose-500">{staff.overdue_tasks}</p>
                            </div>
                        </div>
                    </Card>

                    {/* SALES PERFORMANCE */}
                    <Card className="p-10 rounded-[3.5rem] bg-white border border-slate-100 shadow-sm space-y-8 text-left">
                        <div className="flex items-center gap-4">
                            <div className="h-12 w-12 rounded-2xl bg-emerald-50 flex items-center justify-center text-emerald-500 shadow-inner">
                                <DollarSign size={24} />
                            </div>
                            <div>
                                <h3 className="text-xl font-black uppercase tracking-tighter text-foreground">Sales Volume</h3>
                                <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest mt-1">Lifetime Contribution</p>
                            </div>
                        </div>
                        <div>
                            <p className="text-4xl font-black text-foreground tracking-tighter">{formatPrice(totalSales)}</p>
                            <div className="flex items-center gap-2 mt-4">
                                <TrendingUp size={14} className="text-emerald-500" />
                                <span className="text-[10px] font-black text-emerald-500 uppercase tracking-widest">{orders.length} Missions Logged</span>
                            </div>
                        </div>
                    </Card>

                    <Card className="p-6 sm:p-8 rounded-[2rem] bg-white border border-slate-100 shadow-sm space-y-5 text-left">
                        <div className="flex items-center gap-3">
                            <Activity className="h-5 w-5 text-primary" />
                            <h3 className="text-lg font-black uppercase tracking-tight">Page Activity</h3>
                        </div>
                        {auditLogsVisible ? (
                            <>
                                <p className="text-sm font-bold text-foreground">
                                    {activity.reduce((total, entry) => total + entry.active_seconds, 0) / 60 < 1
                                        ? '<1'
                                        : (activity.reduce((total, entry) => total + entry.active_seconds, 0) / 60).toFixed(1)} estimated active minutes
                                </p>
                                <p className="text-xs leading-relaxed text-slate-500">
                                    Recent 100 page sessions. Active time is approximate and should not be treated as definitive payroll evidence.
                                </p>
                                <div className="max-h-72 space-y-2 overflow-y-auto">
                                    {activity.map(entry => (
                                        <div key={entry.session_id} className="flex items-start justify-between gap-3 rounded-xl bg-slate-50 p-3">
                                            <div className="min-w-0">
                                                <p className="break-all text-xs font-black text-foreground">{entry.route}</p>
                                                <p className="mt-1 text-[10px] text-slate-500">
                                                    {new Date(entry.started_at).toLocaleString()}
                                                    {!entry.ended_at ? ' · In progress' : ''}
                                                </p>
                                            </div>
                                            <span className="shrink-0 text-xs font-black text-primary">
                                                {(entry.active_seconds / 60).toFixed(1)} min
                                            </span>
                                        </div>
                                    ))}
                                    {activity.length === 0 && (
                                        <p className="rounded-xl bg-slate-50 p-4 text-xs text-slate-500">No page activity has been recorded yet.</p>
                                    )}
                                </div>
                            </>
                        ) : (
                            <p className="text-xs text-slate-500">Activity details require audit-log permission.</p>
                        )}
                    </Card>

                    <Card className="p-10 rounded-[3.5rem] bg-white border border-slate-100 shadow-sm space-y-6 text-left relative overflow-hidden group">
                        <div className="relative z-10 space-y-6">
                            <h3 className="text-sm font-black uppercase tracking-widest text-slate-400 flex items-center gap-2"><Clock size={16} /> Latest Tracked Activity</h3>
                            <div>
                                <p className="text-2xl font-black text-foreground uppercase tracking-tight">
                                    {staff.presence_last_seen_at
                                        ? new Date(staff.presence_last_seen_at).toLocaleTimeString()
                                        : 'No tracked session'}
                                </p>
                                {staff.presence_last_seen_at && (
                                    <p className="text-[9px] font-bold text-slate-400 uppercase mt-1 tracking-widest">
                                        {new Date(staff.presence_last_seen_at).toLocaleDateString()}
                                    </p>
                                )}
                                {staff.current_route && (
                                    <p className="mt-3 break-all text-xs font-semibold text-slate-500">
                                        Last page: {staff.current_route}
                                    </p>
                                )}
                            </div>
                        </div>
                        <Activity className="absolute -bottom-10 -right-10 h-48 w-48 text-primary/5 rotate-12 -z-0" />
                    </Card>
                </div>

                {/* RIGHT: AUDIT & ORDERS */}
                <div className="lg:col-span-8 space-y-8">

                    {/* RECENT SALES LOG */}
                    <Card className="rounded-[3.5rem] border border-slate-100 bg-white shadow-sm overflow-hidden text-left">
                        <div className="p-8 border-b border-slate-50 flex items-center justify-between">
                            <div className="flex items-center gap-3">
                                <Package className="h-6 w-6 text-primary" />
                                <h2 className="text-2xl font-black text-foreground uppercase tracking-tighter">Attributed Orders</h2>
                            </div>
                            <span className="text-[10px] font-black uppercase text-slate-400 bg-slate-50 px-4 py-2 rounded-full border border-slate-100">Live Queue</span>
                        </div>
                        <div className="overflow-x-auto">
                            <table className="w-full text-left">
                                <thead>
                                    <tr className="bg-slate-50 text-slate-400 font-black uppercase text-[9px] tracking-[0.2em]">
                                        <th className="px-10 py-6">Mission ID</th>
                                        <th className="px-10 py-6">Value</th>
                                        <th className="px-10 py-6">Status</th>
                                        <th className="px-10 py-6 text-right">Date</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-50">
                                    {orders.slice(0, 5).map(order => (
                                        <tr key={order.id} className="hover:bg-slate-50 transition-colors">
                                            <td className="px-10 py-8 font-black text-foreground uppercase text-xs">#{order.id}</td>
                                            <td className="px-10 py-8 font-bold text-foreground">{formatPrice(order.total_price)}</td>
                                            <td className="px-10 py-8">
                                                <span className={cn(
                                                    "px-3 py-1 rounded-lg text-[8px] font-black uppercase tracking-widest",
                                                    order.status === 'Delivered' ? "bg-emerald-50 text-emerald-600" : "bg-primary/10 text-primary"
                                                )}>{order.status}</span>
                                            </td>
                                            <td className="px-10 py-8 text-right text-[10px] font-bold text-slate-400">{new Date(order.created_at).toLocaleDateString()}</td>
                                        </tr>
                                    ))}
                                    {orders.length === 0 && (
                                        <tr>
                                            <td colSpan={4} className="px-10 py-20 text-center opacity-30 italic text-xs font-black uppercase">No attributed orders found.</td>
                                        </tr>
                                    )}
                                </tbody>
                            </table>
                        </div>
                    </Card>

                    <Card className="rounded-[3.5rem] border border-slate-100 bg-white shadow-sm overflow-hidden text-left">
                        <div className="p-8 border-b border-slate-50 flex items-center justify-between">
                            <div className="flex items-center gap-3">
                                <History className="h-6 w-6 text-primary" />
                                <h2 className="text-2xl font-black text-foreground uppercase tracking-tighter">Surgical Audit Trail</h2>
                            </div>
                            <span className="text-[10px] font-black uppercase text-slate-400 bg-slate-50 px-4 py-2 rounded-full border border-slate-100">Action Telemetry</span>
                        </div>

                        <div className="overflow-x-auto">
                            <table className="w-full text-left">
                                <thead>
                                    <tr className="bg-slate-50 text-slate-400 font-black uppercase text-[9px] tracking-[0.2em]">
                                        <th className="px-10 py-6">Action Pulse</th>
                                        <th className="px-10 py-6">Identity Signals</th>
                                        <th className="px-10 py-6 text-right">Time</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-50">
                                    {logs.map(log => (
                                        <tr key={log.id} className="hover:bg-slate-50/50 transition-colors group">
                                            <td className="px-10 py-8">
                                                <span className="text-[10px] font-black text-primary uppercase bg-primary/5 px-3 py-1.5 rounded-lg border border-primary/10">
                                                    {log.action.replace(/_/g, ' ')}
                                                </span>
                                                <p className="text-[9px] font-medium text-slate-400 mt-2 italic truncate max-w-[200px]">
                                                    {JSON.stringify(log.details)}
                                                </p>
                                            </td>
                                            <td className="px-10 py-8">
                                                <div className="space-y-2">
                                                    <div className="flex items-center gap-2">
                                                        <Globe size={10} className="text-slate-300" />
                                                        <span className="text-[10px] font-black text-foreground">{log.ip_address}</span>
                                                    </div>
                                                    <div className="flex items-center gap-2">
                                                        <Smartphone size={10} className="text-slate-300" />
                                                        <span className="text-[9px] font-bold text-slate-400 uppercase tracking-tight">{log.device_info}</span>
                                                    </div>
                                                </div>
                                            </td>
                                            <td className="px-10 py-8 text-right">
                                                <p className="text-xs font-black text-foreground uppercase tracking-tight">{new Date(log.created_at).toLocaleTimeString()}</p>
                                                <p className="text-[9px] font-bold text-slate-400 uppercase">{new Date(log.created_at).toLocaleDateString()}</p>
                                            </td>
                                        </tr>
                                    ))}
                                    {logs.length === 0 && (
                                        <tr>
                                            <td colSpan={3} className="px-10 py-20 text-center opacity-30">
                                                <History size={48} className="mx-auto mb-4" />
                                                <p className="text-[10px] font-black uppercase tracking-widest italic">{auditLogsVisible ? 'No operational logs recorded for this node.' : 'Audit history requires audit-log permission.'}</p>
                                            </td>
                                        </tr>
                                    )}
                                </tbody>
                            </table>
                        </div>
                    </Card>

                    {controlMessage && (
                        <p role={controlMessage.type === 'error' ? 'alert' : 'status'} className={cn(
                            'rounded-2xl border p-4 text-sm font-bold',
                            controlMessage.type === 'error' ? 'border-rose-200 bg-rose-50 text-rose-700' : 'border-emerald-200 bg-emerald-50 text-emerald-700'
                        )}>{controlMessage.text}</p>
                    )}
                    {newPin && (
                        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4">
                            <div>
                                <p className="text-xs font-black uppercase text-amber-900">New staff PIN - copy now</p>
                                <p className="mt-1 font-mono text-2xl font-black tracking-[0.3em] text-amber-950">{newPin}</p>
                            </div>
                            <Button
                                variant="outline"
                                className="rounded-xl"
                                onClick={async () => {
                                    try {
                                        await navigator.clipboard.writeText(newPin);
                                        setControlMessage({ type: 'success', text: 'PIN copied to clipboard.' });
                                    } catch (cause) {
                                        console.error('[StaffProfile] Could not copy the new PIN:', cause);
                                        setControlMessage({ type: 'error', text: 'Could not copy the PIN. Select and copy it manually.' });
                                    }
                                }}
                            >
                                <Copy size={16} className="mr-2" /> Copy PIN
                            </Button>
                        </div>
                    )}

                    {/* COMMAND CONTROLS */}
                    <div className="grid md:grid-cols-2 gap-8">
                         <Card className="p-10 rounded-[3.5rem] bg-white border border-slate-100 shadow-sm space-y-8 text-left group hover:border-primary/20 transition-all">
                             <div className="flex items-center gap-4">
                                 <div className="h-12 w-12 rounded-2xl bg-primary/10 flex items-center justify-center text-primary group-hover:scale-110 transition-transform"><Lock size={24} /></div>
                                 <h3 className="text-xl font-black uppercase tracking-tighter">Security Node</h3>
                             </div>
                             <div className="space-y-4">
                                 <Button disabled={Boolean(controlAction)} onClick={() => runSecurityAction('reset_pin')} className="w-full h-14 rounded-2xl bg-primary text-white font-black uppercase text-[10px] tracking-widest active:scale-95 transition-all shadow-xl shadow-primary/20">
                                     {controlAction === 'reset_pin' ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Lock className="mr-2 h-4 w-4" />}
                                     Generate New PIN
                                 </Button>
                                 <Button disabled={Boolean(controlAction)} onClick={() => runSecurityAction('send_password_reset')} variant="outline" className="w-full h-14 rounded-2xl font-black uppercase text-[10px] tracking-widest">
                                     {controlAction === 'send_password_reset' ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Mail className="mr-2 h-4 w-4" />}
                                     Send Password Reset Link
                                 </Button>
                                 <Button disabled={Boolean(controlAction)} onClick={() => runSecurityAction('revoke_sessions')} variant="outline" className="w-full h-14 rounded-2xl border-rose-100 text-rose-500 font-black uppercase text-[10px] tracking-widest hover:bg-rose-50">
                                     {controlAction === 'revoke_sessions' ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                                     Sign Out All Devices
                                 </Button>
                                 <Button
                                     disabled={Boolean(controlAction)}
                                     onClick={() => runSecurityAction(staff.access_suspended ? 'restore' : 'suspend')}
                                     variant="outline"
                                     className={cn(
                                         'w-full h-14 rounded-2xl font-black uppercase text-[10px] tracking-widest',
                                         staff.access_suspended ? 'border-emerald-200 text-emerald-700 hover:bg-emerald-50' : 'border-rose-100 text-rose-500 hover:bg-rose-50'
                                     )}
                                 >
                                     {staff.access_suspended ? 'Restore Staff Access' : 'Suspend Staff Access'}
                                 </Button>
                             </div>
                         </Card>

                         <Card className="p-10 rounded-[3.5rem] bg-emerald-500 text-white border-none shadow-2xl relative overflow-hidden group text-left">
                             <div className="relative z-10 space-y-6">
                                 <div className="flex items-center gap-4">
                                     <div className="h-12 w-12 rounded-2xl bg-white/20 flex items-center justify-center backdrop-blur-md border border-white/20 shadow-sm"><ShieldCheck size={28} /></div>
                                     <h3 className="text-xl font-black uppercase tracking-tighter">Operational Authority</h3>
                                 </div>
                                 <p className="text-xs font-medium opacity-80 leading-relaxed italic pr-4">
                                     &quot;Authorized to perform enterprise-level operations. All actions are logged and synced with the Master Ledger.&quot;
                                 </p>
                                 <div className="pt-4 border-t border-white/10 flex justify-between items-center">
                                     <span className="text-[8px] font-black uppercase tracking-widest opacity-60">Status: Verified Unit</span>
                                     <div className="h-2 w-2 rounded-full bg-white animate-pulse" />
                                 </div>
                             </div>
                             <Database className="absolute -bottom-10 -right-10 h-64 w-64 text-white/5 rotate-12 -z-0" />
                         </Card>
                    </div>
                </div>
            </div>
        </div>
    );
}
