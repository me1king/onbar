'use client';

import { useState, useEffect } from 'react';
import { supabase } from '@/lib/supabaseClient';
import {
  Download,
  Calendar,
  RefreshCcw,
  TrendingUp,
  DollarSign,
  FileText,
  Clock,
  PieChart,
  Loader2,
  ShieldCheck,
  Wine
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { formatPrice, cn } from '@/lib/utils';
import jsPDF from 'jspdf';
import 'jspdf-autotable';

interface SplitPaymentReport {
    canIssueRefund: boolean;
    metrics: {
        sharedOrders: number;
        linkOpens: number;
        linkShares: number;
        paymentAttemptVisitors: number;
        paymentAttemptEvents: number;
        openersWithoutAttempt: number;
        openToAttemptRate: number | null;
        productBrowsingVisitors: number;
        productBrowseRate: number | null;
        contributionCount: number;
        paidContributions: number;
        confirmedKsh: number;
        failedContributions: number;
        pendingContributions: number;
        failedStartEvents: number;
        analyticsError: string | null;
    };
    sessions: {
        orderId: number;
        customerName: string;
        orderStatus: string;
        provider: string;
        orderTotalKsh: number;
        sessionStatus: string;
        createdAt: string;
        journey: {
            linkOpens: number;
            shareActions: number;
            attemptedVisitors: number;
            productBrowsers: number;
            failedStarts: number;
            invites: {
                inviteId: string;
                recipientLabel: string;
                linkOpens: number;
                shareActions: number;
                attemptedVisitors: number;
                productBrowsers: number;
                failedStarts: number;
                pagesViewed: string[];
            }[];
        };
        contributors: {
            id: number;
            name: string;
            phone: string;
            amountKsh: number;
            status: string;
            receipt: string | null;
            createdAt: string;
            refunds: {
                id: string;
                amountKsh: number;
                reason: string;
                status: 'requested' | 'issued' | 'declined';
                providerReference: string | null;
                requestedBy: string;
                resolvedBy: string | null;
                createdAt: string;
            }[];
        }[];
    }[];
    truncated: boolean;
    journeyAnalyticsTruncated: boolean;
}

export default function AdminReportsPage() {
    const [orders, setOrders] = useState<{ id: number; customer_name: string; total_price: number; status: string; payment_method: string; created_at: string }[]>([]);
    const [products, setProducts] = useState<{ id: number; name: string; category: string; price: number; stock: number }[]>([]);
    const [loading, setLoading] = useState(true);
    const [generating, setGenerating] = useState<string | null>(null);
    const [startDate, setStartDate] = useState('');
    const [endDate, setEndDate] = useState('');
    const [splitPayments, setSplitPayments] = useState<SplitPaymentReport | null>(null);
    const [splitPaymentsError, setSplitPaymentsError] = useState('');
    const [splitPaymentsLoading, setSplitPaymentsLoading] = useState(true);
    const [refundDrafts, setRefundDrafts] = useState<Record<number, { amount: string; reason: string }>>({});
    const [refundReferences, setRefundReferences] = useState<Record<string, string>>({});
    const [refundWorkingId, setRefundWorkingId] = useState<string | number | null>(null);

    const fetchSplitPayments = async () => {
        setSplitPaymentsLoading(true);
        setSplitPaymentsError('');
        try {
            const response = await fetch('/api/admin/split-payments', { cache: 'no-store' });
            const result = await response.json() as SplitPaymentReport & { error?: string };
            if (!response.ok) throw new Error(result.error || 'Split payment usage could not be loaded.');
            setSplitPayments(result);
        } catch (error) {
            setSplitPaymentsError(error instanceof Error ? error.message : 'Split payment usage could not be loaded.');
        } finally {
            setSplitPaymentsLoading(false);
        }
    };

    const submitRefundAction = async (
        action: 'request' | 'resolve',
        identifier: string | number,
        extra: Record<string, string | number>
    ) => {
        setRefundWorkingId(identifier);
        setSplitPaymentsError('');
        try {
            const response = await fetch('/api/admin/split-payment-refunds', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ action, ...extra })
            });
            const result = await response.json() as { error?: string };
            if (!response.ok) throw new Error(result.error || 'Refund case could not be saved.');
            if (action === 'request') {
                setRefundDrafts(current => ({ ...current, [Number(identifier)]: { amount: '', reason: '' } }));
            }
            await fetchSplitPayments();
        } catch (error) {
            setSplitPaymentsError(error instanceof Error ? error.message : 'Refund case could not be saved.');
        } finally {
            setRefundWorkingId(null);
        }
    };

    const fetchData = async () => {
        if (!supabase) return;
        setLoading(true);
        try {
            const [ordersRes, productsRes] = await Promise.all([
                supabase.from('orders').select('*').order('created_at', { ascending: false }),
                supabase.from('products').select('*')
            ]);
            setOrders(ordersRes.data || []);
            setProducts(productsRes.data || []);
        } catch (err) {
            console.error(err);
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        fetchData();
        void fetchSplitPayments();
    }, []);

    const generatePDF = (type: 'Daily' | 'Weekly' | 'Monthly' | 'Profit' | 'Inventory' | 'Custom') => {
        setGenerating(type);
        const doc = new jsPDF() as jsPDF & { autoTable: (options: unknown) => void; lastAutoTable: { finalY: number } };
        const now = new Date();
        const dateStr = now.toLocaleDateString('en-KE', { dateStyle: 'full' });

        // Header
        doc.setFontSize(22);
        doc.setTextColor(255, 107, 0); // Bar Primary
        doc.text('ONLINE BAR NAIROBI', 105, 20, { align: 'center' });
        doc.setFontSize(12);
        doc.setTextColor(100);
        doc.text(`${type === 'Custom' ? 'STRATEGIC' : type.toUpperCase()} PERFORMANCE REPORT`, 105, 28, { align: 'center' });
        doc.setFontSize(10);
        doc.text(`Generated on: ${dateStr}`, 105, 34, { align: 'center' });

        // Filtering data based on type
        let filteredOrders = orders;
        const oneDay = 24 * 60 * 60 * 1000;
        if (type === 'Daily') {
            filteredOrders = orders.filter(o => (now.getTime() - new Date(o.created_at).getTime()) < oneDay);
        } else if (type === 'Weekly') {
            filteredOrders = orders.filter(o => (now.getTime() - new Date(o.created_at).getTime()) < (oneDay * 7));
        } else if (type === 'Monthly') {
            filteredOrders = orders.filter(o => (now.getTime() - new Date(o.created_at).getTime()) < (oneDay * 30));
        } else if (type === 'Custom' && startDate && endDate) {
            const start = new Date(startDate).getTime();
            const end = new Date(endDate).getTime() + oneDay; // End of day
            filteredOrders = orders.filter(o => {
                const d = new Date(o.created_at).getTime();
                return d >= start && d <= end;
            });
            doc.setFontSize(8);
            doc.text(`Range: ${startDate} to ${endDate}`, 105, 38, { align: 'center' });
        }

        const totalRevenue = filteredOrders.filter(o => o.status === 'Delivered').reduce((sum, o) => sum + o.total_price, 0);
        const totalItems = filteredOrders.length;
        const pendingCount = filteredOrders.filter(o => o.status === 'Pending').length;

        // Stats Section
        doc.setDrawColor(240, 240, 240);
        doc.setFillColor(250, 250, 250);
        doc.rect(14, 45, 182, 30, 'F');
        doc.setTextColor(0);
        doc.setFontSize(10);
        doc.text('KEY PERFORMANCE INDICATORS', 20, 52);
        doc.setFontSize(12);
        doc.text(`Revenue: Ksh ${totalRevenue.toLocaleString()}`, 20, 62);
        doc.text(`Orders: ${totalItems}`, 85, 62);
        doc.text(`Pending: ${pendingCount}`, 145, 62);

        // Table
        if (type === 'Inventory') {
            doc.autoTable({
                startY: 85,
                head: [['ID', 'Product Name', 'Category', 'Price', 'Stock Level']],
                body: products.map(p => [p.id, p.name, p.category, p.price, p.stock]),
                theme: 'striped',
                headStyles: { fillColor: [255, 107, 0] },
            });
        } else {
            doc.autoTable({
                startY: 85,
                head: [['ID', 'Customer', 'Amount', 'Status', 'Method', 'Date']],
                body: filteredOrders.map(o => [o.id, o.customer_name, formatPrice(o.total_price), o.status, o.payment_method, new Date(o.created_at).toLocaleDateString()]),
                theme: 'striped',
                headStyles: { fillColor: [255, 107, 0] },
            });
        }

        // Footer
        const finalY = (doc as jsPDF & { lastAutoTable: { finalY: number } }).lastAutoTable?.finalY || 150;
        doc.setFontSize(8);
        doc.setTextColor(150);
        doc.text('Confidential Internal Report - Online Bar Property', 105, finalY + 20, { align: 'center' });

        doc.save(`Bar_Report_${type}_${now.toISOString().split('T')[0]}.pdf`);
        setGenerating(null);
    };

    return (
        <div className="p-8 space-y-8 bg-slate-50 min-h-screen text-left">
            <header className="flex flex-col sm:flex-row justify-between items-start sm:items-end gap-6 border-b border-slate-200 pb-8">
                <div>
                    <h1 className="text-4xl font-black text-foreground uppercase tracking-tighter">Executive Reports</h1>
                    <p className="text-slate-500 text-sm font-medium mt-1 italic">High-fidelity data exports for strategic beverage review.</p>
                </div>
                <Button onClick={fetchData} variant="outline" className="rounded-xl h-12 px-6 border-slate-200 bg-white font-black uppercase text-[10px] tracking-widest transition-all hover:shadow-lg">
                    <RefreshCcw className={cn("h-4 w-4 mr-2", loading && "animate-spin")} /> Sync Cellar
                </Button>
            </header>

            <Card id="split-payment-usage" className="overflow-hidden rounded-3xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
                <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
                    <div>
                        <p className="text-xs font-black uppercase tracking-widest text-emerald-700">Verified contributions · all time</p>
                        <h2 className="mt-2 text-2xl font-black text-slate-950">Split payment usage</h2>
                        <p className="mt-1 text-sm text-slate-500">See confirmed M-Pesa money and contribution receipts, then track each recipient&apos;s unique link and consented browsing. Phone numbers are masked; refunds are issued outside OnBar and require a provider reference.</p>
                    </div>
                    <Button onClick={() => void fetchSplitPayments()} variant="outline" className="rounded-xl">
                        <RefreshCcw className={cn("mr-2 h-4 w-4", splitPaymentsLoading && "animate-spin")} /> Refresh
                    </Button>
                </div>
                {splitPaymentsError && <p role="alert" className="mt-5 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">{splitPaymentsError}</p>}
                {splitPaymentsLoading && <p className="mt-5 text-sm text-slate-500">Loading split payment activity…</p>}
                {!splitPaymentsLoading && splitPayments && (
                    <>
                        <div className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                            <div className="rounded-2xl bg-emerald-50 p-4"><p className="text-xs font-bold uppercase text-emerald-800">Received · verified paid, all time</p><p className="mt-1 text-2xl font-black text-emerald-950">{formatPrice(splitPayments.metrics.confirmedKsh)}</p></div>
                            <div className="rounded-2xl bg-slate-50 p-4"><p className="text-xs font-bold uppercase text-slate-500">Paid contributions</p><p className="mt-1 text-2xl font-black">{splitPayments.metrics.paidContributions} / {splitPayments.metrics.contributionCount}</p></div>
                            <div className="rounded-2xl bg-slate-50 p-4"><p className="text-xs font-bold uppercase text-slate-500">Unique link opens</p><p className="mt-1 text-2xl font-black">{splitPayments.metrics.linkOpens}</p></div>
                            <div className="rounded-2xl bg-slate-50 p-4"><p className="text-xs font-bold uppercase text-slate-500">Share actions</p><p className="mt-1 text-2xl font-black">{splitPayments.metrics.linkShares}</p></div>
                            <div className="rounded-2xl bg-slate-50 p-4"><p className="text-xs font-bold uppercase text-slate-500">Browsers attempting payment</p><p className="mt-1 text-2xl font-black">{splitPayments.metrics.paymentAttemptVisitors}</p></div>
                            <div className="rounded-2xl bg-rose-50 p-4"><p className="text-xs font-bold uppercase text-rose-800">Failed contributions</p><p className="mt-1 text-2xl font-black text-rose-950">{splitPayments.metrics.failedContributions}</p></div>
                            <div className="rounded-2xl bg-amber-50 p-4"><p className="text-xs font-bold uppercase text-amber-800">Opened, no attempt</p><p className="mt-1 text-2xl font-black text-amber-950">{splitPayments.metrics.openersWithoutAttempt}</p></div>
                            <div className="rounded-2xl bg-slate-50 p-4"><p className="text-xs font-bold uppercase text-slate-500">Browsed products/categories</p><p className="mt-1 text-2xl font-black">{splitPayments.metrics.productBrowsingVisitors}</p></div>
                        </div>
                        <p className="mt-4 text-xs leading-5 text-slate-500">
                            Received money and contribution counts cover all recorded split payments. Link opens and browsing cover the last 30 days and count unique anonymous browsers who consented to analytics, not confirmed recipients. Share actions record copies; they do not prove delivery. Open-to-attempt: {splitPayments.metrics.openToAttemptRate === null ? '—' : `${splitPayments.metrics.openToAttemptRate}%`}; product browse rate: {splitPayments.metrics.productBrowseRate === null ? '—' : `${splitPayments.metrics.productBrowseRate}%`}; pending prompts: {splitPayments.metrics.pendingContributions}; failed starts: {splitPayments.metrics.failedStartEvents}.
                        </p>
                        {splitPayments.metrics.analyticsError && <p role="status" className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">{splitPayments.metrics.analyticsError}</p>}
                        {(splitPayments.truncated || splitPayments.journeyAnalyticsTruncated) && <p className="mt-4 text-xs font-semibold text-amber-700">Some detailed or journey rows reached the reporting limit. Recent rows are shown; the counts above identify capped payment and event samples.</p>}
                        {splitPayments.sessions.length === 0
                            ? <p className="mt-5 rounded-xl bg-slate-50 p-4 text-sm text-slate-600">No split payment activity has been recorded.</p>
                            : <div className="mt-5 space-y-3">
                                {splitPayments.sessions.map(order => (
                                    <details key={order.orderId} className="rounded-2xl border border-slate-200">
                                        <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-3 p-4">
                                            <span><strong>Order #{order.orderId}</strong><span className="ml-2 text-sm text-slate-600">· {order.customerName}</span></span>
                                            <span className="flex flex-wrap items-center gap-3 text-sm"><span className="text-xs font-semibold text-slate-500">{order.provider === 'PayHero' ? 'PayHero M-Pesa' : order.provider === 'Daraja' ? 'Safaricom M-Pesa' : order.provider}</span><span className="text-xs text-slate-600">{order.journey.linkOpens} opens · {order.journey.shareActions} shares</span><strong>{formatPrice(order.orderTotalKsh)}</strong><span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-bold capitalize">{order.sessionStatus.replaceAll('_', ' ')}</span></span>
                                        </summary>
                                        <div className="border-t border-slate-100 px-4 py-3">
                                            <p className="mb-3 text-xs text-slate-500">Link journey: {order.journey.attemptedVisitors} browsers tried to pay · {order.journey.productBrowsers} browsed products/categories · {order.journey.failedStarts} failed payment starts.</p>
                                            {order.journey.invites.length > 0 && (
                                                <div className="mb-4 rounded-xl border border-emerald-100 bg-emerald-50/60 p-3">
                                                    <p className="mb-2 text-xs font-black uppercase tracking-wide text-emerald-900">Recipient link journeys</p>
                                                    <div className="space-y-2">
                                                        {order.journey.invites.map(invite => (
                                                            <div key={invite.inviteId} className="rounded-lg bg-white p-3 text-xs">
                                                                <p className="font-bold text-slate-900">{invite.recipientLabel || `Invite ${invite.inviteId.slice(0, 8)}`} · {invite.linkOpens} opens · {invite.attemptedVisitors} payment attempts</p>
                                                                <p className="mt-1 text-slate-600">{invite.productBrowsers} browsed products/categories · {invite.failedStarts} failed starts</p>
                                                                {invite.pagesViewed.length > 0 && <p className="mt-1 break-words text-slate-500">Pages viewed: {invite.pagesViewed.join(' · ')}</p>}
                                                            </div>
                                                        ))}
                                                    </div>
                                                </div>
                                            )}
                                            {order.contributors.length === 0
                                                ? <p className="text-sm text-slate-500">No contributions started.</p>
                                                : <div className="divide-y divide-slate-100">
                                                    {order.contributors.map((payer, index) => (
                                                        <div key={`${payer.name}-${payer.createdAt}-${index}`} className="py-3 text-sm">
                                                            <div className="flex flex-wrap items-center justify-between gap-3">
                                                                <span><strong>{payer.name}</strong><span className="ml-2 text-slate-500">{payer.phone}</span>{payer.receipt && <span className="ml-2 text-xs text-slate-500">Receipt {payer.receipt}</span>}</span>
                                                                <span className="flex items-center gap-3"><strong>{formatPrice(payer.amountKsh)}</strong><span className="text-xs capitalize text-slate-500">{payer.status}</span></span>
                                                            </div>
                                                            {payer.refunds.length > 0 && (
                                                                <div className="mt-3 space-y-2">
                                                                    {payer.refunds.map(refund => (
                                                                        <div key={refund.id} className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs">
                                                                            <div className="flex flex-wrap items-center justify-between gap-2">
                                                                                <strong>{formatPrice(refund.amountKsh)} refund · {refund.status}</strong>
                                                                                <span className="text-slate-500">Opened by {refund.requestedBy}</span>
                                                                            </div>
                                                                            <p className="mt-1 text-slate-600">{refund.reason}</p>
                                                                            {refund.providerReference && <p className="mt-1 text-slate-600">Provider reference: {refund.providerReference}</p>}
                                                                            {refund.resolvedBy && <p className="mt-1 text-slate-500">Resolved by {refund.resolvedBy}</p>}
                                                                            {refund.status === 'requested' && (
                                                                                <div className="mt-3 flex flex-wrap items-center gap-2">
                                                                                    {splitPayments.canIssueRefund && (
                                                                                        <>
                                                                                            <input
                                                                                                value={refundReferences[refund.id] || ''}
                                                                                                onChange={event => setRefundReferences(current => ({ ...current, [refund.id]: event.target.value }))}
                                                                                                placeholder="Provider-issued refund reference"
                                                                                                aria-label={`Refund reference for ${refund.id}`}
                                                                                                className="min-w-56 flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2"
                                                                                            />
                                                                                            <Button
                                                                                                size="sm"
                                                                                                disabled={refundWorkingId === refund.id || !(refundReferences[refund.id] || '').trim()}
                                                                                                onClick={() => void submitRefundAction('resolve', refund.id, {
                                                                                                    refundId: refund.id,
                                                                                                    status: 'issued',
                                                                                                    providerReference: refundReferences[refund.id] || ''
                                                                                                })}
                                                                                            >Record issued</Button>
                                                                                        </>
                                                                                    )}
                                                                                    <Button
                                                                                        size="sm"
                                                                                        variant="outline"
                                                                                        disabled={refundWorkingId === refund.id}
                                                                                        onClick={() => void submitRefundAction('resolve', refund.id, {
                                                                                            refundId: refund.id,
                                                                                            status: 'declined',
                                                                                            providerReference: ''
                                                                                        })}
                                                                                    >Decline</Button>
                                                                                </div>
                                                                            )}
                                                                        </div>
                                                                    ))}
                                                                </div>
                                                            )}
                                                            {payer.status === 'paid' && (
                                                                <form
                                                                    className="mt-3 grid gap-2 rounded-xl border border-dashed border-slate-300 p-3 sm:grid-cols-[120px_1fr_auto]"
                                                                    onSubmit={event => {
                                                                        event.preventDefault();
                                                                        const draft = refundDrafts[payer.id] || { amount: '', reason: '' };
                                                                        void submitRefundAction('request', payer.id, {
                                                                            paymentId: payer.id,
                                                                            amountKsh: Number(draft.amount),
                                                                            reason: draft.reason
                                                                        });
                                                                    }}
                                                                >
                                                                    <input
                                                                        type="number"
                                                                        min="1"
                                                                        max={payer.amountKsh}
                                                                        step="1"
                                                                        required
                                                                        value={refundDrafts[payer.id]?.amount || ''}
                                                                        onChange={event => setRefundDrafts(current => ({
                                                                            ...current,
                                                                            [payer.id]: { ...(current[payer.id] || { amount: '', reason: '' }), amount: event.target.value }
                                                                        }))}
                                                                        aria-label={`Refund amount for ${payer.name}`}
                                                                        placeholder="KES amount"
                                                                        className="rounded-lg border border-slate-300 px-3 py-2"
                                                                    />
                                                                    <input
                                                                        required
                                                                        minLength={5}
                                                                        maxLength={500}
                                                                        value={refundDrafts[payer.id]?.reason || ''}
                                                                        onChange={event => setRefundDrafts(current => ({
                                                                            ...current,
                                                                            [payer.id]: { ...(current[payer.id] || { amount: '', reason: '' }), reason: event.target.value }
                                                                        }))}
                                                                        aria-label={`Refund reason for ${payer.name}`}
                                                                        placeholder="Reason for the refund request"
                                                                        className="rounded-lg border border-slate-300 px-3 py-2"
                                                                    />
                                                                    <Button
                                                                        type="submit"
                                                                        size="sm"
                                                                        disabled={refundWorkingId === payer.id}
                                                                    >{refundWorkingId === payer.id ? 'Saving…' : 'Open refund case'}</Button>
                                                                </form>
                                                            )}
                                                        </div>
                                                    ))}
                                                </div>}
                                        </div>
                                    </details>
                                ))}
                            </div>}
                    </>
                )}
            </Card>

            <div className="grid grid-cols-2 sm:grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-6">
                {[
                    { label: 'Shift Pulse', desc: 'Last 24 hours', icon: Clock, type: 'Daily' },
                    { label: 'Weekly Sync', desc: 'Past 7 days', icon: Calendar, type: 'Weekly' },
                    { label: 'Monthly Audit', desc: 'Full month', icon: FileText, type: 'Monthly' },
                    { label: 'Cellar Stock', desc: 'Inventory mapping', icon: Wine, type: 'Inventory' },
                ].map((r) => (
                    <Card key={r.label} className="p-8 rounded-[3rem] border border-slate-100 shadow-sm hover:shadow-2xl transition-all group flex flex-col items-center text-center">
                        <div className="h-12 w-12 sm:h-16 sm:w-16 rounded-2xl sm:rounded-3xl bg-primary/10 flex items-center justify-center text-primary mb-4 sm:mb-6 transition-transform group-hover:scale-110 group-hover:rotate-6">
                            <r.icon className="h-6 w-6 sm:h-8 sm:w-8" />
                        </div>
                        <h3 className="font-black text-foreground uppercase tracking-tight text-sm sm:text-lg mb-1 sm:mb-2">{r.label}</h3>
                        <p className="text-[8px] sm:text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-6 sm:mb-8">{r.desc}</p>

                        <Button
                            onClick={() => generatePDF(r.type as 'Daily' | 'Weekly' | 'Monthly' | 'Profit' | 'Inventory' | 'Custom')}
                            disabled={generating !== null}
                            className="w-full h-10 sm:h-12 rounded-xl bg-primary text-white font-black uppercase text-[8px] sm:text-[10px] tracking-widest shadow-lg shadow-primary/20 hover:bg-primary/90 transition-all active:scale-95"
                        >
                            {generating === r.type ? <Loader2 className="h-3 w-3 sm:h-4 sm:w-4 animate-spin" /> : <><Download className="h-3 w-3 sm:h-4 sm:w-4 mr-1 sm:mr-2" /> PDF</>}
                        </Button>
                    </Card>
                ))}
            </div>

            <div className="grid lg:grid-cols-3 gap-12 pt-8">
                <Card className="lg:col-span-2 rounded-[3rem] p-12 border-2 border-primary/10 bg-white text-foreground relative overflow-hidden shadow-2xl group hover:border-primary/30 transition-all">
                    <div className="relative z-10 flex flex-col h-full justify-between gap-12 text-left">
                        <div className="space-y-4">
                            <div className="inline-flex items-center gap-2 px-3 py-1 bg-primary/10 text-primary text-[10px] font-black uppercase tracking-widest rounded-full border border-primary/10">
                                <TrendingUp className="h-3 w-3" /> Pour Analytics
                            </div>
                            <h2 className="text-4xl font-black uppercase tracking-tighter leading-none text-left">Automated <br/> <span className="text-primary italic">Monday Dispatch</span></h2>
                            <p className="text-slate-500 font-medium max-w-md italic text-left leading-relaxed">Your Weekly Performance Report is automatically compiled and dispatched to your email every Monday at 08:00 AM.</p>
                        </div>
                        <div className="flex flex-col sm:flex-row gap-4">
                            <div className="p-6 rounded-2xl bg-slate-50 border border-slate-100 flex-1 text-left">
                                <p className="text-[8px] font-black text-slate-400 uppercase mb-1 tracking-widest leading-none">Last Sent</p>
                                <p className="text-sm font-black text-foreground uppercase">Awaiting First Dispatch</p>
                            </div>
                            <div className="p-6 rounded-2xl bg-slate-50 border border-slate-100 flex-1 text-left">
                                <p className="text-[8px] font-black text-slate-400 uppercase mb-1 tracking-widest leading-none">Status</p>
                                <div className="flex items-center gap-2">
                                    <div className="h-2 w-2 rounded-full bg-primary animate-pulse"></div>
                                    <p className="text-sm font-black text-primary uppercase">Ready</p>
                                </div>
                            </div>
                        </div>
                    </div>
                    <PieChart className="absolute -bottom-20 -right-20 h-80 w-80 text-primary/5 rotate-12" />
                </Card>

                <div className="lg:col-span-1 space-y-6">
                    <div className="bg-white rounded-[3rem] p-10 border border-slate-100 shadow-sm space-y-8">
                        <h3 className="text-xs font-black uppercase tracking-[0.2em] text-slate-400 mb-6 flex items-center gap-2">
                            <DollarSign className="h-4 w-4" /> Custom Data Range
                        </h3>
                        <div className="space-y-4">
                            <div className="space-y-1">
                                <label className="text-[8px] font-black uppercase text-slate-300 ml-1">Start Date</label>
                                <input
                                    type="date"
                                    value={startDate}
                                    onChange={e => setStartDate(e.target.value)}
                                    className="w-full h-12 px-4 rounded-xl bg-slate-50 border-none text-xs font-bold"
                                />
                            </div>
                            <div className="space-y-1">
                                <label className="text-[8px] font-black uppercase text-slate-300 ml-1">End Date</label>
                                <input
                                    type="date"
                                    value={endDate}
                                    onChange={e => setEndDate(e.target.value)}
                                    className="w-full h-12 px-4 rounded-xl bg-slate-50 border-none text-xs font-bold"
                                />
                            </div>
                            <Button
                                onClick={() => {
                                    if (!startDate || !endDate) {
                                        alert("Please select both start and end dates.");
                                        return;
                                    }
                                    generatePDF('Custom');
                                }}
                                variant="outline"
                                className="w-full h-12 rounded-xl mt-4 font-black uppercase text-[10px] border-slate-100 hover:border-primary hover:text-primary transition-all"
                            >
                                {generating === 'Custom' ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Run Custom Audit'}
                            </Button>
                        </div>
                    </div>

                    <div className="bg-white border border-slate-100 rounded-[3rem] p-10 text-foreground shadow-sm relative overflow-hidden text-left">
                        <h4 className="text-[10px] font-black uppercase tracking-widest mb-2 text-primary">Bar Tip</h4>
                        <p className="text-sm font-bold leading-relaxed italic text-slate-500">&quot;Always check the Cellar Health report before placing orders with distributors to avoid dead stock.&quot;</p>
                        <ShieldCheck className="absolute -bottom-4 -right-4 h-24 w-24 text-primary/5 rotate-12" />
                    </div>
                </div>
            </div>
        </div>
    );
}
