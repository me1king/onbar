'use client';

import * as React from 'react';
import { supabase } from '@/lib/supabaseClient';
import {
    Rocket,
    ArrowRight,
    ArrowLeft,
    PenLine,
    Camera as InstagramIcon,
    MessageCircle,
    Mail,
    Loader2,
    CheckCircle2,
    Calendar,
    Activity as Zap,
    Users,
    Package
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card } from '@/components/ui/card';
import { Textarea } from '@/components/ui/textarea';
import { cn, formatPrice } from '@/lib/utils';
import { useAdmin } from '@/context/AdminContext';
import {
    buildMarketingCampaignLink,
    type MarketingCampaignChannel,
    type MarketingCampaignDestination
} from '@/lib/marketingCampaignLinks';
import Image from 'next/image';
import InstagramPreview from '@/components/admin/marketing/InstagramPreview';
import WhatsAppPreview from '@/components/admin/marketing/WhatsAppPreview';
import EmailPreview from '@/components/admin/marketing/EmailPreview';

type Step = 'context' | 'content' | 'preview' | 'audience';

export default function CreateCampaign() {
    const { email } = useAdmin();
    const [step, setStep] = React.useState<Step>('context');
    const [loading, setLoading] = React.useState(false);
    const [isGenerating, setIsGenerating] = React.useState(false);
    const [isLocalized, setIsLocalized] = React.useState(false);
    const [activePreview, setActivePreview] = React.useState<'instagram' | 'facebook' | 'x' | 'whatsapp' | 'email'>('instagram');
    const [message, setMessage] = React.useState<{ type: 'success' | 'error'; text: string } | null>(null);

    // Campaign State
    const [campaign, setCampaign] = React.useState<{
        name: string;
        type: string;
        product_id: string;
        status: string;
        scheduled_at: string;
        audience_id: string;
        landing_destination: MarketingCampaignDestination;
    }>({
        name: '',
        type: 'Product Launch',
        product_id: '',
        status: 'Draft',
        scheduled_at: '',
        audience_id: 'all',
        landing_destination: 'product'
    });

    const [products, setProducts] = React.useState<{ id: number; name: string; image_url: string; price: number; stock: number; category?: string; description?: string }[]>([]);
    const [selectedProduct, setSelectedProduct] = React.useState<{ id: number; name: string; image_url: string; price: number; stock: number; category?: string; description?: string } | null>(null);
    const [segments, setSegments] = React.useState<{ id: string; name: string; estimated_reach: number | null }[]>([]);
    const [audienceError, setAudienceError] = React.useState<string | null>(null);

    // Channel Content State
    const [channels, setChannels] = React.useState({
        instagram: { active: true, caption: '', generated: false },
        facebook: { active: true, caption: '', generated: false },
        x: { active: true, body: '', generated: false },
        whatsapp: { active: true, body: '', generated: false },
        email: { active: true, subject: '', body: '', generated: false }
    });

    React.useEffect(() => {
        async function fetchData() {
            const client = supabase;
            if (!client) {
                setAudienceError('Supabase is not configured. Products and audience data are unavailable.');
                setLoading(false);
                return;
            }
            try {
                const [prodRes, segRes, profilesRes] = await Promise.all([
                    client.from('products').select('id, name, image_url, price, stock, category, description').eq('status', 'Live').gt('stock', 0).order('name'),
                    client.from('audience_segments').select('id, name, rules').order('name'),
                    client.from('profiles').select('id', { count: 'exact', head: true })
                ]);
                const queryError = prodRes.error || segRes.error || profilesRes.error;
                if (queryError) throw queryError;
                setProducts(prodRes.data || []);
                const params = new URLSearchParams(window.location.search);
                const destination = params.get('destination') === 'quiz' ? 'quiz' : 'product';
                const requestedProduct = (prodRes.data || []).find(product => product.id === Number(params.get('productId')));
                setCampaign(previous => ({
                    ...previous,
                    ...(destination === 'quiz' && !previous.name ? { name: 'Find Your Pour Campaign' } : {}),
                    ...(destination === 'quiz' ? { type: 'Find Your Pour' } : {}),
                    landing_destination: destination,
                    ...(requestedProduct ? { product_id: String(requestedProduct.id) } : {})
                }));
                if (requestedProduct) setSelectedProduct(requestedProduct);
                const reachableSegments = await Promise.all((segRes.data || []).map(async segment => {
                    const rules = (segment.rules || {}) as Record<string, unknown>;
                    const { data, error: reachError } = await client.rpc('count_matching_audience_members', {
                        p_spend_min: Number(rules.spend_min) || 0,
                        p_orders_min: Number(rules.orders_min) || 0,
                        p_last_order_days: Number(rules.last_order_days) || 0
                    });
                    if (reachError) {
                        console.error(`Audience reach unavailable for ${segment.name}:`, reachError);
                    }
                    return { id: segment.id, name: segment.name, estimated_reach: reachError ? null : Number(data) };
                }));
                setSegments([
                    { id: 'all', name: 'All registered members', estimated_reach: profilesRes.count },
                    ...reachableSegments
                ]);
            } catch (fetchError) {
                console.error('Campaign setup data load failed:', fetchError);
                setAudienceError(fetchError instanceof Error ? fetchError.message : 'Unable to load campaign setup data.');
            }
        }
        void fetchData();
    }, []);

    const handleProductSelect = (id: string) => {
        const prod = products.find(p => p.id === Number(id));
        setSelectedProduct(prod || null);
        setCampaign(prev => ({ ...prev, product_id: id }));
    };

    const campaignLink = (channel: MarketingCampaignChannel) => {
        if (!selectedProduct) throw new Error('Select a product before generating campaign links.');
        return buildMarketingCampaignLink({
            origin: window.location.origin,
            destination: campaign.landing_destination,
            productId: selectedProduct.id,
            campaignName: campaign.name,
            channel
        });
    };

    const generateContent = async () => {
        if (!selectedProduct) return;
        setIsGenerating(true);
        setMessage(null);
        try {
            const response = await fetch('/api/admin/generate-description', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    name: selectedProduct.name,
                    category: selectedProduct.category,
                    description: selectedProduct.description,
                    locale: isLocalized ? 'sw' : 'en'
                })
            });
            const data = await response.json() as { description?: string; error?: string };
            if (!response.ok || !data.description) throw new Error(data.error || 'AI content generation is unavailable.');
            const instagramLink = campaignLink('instagram');
            const facebookLink = campaignLink('facebook');
            const xLink = campaignLink('x');
            const whatsappLink = campaignLink('whatsapp');
            const emailLink = campaignLink('email');
            const generatedDescription = data.description.trim();
            const postCopy = `${selectedProduct.name}\n\n${generatedDescription}\n\nPrice: ${formatPrice(selectedProduct.price)}`;
            setChannels(prev => ({
                ...prev,
                instagram: { ...prev.instagram, caption: `${postCopy}\n${instagramLink}`, generated: true },
                facebook: { ...prev.facebook, caption: `${postCopy}\n${facebookLink}`, generated: true },
                x: { ...prev.x, body: `${selectedProduct.name} — ${formatPrice(selectedProduct.price)}. ${xLink}`, generated: true },
                whatsapp: { ...prev.whatsapp, body: `${selectedProduct.name}\n\n${generatedDescription}\n\nPrice: ${formatPrice(selectedProduct.price)}\n${whatsappLink}`, generated: true },
                email: { ...prev.email, subject: selectedProduct.name, body: `${generatedDescription}\n\nPrice: ${formatPrice(selectedProduct.price)}\n${emailLink}`, generated: true }
            }));
            setIsLocalized(false);
            setStep('content');
        } catch (generationError) {
            console.error('Campaign copy generation failed:', generationError);
            setMessage({ type: 'error', text: generationError instanceof Error ? generationError.message : 'Unable to generate campaign copy.' });
        } finally {
            setIsGenerating(false);
        }
    };

    const launchCampaign = async () => {
        const client = supabase;
        if (!client) {
            setMessage({ type: 'error', text: 'Supabase is not configured. The campaign draft was not saved.' });
            return;
        }

        // Final Validation
        if (!campaign.name || !campaign.product_id) {
            setMessage({ type: 'error', text: "Incomplete Mission Specs: Name and Product required." });
            setStep('context');
            return;
        }

        if (!channels.instagram.caption && !channels.facebook.caption && !channels.x.body
            && !channels.whatsapp.body && !channels.email.body) {
            setMessage({ type: 'error', text: "Payload Empty: At least one channel must have content." });
            setStep('content');
            return;
        }

        setLoading(true);
        setMessage(null);
        try {
            const { data, error } = await client
                .from('marketing_campaigns')
                .insert([{
                    name: campaign.name,
                    type: campaign.type,
                    product_id: Number(campaign.product_id),
                    status: 'Draft',
                    scheduled_at: campaign.scheduled_at || null,
                    audience_segment_id: campaign.audience_id === 'all' ? null : campaign.audience_id
                }])
                .select()
                .single();

            if (error) throw error;

            // Insert channels
            const channelData = [
                { campaign_id: data.id, channel: 'Instagram', content: channels.instagram },
                { campaign_id: data.id, channel: 'Facebook', content: channels.facebook },
                { campaign_id: data.id, channel: 'X', content: channels.x },
                { campaign_id: data.id, channel: 'WhatsApp', content: channels.whatsapp },
                { campaign_id: data.id, channel: 'Email', content: { subject: channels.email.subject, body: channels.email.body } }
            ];

            const { error: channelError } = await client.from('campaign_channels').insert(channelData);
            if (channelError) {
                const { error: cleanupError } = await client.from('marketing_campaigns').delete().eq('id', data.id);
                if (cleanupError) console.error('Unable to remove incomplete campaign draft:', cleanupError);
                throw channelError;
            }

            // Log Audit
            if (email) {
                const { logAuditAction } = await import('@/lib/auditService');
                await logAuditAction(email, 'SAVE_CAMPAIGN_DRAFT', { name: campaign.name, type: campaign.type });
            }

            setMessage({
                type: 'success',
                text: campaign.scheduled_at
                    ? 'Campaign draft saved with the requested schedule time. It has not been sent or scheduled with an external platform.'
                    : 'Campaign draft saved. It has not been published or sent to external platforms.'
            });
        } catch (err: unknown) {
            const error = err as Error;
            setMessage({ type: 'error', text: error.message || "Failed to save the campaign draft." });
        } finally {
            setLoading(false);
        }
    };

    return (
        <div className="p-4 sm:p-8 space-y-8 sm:space-y-10 bg-background min-h-screen text-left pb-40">
            {/* Wizard Header */}
            <header className="flex flex-col sm:flex-row justify-between items-start sm:items-end gap-6 border-b border-border pb-8">
                <div className="space-y-4">
                    <button onClick={() => window.history.back()} className="flex items-center gap-2 text-[10px] font-black uppercase tracking-widest text-muted-foreground hover:text-primary transition-colors">
                        <ArrowLeft size={14} /> Cancel Mission
                    </button>
                    <h1 className="text-4xl font-black text-foreground uppercase tracking-tighter">Campaign Builder</h1>
                    <div className="flex gap-2">
                        {['context', 'content', 'preview', 'audience'].map((s, idx) => (
                            <div key={s} className="flex items-center gap-2">
                                <div className={cn(
                                    "h-1.5 w-8 rounded-full transition-all duration-500",
                                    step === s ? "bg-primary w-16" : idx < ['context', 'content', 'preview', 'audience'].indexOf(step) ? "bg-primary/40" : "bg-secondary"
                                )}></div>
                            </div>
                        ))}
                    </div>
                </div>
            </header>

            {audienceError && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm font-semibold text-rose-700">{audienceError}</p>}

            {message && (
                <div className={cn(
                    "p-6 rounded-[2.5rem] border-2 flex items-center gap-4 animate-in slide-in-from-top-4",
                    message.type === 'success' ? "bg-emerald-50 border-emerald-100 text-emerald-600" : "bg-rose-50 border-rose-100 text-rose-600"
                )}>
                    {message.type === 'success' ? <CheckCircle2 size={24} /> : <Zap size={24} />}
                    <p className="text-sm font-black uppercase tracking-widest">{message.text}</p>
                </div>
            )}

            <div className="grid lg:grid-cols-12 gap-10">
                <div className="lg:col-span-8">

                    {/* STEP 1: CONTEXT */}
                    {step === 'context' && (
                        <Card className="rounded-2xl sm:rounded-[3rem] border border-border p-4 sm:p-10 bg-card shadow-sm space-y-6 sm:space-y-10 animate-in fade-in slide-in-from-left-4">
                            <div className="flex items-center gap-3">
                                <div className="h-10 w-10 rounded-xl bg-primary/10 flex items-center justify-center text-primary shadow-sm"><Package size={18} /></div>
                                <h2 className="text-xl font-black uppercase text-foreground">Mission Context</h2>
                            </div>

                            <div className="grid sm:grid-cols-2 gap-8">
                                <div className="space-y-2">
                                    <label className="text-[10px] font-black uppercase text-muted-foreground ml-1">Campaign Name</label>
                                    <Input
                                        value={campaign.name}
                                        onChange={e => setCampaign({...campaign, name: e.target.value})}
                                        placeholder="e.g. AMAYA AM-05 Launch"
                                        className="h-14 rounded-2xl bg-secondary border-border font-bold text-foreground"
                                    />
                                </div>
                                <div className="space-y-2">
                                    <label className="text-[10px] font-black uppercase text-muted-foreground ml-1">Campaign Type</label>
                                    <select
                                        value={campaign.type}
                                        onChange={e => setCampaign({...campaign, type: e.target.value})}
                                        className="w-full h-14 rounded-2xl bg-secondary border border-border px-4 text-[10px] font-black uppercase text-foreground outline-none focus:ring-2 focus:ring-primary"
                                    >
                                        <option>Product Launch</option>
                                        <option>Sale</option>
                                        <option>Restock</option>
                                        <option>Flash Sale</option>
                                        <option>Find Your Pour</option>
                                    </select>
                                </div>
                                <div className="space-y-2 sm:col-span-2">
                                    <label className="text-[10px] font-black uppercase text-muted-foreground ml-1">Campaign Destination</label>
                                    <select
                                        value={campaign.landing_destination}
                                        onChange={event => {
                                            const destination = event.target.value === 'quiz' ? 'quiz' : 'product';
                                            setCampaign(previous => ({
                                                ...previous,
                                                landing_destination: destination,
                                                ...(destination === 'quiz' ? { type: 'Find Your Pour' } : {})
                                            }));
                                        }}
                                        className="w-full h-14 rounded-2xl bg-secondary border border-border px-4 text-sm font-bold text-foreground outline-none focus:ring-2 focus:ring-primary"
                                    >
                                        <option value="product">Featured product page</option>
                                        <option value="quiz">Find Your Pour quiz</option>
                                    </select>
                                    <p className="px-1 text-xs leading-5 text-muted-foreground">
                                        {campaign.landing_destination === 'quiz'
                                            ? 'Generated channel links open the live quiz and carry campaign attribution into quiz analytics.'
                                            : 'Generated channel links open the selected product and include campaign tags.'}
                                    </p>
                                </div>
                                <div className="space-y-2 sm:col-span-2">
                                    <label className="text-[10px] font-black uppercase text-muted-foreground ml-1">Select Tactical Payload (Product)</label>
                                    <div className="grid sm:grid-cols-3 gap-3">
                                        {products.slice(0, 5).map(p => (
                                            <button
                                                key={p.id}
                                                type="button"
                                                onClick={() => handleProductSelect(String(p.id))}
                                                className={cn(
                                                    "p-4 rounded-2xl border text-left transition-all flex gap-3 items-center",
                                                    campaign.product_id === String(p.id) ? "bg-primary/5 border-primary shadow-sm" : "bg-secondary border-border hover:border-muted text-muted-foreground"
                                                )}
                                            >
                                                <div className="h-8 w-8 rounded-lg bg-white overflow-hidden relative shrink-0">
                                                    {p.image_url && <Image src={p.image_url} fill className="object-contain" alt="" />}
                                                </div>
                                                <span className="text-[9px] font-black uppercase leading-tight truncate">{p.name}</span>
                                            </button>
                                        ))}
                                    </div>
                                </div>
                            </div>

                            <div className="pt-6 border-t border-border flex justify-between items-center">
                                <div className="flex items-center gap-3">
                                    <button
                                        onClick={() => setIsLocalized(!isLocalized)}
                                        className={cn(
                                            "w-12 h-6 rounded-full transition-all relative p-1 flex items-center",
                                            isLocalized ? "bg-primary" : "bg-secondary"
                                        )}
                                    >
                                        <div className={cn(
                                            "h-4 w-4 rounded-full bg-white shadow-sm transition-all",
                                            isLocalized ? "translate-x-6" : "translate-x-0"
                                        )}></div>
                                    </button>
                                    <span className="text-[10px] font-black uppercase text-muted-foreground">Swahili / Sheng Localization</span>
                                </div>
                                <Button
                                    onClick={generateContent}
                                    disabled={!campaign.name || !selectedProduct || isGenerating}
                                    className="h-14 px-10 rounded-2xl bg-primary text-white font-black uppercase text-[10px] tracking-widest shadow-xl shadow-primary/20 hover:scale-105 transition-all"
                                >
                                    {isGenerating ? <><Loader2 size={16} className="animate-spin mr-2" /> Syncing AI Assistant...</> : <><PenLine size={16} className="mr-2" /> Generate Tactical Content</>}
                                </Button>
                            </div>
                        </Card>
                    )}

                    {/* STEP 2: CONTENT ASSISTANT */}
                    {step === 'content' && (
                        <div className="space-y-8 animate-in fade-in slide-in-from-left-4">
                            <Card className="rounded-[3rem] border border-border p-10 bg-card shadow-sm space-y-10">
                                <div className="flex items-center justify-between">
                                    <div className="flex items-center gap-3">
                                        <div className="h-10 w-10 rounded-xl bg-primary/10 flex items-center justify-center text-primary shadow-sm"><PenLine size={18} /></div>
                                        <h2 className="text-xl font-black uppercase text-foreground">Content Assistant</h2>
                                    </div>
                                    <Button variant="outline" onClick={() => setStep('context')} className="h-10 rounded-xl text-[8px] font-black uppercase">Change Context</Button>
                                </div>

                                <div className="space-y-8">
                                    <div className="space-y-4">
                                        <div className="flex items-center gap-2 px-2 text-primary font-black uppercase text-[10px] tracking-widest">
                                            <InstagramIcon size={14} /> Instagram
                                        </div>
                                        <Textarea
                                            value={channels.instagram.caption}
                                            onChange={e => setChannels({...channels, instagram: {...channels.instagram, caption: e.target.value}})}
                                            rows={5}
                                            className="rounded-[1.5rem] bg-secondary border-border p-6 text-sm font-medium focus:ring-2 focus:ring-primary outline-none transition-all"
                                        />
                                    </div>

                                    <div className="space-y-4">
                                        <div className="flex items-center gap-2 px-2 text-blue-600 font-black uppercase text-[10px] tracking-widest">
                                            Facebook
                                        </div>
                                        <Textarea
                                            value={channels.facebook.caption}
                                            onChange={e => setChannels({...channels, facebook: {...channels.facebook, caption: e.target.value}})}
                                            rows={5}
                                            className="rounded-[1.5rem] bg-secondary border-border p-6 text-sm font-medium focus:ring-2 focus:ring-blue-500 outline-none transition-all"
                                        />
                                    </div>

                                    <div className="space-y-4">
                                        <div className="flex items-center gap-2 px-2 text-slate-700 font-black uppercase text-[10px] tracking-widest">
                                            X
                                        </div>
                                        <Textarea
                                            value={channels.x.body}
                                            onChange={e => setChannels({...channels, x: {...channels.x, body: e.target.value}})}
                                            rows={3}
                                            className="rounded-[1.5rem] bg-secondary border-border p-6 text-sm font-medium focus:ring-2 focus:ring-slate-500 outline-none transition-all"
                                        />
                                    </div>

                                    <div className="space-y-4">
                                        <div className="flex items-center gap-2 px-2 text-emerald-500 font-black uppercase text-[10px] tracking-widest">
                                            <MessageCircle size={14} /> WhatsApp Direct
                                        </div>
                                        <Textarea
                                            value={channels.whatsapp.body}
                                            onChange={e => setChannels({...channels, whatsapp: {...channels.whatsapp, body: e.target.value}})}
                                            rows={5}
                                            className="rounded-[1.5rem] bg-secondary border-border p-6 text-sm font-medium focus:ring-2 focus:ring-emerald-500 outline-none transition-all"
                                        />
                                    </div>

                                    <div className="space-y-4">
                                        <div className="flex items-center gap-2 px-2 text-indigo-500 font-black uppercase text-[10px] tracking-widest">
                                            <Mail size={14} /> Tactical Email
                                        </div>
                                        <div className="space-y-3">
                                            <Input
                                                value={channels.email.subject}
                                                onChange={e => setChannels({...channels, email: {...channels.email, subject: e.target.value}})}
                                                placeholder="Subject Line"
                                                className="h-12 rounded-xl bg-secondary border-border text-xs font-bold focus:ring-2 focus:ring-indigo-500 outline-none transition-all"
                                            />
                                            <Textarea
                                                value={channels.email.body}
                                                onChange={e => setChannels({...channels, email: {...channels.email, body: e.target.value}})}
                                                rows={4}
                                                className="rounded-[1.5rem] bg-secondary border-border p-6 text-sm font-medium focus:ring-2 focus:ring-indigo-500 outline-none transition-all"
                                            />
                                        </div>
                                    </div>
                                </div>

                                <div className="pt-6 border-t border-border flex justify-end">
                                    <Button
                                        onClick={() => setStep('preview')}
                                        className="h-14 px-10 rounded-2xl bg-primary text-white font-black uppercase text-[10px] tracking-widest shadow-xl shadow-primary/20 hover:scale-105 transition-all"
                                    >
                                        Inspect Previews <ArrowRight size={16} className="ml-2" />
                                    </Button>
                                </div>
                            </Card>
                        </div>
                    )}

                    {/* STEP 3: PREVIEW */}
                    {step === 'preview' && (
                        <div className="space-y-8 animate-in fade-in slide-in-from-left-4 duration-500">
                            <Card className="rounded-[3rem] border border-border p-10 bg-card shadow-sm space-y-10">
                                <div className="flex items-center justify-between">
                                    <div className="flex items-center gap-3">
                                        <div className="h-10 w-10 rounded-xl bg-primary/10 flex items-center justify-center text-primary shadow-sm"><Zap size={18} /></div>
                                        <h2 className="text-xl font-black uppercase text-foreground">Tactical Preview</h2>
                                    </div>
                                    <div className="flex gap-2 p-1 bg-secondary rounded-xl border border-border">
                                        {(['instagram', 'facebook', 'x', 'whatsapp', 'email'] as const).map(p => (
                                            <button
                                                key={p}
                                                onClick={() => setActivePreview(p)}
                                                className={cn(
                                                    "px-4 py-2 rounded-lg text-[8px] font-black uppercase transition-all",
                                                    activePreview === p ? "bg-white text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
                                                )}
                                            >
                                                {p}
                                            </button>
                                        ))}
                                    </div>
                                </div>

                                <div className="py-10 bg-slate-50 rounded-[2.5rem] border border-dashed border-border min-h-[600px] flex items-center justify-center">
                                    {selectedProduct ? (
                                        <>
                                            {activePreview === 'instagram' && (
                                                <InstagramPreview
                                                    imageUrl={selectedProduct.image_url}
                                                    caption={channels.instagram.caption}
                                                />
                                            )}
                                            {activePreview === 'facebook' && (
                                                <div className="max-w-[450px] rounded-3xl border border-slate-200 bg-white p-8 shadow-xl">
                                                    <p className="mb-4 text-xs font-black uppercase text-blue-600">Facebook draft preview</p>
                                                    <p className="whitespace-pre-wrap text-sm leading-relaxed text-slate-700">{channels.facebook.caption}</p>
                                                </div>
                                            )}
                                            {activePreview === 'x' && (
                                                <div className="max-w-[450px] rounded-3xl border border-slate-200 bg-white p-8 shadow-xl">
                                                    <p className="mb-4 text-xs font-black uppercase text-slate-700">X draft preview</p>
                                                    <p className="whitespace-pre-wrap text-sm leading-relaxed text-slate-700">{channels.x.body}</p>
                                                </div>
                                            )}
                                            {activePreview === 'whatsapp' && (
                                                <WhatsAppPreview
                                                    imageUrl={selectedProduct.image_url}
                                                    body={channels.whatsapp.body}
                                                />
                                            )}
                                            {activePreview === 'email' && (
                                                <EmailPreview
                                                    productName={selectedProduct.name}
                                                    productPrice={selectedProduct.price}
                                                    imageUrl={selectedProduct.image_url}
                                                    subject={channels.email.subject}
                                                    body={channels.email.body}
                                                />
                                            )}
                                        </>
                                    ) : (
                                        <div className="text-center space-y-4 opacity-30">
                                            <Zap size={48} className="mx-auto" />
                                            <p className="text-[10px] font-black uppercase tracking-widest">Select Product to Load Preview</p>
                                        </div>
                                    )}
                                </div>

                                <div className="pt-6 border-t border-border flex justify-between">
                                    <Button variant="outline" onClick={() => setStep('content')} className="h-14 px-8 rounded-2xl font-black uppercase text-[10px]">Back to Content</Button>
                                    <Button
                                        onClick={() => setStep('audience')}
                                        className="h-14 px-10 rounded-2xl bg-primary text-white font-black uppercase text-[10px] tracking-widest shadow-xl shadow-primary/20 hover:scale-105 transition-all"
                                    >
                                        Target Audience <ArrowRight size={16} className="ml-2" />
                                    </Button>
                                </div>
                            </Card>
                        </div>
                    )}

                    {/* STEP 4: AUDIENCE & SCHEDULE */}
                    {step === 'audience' && (
                        <div className="space-y-8 animate-in fade-in slide-in-from-left-4 duration-500">
                            <Card className="rounded-[3rem] border border-border p-10 bg-card shadow-sm space-y-10">
                                <div className="flex items-center gap-3">
                                    <div className="h-10 w-10 rounded-xl bg-primary/10 flex items-center justify-center text-primary shadow-sm"><Users size={18} /></div>
                                    <h2 className="text-xl font-black uppercase text-foreground">Final Deployment</h2>
                                </div>

                                <div className="grid sm:grid-cols-2 gap-10">
                                    <div className="space-y-6">
                                        <div className="space-y-4">
                                            <label className="text-[10px] font-black uppercase tracking-widest text-muted-foreground ml-1">Dispatch Audience</label>
                                            <div className="space-y-3">
                                                {segments.map(s => (
                                                    <button
                                                        key={s.id}
                                                        onClick={() => setCampaign({...campaign, audience_id: s.id})}
                                                        className={cn(
                                                            "w-full p-6 rounded-3xl border transition-all text-left flex items-center justify-between group",
                                                            campaign.audience_id === s.id ? "bg-primary/5 border-primary shadow-sm" : "bg-secondary border-border hover:border-muted"
                                                        )}
                                                    >
                                                        <div>
                                                            <p className={cn("text-sm font-black uppercase tracking-tight", campaign.audience_id === s.id ? "text-primary" : "text-foreground")}>{s.name}</p>
                                                            <p className="text-[9px] font-bold text-slate-400 uppercase tracking-widest mt-1">{s.estimated_reach?.toLocaleString() ?? 'Reach unavailable'} registered members</p>
                                                        </div>
                                                        <div className={cn(
                                                            "h-6 w-6 rounded-full border-2 flex items-center justify-center transition-all",
                                                            campaign.audience_id === s.id ? "border-primary bg-primary text-white" : "border-slate-200"
                                                        )}>
                                                            {campaign.audience_id === s.id && <CheckCircle2 size={14} />}
                                                        </div>
                                                    </button>
                                                ))}
                                            </div>
                                        </div>
                                    </div>

                                    <div className="space-y-8">
                                        <div className="space-y-4">
                                            <label className="text-[10px] font-black uppercase tracking-widest text-muted-foreground ml-1">Schedule Timing</label>
                                            <div className="bg-secondary p-8 rounded-[2.5rem] border border-border space-y-6">
                                                <div className="flex items-center gap-3 text-primary">
                                                    <Calendar size={20} />
                                                    <span className="text-[10px] font-black uppercase tracking-[0.2em]">Deployment Clock</span>
                                                </div>
                                                <Input
                                                    type="datetime-local"
                                                    value={campaign.scheduled_at}
                                                    onChange={e => setCampaign({...campaign, scheduled_at: e.target.value})}
                                                    className="h-14 rounded-2xl bg-white border-border font-black text-xs uppercase"
                                                />
                                                <p className="text-[8px] font-medium text-slate-400 italic">A scheduled time is saved on this draft; external publishing is not connected.</p>
                                            </div>
                                        </div>

                                        <Card className="p-8 rounded-[2.5rem] bg-white border border-slate-100 shadow-xl relative overflow-hidden">
                                            <div className="relative z-10 space-y-4 text-left">
                                                <div className="flex items-center gap-2">
                                                    <Rocket size={16} className="text-primary animate-pulse" />
                                                    <p className="text-[10px] font-black uppercase tracking-widest text-foreground">Draft Preview</p>
                                                </div>
                                                <p className="text-xs font-medium leading-relaxed text-slate-500">Saving creates a campaign draft and stores channel copy. External publishing is not connected, so nothing is sent automatically.</p>
                                            </div>
                                        </Card>
                                    </div>
                                </div>

                                <div className="pt-6 border-t border-border flex justify-between">
                                    <Button variant="outline" onClick={() => setStep('preview')} className="h-14 px-8 rounded-2xl font-black uppercase text-[10px]">Back to Preview</Button>
                                    <Button
                                        onClick={launchCampaign}
                                        disabled={loading}
                                        className="h-14 px-12 rounded-2xl bg-primary text-white font-black uppercase text-sm tracking-[0.2em] shadow-xl shadow-primary/20 hover:scale-105 transition-all"
                                    >
                                        {loading ? <><Loader2 size={18} className="animate-spin mr-3" /> Saving Draft…</> : <><Rocket size={18} className="mr-3" /> Save Campaign Draft</>}
                                    </Button>
                                </div>
                            </Card>
                        </div>
                    )}

                </div>

                {/* Right Sidebar: Dynamic Intelligence */}
                <div className="lg:col-span-4 space-y-8">
                    <Card className="min-w-0 p-5 sm:p-8 lg:p-10 rounded-[2rem] sm:rounded-[3rem] bg-white border border-slate-100 shadow-xl relative overflow-hidden group">
                        <div className="relative z-10 space-y-6 text-left">
                            <h3 className="text-[10px] font-black uppercase tracking-[0.4em] text-primary">Payload Specs</h3>
                            {selectedProduct ? (
                                <div className="space-y-6">
                                    <div className="flex min-w-0 items-center gap-3 sm:gap-4">
                                        <div className="h-16 w-16 rounded-2xl bg-slate-50 p-2 overflow-hidden relative border border-slate-100 flex items-center justify-center">
                                            {selectedProduct.image_url && <Image src={selectedProduct.image_url} fill className="object-contain" alt="" />}
                                        </div>
                                        <div className="min-w-0">
                                            <p className="text-[9px] font-black text-primary uppercase leading-none mb-1">Target Viewport</p>
                                            <p className="break-words text-sm font-black text-foreground uppercase tracking-tight leading-tight">{selectedProduct.name}</p>
                                        </div>
                                    </div>
                                    <div className="grid min-w-0 grid-cols-2 gap-2 sm:gap-3">
                                        <div className="min-w-0 p-3 sm:p-4 rounded-2xl bg-slate-50 border border-slate-100 shadow-inner">
                                            <p className="text-[8px] font-black text-slate-400 uppercase mb-1">Price</p>
                                            <p className="whitespace-nowrap text-sm font-black tabular-nums text-foreground sm:text-base">{formatPrice(selectedProduct.price)}</p>
                                        </div>
                                        <div className="min-w-0 p-3 sm:p-4 rounded-2xl bg-slate-50 border border-slate-100 shadow-inner">
                                            <p className="text-[8px] font-black text-slate-400 uppercase mb-1">Stock</p>
                                            <p className="whitespace-nowrap text-sm font-black tabular-nums text-foreground sm:text-base">{selectedProduct.stock} U</p>
                                        </div>
                                    </div>
                                </div>
                            ) : (
                                <p className="text-sm font-medium text-slate-400 italic leading-relaxed">Select a tactical payload to view specifications.</p>
                            )}
                        </div>
                        <Zap className="absolute -bottom-10 -right-10 h-48 w-48 text-primary/5 rotate-12 -z-0" />
                    </Card>

                    <div className="p-8 rounded-[3rem] bg-white border border-border shadow-sm space-y-4 text-left">
                        <div className="h-10 w-10 rounded-xl bg-primary/10 flex items-center justify-center text-primary shadow-sm"><Users size={18} /></div>
                        <h4 className="text-lg font-black uppercase text-foreground leading-none">Audience Drill</h4>
                        <p className="text-[10px] text-muted-foreground font-medium">
                            {campaign.audience_id === 'all'
                                ? `${segments.find(segment => segment.id === 'all')?.estimated_reach?.toLocaleString() ?? 'Unavailable'} registered-member profiles match the selected audience.`
                                : `${segments.find(segment => segment.id === campaign.audience_id)?.estimated_reach?.toLocaleString() ?? 'Unavailable'} registered-member profiles match the selected segment.`}
                            {' '}Reach is an estimate from saved customer/order data, not an external platform audience count.
                        </p>
                    </div>
                </div>
            </div>
        </div>
    );
}
