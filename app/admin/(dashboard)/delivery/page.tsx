'use client';

import * as React from 'react';
import Link from 'next/link';
import { AlertTriangle, Clock3, LocateFixed, RefreshCcw, Truck, Users } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { cn, formatPrice } from '@/lib/utils';

interface DeliveryOrder {
    id: number;
    created_at: string;
    customer_name: string;
    customer_phone: string;
    status: string;
    total_price: number | string;
    delivery_cost: number | string | null;
    delivery_address: string | null;
    delivery_area: string | null;
    delivery_building: string | null;
    delivery_landmark: string | null;
    delivery_eta_minutes: number | null;
    latitude: number | string | null;
    longitude: number | string | null;
    rider_name: string | null;
    rider_phone: string | null;
};

interface DeliveryPayload {
    orders: DeliveryOrder[];
    activityWarning: string | null;
    metrics: {
        waitingDispatch: number;
        inTransit: number;
        verifiedOnlineRiders: number;
        freshRiderLocations: number;
        completedDeliveries: number;
    };
}

export default function DeliveryOpsPage() {
    const [loading, setLoading] = React.useState(true);
    const [orders, setOrders] = React.useState<DeliveryOrder[]>([]);
    const [metrics, setMetrics] = React.useState<DeliveryPayload['metrics'] | null>(null);
    const [activityWarning, setActivityWarning] = React.useState<string | null>(null);
    const [error, setError] = React.useState<string | null>(null);

    const fetchDeliveryData = React.useCallback(async () => {
        setLoading(true);
        setError(null);
        try {
            const response = await fetch('/api/admin/delivery', { cache: 'no-store' });
            const result = await response.json() as Partial<DeliveryPayload> & { error?: string };
            if (!response.ok || !Array.isArray(result.orders) || !result.metrics) {
                throw new Error(result.error || 'Delivery operations could not be loaded.');
            }
            setOrders(result.orders);
            setMetrics(result.metrics);
            setActivityWarning(result.activityWarning || null);
        } catch (fetchError) {
            console.error('[AdminDelivery] Could not load delivery operations:', fetchError);
            setOrders([]);
            setMetrics(null);
            setError(fetchError instanceof Error ? fetchError.message : 'Delivery operations could not be loaded.');
        } finally {
            setLoading(false);
        }
    }, []);

    React.useEffect(() => {
        void fetchDeliveryData();
    }, [fetchDeliveryData]);

    const cards = [
        { label: 'Awaiting dispatch', value: metrics?.waitingDispatch ?? '—', icon: Clock3, color: 'text-amber-600' },
        { label: 'In transit', value: metrics?.inTransit ?? '—', icon: Truck, color: 'text-indigo-600' },
        { label: 'Verified riders online', value: metrics?.verifiedOnlineRiders ?? '—', icon: Users, color: 'text-emerald-600' },
        { label: 'Fresh rider locations', value: metrics?.freshRiderLocations ?? '—', icon: LocateFixed, color: 'text-primary' }
    ];

    return (
        <div className="min-h-screen space-y-8 bg-slate-50 p-4 pb-40 text-left sm:p-8">
            <header className="flex flex-col items-start justify-between gap-6 border-b border-slate-200 pb-8 sm:flex-row sm:items-end">
                <div>
                    <div className="mb-2 flex items-center gap-3">
                        <Truck className="h-5 w-5 text-primary" />
                        <span className="text-[10px] font-black uppercase tracking-[0.3em] text-primary">Delivery operations</span>
                    </div>
                    <h1 className="text-4xl font-black uppercase leading-none tracking-tighter text-foreground">Delivery Ops</h1>
                    <p className="mt-2 text-sm font-medium text-muted-foreground">Live delivery counts, verified rider locations, and the active dispatch queue.</p>
                </div>
                <div className="flex flex-wrap gap-3">
                    <Link href="/admin/dispatch">
                        <Button className="h-12 rounded-xl px-5 text-[10px] font-black uppercase tracking-widest">Open dispatch board</Button>
                    </Link>
                    <Link href="/admin/settings">
                        <Button variant="outline" className="h-12 rounded-xl bg-white px-5 text-[10px] font-black uppercase tracking-widest">Delivery settings</Button>
                    </Link>
                    <Button onClick={() => void fetchDeliveryData()} variant="outline" className="h-12 rounded-xl bg-white px-5 text-[10px] font-black uppercase tracking-widest">
                        <RefreshCcw className={cn('mr-2 h-4 w-4', loading && 'animate-spin')} /> Refresh
                    </Button>
                </div>
            </header>

            {error && (
                <div role="alert" className="flex items-start gap-3 rounded-2xl border border-rose-200 bg-rose-50 p-5 text-sm font-semibold text-rose-800">
                    <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" /> {error}
                </div>
            )}
            {activityWarning && (
                <div role="status" className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm font-medium text-amber-900">
                    {activityWarning}
                </div>
            )}

            <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
                {cards.map(item => (
                    <Card key={item.label} className="rounded-3xl border-slate-200/80 bg-white p-6 shadow-sm">
                        <item.icon className={cn('mb-4 h-6 w-6', item.color)} />
                        <p className="text-[9px] font-black uppercase tracking-widest text-slate-400">{item.label}</p>
                        <p className="mt-2 text-3xl font-black text-foreground">{item.value}</p>
                    </Card>
                ))}
            </div>

            <Card className="space-y-6 rounded-[2rem] border-slate-200/80 bg-white p-6 shadow-sm sm:p-8">
                <div>
                    <p className="text-[9px] font-black uppercase tracking-[0.3em] text-primary">Authorized delivery API</p>
                    <h2 className="mt-1 text-2xl font-black uppercase tracking-tight">Recent delivery orders</h2>
                    <p className="mt-1 text-xs font-medium text-slate-500">The API returns up to 150 orders in delivery states. Use dispatch for assignment or order recovery.</p>
                </div>

                {loading ? (
                    <div className="py-16 text-center text-sm font-bold text-slate-400">Loading delivery operations...</div>
                ) : orders.length === 0 ? (
                    <div className="py-16 text-center text-sm font-bold text-slate-400">
                        {error ? 'Delivery orders could not be loaded.' : 'No orders are currently in delivery states.'}
                    </div>
                ) : (
                    <div className="overflow-x-auto">
                        <table className="w-full min-w-[860px] text-left text-xs">
                            <thead>
                                <tr className="border-b border-slate-100 text-[9px] font-black uppercase tracking-widest text-slate-400">
                                    <th className="pb-4">Customer / order</th>
                                    <th className="pb-4">Destination</th>
                                    <th className="pb-4">Rider</th>
                                    <th className="pb-4">Status / ETA</th>
                                    <th className="pb-4 text-right">Dispatch</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                                {orders.map(order => {
                                    const orderHref = order.status === 'Delivered'
                                        ? `/admin/orders?order=${order.id}`
                                        : `/admin/dispatch?orderId=${order.id}`;
                                    const destination = [
                                        order.delivery_address,
                                        order.delivery_area,
                                        order.delivery_building,
                                        order.delivery_landmark
                                    ].filter(Boolean).join(' · ');
                                    const hasLocation = order.latitude != null && order.longitude != null;
                                    return (
                                        <tr key={order.id} className="align-top hover:bg-slate-50/80">
                                            <td className="py-4 pr-4">
                                                <p className="font-black uppercase text-foreground">{order.customer_name || 'Customer'}</p>
                                                <p className="text-[10px] text-slate-500">{order.customer_phone}</p>
                                                <p className="mt-1 font-bold text-primary">Order #{order.id} · {formatPrice(Number(order.total_price))}</p>
                                                <p className="text-[10px] text-slate-500">{new Date(order.created_at).toLocaleString()}</p>
                                            </td>
                                            <td className="max-w-sm py-4 pr-4 text-slate-600">
                                                <p>{destination || 'Address not recorded'}</p>
                                                <p className="mt-1 text-[10px]">{hasLocation ? `${order.latitude}, ${order.longitude}` : 'Map pin not recorded'}</p>
                                                {order.delivery_cost != null && <p className="mt-1 text-[10px] font-bold">Fee: {formatPrice(Number(order.delivery_cost))}</p>}
                                            </td>
                                            <td className="py-4 pr-4">
                                                <p className="font-bold text-foreground">{order.rider_name || 'Not assigned'}</p>
                                                {order.rider_phone && <p className="text-[10px] text-slate-500">{order.rider_phone}</p>}
                                            </td>
                                            <td className="py-4 pr-4">
                                                <span className="rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-[9px] font-black uppercase text-slate-700">{order.status || 'Unknown'}</span>
                                                {order.delivery_eta_minutes != null && <p className="mt-2 text-[10px] text-slate-500">ETA: {order.delivery_eta_minutes} min</p>}
                                            </td>
                                            <td className="py-4 text-right">
                                                <Link href={orderHref} className="text-xs font-bold text-primary underline-offset-2 hover:underline">
                                                    {order.status === 'Delivered' ? 'View order' : 'Open dispatch'}
                                                </Link>
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                )}
            </Card>
        </div>
    );
}
