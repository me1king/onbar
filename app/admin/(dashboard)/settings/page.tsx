'use client';

import { useState, useEffect, useRef } from 'react';
import Image from 'next/image';
import { supabase } from '@/lib/supabaseClient';
import { DEFAULT_CATALOG_NAVIGATION, normalizeCatalogNavigation, notifyPublishedSettingsChanged } from '@/lib/useSettings';
import { useAdmin } from '@/context/AdminContext';
import { logAuditAction } from '@/lib/auditService';
import {
    Phone,
    Palette,
    Truck,
    Save,
    RefreshCcw,
    CheckCircle2,
    Zap,
    Loader2,
    ShieldAlert,
    Globe,
    Image as ImageIcon,
    Eye,
    Code,
    Clock,
    Activity,
    Info,
    Share2,
    Camera,
    Rocket,
    Trash2,
    Plus,
    MoveUp,
    MoveDown,
    EyeOff,
    UserPlus,
    DollarSign,
    Home as HomeIcon,
    Bot,
    Wine,
    GlassWater,
    MessageSquare,
    Music,
    Mail,
    Ghost,
    Play
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import { applyThemeColors, DEFAULT_THEME_COLORS, normalizeThemeColors, THEME_UPDATED_EVENT } from '@/lib/themeColors';
import { isSpiritProductCategory, spiritCategoryPostgrestFilter } from '@/lib/productCategories';
import { isStorefrontProductVisible } from '@/lib/productVisibility';
import { setAnalyticsProvider } from '@/lib/analyticsProvider';
import ConnectionDiagnostics from '@/components/admin/ConnectionDiagnostics';
import ChristmasModeControls from '@/components/admin/ChristmasModeControls';
import { DEFAULT_CHRISTMAS_MODE, normalizeChristmasMode } from '@/lib/christmasMode';
import {
    BUILD_MY_NIGHT_OCCASIONS,
    DEFAULT_BUILD_MY_NIGHT_CONFIG,
    normalizeBuildMyNightConfig,
    validateBuildMyNightConfig
} from '@/lib/buildMyNightConfig';
import {
    DEFAULT_MERCHANT_BILLING_COPY,
    merchantBillingPlans,
    normalizeMerchantBillingCopy,
    type MerchantBillingPlanId
} from '@/lib/merchantBilling';

const DEFAULTS = {
    contact: { whatsapp: "254769345599", email: "support@onlinebar.co.ke", address: "Nairobi, Kenya" },
    branding: { owner_name: "Online Bar Team", portfolio_url: "#", hero_title: "Premium Vintages. Chilled Spirits.", hero_subtitle: "Experience authentic vintages and premium spirits curated for excellence.", logo_url: "", favicon_url: "" },
    homepage: {
        show_hero: true,
        show_catalog: true,
        show_widgets: true,
        hero_image_url: "",
        hero_starting_price: 2500,
        hero_badge_text: "Nairobi drinks, snacks & gifting",
        hero_visual_label: "Online Bar Selection",
        hero_title_line1: "Make tonight",
        hero_title_line2: "a good one.",
        hero_subtitle: "Find something for the table, the celebration, or a gift worth sending. Browse the live menu and choose what suits your night.",
        featured_product_id: null as number | null,
        primary_cta_label: "Explore the menu",
        primary_cta_href: "/shop",
        secondary_cta_label: "Send a gift",
        secondary_cta_href: "/gifting",
        browse_link_label: "Find your kind of night",
        catalog_kicker: "Browse the live menu",
        catalog_title: "Pick your pour",
        catalog_subtitle: "Explore available products, compare prices, and find something for your occasion.",
        categories: [
            { label: "Spirits", href: "/shop/category/spirits" },
            { label: "Wine", href: "/shop/category/wine" },
            { label: "Beer", href: "/shop/category/beer" },
            { label: "Snacks", href: "/bites" }
        ]
    },
    catalog: {
        categories: [{ id: 'wine', label: 'Vintages' }, { id: 'spirits', label: 'Premium Spirits' }, { id: 'snacks', label: 'Late Night Snacks' }, { id: 'beer', label: 'Chilled Beers' }, { id: 'mixers', label: 'Mixers' }, { id: 'extras', label: 'Extras' }],
        navigation: DEFAULT_CATALOG_NAVIGATION.map(item => ({ ...item }))
    },
    promotions: { flash_sale_text: '', discount_percent: 0, is_active: false, flash_sale_end: '' },
    theme_config: { ...DEFAULT_THEME_COLORS, custom_css: "" },
    seo_config: { title: "Online Bar | Premium Drinks", description: "Premium wine, spirits and snacks delivery in Nairobi.", keywords: "Wine delivery, Whiskey Nairobi, Late night snacks, Kenya Bar", og_image: "" },
    social_links: { instagram: "", tiktok: "", facebook: "", x: "", youtube: "", snapchat: "" },
    store_info: { name: "ONLINE BAR", hours: "Open 24/7", google_maps: "", footer_copy: "© 2026 Online Bar™" },
    ai_config: {
        assistant_name: "Bar AI",
        response_style: "Premium",
        concierge_mode: 'classic' as 'classic' | 'managed',
        random_suggestions_enabled: DEFAULT_BUILD_MY_NIGHT_CONFIG.random_suggestions_enabled,
        party_categories: ['spirits', 'snacks', 'mixers'],
        date_night_categories: ['wine', 'snacks', 'mixers'],
        recommendation_limit: 4,
        occasion_products: DEFAULT_BUILD_MY_NIGHT_CONFIG.occasion_products,
        primary_gateway: "AUTO"
    },
    onboarding_config: {
        rider_steps: [
            { id: 'welcome', label: 'Welcome Screen', enabled: true },
            { id: 'phone', label: 'Phone Verification', enabled: true },
            { id: 'identity', label: 'Identity Profile', enabled: true },
            { id: 'vehicle', label: 'Logistics Specs', enabled: true },
            { id: 'verification', label: 'Photo Verification', enabled: true },
            { id: 'agreement', label: 'Legal Agreement', enabled: true },
            { id: 'biometrics', label: 'Bio-Lock Enrollment', enabled: true }
        ],
        rules: {
            min_age: 18,
            require_license: true,
            auto_approve: false
        }
    }
};

const THEME_PRESETS = {
    classic: {
        label: 'Classic Online Bar',
        description: 'Restore the familiar yellow primary color with clean white surfaces.',
        colors: DEFAULT_THEME_COLORS
    },
    midnight: {
        label: 'Midnight Society',
        description: 'Use the cream, red and deep-green palette.',
        colors: { primary: '#D91C1C', secondary: '#10231f', accent: '#F9F4EC' }
    }
} as const;

type TabId = 'identity' | 'homepage' | 'promotions' | 'theme' | 'seo' | 'ops' | 'catalog' | 'ai' | 'onboarding' | 'integrations' | 'features' | 'merchantPlans' | 'advanced';
type OnlinePaymentProvider = 'paystack' | 'payhero' | 'daraja';
type TicketingPaymentProvider = 'paystack' | 'payhero';

const ONLINE_PAYMENT_PROVIDER_LABELS: Record<OnlinePaymentProvider, string> = {
    paystack: 'Paystack',
    payhero: 'PayHero',
    daraja: 'Direct Daraja'
};

interface HomepageProduct {
    id: number;
    name: string;
    stock: number | null;
    category: string | null;
    status: string | null;
    hide_product: boolean | null;
    is_available_now: boolean | null;
}

export default function AdminSettingsPage() {
    const { email } = useAdmin();
    const [loading, setLoading] = useState(true);
    const [savingKey, setSavingKey] = useState<string | null>(null);
    const [message, setMessage] = useState<{ type: 'success' | 'error', text: string } | null>(null);

    const [contact, setContact] = useState(DEFAULTS.contact);
    const [branding, setBranding] = useState(DEFAULTS.branding);
    const [homepage, setHomepage] = useState(DEFAULTS.homepage);
    const [christmasMode, setChristmasMode] = useState(DEFAULT_CHRISTMAS_MODE);
    const [homepageProducts, setHomepageProducts] = useState<HomepageProduct[]>([]);
    const [catalog, setCatalog] = useState(DEFAULTS.catalog);
    const [promotions, setPromotions] = useState(DEFAULTS.promotions);
    const [theme, setTheme] = useState(DEFAULTS.theme_config);
    const [seo, setSeo] = useState(DEFAULTS.seo_config);
    const [social, setSocial] = useState(DEFAULTS.social_links);
    const [store, setStore] = useState(DEFAULTS.store_info);
    const [aiConfig, setAiConfig] = useState(DEFAULTS.ai_config);
    const [gatewaysConfig, setGatewaysConfig] = useState({
        paystack_secret_key: '',
        paystack_public_key: '',
        google_maps_api_key: ''
    });
    const [onlinePaymentProvider, setOnlinePaymentProvider] = useState<OnlinePaymentProvider>('paystack');
    const [savedOnlinePaymentProvider, setSavedOnlinePaymentProvider] = useState<OnlinePaymentProvider>('paystack');
    const [ticketingPaymentProvider, setTicketingPaymentProvider] = useState<TicketingPaymentProvider>('paystack');
    const [savedTicketingPaymentProvider, setSavedTicketingPaymentProvider] = useState<TicketingPaymentProvider>('paystack');
    const [darajaCredentials, setDarajaCredentials] = useState({
        consumerKey: '',
        consumerSecret: '',
        passkey: '',
        shortcode: '',
        shortcodeType: 'paybill' as 'paybill' | 'till',
        environment: 'sandbox' as 'sandbox' | 'production'
    });
    const [darajaConfiguration, setDarajaConfiguration] = useState<{
        configured: boolean;
        source: 'environment' | 'admin' | null;
        shortcode: string | null;
        environment: 'sandbox' | 'production' | null;
    }>({ configured: false, source: null, shortcode: null, environment: null });
    const [darajaBusy, setDarajaBusy] = useState(false);
    const [darajaMessage, setDarajaMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
    const [onboarding, setOnboarding] = useState(DEFAULTS.onboarding_config);
    const [merchantBillingCopy, setMerchantBillingCopy] = useState(DEFAULT_MERCHANT_BILLING_COPY);
    const [features, setFeatures] = useState<{
        ai_concierge_enabled: boolean;
        dynamic_pricing_enabled: boolean;
        gamification_enabled: boolean;
        fraud_shield_enabled: boolean;
        analytics_provider: 'app' | 'vercel' | 'both';
    }>({
        ai_concierge_enabled: true,
        dynamic_pricing_enabled: true,
        gamification_enabled: true,
        fraud_shield_enabled: true,
        analytics_provider: 'app'
    });
    const [appInstallAccess, setAppInstallAccess] = useState({
        rider_app_install_enabled: false,
        merchant_app_install_enabled: false
    });

    const [expandedIntegration, setExpandedIntegration] = useState<string | null>(null);
    const [promotionSyncMessage, setPromotionSyncMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

    const [activeTab, setActiveTab] = useState<TabId>('identity');

    const [logoFile, setLogoFile] = useState<File | null>(null);
    const [faviconFile, setFaviconFile] = useState<File | null>(null);
    const [heroFile, setHeroFile] = useState<File | null>(null);
    const [logoPreview, setLogoPreview] = useState<string | null>(null);
    const [faviconPreview, setFaviconPreview] = useState<string | null>(null);
    const [heroPreview, setHeroPreview] = useState<string | null>(null);

    useEffect(() => {
        const validTheme = normalizeThemeColors(theme);
        if (validTheme) applyThemeColors(validTheme);
    }, [theme]);

    const logoInputRef = useRef<HTMLInputElement>(null);
    const faviconInputRef = useRef<HTMLInputElement>(null);
    const heroInputRef = useRef<HTMLInputElement>(null);

    const fetchSettings = async () => {
        setLoading(true);
        try {
            const response = await fetch('/api/admin/settings', { cache: 'no-store' });
            const result = await response.json() as {
                settings?: Array<{ key: string; value: Record<string, unknown> }>;
                ticketingPaymentProvider?: TicketingPaymentProvider | null;
                error?: string;
            };
            if (!response.ok) throw new Error(result.error || 'Could not load settings.');
            if (result.ticketingPaymentProvider === 'paystack' || result.ticketingPaymentProvider === 'payhero') {
                setTicketingPaymentProvider(result.ticketingPaymentProvider);
                setSavedTicketingPaymentProvider(result.ticketingPaymentProvider);
            }
            if (result.settings && result.settings.length > 0) {
                result.settings.forEach((item: { key: string; value: Record<string, unknown> }) => {
                    if (item.key === 'contact') setContact(item.value as typeof DEFAULTS.contact);
                    if (item.key === 'branding') {
                        setBranding(item.value as typeof DEFAULTS.branding);
                        const val = item.value as typeof DEFAULTS.branding;
                        if (val.logo_url) setLogoPreview(val.logo_url);
                        if (val.favicon_url) setFaviconPreview(val.favicon_url);
                    }
                    if (item.key === 'homepage') {
                        setHomepage({
                            ...DEFAULTS.homepage,
                            ...item.value,
                            categories: Array.isArray(item.value.categories)
                                ? item.value.categories as typeof DEFAULTS.homepage.categories
                                : DEFAULTS.homepage.categories
                        });
                        const val = item.value as typeof DEFAULTS.homepage;
                        if (val.hero_image_url) setHeroPreview(val.hero_image_url);
                    }
                    if (item.key === 'christmas_mode') setChristmasMode(normalizeChristmasMode(item.value));
                    if (item.key === 'catalog') {
                        setCatalog({
                            ...DEFAULTS.catalog,
                            ...item.value,
                            categories: Array.isArray(item.value.categories)
                                ? item.value.categories as typeof DEFAULTS.catalog.categories
                                : DEFAULTS.catalog.categories,
                            navigation: normalizeCatalogNavigation(item.value.navigation)
                        });
                    }
                    if (item.key === 'promotions') setPromotions(item.value as typeof DEFAULTS.promotions);
                    if (item.key === 'theme_config') setTheme({ ...DEFAULTS.theme_config, ...item.value });
                    if (item.key === 'seo_config') setSeo(item.value as typeof DEFAULTS.seo_config);
                    if (item.key === 'social_links') setSocial(item.value as typeof DEFAULTS.social_links);
                    if (item.key === 'store_info') setStore(item.value as typeof DEFAULTS.store_info);
                    if (item.key === 'ai_config') setAiConfig({
                        ...DEFAULTS.ai_config,
                        ...Object.fromEntries(Object.entries(item.value).filter(([key]) =>
                            !['google_gemini_api_key', 'openai_api_key', 'anthropic_claude_api_key'].includes(key)
                        )),
                        ...(normalizeBuildMyNightConfig(item.value) || DEFAULT_BUILD_MY_NIGHT_CONFIG)
                    } as typeof DEFAULTS.ai_config);
                    if (item.key === 'ai_config' && !normalizeBuildMyNightConfig(item.value)) {
                        setMessage({ type: 'error', text: 'Planner settings are invalid. Review and save the managed planner controls before publishing.' });
                    }
                    if (item.key === 'onboarding_config') setOnboarding(item.value as typeof DEFAULTS.onboarding_config);
                    if (item.key === 'merchant_billing_config') setMerchantBillingCopy(normalizeMerchantBillingCopy(item.value));
                    if (item.key === 'payment_config') {
                        const provider = item.value.online_provider;
                        const savedProvider: OnlinePaymentProvider =
                            provider === 'daraja' || provider === 'payhero' ? provider : 'paystack';
                        setOnlinePaymentProvider(savedProvider);
                        setSavedOnlinePaymentProvider(savedProvider);
                    }
                    if (item.key === 'ticketing_payment_config') {
                        const provider: TicketingPaymentProvider = item.value.provider === 'payhero' ? 'payhero' : 'paystack';
                        setTicketingPaymentProvider(provider);
                        setSavedTicketingPaymentProvider(provider);
                    }
                    if (item.key === 'features') setFeatures({
                        ...features,
                        ...item.value,
                        analytics_provider: item.value.analytics_provider === 'vercel' || item.value.analytics_provider === 'both'
                            ? item.value.analytics_provider
                            : 'app'
                    } as typeof features);
                    if (item.key === 'rider_app_install_enabled') {
                        setAppInstallAccess(previous => ({ ...previous, rider_app_install_enabled: (item.value as unknown) === true }));
                    }
                    if (item.key === 'merchant_app_install_enabled') {
                        setAppInstallAccess(previous => ({ ...previous, merchant_app_install_enabled: (item.value as unknown) === true }));
                    }
                });
            }

        } catch (err) {
            console.error(err);
            setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Could not load settings or homepage products.' });
        } finally {
            setLoading(false);
        }

        try {
            if (!supabase) throw new Error('Product database access is not configured.');
            const { data: productData, error: productsError } = await supabase
                .from('products')
                .select('id, name, category, stock, status, hide_product, is_available_now')
                .gt('stock', 0)
                .order('name');
            if (productsError) throw productsError;
            setHomepageProducts(productData || []);
        } catch (err) {
            console.error('[AdminSettings] Could not load homepage products:', err);
            setMessage({
                type: 'error',
                text: err instanceof Error
                    ? `Settings are open, but homepage products could not be loaded: ${err.message}`
                    : 'Settings are open, but homepage products could not be loaded.'
            });
        }
    };

    useEffect(() => {
        fetchSettings();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    useEffect(() => {
        let active = true;
        void fetch('/api/admin/integrations/daraja', { cache: 'no-store' })
            .then(async response => {
                const result = await response.json() as typeof darajaConfiguration & { error?: string };
                if (!response.ok) throw new Error(result.error || 'Daraja setup status could not be loaded.');
                if (active) setDarajaConfiguration(result);
            })
            .catch(error => {
                if (active) setDarajaMessage({
                    type: 'error',
                    text: error instanceof Error ? error.message : 'Daraja setup status could not be loaded.'
                });
            });
        return () => { active = false; };
    }, []);

    const verifyAndSaveDarajaCredentials = async () => {
        setDarajaBusy(true);
        setDarajaMessage(null);
        try {
            const credentials = {
                ...darajaCredentials,
                consumerKey: darajaCredentials.consumerKey.trim(),
                consumerSecret: darajaCredentials.consumerSecret.trim(),
                passkey: darajaCredentials.passkey.trim(),
                shortcode: darajaCredentials.shortcode.trim()
            };
            const verificationResponse = await fetch('/api/admin/integrations/daraja', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ credentials })
            });
            const verification = await verificationResponse.json() as { verified?: boolean; error?: string; message?: string };
            if (!verificationResponse.ok || verification.verified !== true) {
                throw new Error(verification.error || 'Safaricom did not verify these credentials.');
            }

            const saveResponse = await fetch('/api/admin/integrations/daraja', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ credentials })
            });
            const saved = await saveResponse.json() as { saved?: boolean; error?: string; shortcode?: string; environment?: 'sandbox' | 'production' };
            if (!saveResponse.ok || saved.saved !== true) {
                throw new Error(saved.error || 'The verified credentials could not be saved.');
            }
            setDarajaConfiguration({
                configured: true,
                source: 'admin',
                shortcode: saved.shortcode || null,
                environment: saved.environment || null
            });
            setDarajaCredentials({
                consumerKey: '',
                consumerSecret: '',
                passkey: '',
                shortcode: '',
                shortcodeType: credentials.shortcodeType,
                environment: credentials.environment
            });
            setDarajaMessage({
                type: 'success',
                text: `Credentials verified and stored encrypted. Values cleared from this form. ${verification.message || ''}`.trim()
            });
        } catch (error) {
            setDarajaMessage({
                type: 'error',
                text: error instanceof Error ? error.message : 'Daraja credentials could not be verified and saved.'
            });
        } finally {
            setDarajaBusy(false);
        }
    };

    const uploadAsset = async (file: File, folder: string) => {
        if (!supabase) throw new Error("Database not connected");
        const BUCKET = 'onlinebar-assets';
        const path = `${folder}/${folder.split('/')[0]}-${Date.now()}`;
        const { error: uploadError } = await supabase.storage.from(BUCKET).upload(path, file);
        if (uploadError) throw uploadError;
        const { data } = supabase.storage.from(BUCKET).getPublicUrl(path);
        return data.publicUrl;
    };

    const saveSettings = async (settings: { key: string; value: unknown; is_published?: boolean }[]) => {
        const themeSetting = settings.find(setting => setting.key === 'theme_config' && setting.is_published !== false);
        if (themeSetting && !normalizeThemeColors(themeSetting.value)) {
            throw new Error('Theme colors must each be a valid six-digit hex color.');
        }

        const response = await fetch('/api/admin/settings', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ settings })
        });
        const result = await response.json() as { error?: string };
        if (!response.ok) throw new Error(result.error || 'Settings could not be saved.');
        if (settings.some(setting => setting.is_published !== false)) {
            notifyPublishedSettingsChanged();
        }

        const publishedTheme = settings.find(setting => setting.key === 'theme_config' && setting.is_published !== false);
        if (publishedTheme) {
            const colors = normalizeThemeColors(publishedTheme.value);
            if (!colors) throw new Error('Theme colors must each be a valid six-digit hex color.');
            applyThemeColors(colors);
            window.dispatchEvent(new CustomEvent(THEME_UPDATED_EVENT, { detail: colors }));
        }
    };

    const handleSave = async (key: string, value: unknown, publish: boolean = true) => {
        if (key === 'ai_config') {
            const config = value as typeof aiConfig;
            const plannerError = validateBuildMyNightConfig(config);
            if (plannerError) {
                setMessage({
                    type: 'error',
                    text: plannerError
                });
                return;
            }
        }
        if (key === 'catalog') {
            const catalogValue = value as typeof catalog;
            if (catalogValue.navigation.some(item => !item.label.trim())) {
                setMessage({ type: 'error', text: 'Give every category tab a name before saving.' });
                return;
            }
        }
        if (key === 'homepage') {
            const homepageValue = value as typeof homepage;
            const links = [
                homepageValue.primary_cta_href,
                homepageValue.secondary_cta_href,
                ...(homepageValue.categories || []).map(category => category.href)
            ];
            if (links.some(href => !href.startsWith('/') || href.startsWith('//'))) {
                setMessage({ type: 'error', text: 'Homepage links must be internal paths beginning with /.' });
                return;
            }
        }
        setSavingKey(key);
        setMessage(null);

        let finalValue = value;

        try {
            // Handle File Uploads for Branding
            if (key === 'branding') {
                const updatedBrandingLocal = { ...(value as Record<string, unknown>) };
                if (logoFile) updatedBrandingLocal.logo_url = await uploadAsset(logoFile, 'branding');
                if (faviconFile) updatedBrandingLocal.favicon_url = await uploadAsset(faviconFile, 'branding');
                finalValue = updatedBrandingLocal;
                setBranding(updatedBrandingLocal as typeof branding);
                setLogoFile(null);
                setFaviconFile(null);
            }

            // Handle File Uploads for Homepage
            if (key === 'homepage') {
                const updatedHomepageLocal = { ...(value as Record<string, unknown>) };
                if (heroFile) updatedHomepageLocal.hero_image_url = await uploadAsset(heroFile, 'homepage');
                finalValue = updatedHomepageLocal;
                setHomepage(updatedHomepageLocal as typeof homepage);
                setHeroFile(null);
                setHeroPreview(typeof updatedHomepageLocal.hero_image_url === 'string' ? updatedHomepageLocal.hero_image_url || null : null);
            }

            await saveSettings([{ key, value: finalValue, is_published: publish }]);
            if (key === 'christmas_mode') {
                setChristmasMode(normalizeChristmasMode(finalValue));
            }
            if (key === 'features') {
                setAnalyticsProvider((finalValue as typeof features).analytics_provider);
            }

            await logAuditAction(email, 'UPDATE_SETTINGS', { key, published: publish });
            setMessage({
                type: 'success',
                text: publish ? `${key.toUpperCase()} published to live bar.` : `${key.toUpperCase()} saved as draft.`
            });

            setTimeout(() => setMessage(null), 5000);
        } catch (err: unknown) {
            const error = err as Error;
            console.error("Save Error:", error);
            setMessage({ type: 'error', text: error.message || 'Failed to update.' });
        } finally {
            setSavingKey(null);
        }
    };

    const saveOperationsSettings = async () => {
        setSavingKey('ops');
        setMessage(null);
        try {
            await saveSettings([
                { key: 'contact', value: contact, is_published: true },
                { key: 'rider_app_install_enabled', value: appInstallAccess.rider_app_install_enabled, is_published: true },
                { key: 'merchant_app_install_enabled', value: appInstallAccess.merchant_app_install_enabled, is_published: true }
            ]);

            await logAuditAction(email, 'UPDATE_SETTINGS', { keys: ['contact', 'rider_app_install_enabled', 'merchant_app_install_enabled'], published: true });
            setMessage({ type: 'success', text: 'Operations settings and approved app access are live.' });
            setTimeout(() => setMessage(null), 5000);
        } catch (err) {
            console.error('Operations settings save failed:', err);
            setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Could not save contact and delivery settings.' });
        } finally {
            setSavingKey(null);
        }
    };

    const saveSeoAndSocialSettings = async () => {
        setSavingKey('seo');
        setMessage(null);
        try {
            await saveSettings([
                { key: 'seo_config', value: seo, is_published: true },
                { key: 'social_links', value: social, is_published: true }
            ]);

            await logAuditAction(email, 'UPDATE_SETTINGS', { keys: ['seo_config', 'social_links'], published: true });
            setMessage({ type: 'success', text: 'SEO metadata and social profile links are saved and live.' });
            setTimeout(() => setMessage(null), 5000);
        } catch (err) {
            console.error('SEO and social settings save failed:', err);
            setMessage({ type: 'error', text: err instanceof Error ? err.message : 'SEO and social links could not be saved.' });
        } finally {
            setSavingKey(null);
        }
    };

    const handlePublishAll = async () => {
        setSavingKey('all');
        try {
            const updatedBrandingLocal = { ...branding };
            const updatedHomepageLocal = { ...homepage };

            if (logoFile) updatedBrandingLocal.logo_url = await uploadAsset(logoFile, 'branding');
            if (faviconFile) updatedBrandingLocal.favicon_url = await uploadAsset(faviconFile, 'branding');
            if (heroFile) updatedHomepageLocal.hero_image_url = await uploadAsset(heroFile, 'homepage');

            const payloads = [
                { key: 'contact', value: contact },
                { key: 'branding', value: updatedBrandingLocal },
                { key: 'homepage', value: updatedHomepageLocal },
                { key: 'theme_config', value: theme },
                { key: 'seo_config', value: seo },
                { key: 'social_links', value: social },
                { key: 'store_info', value: store },
                { key: 'promotions', value: promotions },
                { key: 'catalog', value: catalog },
                { key: 'onboarding_config', value: onboarding },
                { key: 'features', value: features },
                { key: 'ai_config', value: aiConfig },
            ];

            await saveSettings(payloads.map(setting => ({ ...setting, is_published: true })));

            setBranding(updatedBrandingLocal);
            setHomepage(updatedHomepageLocal);
            setLogoFile(null);
            setFaviconFile(null);
            setHeroFile(null);
            setHeroPreview(typeof updatedHomepageLocal.hero_image_url === 'string' ? updatedHomepageLocal.hero_image_url || null : null);

            setMessage({ type: 'success', text: "All changes synchronized to the live bar menu." });
        } catch (err: unknown) {
            const error = err as Error;
            setMessage({ type: 'error', text: error.message });
        } finally {
            setSavingKey(null);
        }
    };

    if (loading) {
        return (
            <div className="min-h-screen flex flex-col items-center justify-center bg-background gap-4 text-left">
                <Loader2 className="h-10 w-10 text-primary animate-spin" />
                <p className="font-black text-muted-foreground uppercase tracking-widest text-[10px]">Establishing Secure Uplink...</p>
            </div>
        );
    }

    return (
        <div className="p-8 space-y-10 bg-slate-50 min-h-screen text-left selection:bg-primary/20 pb-40">
            <header className="flex flex-col sm:flex-row justify-between items-start sm:items-end gap-6 border-b border-slate-200 pb-8">
                <div>
                    <h1 className="text-4xl font-black text-foreground uppercase tracking-tighter leading-none">Bar OS</h1>
                    <p className="text-muted-foreground text-sm font-medium mt-1">Professional Content Management & Cellar Identity Hub.</p>
                </div>
                <div className="flex gap-2">
                    <Button onClick={fetchSettings} variant="outline" className="rounded-xl h-12 px-6 border-slate-200 bg-white text-foreground font-black uppercase text-[10px] tracking-widest hover:bg-slate-50 transition-all">
                        <RefreshCcw className="h-4 w-4 mr-2" /> Sync Records
                    </Button>
                    <Button
                        disabled={savingKey !== null || activeTab === 'integrations'}
                        onClick={() => {
                            if (activeTab === 'identity') handleSave('branding', branding, true);
                            else if (activeTab === 'homepage') handleSave('homepage', homepage, true);
                            else if (activeTab === 'promotions') handleSave('promotions', promotions, true);
                            else if (activeTab === 'theme') handleSave('theme_config', theme, true);
                            else if (activeTab === 'seo') saveSeoAndSocialSettings();
                            else if (activeTab === 'ops') {
                                saveOperationsSettings();
                            }
                            else if (activeTab === 'catalog') handleSave('catalog', catalog, true);
                            else if (activeTab === 'ai') handleSave('ai_config', aiConfig, true);
                            else if (activeTab === 'onboarding') handleSave('onboarding_config', onboarding, true);
                            else if (activeTab === 'features') handleSave('features', features, true);
                            else if (activeTab === 'merchantPlans') handleSave('merchant_billing_config', merchantBillingCopy, true);
                            else if (activeTab === 'advanced') handleSave('theme_config', theme, true);
                        }}
                        className="rounded-xl h-12 px-6 bg-primary text-white font-black uppercase text-[10px] tracking-widest hover:bg-primary/90 transition-all active:scale-95 shadow-xl shadow-primary/20"
                    >
                        {savingKey ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
                        {savingKey ? 'Saving…' : activeTab === 'integrations' ? 'Setup required' : 'Sync Changes'}
                    </Button>
                </div>
            </header>

            {message && (
                <div className={cn(
                    "p-6 rounded-[2rem] border-2 flex items-start gap-4 animate-in slide-in-from-top-4 duration-500 shadow-xl relative overflow-hidden",
                    message.type === 'success' ? "bg-primary/5 border-primary/20 text-primary" : "bg-rose-50 border-rose-100 text-rose-600"
                )}>
                    {message.type === 'success' ? <CheckCircle2 className="h-6 w-6 shrink-0 mt-0.5" /> : <ShieldAlert className="h-6 w-6 shrink-0 mt-0.5" />}
                    <div className="flex-1">
                        <p className="text-sm font-black uppercase tracking-tight mb-1">{message.type === 'success' ? 'Command Acknowledged' : 'Interference Detected'}</p>
                        <p className="text-xs font-medium leading-relaxed italic">{message.text}</p>
                    </div>
                </div>
            )}

            {/* CMS Tab Navigation */}
            <div className="flex gap-2 p-1 bg-card rounded-2xl border border-border shadow-sm overflow-x-auto no-scrollbar max-w-5xl">
                {[
                    { id: 'identity', label: 'Identity', icon: Info },
                    { id: 'homepage', label: 'Homepage', icon: HomeIcon },
                    { id: 'promotions', label: 'Promotions', icon: Zap },
                    { id: 'theme', label: 'Theme', icon: Palette },
                    { id: 'seo', label: 'SEO & Social', icon: Globe },
                    { id: 'ops', label: 'Operations', icon: Truck },
                    { id: 'catalog', label: 'Menu', icon: Wine },
                    { id: 'ai', label: 'AI Node', icon: Bot },
                    { id: 'onboarding', label: 'Onboarding', icon: UserPlus },
                    { id: 'integrations', label: 'Integrations', icon: Code },
                    { id: 'features', label: 'Features', icon: Zap },
                    { id: 'merchantPlans', label: 'Merchant plans', icon: DollarSign },
                    { id: 'advanced', label: 'Advanced', icon: Code },
                ].map(tab => (
                    <button
                        key={tab.id}
                        onClick={() => setActiveTab(tab.id as TabId)}
                        className={cn(
                            "flex items-center gap-3 px-6 py-4 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all shrink-0 border-2 border-transparent",
                            activeTab === tab.id ? "bg-primary text-primary-foreground border-primary shadow-lg shadow-primary/20" : "text-muted-foreground hover:bg-secondary hover:text-foreground"
                        )}
                    >
                        <tab.icon className="h-4 w-4" />
                        {tab.label}
                    </button>
                ))}
            </div>

            <div className="grid lg:grid-cols-12 gap-10">
                <div className="lg:col-span-8 space-y-8">

                    {/* IDENTITY TAB */}
                    {activeTab === 'identity' && (
                        <div className="space-y-8 animate-in fade-in slide-in-from-left-4 duration-500 text-left">
                            <Card className="rounded-[3rem] border border-slate-100 p-10 bg-white shadow-sm space-y-8 text-left">
                                <h2 className="text-xl font-black text-foreground uppercase flex items-center gap-3"><Info className="h-5 w-5 text-primary" /> Core Identity</h2>
                                <div className="space-y-6">
                                    <div className="grid sm:grid-cols-2 gap-6">
                                        <div className="space-y-2 text-left">
                                            <label className="text-[10px] font-black uppercase text-muted-foreground">Owner Name</label>
                                            <Input value={branding.owner_name} onChange={e => setBranding({...branding, owner_name: e.target.value})} className="h-14 rounded-2xl bg-secondary border-border font-bold text-foreground" />
                                        </div>
                                        <div className="space-y-2 text-left">
                                            <label className="text-[10px] font-black uppercase text-muted-foreground">Portfolio URL</label>
                                            <Input value={branding.portfolio_url} onChange={e => setBranding({...branding, portfolio_url: e.target.value})} className="h-14 rounded-2xl bg-secondary border-border font-bold text-xs text-foreground" />
                                        </div>
                                    </div>
                                    <div className="grid sm:grid-cols-2 gap-6">
                                        <div className="space-y-2 text-left">
                                            <label className="text-[10px] font-black uppercase text-muted-foreground">Bar Public Name</label>
                                            <Input value={store.name} onChange={e => setStore({...store, name: e.target.value})} className="h-14 rounded-2xl bg-secondary border-border font-bold text-foreground" />
                                        </div>
                                        <div className="space-y-2 text-left pt-6">
                                            <p className="text-[8px] font-bold text-muted-foreground uppercase italic leading-relaxed">
                                                * Global Brand Metadata. Updates the logo and general bar nomenclature.
                                            </p>
                                        </div>
                                    </div>
                                </div>
                                <div className="flex gap-4">
                                    <input
                                        type="file"
                                        ref={logoInputRef}
                                        className="hidden"
                                        accept="image/*"
                                        onChange={(e) => {
                                            const file = e.target.files?.[0];
                                            if (file) {
                                                setLogoFile(file);
                                                setLogoPreview(URL.createObjectURL(file));
                                            }
                                        }}
                                    />
                                    <input
                                        type="file"
                                        ref={faviconInputRef}
                                        className="hidden"
                                        accept="image/*"
                                        onChange={(e) => {
                                            const file = e.target.files?.[0];
                                            if (file) {
                                                setFaviconFile(file);
                                                setFaviconPreview(URL.createObjectURL(file));
                                            }
                                        }}
                                    />

                                    <div
                                        onClick={() => logoInputRef.current?.click()}
                                        className="flex-1 p-8 rounded-3xl bg-secondary border border-border flex flex-col items-center gap-4 group cursor-pointer hover:border-primary/20 transition-all overflow-hidden"
                                    >
                                        {logoPreview ? (
                                            <Image src={logoPreview} width={100} height={40} className="h-10 w-auto object-contain" alt="Bar Logo Preview" />
                                        ) : (
                                            <ImageIcon className="h-10 w-10 text-muted group-hover:text-primary transition-colors" />
                                        )}
                                        <p className="text-[10px] font-black uppercase text-muted-foreground">Upload Bar Logo</p>
                                    </div>

                                    <div
                                        onClick={() => faviconInputRef.current?.click()}
                                        className="flex-1 p-8 rounded-3xl bg-secondary border border-border flex flex-col items-center gap-4 group cursor-pointer hover:border-primary/20 transition-all overflow-hidden"
                                    >
                                        {faviconPreview ? (
                                            <Image src={faviconPreview} width={40} height={40} className="h-10 w-10 object-contain rounded-lg" alt="Favicon Preview" />
                                        ) : (
                                            <div className="h-10 w-10 bg-muted rounded-lg flex items-center justify-center text-background font-black group-hover:bg-primary transition-all text-xs">B</div>
                                        )}
                                        <p className="text-[10px] font-black uppercase text-muted-foreground">Upload Favicon</p>
                                    </div>
                                </div>
                            </Card>
                        </div>
                    )}

                    {/* HOMEPAGE TAB */}
                    {activeTab === 'homepage' && (
                        <div className="space-y-8 animate-in fade-in slide-in-from-left-4 duration-500 text-left">
                            <ChristmasModeControls
                                value={christmasMode}
                                saving={savingKey === 'christmas_mode'}
                                onSave={value => { void handleSave('christmas_mode', value, true); }}
                            />
                            <Card className="rounded-[3rem] border border-border p-8 bg-card shadow-sm space-y-6 text-left">
                                <div>
                                    <h2 className="text-xl font-black text-foreground uppercase">Homepage Sections</h2>
                                    <p className="mt-2 text-sm text-muted-foreground">Choose which live sections customers see. The hero includes its category links; products come from the managed catalog, and extra widgets follow the Widget Manager.</p>
                                </div>
                                <div className="grid gap-4 sm:grid-cols-3">
                                    {([
                                        ['show_hero', 'Hero and category links'],
                                        ['show_catalog', 'Product catalog'],
                                        ['show_widgets', 'Admin-managed widgets']
                                    ] as const).map(([key, label]) => (
                                        <label key={key} className="flex min-h-14 items-center gap-3 rounded-2xl border border-border bg-secondary px-4 text-sm font-bold text-foreground">
                                            <input
                                                type="checkbox"
                                                checked={homepage[key]}
                                                onChange={e => setHomepage({ ...homepage, [key]: e.target.checked })}
                                                className="h-4 w-4 accent-primary"
                                            />
                                            {label}
                                        </label>
                                    ))}
                                </div>
                                <div className="grid gap-5 sm:grid-cols-2">
                                    <div className="space-y-2">
                                        <label className="text-[10px] font-black uppercase text-muted-foreground ml-1">Menu Section Eyebrow</label>
                                        <Input value={homepage.catalog_kicker} onChange={e => setHomepage({ ...homepage, catalog_kicker: e.target.value })} className="h-12 rounded-xl bg-secondary border-border font-bold text-foreground" />
                                    </div>
                                    <div className="space-y-2">
                                        <label className="text-[10px] font-black uppercase text-muted-foreground ml-1">Menu Section Headline</label>
                                        <Input value={homepage.catalog_title} onChange={e => setHomepage({ ...homepage, catalog_title: e.target.value })} className="h-12 rounded-xl bg-secondary border-border font-bold text-foreground" />
                                    </div>
                                    <div className="space-y-2">
                                        <label className="text-[10px] font-black uppercase text-muted-foreground ml-1">Menu Section Description</label>
                                        <Input value={homepage.catalog_subtitle} onChange={e => setHomepage({ ...homepage, catalog_subtitle: e.target.value })} className="h-12 rounded-xl bg-secondary border-border font-medium text-foreground" />
                                    </div>
                                </div>
                                <p className="text-xs text-muted-foreground">Save or publish this Homepage tab to apply visibility and copy changes.</p>
                            </Card>
                            <Card className="rounded-[3rem] border border-border p-10 bg-card shadow-sm space-y-8 text-left">
                                <h2 className="text-xl font-black text-foreground uppercase flex items-center gap-3"><HomeIcon className="h-5 w-5 text-primary" /> Hero Configuration</h2>

                                <div className="space-y-6">
                                    <div className="grid sm:grid-cols-2 gap-6">
                                        <div className="space-y-2">
                                            <label className="text-[10px] font-black uppercase text-muted-foreground ml-1">Main Headline</label>
                                            <Input
                                                value={homepage.hero_title_line1}
                                                onChange={e => setHomepage({...homepage, hero_title_line1: e.target.value})}
                                                className="h-14 rounded-2xl bg-secondary border-border font-black text-lg text-foreground"
                                            />
                                            <p className="text-[7px] font-bold text-primary uppercase italic px-1">First line of the live homepage headline.</p>
                                        </div>
                                        <div className="space-y-2">
                                            <label className="text-[10px] font-black uppercase text-muted-foreground ml-1">Second Headline Line</label>
                                            <Input
                                                value={homepage.hero_title_line2}
                                                onChange={e => setHomepage({...homepage, hero_title_line2: e.target.value})}
                                                className="h-14 rounded-2xl bg-secondary border-border font-black text-lg text-foreground"
                                            />
                                        </div>
                                    </div>

                                    <div className="space-y-2">
                                        <label className="text-[10px] font-black uppercase text-muted-foreground ml-1">Subtitle</label>
                                        <Input
                                            value={homepage.hero_subtitle}
                                            onChange={e => setHomepage({...homepage, hero_subtitle: e.target.value})}
                                            className="h-14 rounded-2xl bg-secondary border-border font-medium text-foreground"
                                        />
                                    </div>

                                    <div className="grid sm:grid-cols-2 gap-6">
                                        <div className="space-y-2">
                                            <label className="text-[10px] font-black uppercase text-muted-foreground ml-1">Primary Button Label</label>
                                            <Input value={homepage.primary_cta_label} onChange={e => setHomepage({...homepage, primary_cta_label: e.target.value})} className="h-14 rounded-2xl bg-secondary border-border font-bold text-foreground" />
                                        </div>
                                        <div className="space-y-2">
                                            <label className="text-[10px] font-black uppercase text-muted-foreground ml-1">Primary Button Path</label>
                                            <Input value={homepage.primary_cta_href} onChange={e => setHomepage({...homepage, primary_cta_href: e.target.value})} className="h-14 rounded-2xl bg-secondary border-border font-bold text-foreground" placeholder="/shop" />
                                        </div>
                                        <div className="space-y-2">
                                            <label className="text-[10px] font-black uppercase text-muted-foreground ml-1">Gift Button Label</label>
                                            <Input value={homepage.secondary_cta_label} onChange={e => setHomepage({...homepage, secondary_cta_label: e.target.value})} className="h-14 rounded-2xl bg-secondary border-border font-bold text-foreground" />
                                        </div>
                                        <div className="space-y-2">
                                            <label className="text-[10px] font-black uppercase text-muted-foreground ml-1">Gift Button Path</label>
                                            <Input value={homepage.secondary_cta_href} onChange={e => setHomepage({...homepage, secondary_cta_href: e.target.value})} className="h-14 rounded-2xl bg-secondary border-border font-bold text-foreground" placeholder="/gifting" />
                                        </div>
                                        <div className="space-y-2 sm:col-span-2">
                                            <label className="text-[10px] font-black uppercase text-muted-foreground ml-1">Browse Categories Link Label</label>
                                            <Input value={homepage.browse_link_label} onChange={e => setHomepage({...homepage, browse_link_label: e.target.value})} className="h-14 rounded-2xl bg-secondary border-border font-bold text-foreground" />
                                        </div>
                                    </div>

                                    <div className="space-y-4">
                                        <label className="text-[10px] font-black uppercase text-muted-foreground ml-1">Homepage Category Cards</label>
                                        {homepage.categories.map((category, index) => (
                                            <div key={`${index}-${category.href}`} className="grid gap-3 sm:grid-cols-[1fr_1fr_auto]">
                                                <Input aria-label={`Category ${index + 1} label`} value={category.label} onChange={e => setHomepage({...homepage, categories: homepage.categories.map((item, itemIndex) => itemIndex === index ? {...item, label: e.target.value} : item)})} className="h-12 rounded-xl bg-secondary border-border font-bold text-foreground" placeholder="Category label" />
                                                <Input aria-label={`Category ${index + 1} path`} value={category.href} onChange={e => setHomepage({...homepage, categories: homepage.categories.map((item, itemIndex) => itemIndex === index ? {...item, href: e.target.value} : item)})} className="h-12 rounded-xl bg-secondary border-border font-bold text-foreground" placeholder="/shop/category/wine" />
                                                <Button type="button" variant="outline" aria-label={`Remove category ${category.label}`} onClick={() => setHomepage({...homepage, categories: homepage.categories.filter((_, itemIndex) => itemIndex !== index)})} className="h-12 rounded-xl"><Trash2 className="h-4 w-4" /></Button>
                                            </div>
                                        ))}
                                        <Button type="button" variant="outline" onClick={() => setHomepage({...homepage, categories: [...homepage.categories, { label: '', href: '/shop' }]})} className="rounded-xl"><Plus className="mr-2 h-4 w-4" /> Add Category</Button>
                                    </div>

                                    <div className="space-y-2">
                                        <label className="text-[10px] font-black uppercase text-muted-foreground ml-1">Featured Product</label>
                                        <select
                                            value={homepage.featured_product_id ?? ''}
                                            onChange={e => setHomepage({...homepage, featured_product_id: e.target.value ? Number(e.target.value) : null})}
                                            className="h-14 w-full rounded-2xl border border-border bg-secondary px-4 font-bold text-foreground"
                                        >
                                            <option value="">Automatically feature newest in-stock product</option>
                                            {homepage.featured_product_id !== null && !homepageProducts.some(product => product.id === homepage.featured_product_id) && (
                                                <option value={homepage.featured_product_id} disabled>Selected product is unavailable or out of stock (ID {homepage.featured_product_id})</option>
                                            )}
                                            {homepageProducts.map(product => <option key={product.id} value={product.id}>{product.name} (ID {product.id})</option>)}
                                        </select>
                                    </div>

                                    <div className="space-y-2">
                                        <label className="text-[10px] font-black uppercase text-muted-foreground ml-1">Homepage Hero Photo</label>
                                        <input
                                            type="file"
                                            ref={heroInputRef}
                                            className="hidden"
                                            accept="image/*"
                                            onChange={(event) => {
                                                const file = event.target.files?.[0];
                                                if (file) {
                                                    if (heroPreview?.startsWith('blob:')) URL.revokeObjectURL(heroPreview);
                                                    setHeroFile(file);
                                                    setHeroPreview(URL.createObjectURL(file));
                                                }
                                                event.target.value = '';
                                            }}
                                        />
                                        <button
                                            type="button"
                                            onClick={() => heroInputRef.current?.click()}
                                            aria-label={heroPreview ? 'Replace homepage hero photo' : 'Select homepage hero photo'}
                                            className="relative flex h-64 w-full flex-col items-center justify-center gap-4 overflow-hidden rounded-[2.5rem] border-2 border-dashed border-border bg-secondary transition-all hover:border-primary/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                                        >
                                            {heroPreview ? (
                                                <>
                                                    <Image src={heroPreview} fill alt="Homepage hero photo preview" className="object-cover" />
                                                    <span className="absolute inset-x-4 bottom-4 rounded-xl bg-slate-950/75 px-4 py-2 text-xs font-bold text-white">Click to replace photo</span>
                                                </>
                                            ) : (
                                                <>
                                                    <ImageIcon className="h-10 w-10 text-muted-foreground transition-colors" />
                                                    <span className="text-sm font-bold text-foreground">Choose a homepage hero photo</span>
                                                    <span className="text-xs text-muted-foreground">Select an image from your device</span>
                                                </>
                                            )}
                                        </button>
                                        <div className="flex flex-wrap items-center justify-between gap-3">
                                            <p className="text-xs text-muted-foreground">This photo appears in the homepage hero. Save Homepage to publish it.</p>
                                            {heroPreview && (
                                                <Button
                                                    type="button"
                                                    variant="outline"
                                                    onClick={() => {
                                                        if (heroPreview.startsWith('blob:')) URL.revokeObjectURL(heroPreview);
                                                        setHeroFile(null);
                                                        setHeroPreview(null);
                                                        setHomepage({ ...homepage, hero_image_url: '' });
                                                    }}
                                                    className="rounded-xl"
                                                >
                                                    Remove photo
                                                </Button>
                                            )}
                                        </div>
                                    </div>

                                    <div className="grid sm:grid-cols-3 gap-6">
                                        <div className="space-y-2">
                                            <label className="text-[10px] font-black uppercase text-muted-foreground ml-1">Starting Price</label>
                                            <div className="relative">
                                                <Input
                                                    type="number"
                                                    value={homepage.hero_starting_price}
                                                    onChange={e => setHomepage({...homepage, hero_starting_price: Number(e.target.value)})}
                                                    className="h-14 rounded-2xl bg-secondary border-border pl-12 font-black text-lg text-foreground"
                                                />
                                                <DollarSign className="absolute left-4 top-1/2 -translate-y-1/2 h-5 w-5 text-muted-foreground" />
                                            </div>
                                        </div>
                                        <div className="space-y-2">
                                            <label className="text-[10px] font-black uppercase text-muted-foreground ml-1">Top Badge Alert</label>
                                            <Input
                                                value={homepage.hero_badge_text}
                                                onChange={e => setHomepage({...homepage, hero_badge_text: e.target.value})}
                                                className="h-14 rounded-2xl bg-secondary border-border font-bold text-foreground"
                                            />
                                        </div>
                                        <div className="space-y-2">
                                            <label className="text-[10px] font-black uppercase text-muted-foreground ml-1">Visual Series Label</label>
                                            <Input
                                                value={homepage.hero_visual_label || ''}
                                                onChange={e => setHomepage({...homepage, hero_visual_label: e.target.value})}
                                                className="h-14 rounded-2xl bg-secondary border-border font-bold text-foreground"
                                                placeholder="e.g. Online Bar Selection"
                                            />
                                        </div>
                                    </div>
                                </div>
                            </Card>
                        </div>
                    )}

                    {/* PROMOTIONS TAB */}
                    {activeTab === 'promotions' && (
                        <div className="space-y-8 animate-in fade-in slide-in-from-left-4 duration-500 text-left">
                            <Card className="rounded-[3rem] border border-border p-10 bg-card shadow-sm space-y-10 text-left">
                                <div className="flex items-center justify-between">
                                    <h2 className="text-xl font-black text-foreground uppercase flex items-center gap-3"><Zap className="h-5 w-5 text-primary" /> Happy Hour Configuration</h2>
                                    <button
                                        onClick={() => setPromotions({...promotions, is_active: !promotions.is_active})}
                                        className={cn(
                                            "w-20 h-10 rounded-full transition-all relative p-1 flex items-center shadow-inner",
                                            promotions.is_active ? "bg-emerald-500" : "bg-secondary"
                                        )}
                                    >
                                        <div className={cn(
                                            "h-8 w-8 rounded-full bg-white shadow-xl transition-all flex items-center justify-center",
                                            promotions.is_active ? "translate-x-10" : "translate-x-0"
                                        )}>
                                            {promotions.is_active ? <CheckCircle2 size={16} className="text-emerald-500" /> : <ShieldAlert size={16} className="text-slate-300" />}
                                        </div>
                                    </button>
                                </div>

                                <div className="space-y-6">
                                    <div className="space-y-2 text-left">
                                        <label className="text-[10px] font-black uppercase text-muted-foreground ml-1">Happy Hour Headline & Subtext</label>
                                        <Input
                                            value={promotions.flash_sale_text}
                                            onChange={e => setPromotions({...promotions, flash_sale_text: e.target.value})}
                                            className="h-14 rounded-2xl bg-secondary border-border font-black text-lg text-foreground"
                                            placeholder="e.g. HAPPY HOUR: 20% OFF PREMIUM SPIRITS!"
                                        />
                                        <p className="text-[7px] font-bold text-primary uppercase italic px-1">* FORMAT: [Headline]: [Subtext] (to match the banner styling)</p>
                                    </div>

                                    <div className="grid sm:grid-cols-2 gap-6">
                                        <div className="space-y-2 text-left">
                                            <label className="text-[10px] font-black uppercase text-muted-foreground ml-1">Discount Percent (%)</label>
                                            <div className="relative">
                                                <Input
                                                    type="number"
                                                    value={promotions.discount_percent}
                                                    onChange={e => setPromotions({...promotions, discount_percent: Number(e.target.value)})}
                                                    className="h-14 rounded-2xl bg-secondary border-border pl-12 font-black text-lg text-foreground"
                                                />
                                                <Zap className="absolute left-4 top-1/2 -translate-y-1/2 h-5 w-5 text-muted-foreground" />
                                            </div>
                                        </div>
                                        <div className="space-y-2 text-left">
                                            <label className="text-[10px] font-black uppercase text-muted-foreground ml-1">Deal Expiry Date</label>
                                            <div className="relative">
                                                <Input
                                                    type="datetime-local"
                                                    value={promotions.flash_sale_end
                                                        && Number.isFinite(new Date(promotions.flash_sale_end).getTime())
                                                        ? new Date(new Date(promotions.flash_sale_end).getTime() - new Date(promotions.flash_sale_end).getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
                                                        : ''}
                                                    onChange={e => setPromotions({...promotions, flash_sale_end: e.target.value ? new Date(e.target.value).toISOString() : ''})}
                                                    className="h-14 rounded-2xl bg-secondary border-border pl-12 font-bold text-foreground"
                                                />
                                                <Clock className="absolute left-4 top-1/2 -translate-y-1/2 h-5 w-5 text-muted-foreground" />
                                            </div>
                                        </div>
                                    </div>

                                    {/* BATCH SYNC SALE & OFFERS BUTTON */}
                                    <div className="pt-2">
                                        <Button
                                            type="button"
                                            onClick={async () => {
                                                setPromotionSyncMessage(null);
                                                if (!supabase) {
                                                    setPromotionSyncMessage({ type: 'error', text: 'Product data is unavailable. No discounts were changed.' });
                                                    return;
                                                }
                                                const discount = Number(promotions.discount_percent);
                                                if (!Number.isInteger(discount) || discount < 1 || discount > 99) {
                                                    setPromotionSyncMessage({ type: 'error', text: 'Enter a whole-number spirit discount from 1% to 99%.' });
                                                    return;
                                                }

                                                try {
                                                    const { data: products, error: productsError } = await supabase
                                                        .from('products')
                                                        .select('id, name, category, price, old_price, stock, status, hide_product, is_available_now')
                                                        .or(spiritCategoryPostgrestFilter());
                                                    if (productsError) throw productsError;

                                                    const spirits = (products || []).filter(product =>
                                                        isSpiritProductCategory(product.category)
                                                        && isStorefrontProductVisible(product)
                                                        && Number(product.stock) > 0
                                                    );
                                                    if (spirits.length === 0) {
                                                        setPromotionSyncMessage({ type: 'error', text: 'No in-stock, published spirit products were found. No discounts were changed.' });
                                                        return;
                                                    }

                                                    let updatedCount = 0;
                                                    for (const product of spirits) {
                                                        const currentPrice = Number(product.price);
                                                        const previousPrice = Number(product.old_price);
                                                        const originalPrice = Number.isFinite(previousPrice) && previousPrice > currentPrice
                                                            ? previousPrice
                                                            : currentPrice;
                                                        if (!Number.isFinite(originalPrice) || originalPrice <= 0) {
                                                            throw new Error(`Cannot calculate a valid price for ${product.name || 'a spirit product'}.`);
                                                        }

                                                        const { error: updateError } = await supabase
                                                            .from('products')
                                                            .update({
                                                                is_on_offer: true,
                                                                old_price: originalPrice,
                                                                price: Math.round(originalPrice * (1 - discount / 100))
                                                            })
                                                            .eq('id', product.id);
                                                        if (updateError) {
                                                            throw new Error(
                                                                `Could not update ${product.name || 'a spirit product'}: ${updateError.message}`
                                                                + (updatedCount ? ` ${updatedCount} earlier spirit discounts were already updated.` : '')
                                                            );
                                                        }
                                                        updatedCount += 1;
                                                    }

                                                    setPromotionSyncMessage({
                                                        type: 'success',
                                                        text: `${discount}% discount applied to ${updatedCount} in-stock spirit products. Beer, wine, soft drinks and mixers were not changed.`
                                                    });
                                                } catch (err: unknown) {
                                                    setPromotionSyncMessage({
                                                        type: 'error',
                                                        text: err instanceof Error ? err.message : 'Spirit discounts could not be applied.'
                                                    });
                                                }
                                            }}
                                            className="w-full h-14 rounded-2xl bg-emerald-600 text-white font-black uppercase text-xs tracking-widest shadow-xl shadow-emerald-500/20 hover:bg-emerald-500 transition-all flex items-center justify-center gap-2"
                                        >
                                            <Zap size={18} className="fill-current" /> Apply discount to in-stock spirits
                                        </Button>
                                        {promotionSyncMessage && (
                                            <p role={promotionSyncMessage.type === 'error' ? 'alert' : 'status'} className={cn(
                                                'mt-3 rounded-xl border px-4 py-3 text-sm leading-relaxed',
                                                promotionSyncMessage.type === 'error'
                                                    ? 'border-red-200 bg-red-50 text-red-800'
                                                    : 'border-emerald-200 bg-emerald-50 text-emerald-800'
                                            )}>
                                                {promotionSyncMessage.text}
                                            </p>
                                        )}
                                    </div>
                                </div>
                            </Card>

                            <div className="p-8 rounded-[3rem] bg-indigo-50 border border-indigo-100 flex items-start gap-4 text-left">
                                <Info className="h-6 w-6 text-indigo-500 shrink-0 mt-0.5" />
                                <div className="space-y-1">
                                    <p className="text-xs font-black uppercase text-indigo-700">Dynamic Deal Logic</p>
                                    <p className="text-[10px] text-indigo-600 font-medium leading-relaxed italic">
                                        &quot;When active, this deal will appear on the global homepage and apply automatically to the bar theme. The countdown timer will automatically sync to the Expiry Date provided.&quot;
                                    </p>
                                </div>
                            </div>
                        </div>
                    )}

                    {/* THEME TAB */}
                    {activeTab === 'theme' && (
                        <div className="space-y-8 animate-in fade-in slide-in-from-left-4 duration-500 text-left">
                            <Card className="rounded-[3rem] border border-border p-10 bg-card shadow-sm space-y-10 text-left">
                                <h2 className="text-xl font-black text-foreground uppercase flex items-center gap-3"><Palette className="h-5 w-5 text-primary" /> Theme Engine</h2>
                                <div className="space-y-4">
                                    <div>
                                        <h3 className="text-xs font-black uppercase tracking-widest text-foreground">Primary color preset</h3>
                                        <p className="mt-1 text-sm text-muted-foreground">Choose a preset, then select <strong>Sync Changes</strong> to save it to the live storefront.</p>
                                    </div>
                                    <div className="grid gap-3 sm:grid-cols-2">
                                        {Object.entries(THEME_PRESETS).map(([presetId, preset]) => {
                                            const selected = theme.primary.toUpperCase() === preset.colors.primary;
                                            return (
                                                <button
                                                    key={presetId}
                                                    type="button"
                                                    aria-pressed={selected}
                                                    onClick={() => setTheme({ ...theme, ...preset.colors })}
                                                    className={cn(
                                                        'flex min-h-24 items-center gap-4 rounded-2xl border p-4 text-left transition',
                                                        selected ? 'border-primary bg-primary/5 ring-2 ring-primary/20' : 'border-border bg-white hover:border-primary/40'
                                                    )}
                                                >
                                                    <span className="h-10 w-10 shrink-0 rounded-full border border-black/10 shadow-sm" style={{ backgroundColor: preset.colors.primary }} />
                                                    <span className="min-w-0">
                                                        <span className="block text-sm font-black text-foreground">{preset.label}</span>
                                                        <span className="mt-1 block text-xs leading-relaxed text-muted-foreground">{preset.description}</span>
                                                        <span className="mt-1 block font-mono text-[10px] text-muted-foreground">{preset.colors.primary}</span>
                                                    </span>
                                                    {selected && <CheckCircle2 aria-label="Selected" className="ml-auto h-5 w-5 shrink-0 text-primary" />}
                                                </button>
                                            );
                                        })}
                                    </div>
                                </div>
                                <div className="grid sm:grid-cols-3 gap-8">
                                    {[
                                        { id: 'primary', label: 'Primary (Action)', val: theme.primary },
                                        { id: 'secondary', label: 'Secondary (Light)', val: theme.secondary },
                                        { id: 'accent', label: 'Accent (UI)', val: theme.accent },
                                    ].map(color => (
                                        <div key={color.id} className="space-y-4 text-left">
                                            <label className="text-[10px] font-black uppercase text-muted-foreground block ml-1">{color.label}</label>
                                            <div className="flex items-center gap-3">
                                                <div className="h-14 w-14 rounded-2xl shadow-xl border-4 border-background shrink-0 overflow-hidden relative">
                                                    <input
                                                        type="color"
                                                        value={color.val}
                                                        onChange={e => setTheme({...theme, [color.id]: e.target.value})}
                                                        className="absolute inset-0 w-full h-full scale-150 cursor-pointer"
                                                    />
                                                </div>
                                                <Input value={color.val} onChange={e => setTheme({...theme, [color.id]: e.target.value})} className="h-14 rounded-2xl bg-secondary border-border font-mono text-[10px] text-foreground" />
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            </Card>
                        </div>
                    )}

                    {activeTab === 'advanced' && (
                        <div className="space-y-8 animate-in fade-in slide-in-from-left-4 duration-500 text-left">
                            <Card className="rounded-[3rem] border border-border p-8 sm:p-10 bg-card shadow-sm space-y-6 text-left">
                                <div>
                                    <h2 className="text-xl font-black text-foreground uppercase flex items-center gap-3"><Palette className="h-5 w-5 text-primary" /> Store Color Preset</h2>
                                    <p className="mt-2 text-sm text-muted-foreground">Switch between the classic yellow and cream/red/green palettes. Use Sync Changes above to publish your selection.</p>
                                </div>
                                <div className="grid gap-3 sm:grid-cols-2">
                                    {Object.entries(THEME_PRESETS).map(([presetId, preset]) => {
                                        const selected = theme.primary.toUpperCase() === preset.colors.primary;
                                        return (
                                            <button
                                                key={presetId}
                                                type="button"
                                                aria-pressed={selected}
                                                onClick={() => setTheme({ ...theme, ...preset.colors })}
                                                className={cn(
                                                    'flex min-h-24 items-center gap-4 rounded-2xl border p-4 text-left transition',
                                                    selected ? 'border-primary bg-primary/5 ring-2 ring-primary/20' : 'border-border bg-white hover:border-primary/40'
                                                )}
                                            >
                                                <span className="h-10 w-10 shrink-0 rounded-full border border-black/10 shadow-sm" style={{ backgroundColor: preset.colors.primary }} />
                                                <span className="min-w-0">
                                                    <span className="block text-sm font-black text-foreground">{preset.label}</span>
                                                    <span className="mt-1 block text-xs leading-relaxed text-muted-foreground">{preset.description}</span>
                                                    <span className="mt-1 block font-mono text-[10px] text-muted-foreground">{preset.colors.primary}</span>
                                                </span>
                                                {selected && <CheckCircle2 aria-label="Selected" className="ml-auto h-5 w-5 shrink-0 text-primary" />}
                                            </button>
                                        );
                                    })}
                                </div>
                            </Card>
                        </div>
                    )}

                    {/* SEO & SOCIAL TAB */}
                    {activeTab === 'seo' && (
                        <div className="space-y-8 animate-in fade-in slide-in-from-left-4 duration-500 text-left">
                            <Card className="rounded-[3rem] border border-slate-100 p-10 bg-white shadow-sm space-y-8 text-left">
                                <h2 className="text-xl font-black text-foreground uppercase flex items-center gap-3"><Globe className="h-5 w-5 text-primary" /> Search Intelligence</h2>
                                <div className="space-y-6 text-left">
                                    <div className="space-y-2 text-left">
                                        <label className="text-[10px] font-black uppercase text-muted-foreground">Homepage Title Tag</label>
                                        <Input value={seo.title} onChange={e => setSeo({...seo, title: e.target.value})} className="h-14 rounded-2xl bg-secondary border-border font-bold text-foreground" />
                                    </div>
                                    <div className="space-y-2 text-left">
                                        <label className="text-[10px] font-black uppercase text-muted-foreground">Meta Description</label>
                                        <textarea value={seo.description} onChange={e => setSeo({...seo, description: e.target.value})} className="w-full h-24 p-5 rounded-2xl bg-secondary border border-border text-foreground font-medium text-xs resize-none outline-none focus:ring-4 focus:ring-primary/5 transition-all" />
                                    </div>
                                    <div className="space-y-2 text-left">
                                        <label className="text-[10px] font-black uppercase text-muted-foreground">Keywords (Comma Separated)</label>
                                        <Input value={seo.keywords} onChange={e => setSeo({...seo, keywords: e.target.value})} className="h-14 rounded-2xl bg-secondary border-border text-foreground" />
                                    </div>
                                </div>
                            </Card>

                            <Card className="rounded-[3rem] border border-slate-100 p-10 bg-white shadow-sm space-y-8 text-left">
                                <h2 className="text-xl font-black text-foreground uppercase flex items-center gap-3"><Activity className="h-5 w-5 text-primary" /> Social Presence</h2>
                                <div className="grid sm:grid-cols-2 gap-6 text-left">
                                    {[
                                        { id: 'instagram', icon: Camera, label: 'Instagram URL' },
                                        { id: 'tiktok', icon: GlassWater, label: 'TikTok URL' },
                                        { id: 'facebook', icon: Share2, label: 'Facebook Page' },
                                        { id: 'x', icon: Globe, label: 'X (Twitter)' },
                                        { id: 'snapchat', icon: Ghost, label: 'Snapchat URL' },
                                        { id: 'youtube', icon: Play, label: 'YouTube URL' },
                                    ].map(item => (
                                        <div key={item.id} className="space-y-2 text-left">
                                            <label className="text-[10px] font-black uppercase text-muted-foreground flex items-center gap-2">
                                                <item.icon className="h-3 w-3" /> {item.label}
                                            </label>
                                            <Input value={(social as Record<string, string>)[item.id]} onChange={e => setSocial({...social, [item.id]: e.target.value})} className="h-12 rounded-xl bg-secondary border-border text-[10px] font-bold text-foreground" />
                                        </div>
                                    ))}
                                </div>
                                <div className="flex flex-col gap-3 border-t border-slate-100 pt-6 sm:flex-row sm:items-center sm:justify-between">
                                    <p className="text-xs leading-relaxed text-slate-500">Only valid profile URLs are linked on the public footer. Leave a field empty to show it as not configured.</p>
                                    <Button
                                        type="button"
                                        disabled={savingKey !== null}
                                        onClick={saveSeoAndSocialSettings}
                                        className="h-11 shrink-0 rounded-xl bg-primary px-6 text-[9px] font-black uppercase tracking-widest text-white"
                                    >
                                        {savingKey === 'seo' ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
                                        Save Social Links
                                    </Button>
                                </div>
                            </Card>
                        </div>
                    )}

                    {/* CATALOG TAB */}
                    {activeTab === 'catalog' && (
                        <div className="space-y-8 animate-in fade-in slide-in-from-left-4 duration-500 text-left">
                            <Card className="rounded-[3rem] border border-slate-100 p-6 sm:p-10 bg-white shadow-sm space-y-6 text-left">
                                <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                                    <div>
                                        <h2 className="text-xl font-black text-foreground uppercase flex items-center gap-3"><Wine className="h-5 w-5 text-primary" /> Storefront Category Bar</h2>
                                        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-slate-500">Control the tabs shown across the top of the shop. Rename them, hide ones you do not need, or move them up and down. The link for each category stays safely connected.</p>
                                    </div>
                                    <Button
                                        type="button"
                                        disabled={savingKey !== null}
                                        onClick={() => handleSave('catalog', catalog, true)}
                                        className="h-11 shrink-0 rounded-xl bg-primary px-5 text-[9px] font-black uppercase tracking-widest text-white"
                                    >
                                        {savingKey === 'catalog' ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
                                        Save Category Bar
                                    </Button>
                                </div>

                                <div aria-label="Live category bar preview" className="flex gap-1 overflow-x-auto border-y border-slate-100 py-3">
                                    {catalog.navigation.filter(item => item.enabled).map(item => (
                                        <span key={item.id} className="shrink-0 border-b-2 border-rose-600 px-3 py-2 text-xs font-semibold text-slate-800">{item.label}</span>
                                    ))}
                                    {catalog.navigation.every(item => !item.enabled) && <span className="px-3 py-2 text-xs text-slate-400">All category tabs are hidden.</span>}
                                </div>

                                <div className="space-y-2">
                                    {catalog.navigation.map((item, index) => (
                                        <div key={item.id} className={cn(
                                            "grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 rounded-2xl border p-3 sm:p-4",
                                            item.enabled ? "border-slate-200 bg-white" : "border-slate-100 bg-slate-50 opacity-70"
                                        )}>
                                            <div className="flex items-center gap-2">
                                                <span className="w-6 text-center text-xs font-bold text-slate-400">{index + 1}</span>
                                                <div className="flex flex-col">
                                                    <button
                                                        type="button"
                                                        aria-label={`Move ${item.label} up`}
                                                        disabled={index === 0}
                                                        onClick={() => setCatalog(current => {
                                                            const navigation = [...current.navigation];
                                                            [navigation[index - 1], navigation[index]] = [navigation[index], navigation[index - 1]];
                                                            return { ...current, navigation };
                                                        })}
                                                        className="rounded-md p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-900 disabled:opacity-30"
                                                    ><MoveUp size={14} /></button>
                                                    <button
                                                        type="button"
                                                        aria-label={`Move ${item.label} down`}
                                                        disabled={index === catalog.navigation.length - 1}
                                                        onClick={() => setCatalog(current => {
                                                            const navigation = [...current.navigation];
                                                            [navigation[index], navigation[index + 1]] = [navigation[index + 1], navigation[index]];
                                                            return { ...current, navigation };
                                                        })}
                                                        className="rounded-md p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-900 disabled:opacity-30"
                                                    ><MoveDown size={14} /></button>
                                                </div>
                                            </div>
                                            <div className="min-w-0">
                                                <Input
                                                    aria-label={`${item.id} category tab label`}
                                                    maxLength={40}
                                                    value={item.label}
                                                    onChange={event => setCatalog(current => ({
                                                        ...current,
                                                        navigation: current.navigation.map((entry, entryIndex) => entryIndex === index
                                                            ? { ...entry, label: event.target.value }
                                                            : entry)
                                                    }))}
                                                    className="h-11 rounded-xl bg-slate-50 font-semibold text-foreground"
                                                />
                                                <p className="mt-1 truncate px-1 text-[10px] text-slate-400">{item.href}</p>
                                            </div>
                                            <button
                                                type="button"
                                                aria-pressed={item.enabled}
                                                aria-label={`${item.enabled ? 'Hide' : 'Show'} ${item.label} tab`}
                                                onClick={() => setCatalog(current => ({
                                                    ...current,
                                                    navigation: current.navigation.map((entry, entryIndex) => entryIndex === index
                                                        ? { ...entry, enabled: !entry.enabled }
                                                        : entry)
                                                }))}
                                                className={cn(
                                                    "flex h-10 items-center gap-2 rounded-xl px-3 text-[9px] font-black uppercase tracking-wide transition-colors",
                                                    item.enabled ? "bg-emerald-50 text-emerald-700 hover:bg-emerald-100" : "bg-slate-200 text-slate-600 hover:bg-slate-300"
                                                )}
                                            >
                                                {item.enabled ? <Eye size={15} /> : <EyeOff size={15} />}
                                                <span className="hidden sm:inline">{item.enabled ? 'Visible' : 'Hidden'}</span>
                                            </button>
                                        </div>
                                    ))}
                                </div>
                                <p className="text-xs text-slate-500">Changes appear in the desktop and mobile category bars after you save. Category links are fixed so customers always land on the correct page.</p>
                            </Card>

                            <Card className="rounded-[3rem] border border-slate-100 p-10 bg-white shadow-sm space-y-8 text-left">
                                <div className="flex justify-between items-center text-left">
                                    <h2 className="text-xl font-black text-foreground uppercase flex items-center gap-3"><Wine className="h-5 w-5 text-primary" /> Menu Manager</h2>
                                    <Button onClick={() => setCatalog({ ...catalog, categories: [...catalog.categories, { id: '', label: '' }] })} variant="outline" className="h-10 rounded-xl text-[8px] font-black uppercase"><Plus className="h-3 w-3 mr-2" /> New Category</Button>
                                </div>
                                <div className="space-y-4 text-left">
                                    {catalog.categories.map((cat, idx) => (
                                        <div key={idx} className="flex gap-4 items-end p-6 bg-secondary rounded-3xl border border-border relative group/cat text-left">
                                            <div className="flex-1 space-y-2 text-left">
                                                <label className="text-[8px] font-black uppercase text-muted-foreground ml-1">Label (Visible to patrons)</label>
                                                <Input value={cat.label} onChange={e => {
                                                    const newCats = [...catalog.categories];
                                                    newCats[idx].label = e.target.value;
                                                    setCatalog({ ...catalog, categories: newCats });
                                                }} className="h-12 rounded-xl bg-card border-none font-bold text-foreground" placeholder="e.g. Premium Whiskey" />
                                            </div>
                                            <div className="flex-1 space-y-2 text-left">
                                                <label className="text-[8px] font-black uppercase text-muted-foreground ml-1">Slug/ID (Database tag)</label>
                                                <Input value={cat.id} onChange={e => {
                                                    const newCats = [...catalog.categories];
                                                    newCats[idx].id = e.target.value.toLowerCase().replace(/\s+/g, '-');
                                                    setCatalog({ ...catalog, categories: newCats });
                                                }} className="h-12 rounded-xl bg-card border-none font-mono text-xs text-foreground" placeholder="e.g. whiskey" />
                                            </div>
                                            <button
                                                onClick={() => setCatalog({ ...catalog, categories: catalog.categories.filter((_, i) => i !== idx) })}
                                                className="h-12 w-12 rounded-xl bg-card border border-border flex items-center justify-center text-muted-foreground hover:text-rose-500 transition-colors opacity-0 group-hover/cat:opacity-100"
                                            >
                                                <Trash2 className="h-4 w-4" />
                                            </button>
                                        </div>
                                    ))}
                                </div>
                            </Card>
                        </div>
                    )}

                    {/* OPERATIONS TAB */}
                    {activeTab === 'ops' && (
                        <div className="space-y-8 animate-in fade-in slide-in-from-left-4 duration-500 text-left">
                             <div className="grid grid-cols-1 sm:grid-cols-2 gap-8 text-left">
                                <div className="bg-card rounded-[2.5rem] border border-border p-10 shadow-sm space-y-8 flex flex-col text-left">
                                    <h2 className="text-xl font-black text-foreground uppercase flex items-center gap-3">
                                        <Phone className="h-5 w-5 text-primary" /> Contact Hub
                                    </h2>
                                    <div className="space-y-5 flex-1 text-left">
                                        <div className="space-y-1 text-left">
                                            <label className="text-[10px] font-black uppercase tracking-[0.2em] text-muted-foreground ml-1">WhatsApp Business</label>
                                            <Input value={contact.whatsapp} onChange={e => setContact({...contact, whatsapp: e.target.value})} className="rounded-2xl h-14 bg-secondary border-border font-bold text-foreground" />
                                        </div>
                                        <div className="space-y-1 text-left">
                                            <label className="text-[10px] font-black uppercase tracking-[0.2em] text-muted-foreground ml-1">Support Email</label>
                                            <Input value={contact.email} onChange={e => setContact({...contact, email: e.target.value})} className="rounded-2xl h-14 bg-secondary border-border font-bold text-foreground" />
                                        </div>
                                    </div>
                                </div>

                                <div className="bg-card rounded-[2.5rem] border border-border p-8 shadow-sm space-y-4 flex flex-col text-left">
                                    <h2 className="text-xl font-black text-foreground uppercase flex items-center gap-3">
                                        <Truck className="h-5 w-5 text-primary" /> Delivery zone map
                                    </h2>
                                    <p className="text-sm text-muted-foreground">Manage delivery-area names, map their boundaries, and set each delivery fee in one place.</p>
                                    <a href="/lord/delivery-zones" className="inline-flex min-h-12 w-fit items-center rounded-xl bg-primary px-5 text-xs font-black uppercase tracking-wide text-primary-foreground shadow-sm hover:opacity-90">
                                        Open delivery zone map
                                    </a>
                                </div>
                            </div>

                            <Card className="rounded-[3rem] border border-primary/20 p-10 bg-primary/[0.03] shadow-sm space-y-6 mt-8 text-left">
                                <div>
                                    <h2 className="text-xl font-black text-foreground uppercase">Approved mini-app access</h2>
                                    <p className="mt-2 max-w-3xl text-sm text-muted-foreground">
                                        Install prompts only appear when this switch is enabled and the person has a verified rider session or approved merchant account. Turning access off stops new prompts; it does not delete apps already installed.
                                    </p>
                                </div>
                                <div className="grid gap-4 sm:grid-cols-2">
                                    <label className="flex cursor-pointer items-center justify-between rounded-2xl border border-border bg-card p-5">
                                        <span><strong className="block text-sm font-black uppercase">Rider Terminal</strong><small className="text-xs text-muted-foreground">Verified riders only</small></span>
                                        <input type="checkbox" className="h-5 w-5 accent-primary" checked={appInstallAccess.rider_app_install_enabled} onChange={event => setAppInstallAccess({ ...appInstallAccess, rider_app_install_enabled: event.target.checked })} />
                                    </label>
                                    <label className="flex cursor-pointer items-center justify-between rounded-2xl border border-border bg-card p-5">
                                        <span><strong className="block text-sm font-black uppercase">Merchant Hub</strong><small className="text-xs text-muted-foreground">Approved merchants only</small></span>
                                        <input type="checkbox" className="h-5 w-5 accent-primary" checked={appInstallAccess.merchant_app_install_enabled} onChange={event => setAppInstallAccess({ ...appInstallAccess, merchant_app_install_enabled: event.target.checked })} />
                                    </label>
                                </div>
                            </Card>

                        </div>
                    )}

                    {/* AI NODE TAB */}
                    {activeTab === 'merchantPlans' && (
                        <div className="space-y-8 animate-in fade-in slide-in-from-left-4 duration-500 text-left">
                            <Card className="rounded-[3rem] border border-slate-100 p-8 bg-white shadow-sm space-y-5 text-left">
                                <div>
                                    <h2 className="text-xl font-black text-foreground uppercase">Merchant support wording</h2>
                                    <p className="mt-2 text-sm leading-6 text-slate-600">
                                        This message appears on the merchant support page. Edit it to match the service OnlineBar can currently deliver; do not promise a response time unless support can reliably meet it.
                                    </p>
                                </div>
                                <textarea
                                    value={merchantBillingCopy.supportMessage}
                                    onChange={event => setMerchantBillingCopy(current => ({
                                        ...current,
                                        supportMessage: event.target.value
                                    }))}
                                    rows={3}
                                    maxLength={500}
                                    className="w-full rounded-2xl border border-slate-200 bg-slate-50 p-4 text-sm leading-6 text-slate-900"
                                />
                                <p className="text-xs text-slate-500">{merchantBillingCopy.supportMessage.length}/500 characters</p>
                            </Card>

                            <Card className="rounded-[3rem] border border-slate-100 p-8 bg-white shadow-sm space-y-5 text-left">
                                <div>
                                    <h2 className="text-xl font-black text-foreground uppercase">Merchant bank transfer details</h2>
                                    <p className="mt-2 text-sm leading-6 text-slate-600">
                                        These instructions are shown to verified merchant owners during checkout. A reported transfer remains pending until an administrator checks the bank statement and confirms it.
                                    </p>
                                </div>
                                <div className="grid gap-4 sm:grid-cols-2">
                                    {([
                                        ['bankName', 'Bank name', 120],
                                        ['accountName', 'Account name', 120],
                                        ['accountNumber', 'Account number', 64],
                                        ['branch', 'Branch (optional)', 120]
                                    ] as const).map(([field, label, maxLength]) => (
                                        <label key={field} className="block space-y-2">
                                            <span className="text-xs font-black uppercase tracking-wide text-slate-700">{label}</span>
                                            <Input
                                                value={merchantBillingCopy.bankTransfer[field]}
                                                onChange={event => setMerchantBillingCopy(current => ({
                                                    ...current,
                                                    bankTransfer: { ...current.bankTransfer, [field]: event.target.value }
                                                }))}
                                                maxLength={maxLength}
                                                autoComplete="off"
                                                className="h-11 rounded-xl border-slate-200 bg-slate-50"
                                            />
                                        </label>
                                    ))}
                                </div>
                                <label className="block space-y-2">
                                    <span className="text-xs font-black uppercase tracking-wide text-slate-700">Transfer instructions (optional)</span>
                                    <textarea
                                        value={merchantBillingCopy.bankTransfer.instructions}
                                        onChange={event => setMerchantBillingCopy(current => ({
                                            ...current,
                                            bankTransfer: { ...current.bankTransfer, instructions: event.target.value }
                                        }))}
                                        rows={3}
                                        maxLength={500}
                                        className="w-full rounded-2xl border border-slate-200 bg-slate-50 p-4 text-sm leading-6 text-slate-900"
                                    />
                                </label>
                            </Card>

                            <Card className="rounded-[3rem] border border-slate-100 p-8 bg-white shadow-sm space-y-8 text-left">
                                <div>
                                    <h2 className="text-xl font-black text-foreground uppercase">Merchant plan benefits</h2>
                                    <p className="mt-2 text-sm leading-6 text-slate-600">
                                        Set the monthly list price and edit the benefits shown on the merchant subscription page. Price changes apply to new self-service subscriptions; existing offers, invoices, and subscriptions keep their recorded terms.
                                    </p>
                                </div>
                                {merchantBillingPlans.map(plan => (
                                    <div key={plan.id} className="space-y-4 rounded-2xl border border-slate-100 p-5">
                                        <label className="block max-w-xs space-y-2">
                                            <span className="text-xs font-black uppercase tracking-wide text-slate-700">
                                                {plan.name} monthly price (KES)
                                            </span>
                                            <Input
                                                required
                                                type="number"
                                                min={1}
                                                max={10_000_000}
                                                step={1}
                                                value={merchantBillingCopy.planMonthlyPricesKes[plan.id]}
                                                onChange={event => {
                                                    const price = event.target.value === '' ? 0 : Number(event.target.value);
                                                    setMerchantBillingCopy(current => ({
                                                        ...current,
                                                        planMonthlyPricesKes: {
                                                            ...current.planMonthlyPricesKes,
                                                            [plan.id]: price
                                                        }
                                                    }));
                                                }}
                                                className="h-11 rounded-xl border-slate-200 bg-slate-50"
                                            />
                                        </label>
                                        <label className="block space-y-2">
                                            <span className="text-xs font-black uppercase tracking-wide text-slate-700">
                                                {plan.name} benefits · KES {merchantBillingCopy.planMonthlyPricesKes[plan.id].toLocaleString('en-KE')}/month
                                            </span>
                                            <textarea
                                                value={merchantBillingCopy.planBenefits[plan.id].join('\n')}
                                                onChange={event => {
                                                    const benefits = event.target.value.split(/\r?\n/).slice(0, 30);
                                                    setMerchantBillingCopy(current => ({
                                                        ...current,
                                                        planBenefits: {
                                                            ...current.planBenefits,
                                                            [plan.id as MerchantBillingPlanId]: benefits
                                                        }
                                                    }));
                                                }}
                                                rows={Math.min(12, Math.max(5, merchantBillingCopy.planBenefits[plan.id].length))}
                                                maxLength={6500}
                                                className="w-full rounded-2xl border border-slate-200 bg-slate-50 p-4 text-sm leading-6 text-slate-900"
                                            />
                                        </label>
                                    </div>
                                ))}
                            </Card>
                        </div>
                    )}

                    {/* AI NODE TAB */}
                    {activeTab === 'ai' && (
                        <div className="space-y-8 animate-in fade-in slide-in-from-left-4 duration-500 text-left">
                            <Card className="rounded-[3rem] border border-slate-100 p-10 bg-white shadow-sm space-y-10 text-left">
                                <div className="flex justify-between items-center border-b border-slate-100 pb-6">
                                    <div>
                                        <h2 className="text-2xl font-black text-foreground uppercase flex items-center gap-3"><Bot className="h-6 w-6 text-primary" /> AI Gateway Linkage Hub</h2>
                                        <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest mt-1">Configure & Link Generative AI Providers for Bar Copy, Voice & Vision</p>
                                    </div>
                                    <span className="px-3 py-1 rounded-full text-[8px] font-black uppercase bg-emerald-50 text-emerald-600 border border-emerald-200">
                                        GATEWAYS ACTIVE
                                    </span>
                                </div>

                                <div className="space-y-8">
                                    <div className="rounded-3xl border border-primary/15 bg-primary/5 p-6 space-y-5">
                                        <div>
                                            <h3 className="text-xs font-black uppercase tracking-widest text-foreground">AI Concierge behavior</h3>
                                            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                                                Switch back to Classic any time to restore the original recommendation rules and ignore managed settings.
                                            </p>
                                        </div>
                                        <div className="grid gap-5 sm:grid-cols-2">
                                            <div className="space-y-2">
                                                <label className="text-[10px] font-black uppercase text-muted-foreground">Recommendation mode</label>
                                                <select
                                                    value={aiConfig.concierge_mode}
                                                    onChange={e => setAiConfig({
                                                        ...aiConfig,
                                                        concierge_mode: e.target.value === 'managed' ? 'managed' : 'classic'
                                                    })}
                                                    className="h-14 w-full rounded-2xl border border-border bg-white px-4 text-sm font-bold text-foreground"
                                                >
                                                    <option value="classic">Classic — restore original behavior</option>
                                                    <option value="managed">Managed — use the controls below</option>
                                                </select>
                                            </div>
                                            <div className="space-y-2">
                                                <label className="text-[10px] font-black uppercase text-muted-foreground">Maximum recommendations (1–6)</label>
                                                <Input
                                                    type="number"
                                                    min={1}
                                                    max={6}
                                                    value={aiConfig.recommendation_limit}
                                                    disabled={aiConfig.concierge_mode !== 'managed'}
                                                    onChange={e => setAiConfig({ ...aiConfig, recommendation_limit: Number(e.target.value) })}
                                                    className="h-14 rounded-2xl bg-white border-border font-bold text-foreground"
                                                />
                                            </div>
                                            <label className="flex items-start gap-3 rounded-2xl border border-slate-200 bg-white p-4 text-foreground sm:col-span-2">
                                                <input
                                                    type="checkbox"
                                                    checked={aiConfig.random_suggestions_enabled}
                                                    disabled={aiConfig.concierge_mode !== 'managed'}
                                                    onChange={event => setAiConfig({
                                                        ...aiConfig,
                                                        random_suggestions_enabled: event.target.checked
                                                    })}
                                                    className="mt-0.5 accent-primary"
                                                />
                                                <span>
                                                    <span className="block text-xs font-black uppercase">Randomize product suggestions</span>
                                                    <span className="mt-1 block text-xs leading-relaxed text-muted-foreground">When enabled, each generated plan randomly selects from products allowed for that occasion, taste, stock, and budget. Turn on Managed mode to use this option.</span>
                                                </span>
                                            </label>
                                            <div className="space-y-2">
                                                <label className="text-[10px] font-black uppercase text-muted-foreground">House party categories</label>
                                                <Input
                                                    value={aiConfig.party_categories.join(', ')}
                                                    disabled={aiConfig.concierge_mode !== 'managed'}
                                                    onChange={e => setAiConfig({
                                                        ...aiConfig,
                                                        party_categories: e.target.value.split(',').map(category => category.trim().toLowerCase()).filter(Boolean)
                                                    })}
                                                    placeholder="spirits, snacks, mixers"
                                                    className="h-14 rounded-2xl bg-white border-border font-bold text-foreground"
                                                />
                                                <p className="text-[10px] text-muted-foreground">Enter product categories separated by commas.</p>
                                            </div>
                                            <div className="space-y-2">
                                                <label className="text-[10px] font-black uppercase text-muted-foreground">Date night categories</label>
                                                <Input
                                                    value={aiConfig.date_night_categories.join(', ')}
                                                    disabled={aiConfig.concierge_mode !== 'managed'}
                                                    onChange={e => setAiConfig({
                                                        ...aiConfig,
                                                        date_night_categories: e.target.value.split(',').map(category => category.trim().toLowerCase()).filter(Boolean)
                                                    })}
                                                    placeholder="wine, snacks, mixers"
                                                    className="h-14 rounded-2xl bg-white border-border font-bold text-foreground"
                                                />
                                                <p className="text-[10px] text-muted-foreground">Enter product categories separated by commas.</p>
                                            </div>
                                            <p className="text-sm text-muted-foreground sm:col-span-2">Customers choose their own planner budget. There is no maximum budget cap.</p>
                                            <div className="space-y-4 sm:col-span-2">
                                                <div>
                                                    <label className="text-[10px] font-black uppercase text-muted-foreground">Curate products by occasion</label>
                                                    <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                                                        Selected products are the only products suggested for that occasion, subject to customer tastes, stock, and budget. Leave a list empty to use its category defaults.
                                                    </p>
                                                </div>
                                                <div className="grid gap-4 lg:grid-cols-2">
                                                    {BUILD_MY_NIGHT_OCCASIONS.map(occasion => {
                                                        const selectedIds = aiConfig.occasion_products[occasion.id] || [];
                                                        const visibleProducts = homepageProducts.filter(product =>
                                                            product.stock !== null
                                                            && product.stock > 0
                                                            && isStorefrontProductVisible(product)
                                                        );
                                                        const visibleIds = new Set(visibleProducts.map(product => product.id));
                                                        const unavailableIds = selectedIds.filter(id => !visibleIds.has(id));
                                                        return (
                                                            <section key={occasion.id} className="rounded-2xl border border-slate-200 bg-white p-4">
                                                                <h4 className="mb-3 text-xs font-black uppercase text-foreground">{occasion.label}</h4>
                                                                <div className="max-h-52 space-y-2 overflow-y-auto pr-1">
                                                                    {visibleProducts.length === 0 && (
                                                                        <p className="text-xs text-muted-foreground">No in-stock storefront products are available.</p>
                                                                    )}
                                                                    {visibleProducts.map(product => (
                                                                        <label key={product.id} className="flex items-start gap-2 text-xs text-foreground">
                                                                            <input
                                                                                type="checkbox"
                                                                                checked={selectedIds.includes(product.id)}
                                                                                disabled={aiConfig.concierge_mode !== 'managed'}
                                                                                onChange={event => setAiConfig({
                                                                                    ...aiConfig,
                                                                                    occasion_products: {
                                                                                        ...aiConfig.occasion_products,
                                                                                        [occasion.id]: event.target.checked
                                                                                            ? [...selectedIds, product.id]
                                                                                            : selectedIds.filter(id => id !== product.id)
                                                                                    }
                                                                                })}
                                                                                className="mt-0.5 accent-primary"
                                                                            />
                                                                            <span>{product.name} <span className="text-muted-foreground">({product.category || 'uncategorized'})</span></span>
                                                                        </label>
                                                                    ))}
                                                                </div>
                                                                {unavailableIds.length > 0 && (
                                                                    <div className="mt-3 border-t border-slate-100 pt-2">
                                                                        <p className="mb-2 text-[10px] text-amber-700">Unavailable selected product IDs: {unavailableIds.join(', ')}</p>
                                                                        <Button
                                                                            type="button"
                                                                            variant="outline"
                                                                            disabled={aiConfig.concierge_mode !== 'managed'}
                                                                            onClick={() => setAiConfig({
                                                                                ...aiConfig,
                                                                                occasion_products: {
                                                                                    ...aiConfig.occasion_products,
                                                                                    [occasion.id]: selectedIds.filter(id => visibleIds.has(id))
                                                                                }
                                                                            })}
                                                                            className="h-8 rounded-lg px-2 text-[10px]"
                                                                        >
                                                                            Remove unavailable
                                                                        </Button>
                                                                    </div>
                                                                )}
                                                            </section>
                                                        );
                                                    })}
                                                </div>
                                            </div>
                                        </div>
                                    </div>

                                    {/* AI GATEWAY KEYS SECTION */}
                                    <div className="space-y-6">
                                        <h3 className="text-xs font-black uppercase tracking-widest text-slate-400">Generative API Gateways</h3>

                                        {/* Google Gemini */}
                                        <div className="p-6 rounded-3xl bg-slate-50 border border-slate-100 space-y-3">
                                            <div className="flex justify-between items-center">
                                                <label className="text-[10px] font-black uppercase text-foreground">Google Gemini</label>
                                                <Button
                                                    type="button"
                                                    variant="outline"
                                                    onClick={async () => {
                                                        try {
                                                            const res = await fetch('/api/admin/ai/verify', {
                                                                method: 'POST',
                                                                headers: { 'Content-Type': 'application/json' },
                                                                body: JSON.stringify({ provider: 'GEMINI' })
                                                            });
                                                            const data = await res.json();
                                                            alert(data.message || `${data.status}`);
                                                        } catch (err) {
                                                            alert(`Gemini Link Test Error: ${err}`);
                                                        }
                                                    }}
                                                    className="h-8 px-3 rounded-xl border-slate-200 text-slate-600 hover:text-primary text-[8px] font-black uppercase"
                                                >
                                                    <Zap size={12} className="mr-1 text-amber-500 fill-current" /> Test Gemini Gateway
                                                </Button>
                                            </div>
                                            <p className="text-xs text-slate-500">The API key is stored only in your server environment as <code>GOOGLE_GEMINI_API_KEY</code>.</p>
                                        </div>

                                        {/* OpenAI GPT-4o */}
                                        <div className="p-6 rounded-3xl bg-slate-50 border border-slate-100 space-y-3">
                                            <div className="flex justify-between items-center">
                                                <label className="text-[10px] font-black uppercase text-foreground">OpenAI</label>
                                                <Button
                                                    type="button"
                                                    variant="outline"
                                                    onClick={async () => {
                                                        try {
                                                            const res = await fetch('/api/admin/ai/verify', {
                                                                method: 'POST',
                                                                headers: { 'Content-Type': 'application/json' },
                                                                body: JSON.stringify({ provider: 'OPENAI' })
                                                            });
                                                            const data = await res.json();
                                                            alert(data.message || `${data.status}`);
                                                        } catch (err) {
                                                            alert(`OpenAI Link Test Error: ${err}`);
                                                        }
                                                    }}
                                                    className="h-8 px-3 rounded-xl border-slate-200 text-slate-600 hover:text-primary text-[8px] font-black uppercase"
                                                >
                                                    <Zap size={12} className="mr-1 text-emerald-500 fill-current" /> Test OpenAI Gateway
                                                </Button>
                                            </div>
                                            <p className="text-xs text-slate-500">The API key is stored only in your server environment as <code>OPENAI_API_KEY</code>.</p>
                                        </div>

                                        {/* Anthropic Claude */}
                                        <div className="p-6 rounded-3xl bg-slate-50 border border-slate-100 space-y-3">
                                            <div className="flex justify-between items-center">
                                                <label className="text-[10px] font-black uppercase text-foreground">Anthropic Claude</label>
                                                <Button
                                                    type="button"
                                                    variant="outline"
                                                    onClick={async () => {
                                                        try {
                                                            const res = await fetch('/api/admin/ai/verify', {
                                                                method: 'POST',
                                                                headers: { 'Content-Type': 'application/json' },
                                                                body: JSON.stringify({ provider: 'CLAUDE' })
                                                            });
                                                            const data = await res.json();
                                                            alert(data.message || `${data.status}`);
                                                        } catch (err) {
                                                            alert(`Claude Link Test Error: ${err}`);
                                                        }
                                                    }}
                                                    className="h-8 px-3 rounded-xl border-slate-200 text-slate-600 hover:text-primary text-[8px] font-black uppercase"
                                                >
                                                    <Zap size={12} className="mr-1 text-indigo-500 fill-current" /> Test Claude Gateway
                                                </Button>
                                            </div>
                                            <p className="text-xs text-slate-500">The API key is stored only in your server environment as <code>ANTHROPIC_API_KEY</code>.</p>
                                        </div>
                                    </div>

                                    {/* GENERAL AI SETTINGS */}
                                    <div className="grid sm:grid-cols-2 gap-6 pt-4 border-t border-slate-100">
                                        <div className="space-y-2">
                                            <label className="text-[10px] font-black uppercase text-muted-foreground">Primary Model Strategy</label>
                                            <select
                                                value={aiConfig.primary_gateway || 'AUTO'}
                                                onChange={e => setAiConfig({...aiConfig, primary_gateway: e.target.value})}
                                                className="w-full h-14 rounded-2xl border border-slate-200 bg-secondary px-4 text-xs font-black uppercase outline-none focus:ring-2 focus:ring-primary"
                                            >
                                                <option value="AUTO">Smart Auto-Failover (Gemini &rarr; OpenAI &rarr; Local)</option>
                                                <option value="GEMINI">Google Gemini 1.5 Flash (Fastest Copy)</option>
                                                <option value="OPENAI">OpenAI GPT-4o (High Precision)</option>
                                                <option value="CLAUDE">Anthropic Claude 3.5 Sonnet (Nuanced)</option>
                                            </select>
                                        </div>

                                        <div className="space-y-2">
                                            <label className="text-[10px] font-black uppercase text-muted-foreground">AI Identity / Persona</label>
                                            <Input
                                                value={aiConfig.assistant_name}
                                                onChange={e => setAiConfig({...aiConfig, assistant_name: e.target.value})}
                                                className="h-14 rounded-2xl bg-secondary border-border font-bold text-foreground"
                                            />
                                        </div>
                                    </div>
                                </div>

                                <Button
                                    onClick={() => handleSave('ai_config', aiConfig, true)}
                                    className="w-full h-16 rounded-2xl bg-primary text-white font-black uppercase text-xs tracking-widest shadow-xl shadow-primary/20 hover:scale-105 transition-all"
                                >
                                    Authorize AI Gateways & Save Configuration
                                </Button>
                            </Card>
                        </div>
                    )}

                    {/* ONBOARDING TAB */}
                    {activeTab === 'onboarding' && (
                        <div className="space-y-8 animate-in fade-in slide-in-from-left-4 duration-500 text-left">
                            <Card className="rounded-[3rem] border border-slate-100 p-10 bg-white shadow-sm space-y-10 text-left">
                                <h2 className="text-xl font-black text-foreground uppercase flex items-center gap-3"><UserPlus className="h-5 w-5 text-primary" /> Runner Onboarding Rules</h2>
                                <p className="text-[10px] font-medium text-slate-500 italic max-w-lg">Enable or disable steps in the rider onboarding flow. Changes are reflected in real-time on the Runner Terminal.</p>

                                <div className="space-y-6">
                                    <h3 className="text-xs font-black uppercase text-slate-400 tracking-widest border-b border-slate-50 pb-2">Sequential Steps</h3>
                                    <div className="space-y-4">
                                        {onboarding.rider_steps.map((step, idx) => (
                                            <div key={step.id} className="p-6 rounded-3xl bg-slate-50 border border-slate-100 flex items-center justify-between group transition-all hover:border-primary/20">
                                                <div className="flex items-center gap-6">
                                                    <div className="h-10 w-10 rounded-xl bg-white border border-slate-100 flex items-center justify-center font-black text-slate-300 text-[10px]">
                                                        {idx + 1}
                                                    </div>
                                                    <div className="space-y-0.5">
                                                        <p className="text-xs font-black uppercase text-foreground">{step.label}</p>
                                                        <p className="text-[8px] font-bold text-slate-400 uppercase tracking-widest">Step ID: {step.id}</p>
                                                    </div>
                                                </div>
                                                <button
                                                    onClick={() => {
                                                        const newSteps = [...onboarding.rider_steps];
                                                        newSteps[idx].enabled = !newSteps[idx].enabled;
                                                        setOnboarding({ ...onboarding, rider_steps: newSteps });
                                                    }}
                                                    className={cn(
                                                        "w-12 h-6 rounded-full transition-all relative p-1 flex items-center shadow-inner",
                                                        step.enabled ? "bg-emerald-500" : "bg-slate-200"
                                                    )}
                                                >
                                                    <div className={cn(
                                                        "h-4 w-4 rounded-full bg-white shadow-sm transition-all",
                                                        step.enabled ? "translate-x-6" : "translate-x-0"
                                                    )} />
                                                </button>
                                            </div>
                                        ))}
                                    </div>

                                    <h3 className="text-xs font-black uppercase text-slate-400 tracking-widest border-b border-slate-50 pb-2 pt-6">Verification Logic</h3>
                                    <div className="grid sm:grid-cols-2 gap-4">
                                        <div className="p-6 rounded-3xl bg-slate-50 border border-slate-100 space-y-4">
                                            <p className="text-[10px] font-black uppercase text-slate-400">Min Runner Age</p>
                                            <Input
                                                type="number"
                                                value={onboarding.rules?.min_age || 18}
                                                onChange={e => setOnboarding({...onboarding, rules: { ...onboarding.rules, min_age: Number(e.target.value) }})}
                                                className="h-12 rounded-xl bg-white border-slate-200 font-black"
                                            />
                                        </div>
                                        <div className="p-6 rounded-3xl bg-slate-50 border border-slate-100 flex items-center justify-between">
                                            <div>
                                                <p className="text-[10px] font-black uppercase text-slate-400">Strict License Check</p>
                                                <p className="text-[8px] font-medium text-slate-500 italic">Force valid license format.</p>
                                            </div>
                                            <button
                                                onClick={() => setOnboarding({...onboarding, rules: { ...onboarding.rules, require_license: !onboarding.rules?.require_license }})}
                                                className={cn(
                                                    "w-12 h-6 rounded-full transition-all relative p-1 flex items-center shadow-inner",
                                                    onboarding.rules?.require_license ? "bg-emerald-500" : "bg-slate-200"
                                                )}
                                            >
                                                <div className={cn(
                                                    "h-4 w-4 rounded-full bg-white shadow-sm transition-all",
                                                    onboarding.rules?.require_license ? "translate-x-6" : "translate-x-0"
                                                )} />
                                            </button>
                                        </div>
                                    </div>
                                </div>
                            </Card>

                            <div className="p-8 rounded-[3rem] bg-indigo-50 border border-indigo-100 flex items-start gap-4">
                                <Info className="h-6 w-6 text-indigo-500 shrink-0 mt-0.5" />
                                <div className="space-y-1">
                                    <p className="text-xs font-black uppercase text-indigo-700">Onboarding Sequence</p>
                                    <p className="text-[10px] text-indigo-600 font-medium leading-relaxed italic">
                                        &quot;Steps are executed in numerical order. Disabling a step will automatically bypass it in the Runner app. Essential steps like &apos;Phone&apos; should remain active for identity verification.&quot;
                                    </p>
                                </div>
                            </div>
                        </div>
                    )}

                    {/* INTEGRATIONS & PAYMENT GATEWAYS TAB */}
                    {activeTab === 'integrations' && (
                        <div className="space-y-8 animate-in fade-in slide-in-from-left-4 duration-500 text-left">
                            <ConnectionDiagnostics />

                            {/* 1. PAYMENT GATEWAYS HUB (PAYSTACK & M-PESA DARAJA) */}
                            <Card className="p-8 sm:p-10 rounded-[3rem] bg-white border border-slate-100 shadow-sm space-y-8 text-left">
                                <div className="flex justify-between items-center border-b border-slate-100 pb-6">
                                    <div>
                                        <h2 className="text-2xl font-black text-foreground uppercase flex items-center gap-3">
                                            <Zap className="h-6 w-6 text-emerald-500 fill-current" /> Payment Gateways & Callbacks
                                        </h2>
                                        <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest mt-1">Configure Paystack (Card/M-Pesa) & M-Pesa Express Daraja Credentials</p>
                                    </div>
                                    <span className="px-3 py-1 rounded-full text-[8px] font-black uppercase bg-amber-50 text-amber-700 border border-amber-200">
                                        CREDENTIALS REQUIRED
                                    </span>
                                </div>
                                <p className="text-xs text-slate-500 leading-relaxed">Paystack keys entered here are only used for a connection test. Daraja credentials are verified and stored encrypted on the server; they are never published to the browser or written to public settings.</p>

                                <div className="grid lg:grid-cols-2 gap-8">
                                    {/* Paystack Node */}
                                    <div className="p-6 rounded-3xl bg-slate-50 border border-slate-100 space-y-4 text-left">
                                        <div className="flex justify-between items-center">
                                            <h3 className="text-sm font-black uppercase text-foreground">Paystack Gateway</h3>
                                            <Button
                                                type="button"
                                                variant="outline"
                                                onClick={async () => {
                                                    try {
                                                        const res = await fetch('/api/admin/integrations/verify', {
                                                            method: 'POST',
                                                            headers: { 'Content-Type': 'application/json' },
                                                            body: JSON.stringify({ nodeId: 'PAYSTACK', secretKey: gatewaysConfig.paystack_secret_key })
                                                        });
                                                        const data = await res.json();
                                                        alert(data.message || data.error || (data.success ? 'Paystack verified.' : 'Paystack connection was not verified.'));
                                                    } catch (err) { alert(`Paystack Error: ${err}`); }
                                                }}
                                                className="h-8 px-3 rounded-xl border-slate-200 text-slate-600 text-[8px] font-black uppercase hover:bg-emerald-50 hover:text-emerald-600"
                                            >
                                                Test Paystack Link
                                            </Button>
                                        </div>

                                        <div className="space-y-3">
                                            <div className="space-y-1">
                                                <label className="text-[9px] font-black uppercase text-slate-400">Paystack Secret Key</label>
                                                <Input
                                                    type="password"
                                                    placeholder="sk_live_..."
                                                    value={gatewaysConfig.paystack_secret_key}
                                                    onChange={e => setGatewaysConfig({...gatewaysConfig, paystack_secret_key: e.target.value})}
                                                    className="h-12 rounded-xl bg-white border-slate-200 font-mono text-xs"
                                                />
                                            </div>
                                            <div className="space-y-1">
                                                <label className="text-[9px] font-black uppercase text-slate-400">Paystack Public Key</label>
                                                <Input
                                                    placeholder="pk_live_..."
                                                    value={gatewaysConfig.paystack_public_key}
                                                    onChange={e => setGatewaysConfig({...gatewaysConfig, paystack_public_key: e.target.value})}
                                                    className="h-12 rounded-xl bg-white border-slate-200 font-mono text-xs"
                                                />
                                            </div>
                                            <div className="p-3 bg-white rounded-xl border border-slate-100 text-[8px] font-bold text-slate-400 uppercase tracking-wider">
                                                Webhook: <span className="text-emerald-600 font-mono">https://www.onlinebar.co.ke/api/paystack/webhook</span>
                                            </div>
                                        </div>
                                    </div>

                                    {/* Safaricom Daraja checkout setup */}
                                    <div className="space-y-5 rounded-3xl border border-emerald-200 bg-emerald-50/60 p-6 text-left lg:col-span-2">
                                        <div className="flex flex-wrap items-start justify-between gap-3">
                                            <div>
                                                <h3 className="text-sm font-black uppercase text-foreground">Direct Safaricom M-Pesa Express</h3>
                                                <p className="mt-1 text-xs leading-5 text-slate-600">Adds a third checkout gateway for customer payments. Orders are marked paid only after Safaricom confirms the callback. This is not merchant payout / B2C disbursement.</p>
                                            </div>
                                            <span className={cn(
                                                "rounded-full px-3 py-1 text-[9px] font-black uppercase",
                                                darajaConfiguration.configured ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-800"
                                            )}>
                                                {darajaConfiguration.configured
                                                    ? `Configured · ${darajaConfiguration.environment} · ${darajaConfiguration.shortcode}`
                                                    : 'Not configured'}
                                            </span>
                                        </div>
                                        <div role="alert" className="rounded-xl border border-rose-200 bg-white p-3 text-xs leading-5 text-rose-800">
                                            The Daraja credentials in your screenshot were exposed. Revoke/rotate them in Safaricom Daraja first. Do not enter the exposed values here; use only the replacement credentials.
                                        </div>
                                        <div className="grid gap-3 sm:grid-cols-2">
                                            <label className="space-y-1 text-[9px] font-black uppercase text-slate-500">
                                                Safaricom environment
                                                <select
                                                    value={darajaCredentials.environment}
                                                    onChange={event => setDarajaCredentials({ ...darajaCredentials, environment: event.target.value as 'sandbox' | 'production' })}
                                                    className="h-12 w-full rounded-xl border border-slate-200 bg-white px-3 font-mono text-xs text-slate-800"
                                                >
                                                    <option value="sandbox">Sandbox</option>
                                                    <option value="production">Production</option>
                                                </select>
                                            </label>
                                            <label className="space-y-1 text-[9px] font-black uppercase text-slate-500">
                                                Shortcode type
                                                <select
                                                    value={darajaCredentials.shortcodeType}
                                                    onChange={event => setDarajaCredentials({ ...darajaCredentials, shortcodeType: event.target.value as 'paybill' | 'till' })}
                                                    className="h-12 w-full rounded-xl border border-slate-200 bg-white px-3 font-mono text-xs text-slate-800"
                                                >
                                                    <option value="paybill">Paybill</option>
                                                    <option value="till">Buy Goods / Till</option>
                                                </select>
                                            </label>
                                            <label className="space-y-1 text-[9px] font-black uppercase text-slate-500">
                                                Business shortcode
                                                <Input
                                                    inputMode="numeric"
                                                    autoComplete="off"
                                                    placeholder="Your Daraja shortcode"
                                                    value={darajaCredentials.shortcode}
                                                    onChange={event => setDarajaCredentials({ ...darajaCredentials, shortcode: event.target.value })}
                                                    className="h-12 rounded-xl bg-white font-mono text-xs"
                                                />
                                            </label>
                                            {([
                                                ['Consumer key', 'consumerKey'],
                                                ['Consumer secret', 'consumerSecret'],
                                                ['Lipa na M-Pesa passkey', 'passkey']
                                            ] as const).map(([label, key]) => (
                                                <label key={key} className="space-y-1 text-[9px] font-black uppercase text-slate-500">
                                                    {label}
                                                    <Input
                                                        type="password"
                                                        autoComplete="new-password"
                                                        placeholder={`Enter rotated ${label.toLowerCase()}`}
                                                        value={darajaCredentials[key]}
                                                        onChange={event => setDarajaCredentials({ ...darajaCredentials, [key]: event.target.value })}
                                                        className="h-12 rounded-xl bg-white font-mono text-xs"
                                                    />
                                                </label>
                                            ))}
                                        </div>
                                        {darajaMessage && (
                                            <p role={darajaMessage.type === 'error' ? 'alert' : 'status'} className={cn(
                                                "rounded-xl p-3 text-xs font-semibold",
                                                darajaMessage.type === 'success' ? "bg-emerald-100 text-emerald-900" : "bg-rose-100 text-rose-800"
                                            )}>{darajaMessage.text}</p>
                                        )}
                                        <div className="flex flex-wrap items-center gap-3">
                                            <Button
                                                type="button"
                                                disabled={darajaBusy}
                                                onClick={() => void verifyAndSaveDarajaCredentials()}
                                                className="rounded-xl bg-emerald-700 px-5 text-xs font-black uppercase text-white hover:bg-emerald-800"
                                            >
                                                {darajaBusy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <ShieldAlert className="mr-2 h-4 w-4" />}
                                                Verify & save encrypted
                                            </Button>
                                            <p className="text-[10px] leading-4 text-slate-500">
                                                Before saving, apply <code>supabase/DARAJA_CHECKOUT_MIGRATION.sql</code> and configure <code>PAYMENT_CREDENTIAL_ENCRYPTION_KEY</code> on the server.
                                            </p>
                                        </div>
                                    </div>

                                    <div className="space-y-4 rounded-3xl border border-slate-100 bg-white p-6 text-left lg:col-span-2">
                                        <div>
                                            <h3 className="text-sm font-black uppercase text-foreground">Storefront M-Pesa checkout provider</h3>
                                            <p className="mt-1 text-xs text-slate-500">Choose which provider handles new online drink orders. Save your selection to switch the live checkout; existing orders keep their original provider.</p>
                                        </div>
                                        <p className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs leading-5 text-amber-900">
                                            PayHero requires server-only <code>PAYHERO_AUTH_TOKEN</code> and <code>PAYHERO_CHANNEL_ID</code>, plus the drink-payment database migration. Configure these before activating PayHero; credentials are not entered here.
                                        </p>
                                        <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4">
                                            <p className="text-[10px] font-black uppercase tracking-wider text-emerald-800">Currently active at checkout</p>
                                            <p className="mt-1 text-lg font-black text-emerald-950">{ONLINE_PAYMENT_PROVIDER_LABELS[savedOnlinePaymentProvider]}</p>
                                            {onlinePaymentProvider !== savedOnlinePaymentProvider && (
                                                <p role="status" className="mt-1 text-xs font-semibold text-amber-800">
                                                    Unsaved change: {ONLINE_PAYMENT_PROVIDER_LABELS[onlinePaymentProvider]} will become active after you save.
                                                </p>
                                            )}
                                        </div>
                                        <div className="flex flex-wrap gap-2">
                                            {([
                                                ['paystack', 'Paystack'],
                                                ['payhero', 'PayHero'],
                                                ['daraja', 'Direct Daraja']
                                            ] as const).map(([provider, label]) => (
                                                <button
                                                    key={provider}
                                                    type="button"
                                                    disabled={provider === 'daraja' && !darajaConfiguration.configured}
                                                    aria-pressed={onlinePaymentProvider === provider}
                                                    onClick={() => setOnlinePaymentProvider(provider)}
                                                    className={cn(
                                                        "rounded-xl border px-4 py-3 text-xs font-black uppercase transition-colors disabled:cursor-not-allowed disabled:opacity-40",
                                                        onlinePaymentProvider === provider
                                                            ? "border-emerald-700 bg-emerald-700 text-white"
                                                            : "border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100"
                                                    )}
                                                >{label}</button>
                                            ))}
                                            <Button
                                                type="button"
                                                disabled={savingKey === 'payment_config'
                                                    || onlinePaymentProvider === savedOnlinePaymentProvider
                                                    || (onlinePaymentProvider === 'daraja' && !darajaConfiguration.configured)}
                                                onClick={async () => {
                                                    setSavingKey('payment_config');
                                                    try {
                                                        await saveSettings([{ key: 'payment_config', value: { online_provider: onlinePaymentProvider } }]);
                                                        setSavedOnlinePaymentProvider(onlinePaymentProvider);
                                                        setMessage({ type: 'success', text: `${ONLINE_PAYMENT_PROVIDER_LABELS[onlinePaymentProvider]} is now active for new online checkout orders.` });
                                                    } catch (error) {
                                                        setMessage({ type: 'error', text: error instanceof Error ? error.message : 'Payment provider could not be saved.' });
                                                    } finally {
                                                        setSavingKey(null);
                                                    }
                                                }}
                                                className="rounded-xl px-5 text-xs font-black uppercase"
                                            >{savingKey === 'payment_config'
                                                ? 'Switching checkout…'
                                                : onlinePaymentProvider === savedOnlinePaymentProvider
                                                    ? `${ONLINE_PAYMENT_PROVIDER_LABELS[savedOnlinePaymentProvider]} is active`
                                                    : `Activate ${ONLINE_PAYMENT_PROVIDER_LABELS[onlinePaymentProvider]}`}</Button>
                                        </div>
                                    </div>
                                </div>
                            </Card>

                            <Card className="space-y-6 rounded-[2rem] border border-violet-100 bg-white p-6 shadow-sm sm:p-8">
                                <div>
                                    <h2 className="text-xl font-black uppercase text-foreground">Ticket checkout payments</h2>
                                    <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-600">
                                        Switch the provider for new event-ticket orders independently of drink delivery. Existing payment attempts continue with their original provider.
                                    </p>
                                </div>
                                <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4">
                                    <p className="text-[10px] font-black uppercase tracking-wider text-emerald-800">Currently active for tickets</p>
                                    <p className="mt-1 text-lg font-black text-emerald-950">
                                        {savedTicketingPaymentProvider === 'payhero' ? 'PayHero' : 'Paystack'}
                                    </p>
                                    {ticketingPaymentProvider !== savedTicketingPaymentProvider && (
                                        <p role="status" className="mt-1 text-xs font-semibold text-amber-800">
                                            Unsaved change: {ticketingPaymentProvider === 'payhero' ? 'PayHero' : 'Paystack'} will be used after you save.
                                        </p>
                                    )}
                                </div>
                                <fieldset className="flex flex-wrap gap-2">
                                    <legend className="sr-only">Ticket checkout payment provider</legend>
                                    {([
                                        ['paystack', 'Paystack'],
                                        ['payhero', 'PayHero']
                                    ] as const).map(([provider, label]) => (
                                        <button
                                            key={provider}
                                            type="button"
                                            disabled={savingKey !== null}
                                            aria-pressed={ticketingPaymentProvider === provider}
                                            onClick={() => setTicketingPaymentProvider(provider)}
                                            className={cn(
                                                "rounded-xl border px-4 py-3 text-xs font-black uppercase transition-colors disabled:cursor-not-allowed disabled:opacity-50",
                                                ticketingPaymentProvider === provider
                                                    ? "border-violet-700 bg-violet-700 text-white"
                                                    : "border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100"
                                            )}
                                        >{label}</button>
                                    ))}
                                </fieldset>
                                <p className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs leading-5 text-amber-900">
                                    PayHero requires server-side <code>PAYHERO_AUTH_TOKEN</code> and <code>PAYHERO_CHANNEL_ID</code>, plus the ticketing PayHero database migration. Do not enter credentials here.
                                </p>
                                <Button
                                    type="button"
                                    disabled={savingKey !== null || ticketingPaymentProvider === savedTicketingPaymentProvider}
                                    onClick={async () => {
                                        setSavingKey('ticketing_payment_config');
                                        try {
                                            await saveSettings([{
                                                key: 'ticketing_payment_config',
                                                value: { provider: ticketingPaymentProvider },
                                                is_published: false
                                            }]);
                                            setSavedTicketingPaymentProvider(ticketingPaymentProvider);
                                            setMessage({
                                                type: 'success',
                                                text: `${ticketingPaymentProvider === 'payhero' ? 'PayHero' : 'Paystack'} is now active for new ticket orders.`
                                            });
                                        } catch (error) {
                                            setMessage({
                                                type: 'error',
                                                text: error instanceof Error ? error.message : 'Ticket payment provider could not be saved.'
                                            });
                                        } finally {
                                            setSavingKey(null);
                                        }
                                    }}
                                    className="h-11 rounded-xl bg-violet-700 px-5 font-black text-white hover:bg-violet-800"
                                >
                                    {savingKey === 'ticketing_payment_config'
                                        ? 'Switching ticket checkout…'
                                        : `Save ${ticketingPaymentProvider === 'payhero' ? 'PayHero' : 'Paystack'} for tickets`}
                                </Button>
                            </Card>

                            {/* 2. GOOGLE MAPS PLATFORM NODE */}
                            <Card className="p-8 sm:p-10 rounded-[3rem] bg-white border border-slate-100 shadow-sm space-y-6 text-left">
                                <div className="flex justify-between items-center border-b border-slate-100 pb-4">
                                    <div className="flex items-center gap-3">
                                        <div className="h-10 w-10 rounded-xl bg-rose-50 text-rose-500 border border-rose-100" aria-hidden="true" />
                                        <div>
                                            <h3 className="text-lg font-black uppercase text-foreground">Google Maps Platform API</h3>
                                            <p className="text-[8px] font-black text-slate-400 uppercase tracking-widest">Powering Live Dispatch Map, Geocoding & Address Autocomplete</p>
                                        </div>
                                    </div>
                                    <Button
                                        type="button"
                                        variant="outline"
                                        onClick={async () => {
                                            try {
                                                const res = await fetch('/api/admin/integrations/verify', {
                                                    method: 'POST',
                                                    headers: { 'Content-Type': 'application/json' },
                                                    body: JSON.stringify({ nodeId: 'GOOGLE_MAPS', apiKey: gatewaysConfig.google_maps_api_key })
                                                });
                                                const data = await res.json();
                                                alert(data.message || data.error || (data.success ? 'Google Maps verified.' : 'Google Maps connection was not verified.'));
                                            } catch (err) { alert(`Maps Error: ${err}`); }
                                        }}
                                        className="h-9 px-4 rounded-xl border-slate-200 text-slate-600 text-[9px] font-black uppercase hover:bg-rose-50 hover:text-rose-600"
                                    >
                                        Test Google Maps Key
                                    </Button>
                                </div>

                                <div className="space-y-2">
                                    <label className="text-[9px] font-black uppercase text-slate-400">Google Maps API Key (Geocoding & JS API)</label>
                                    <Input
                                        type="password"
                                        placeholder="AIzaSy..."
                                        value={gatewaysConfig.google_maps_api_key}
                                        onChange={e => setGatewaysConfig({...gatewaysConfig, google_maps_api_key: e.target.value})}
                                        className="h-14 rounded-2xl bg-slate-50 border-slate-200 font-mono text-xs text-foreground"
                                    />
                                </div>
                            </Card>

                            {/* 3. WHATSAPP & META PROTOCOL CONTROL DRAWERS */}
                            <Card className="p-6 sm:p-8 rounded-[2rem] bg-white border border-slate-100 shadow-sm space-y-5 text-left">
                                <div className="border-b border-slate-100 pb-4">
                                    <div className="flex items-center gap-3">
                                        <MessageSquare className="h-6 w-6 text-emerald-600" />
                                        <div>
                                            <h3 className="text-lg font-black uppercase text-foreground leading-snug">WhatsApp Business Webhook</h3>
                                            <p className="text-[9px] font-bold text-slate-400 uppercase tracking-widest mt-1">Inbound verification endpoint</p>
                                        </div>
                                    </div>
                                </div>

                                <div className="grid sm:grid-cols-2 gap-4 text-xs font-mono">
                                    <div className="p-3 bg-slate-50 rounded-xl border border-slate-100">
                                        <p className="text-[8px] font-black text-slate-400 uppercase font-sans">Supported behavior</p>
                                        <p className="font-bold text-foreground mt-1 leading-relaxed">Webhook verification only</p>
                                    </div>
                                    <div className="p-3 bg-slate-50 rounded-xl border border-slate-100">
                                        <p className="text-[8px] font-black text-slate-400 uppercase font-sans">Webhook endpoint path</p>
                                        <p className="font-bold text-emerald-600 mt-1 break-all">/api/webhooks/whatsapp</p>
                                    </div>
                                </div>
                                <p className="text-xs text-slate-500 leading-relaxed">Outgoing WhatsApp messages, provider credentials, and delivery testing are not implemented here. No test message has been sent.</p>
                            </Card>

                            {/* 3. SOCIAL & MESSAGING NODES GRID */}
                            <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
                                                {[
                                                    { id: 'WHATSAPP', label: 'WhatsApp Business', icon: MessageSquare, type: 'Webhook', note: 'Inbound webhook verification is available. Outbound messaging and credential management are not wired in this admin yet.' },
                                                    { id: 'META', label: 'Meta (IG & FB)', icon: Share2, type: 'OAuth', note: 'Meta OAuth, token storage, and publishing are not configured yet.' },
                                                    { id: 'TIKTOK', label: 'TikTok Creator', icon: Music, type: 'OAuth', note: 'TikTok OAuth, token storage, and publishing are not configured yet.' },
                                                    { id: 'GOOGLE', label: 'YouTube / Google Ads', icon: Mail, type: 'OAuth', note: 'Google OAuth, token storage, and publishing are not configured yet.' },
                                                ].map((node) => (
                                                        <Card key={node.id} className="p-5 sm:p-6 rounded-[2rem] border space-y-5 group shadow-lg transition-all text-left relative overflow-hidden bg-gradient-to-br from-slate-900 via-slate-900 to-slate-800 border-slate-700 text-slate-100 hover:border-amber-500/50 hover:shadow-amber-950/20">
                                                            <div className="space-y-4 relative z-10 min-w-0">
                                                                <div className="flex items-start gap-3 min-w-0">
                                                                    <div className="h-11 w-11 rounded-2xl flex items-center justify-center bg-slate-800 border border-slate-700 text-amber-400 shadow-inner transition-transform group-hover:scale-110 shrink-0">
                                                                        <node.icon size={21} />
                                                                    </div>
                                                                    <div className="min-w-0 flex-1 pt-0.5">
                                                                        <h3 className="text-sm sm:text-base font-black uppercase tracking-normal leading-snug break-words text-white">{node.label}</h3>
                                                                        <p className="mt-1 text-[9px] font-bold text-slate-400 uppercase tracking-[0.16em]">{node.type} integration</p>
                                                                    </div>
                                                                </div>
                                                                <div className="flex flex-wrap items-center justify-between gap-2">
                                                                    <p className="min-w-0 flex-1 text-xs text-slate-300 leading-relaxed">{node.note}</p>
                                                                    <span className="px-2.5 py-1 rounded-full text-[8px] font-black uppercase border tracking-wider flex items-center gap-1.5 shrink-0 bg-amber-500/10 text-amber-300 border-amber-400/30">
                                                                        <span className="h-1.5 w-1.5 rounded-full bg-amber-400 shrink-0" />
                                                                        Setup required
                                                                    </span>
                                                                </div>
                                                            </div>

                                                            <div className="pt-4 border-t border-slate-700/80 relative z-10">
                                                                <Button
                                                                    type="button"
                                                                    variant="outline"
                                                                    aria-expanded={expandedIntegration === node.id}
                                                                    onClick={() => setExpandedIntegration(current => current === node.id ? null : node.id)}
                                                                    className="w-full h-11 rounded-xl border-slate-600 bg-slate-800/70 text-slate-100 font-black uppercase text-[9px] tracking-widest hover:bg-slate-700 hover:text-white"
                                                                >
                                                                    {expandedIntegration === node.id ? 'Hide setup details' : 'View setup details'}
                                                                </Button>
                                                                {expandedIntegration === node.id && (
                                                                    <div className="mt-3 rounded-xl border border-slate-700 bg-slate-950/60 p-4 text-xs text-slate-300 leading-relaxed animate-in fade-in duration-200">
                                                                        <p className="font-bold text-white">This connection is not active.</p>
                                                                        <p className="mt-1">{node.note} No authorization or successful connection is being reported by this screen.</p>
                                                                    </div>
                                                                )}
                                                            </div>
                                                        </Card>
                                                ))}
                            </div>

                            <div className="p-8 rounded-[3rem] bg-amber-50 border border-amber-100 flex items-start gap-4 text-left">
                                <ShieldAlert className="h-6 w-6 text-amber-600 shrink-0 mt-0.5" />
                                <div className="space-y-1">
                                    <p className="text-xs font-black uppercase text-amber-700">Credential Hygiene</p>
                                    <p className="text-[10px] text-amber-700 font-medium leading-relaxed">
                                        Do not paste provider secrets into this screen. Server-side credential storage and social OAuth flows must be configured before these connections can be activated.
                                    </p>
                                </div>
                            </div>
                        </div>
                    )}

                    {/* FEATURES TAB */}
                    {activeTab === 'features' && (
                        <div className="space-y-8 animate-in fade-in slide-in-from-left-4 duration-500 text-left">
                            <Card className="rounded-[3rem] border border-slate-100 p-10 bg-white shadow-sm space-y-10 text-left">
                                <h2 className="text-xl font-black text-foreground uppercase flex items-center gap-3"><Zap className="h-5 w-5 text-primary" /> Autonomous Operations</h2>
                                <div className="grid sm:grid-cols-2 gap-8">
                                    {[
                                        { id: 'ai_concierge_enabled', label: 'Mixology AI Concierge', desc: 'Conversational agent for drink recommendations.' },
                                        { id: 'dynamic_pricing_enabled', label: 'Pour Margin Engine', desc: 'Auto-adjust prices based on cellar velocity.' },
                                        { id: 'gamification_enabled', label: 'VIP Club & Rewards', desc: 'Streaks, missions, and patron rewards.' },
                                        { id: 'fraud_shield_enabled', label: 'Bar Fraud Shield', desc: 'Anomaly detection and rapid IP blocking.' },
                                    ].map(feat => (
                                        <div key={feat.id} className="p-6 rounded-3xl bg-slate-50 border border-slate-100 flex items-center justify-between group transition-all hover:border-primary/20 text-left">
                                            <div className="space-y-1 text-left">
                                                <p className="text-xs font-black uppercase text-foreground">{feat.label}</p>
                                                <p className="text-[10px] text-slate-400 font-medium italic">{feat.desc}</p>
                                            </div>
                                            <button
                                                onClick={() => {
                                                    const key = feat.id as keyof typeof features;
                                                    setFeatures({...features, [key]: !features[key]});
                                                }}
                                                className={cn(
                                                    "w-12 h-6 rounded-full transition-all relative p-1 flex items-center shadow-inner",
                                                    features[feat.id as keyof typeof features] ? "bg-emerald-500" : "bg-slate-200"
                                                )}
                                            >
                                                <div className={cn(
                                                    "h-4 w-4 rounded-full bg-white shadow-sm transition-all",
                                                    features[feat.id as keyof typeof features] ? "translate-x-6" : "translate-x-0"
                                                )} />
                                            </button>
                                        </div>
                                    ))}
                                </div>
                            </Card>
                            <Card className="rounded-[3rem] border border-slate-100 p-10 bg-white shadow-sm space-y-6 text-left">
                                <div>
                                    <h2 className="text-xl font-black text-foreground uppercase flex items-center gap-3">
                                        <Activity className="h-5 w-5 text-primary" /> Analytics collection
                                    </h2>
                                    <p className="mt-2 text-sm text-slate-500">
                                        Choose which analytics systems collect visitor activity. Visitor analytics consent is required for either option.
                                    </p>
                                </div>
                                <div className="space-y-2">
                                    <label htmlFor="analytics-provider" className="text-[10px] font-black uppercase text-muted-foreground">
                                        Analytics source
                                    </label>
                                    <select
                                        id="analytics-provider"
                                        value={features.analytics_provider}
                                        onChange={event => setFeatures({
                                            ...features,
                                            analytics_provider: event.target.value as typeof features.analytics_provider
                                        })}
                                        className="h-14 w-full rounded-2xl border border-border bg-secondary px-4 font-bold text-foreground"
                                    >
                                        <option value="app">Built-in app analytics</option>
                                        <option value="vercel">Vercel Analytics</option>
                                        <option value="both">Both systems</option>
                                    </select>
                                    <p className="text-xs leading-relaxed text-slate-500">
                                        Built-in analytics appear in the app’s Analytics dashboard. Vercel Analytics data is viewed in your Vercel project dashboard.
                                        {' '}
                                        <a
                                            href="https://vercel.com/dashboard"
                                            target="_blank"
                                            rel="noreferrer"
                                            className="font-bold text-primary underline underline-offset-2"
                                        >
                                            Open Vercel dashboard
                                        </a>
                                        . Make sure Web Analytics is enabled for this Vercel project.
                                    </p>
                                </div>
                            </Card>
                        </div>
                    )}
                </div>

                {/* SIDEBAR: LIVE PREVIEW & STATUS */}
                <div className="lg:col-span-4 space-y-10 text-left">

                    {/* STORE PULSE WIDGET */}
                    <Card className="p-8 rounded-[3rem] bg-white border border-slate-100 shadow-sm space-y-8 relative overflow-hidden group text-left">
                        <div className="relative z-10 space-y-8 text-left">
                            <div className="flex items-center justify-between text-left">
                                <h3 className="text-[10px] font-black uppercase text-muted-foreground tracking-[0.4em]">Bar Pulse</h3>
                                <div className="flex items-center gap-2 px-3 py-1 bg-primary/10 text-primary rounded-full text-[9px] font-black uppercase border border-primary/20">
                                    <div className="h-1.5 w-1.5 rounded-full bg-primary animate-pulse" /> Live
                                </div>
                            </div>

                            <div className="space-y-6 text-left">
                                <div className="flex justify-between items-center border-b border-border pb-4 text-left">
                                    <span className="text-[9px] font-black uppercase text-muted-foreground">Version</span>
                                    <span className="text-xs font-black text-foreground">v1.0.0-Bar</span>
                                </div>
                                <div className="flex justify-between items-center border-b border-border pb-4 text-left">
                                    <span className="text-[9px] font-black uppercase text-muted-foreground">Cellar Storage</span>
                                    <span className="text-xs font-black text-foreground">68% Capacity</span>
                                </div>
                            </div>
                        </div>
                    </Card>

                    {/* LIVE PREVIEW COMPONENT */}
                    <div className="space-y-4 text-left">
                        <h3 className="text-[10px] font-black uppercase text-muted-foreground tracking-[0.4em] ml-4 flex items-center gap-2 text-left">
                            <Eye className="h-3 w-3" /> Real-time Menu Simulation
                        </h3>
                        <div className="bg-white rounded-[3rem] border border-slate-100 shadow-2xl overflow-hidden group text-left">
                            {/* Mini Header */}
                            <div className="bg-card p-6 border-b border-border flex justify-between items-center text-left">
                                <div className="flex items-center gap-2 text-left">
                                    <div className="h-6 w-6 rounded-lg bg-primary/10 flex items-center justify-center text-primary shadow-sm overflow-hidden">
                                        {logoPreview ? (
                                            <Image src={logoPreview} width={40} height={40} alt="Logo Preview" className="h-full w-full object-contain" />
                                        ) : (
                                            <Wine className="h-3.5 w-3.5" />
                                        )}
                                    </div>
                                    <span className="text-[9px] font-black uppercase text-foreground tracking-tight">{store.name}</span>
                                </div>
                            </div>
                            {/* Mini Hero */}
                            <div className="p-10 text-center space-y-6 relative overflow-hidden bg-secondary min-h-[350px] flex flex-col justify-center text-left">
                                {heroPreview && (
                                    <Image src={heroPreview} fill alt="Hero Preview" className="absolute inset-0 w-full h-full object-cover opacity-20" />
                                )}
                                <div className="relative z-10 space-y-4 text-left">
                                    <p className="text-[8px] font-black uppercase tracking-widest text-primary">{homepage.hero_badge_text}</p>
                                    <h4 className="text-2xl font-black uppercase tracking-tighter text-foreground leading-[0.9] break-words text-left">
                                        {homepage.hero_title_line1}.<br/>
                                        <span style={{ color: theme.primary }} className="italic">{homepage.hero_title_line2}</span>
                                    </h4>
                                    <p className="text-[10px] text-muted-foreground font-medium leading-relaxed italic line-clamp-2 px-4 text-left">{homepage.hero_subtitle}</p>
                                    <div className="pt-4 text-left">
                                        <button style={{ backgroundColor: theme.primary }} className="px-6 py-2.5 rounded-full text-white font-black uppercase text-[8px] tracking-widest shadow-xl shadow-primary/20">{homepage.primary_cta_label}</button>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            </div>

            <div className="mt-10 w-full max-w-4xl mx-auto px-4 text-left">
                <div className="bg-background/95 backdrop-blur-xl p-4 rounded-[2rem] shadow-2xl flex items-center gap-3 border border-border text-left">
                    <Button
                        disabled={savingKey !== null}
                        onClick={handlePublishAll}
                        className="flex-1 h-16 rounded-2xl bg-primary text-primary-foreground font-black uppercase tracking-[0.2em] text-xs hover:bg-primary/90 transition-all active:scale-95 shadow-xl shadow-primary/20 group"
                    >
                        {savingKey === 'all' ? <Loader2 className="h-5 w-5 animate-spin mr-3" /> : <Rocket className="h-5 w-5 mr-3 group-hover:translate-y-[-2px] group-hover:translate-x-[2px] transition-transform" />}
                        Sync All Bar Data
                    </Button>
                </div>
            </div>
        </div>
    );
}
