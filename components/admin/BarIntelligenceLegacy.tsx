'use client';

import * as React from 'react';
import { supabase } from '@/lib/supabaseClient';
import { BarChart3, ArrowRight, TrendingUp, AlertTriangle, Package, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import Link from 'next/link';

export default function BarIntelligenceLegacy() {
    const [loading, setLoading] = React.useState(true);
    const [intel, setIntel] = React.useState({
        revenueGrowth: 0,
        topProduct: '...',
        riskCount: 0,
        restockRec: '...'
    });

    React.useEffect(() => {
        async function fetchIntel() {
            if (!supabase) return;
            try {
                // 1. Fetch Orders for Growth & Top Product
                const thirtyDaysAgo = new Date();
                thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

                const [ordersRes, productsRes] = await Promise.all([
                    supabase.from('orders')
                        .select('total_price, created_at, product_id')
                        .eq('status', 'Delivered')
                        .gte('created_at', thirtyDaysAgo.toISOString()),
                    supabase.from('products')
                        .select('name, stock')
                        .order('stock', { ascending: true })
                        .limit(5)
                ]);

                // Calculate WoW Growth
                const now = new Date();
                const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
                const fourteenDaysAgo = new Date(now.getTime() - 14 * 24 * 60 * 60 * 1000);

                const currentWeek = ordersRes.data?.filter(o => new Date(o.created_at) >= sevenDaysAgo)
                    .reduce((s, o) => s + (o.total_price || 0), 0) || 0;
                const prevWeek = ordersRes.data?.filter(o => new Date(o.created_at) >= fourteenDaysAgo && new Date(o.created_at) < sevenDaysAgo)
                    .reduce((s, o) => s + (o.total_price || 0), 0) || 0;

                const growth = prevWeek > 0 ? ((currentWeek - prevWeek) / prevWeek) * 100 : 0;

                // Find Top Product
                const productCounts: Record<number, number> = {};
                ordersRes.data?.forEach(o => {
                    if (o.product_id) productCounts[o.product_id] = (productCounts[o.product_id] || 0) + 1;
                });
                const topProductId = Object.keys(productCounts).sort((a, b) => productCounts[Number(b)] - productCounts[Number(a)])[0];

                let topProductName = 'N/A';
                if (topProductId) {
                    const { data: p } = await supabase.from('products').select('name').eq('id', topProductId).single();
                    topProductName = p?.name || 'Top Seller';
                }

                // Inventory Briefing
                const criticalStock = productsRes.data?.filter(p => p.stock <= 5) || [];

                setIntel({
                    revenueGrowth: Number(growth.toFixed(1)),
                    topProduct: topProductName,
                    riskCount: criticalStock.length,
                    restockRec: criticalStock[0]?.name || 'N/A'
                });
            } catch (err) {
                console.error(err);
            } finally {
                setLoading(false);
            }
        }
        fetchIntel();
    }, []);

    if (loading) return (
        <Card className="p-10 rounded-[3rem] bg-white border border-slate-100 shadow-sm flex flex-col items-center justify-center gap-4 min-h-[200px]">
            <Loader2 className="h-8 w-8 text-primary animate-spin" />
            <p className="text-[10px] font-black uppercase text-slate-400 tracking-widest">Consulting Bar Intelligence...</p>
        </Card>
    );

    return (
        <section className="bg-white rounded-[3rem] p-10 border border-slate-100 shadow-sm relative overflow-hidden group hover:border-primary/20 transition-all">
            <div className="relative z-10 flex flex-col lg:flex-row justify-between gap-10">

                <div className="space-y-6 flex-1 text-left">
                    <div className="flex items-center gap-3">
                        <div className="h-10 w-10 rounded-xl bg-primary/10 flex items-center justify-center text-primary shadow-sm">
                            <BarChart3 className="h-5 w-5" />
                        </div>
                        <div>
                            <h2 className="text-2xl font-black uppercase tracking-tighter text-foreground">Bar Intelligence</h2>
                            <p className="text-[9px] font-black text-muted-foreground uppercase tracking-widest mt-1">Operational Co-Pilot</p>
                        </div>
                    </div>

                    <div className="space-y-4">
                        <p className="text-lg font-black text-foreground uppercase leading-none">Good morning, Admin.</p>
                        <div className="space-y-3">
                            <div className="flex items-start gap-3">
                                <TrendingUp className="h-4 w-4 text-emerald-500 mt-0.5" />
                                <p className="text-sm font-medium text-slate-600 leading-relaxed italic">
                                    Revenue yield is established. Tactical volume suggests <span className="text-emerald-600 font-black">{intel.revenueGrowth}%</span> performance uplift. Top asset: <span className="text-foreground font-black">{intel.topProduct}</span>.
                                </p>
                            </div>
                            <div className="flex items-start gap-3">
                                <AlertTriangle className="h-4 w-4 text-amber-500 mt-0.5" />
                                <p className="text-sm font-medium text-slate-600 leading-relaxed italic">
                                    Inventory risk detected in <span className="text-amber-600 font-black">{intel.riskCount} sectors</span>. Fulfillment velocity remains steady.
                                </p>
                            </div>
                            <div className="flex items-start gap-3">
                                <Package className="h-4 w-4 text-primary mt-0.5" />
                                <p className="text-sm font-medium text-slate-600 leading-relaxed italic">
                                    Intelligence recommends restocking <span className="text-primary font-black uppercase">{intel.restockRec}</span> to maintain operational dominance.
                                </p>
                            </div>
                        </div>
                    </div>
                </div>

                <div className="lg:w-64 flex flex-col justify-end">
                    <Link href="/lord/analytics">
                        <Button className="w-full h-14 rounded-2xl bg-primary text-white font-black uppercase text-[10px] tracking-widest shadow-xl shadow-primary/20 hover:scale-105 active:scale-95 transition-all">
                            View Deep Analysis <ArrowRight className="h-4 w-4 ml-2" />
                        </Button>
                    </Link>
                </div>

            </div>

            <BarChart3 className="absolute -bottom-10 -right-10 h-64 w-64 text-primary/5 rotate-12 -z-0" />
        </section>
    );
}
