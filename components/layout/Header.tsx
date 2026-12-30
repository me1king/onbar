"use client";

import { useCart } from "@/context/CartContext";
import { useWishlist } from "@/context/WishlistContext";
import { getLocalSession } from "@/lib/localAuth";
import { supabase } from "../../lib/supabaseClient";
import Image from 'next/image';
import { Menu, Search, ShoppingCart, Heart, X, Zap, Package, User as UserIcon, Bell, CheckCircle, ChevronRight, History, ArrowRight, MapPin, MessageSquare } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, useRef } from "react";
import type { RealtimeChannel } from '@supabase/supabase-js';
import { formatPrice, cn, normalizeImage } from "@/lib/utils";
import { normalizeCatalogNavigation, useSettings, type StoreSettings } from "@/lib/useSettings";
import { isChristmasModeActive, isChristmasMomentEnabled } from "@/lib/christmasMode";
import { ChristmasScrollProgress } from '@/components/christmas/ChristmasAnimations';

interface SearchResult {
  id: number;
  name: string;
  price: number;
  image_url: string;
}

interface RecentView {
  id: number;
  name: string;
  image: string;
  category?: string;
  viewedAt?: string;
}

function getRecentViewLabel(viewedAt?: string) {
  if (!viewedAt) return 'View time not recorded';
  const timestamp = new Date(viewedAt).getTime();
  if (!Number.isFinite(timestamp)) return 'View time not recorded';
  const elapsedMinutes = Math.max(0, Math.floor((Date.now() - timestamp) / 60_000));
  if (elapsedMinutes < 1) return 'Viewed just now';
  if (elapsedMinutes < 60) return `Viewed ${elapsedMinutes}m ago`;
  const elapsedHours = Math.floor(elapsedMinutes / 60);
  if (elapsedHours < 24) return `Viewed ${elapsedHours}h ago`;
  const elapsedDays = Math.floor(elapsedHours / 24);
  if (elapsedDays < 7) return `Viewed ${elapsedDays}d ago`;
  return `Viewed ${new Date(timestamp).toLocaleDateString()}`;
}

interface NotificationNode {
    id: string;
    title: string;
    message: string;
    is_read: boolean;
    created_at: string;
    type?: string;
    style?: string | null;
    icon?: string | null;
    action_url?: string | null;
}

function UserMenu({ isMobileMenu = false }: { isMobileMenu?: boolean }) {
  const [displayEmail, setDisplayEmail] = useState<string | null>(null);
  const [points, setPoints] = useState<number | null>(null);
  const [mounted, setMounted] = useState(false);

  const fetchProfile = async (userId: string) => {
      if (!supabase) return;
      const { data } = await supabase.from('profiles').select('loyalty_points').eq('id', userId).limit(1).maybeSingle();
      if (data) setPoints(data.loyalty_points);
  };

  useEffect(() => {
    setMounted(true);
    let isMounted = true;
    let activeUserId: string | null = null;
    const refreshProfile = () => {
      if (activeUserId) void fetchProfile(activeUserId);
    };

    if (!supabase) {
      setDisplayEmail(getLocalSession()?.email ?? null);
      return;
    }

    supabase.auth.getSession().then(({ data: { session } }) => {
      if (isMounted && session) {
        activeUserId = session.user.id;
        setDisplayEmail(session.user.email ?? null);
        refreshProfile();
      }
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (isMounted) {
        activeUserId = session?.user?.id ?? null;
        setDisplayEmail(session?.user?.email ?? null);
        if (session) {
            refreshProfile();
        } else {
            setPoints(null);
        }
      }
    });

    const refreshInterval = window.setInterval(refreshProfile, 15000);
    window.addEventListener('focus', refreshProfile);

    return () => {
      isMounted = false;
      window.clearInterval(refreshInterval);
      window.removeEventListener('focus', refreshProfile);
      subscription.unsubscribe();
    };
  }, []);

  if (!mounted) return <div className="h-10 w-24 bg-slate-50 animate-pulse rounded-full" />;

  if (displayEmail) {
    return (
      <div className="flex items-center gap-3">
        <div className="flex items-center gap-2 group bg-slate-50 hover:bg-white p-1 pr-3 rounded-full border border-slate-100 transition-all hover:shadow-lg">
            <Link href="/profile" className="flex items-center gap-2 min-w-0">
                <div className="h-8 w-8 rounded-full bg-primary/10 flex items-center justify-center text-primary group-hover:bg-primary group-hover:text-white transition-all shadow-sm shrink-0">
                    <UserIcon className="h-4 w-4" />
                </div>
                <div className="flex flex-col items-start leading-none min-w-0">
                    <span className={cn(
                        "text-[9px] font-black uppercase tracking-widest text-slate-400 group-hover:text-foreground transition-colors truncate w-full",
                        isMobileMenu ? "inline-block" : "hidden lg:inline-block"
                    )}>
                    {displayEmail?.split('@')?.[0] || 'Member'}
                    </span>
                </div>
            </Link>
            {points !== null && (
                <Link href="/rewards" className="text-[8px] font-black text-primary uppercase tracking-tighter flex items-center gap-0.5 mt-0.5 hover:underline border-l border-slate-100 pl-2">
                    <Zap className="h-2 w-2 fill-current" /> {(points || 0).toLocaleString()} PTS
                </Link>
            )}
        </div>
      </div>
    );
  }

  return (
    <div className={cn("flex items-center", isMobileMenu ? "flex-col w-full gap-2" : "gap-3 max-[430px]:gap-2 sm:gap-4")}>
      <Link
        href="/auth?mode=signin"
        className={cn(
            "whitespace-nowrap rounded-xl text-[9px] font-black uppercase tracking-wide text-foreground transition-colors hover:bg-slate-50 hover:text-primary sm:rounded-none sm:text-[10px] sm:tracking-widest",
            isMobileMenu ? "w-full py-4 text-center" : "px-2.5 py-2 max-[430px]:px-2 sm:px-0 sm:py-0"
        )}
      >
        Sign In
      </Link>
      <Link
        href="/auth?mode=signup"
        className={cn(
            "whitespace-nowrap rounded-xl bg-primary text-center text-white shadow-lg shadow-primary/10 transition hover:bg-primary/90 active:scale-95",
            isMobileMenu
                ? "w-full py-4 text-xs font-black"
                : "px-3 py-2 text-[9px] font-black uppercase tracking-wide max-[430px]:px-2.5 sm:px-5 sm:py-2.5 sm:text-[10px] sm:tracking-widest"
        )}
      >
        <span className="sm:hidden">Join</span>
        <span className="hidden sm:inline">Join Now</span>
      </Link>
    </div>
  );
}

export default function Header({ initialSettings }: { initialSettings?: StoreSettings }) {
  const { cart } = useCart();
  const { wishlist } = useWishlist();
  const { settings: hookSettings } = useSettings();
  const settings = initialSettings || hookSettings;

  const cartCount =
    cart?.reduce((total, item) => total + item.quantity, 0) || 0;
  const wishlistCount = wishlist?.length || 0;

  const [isMobileOpen, setIsMobileOpen] = useState(false);
  const [isScrolled, setIsScrolled] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<SearchResult[]>([]);
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [isNotificationsOpen, setIsNotificationsOpen] = useState(false);
  const [notifications, setNotifications] = useState<NotificationNode[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [messageToast, setMessageToast] = useState<NotificationNode | null>(null);
  const [recentlyViewed, setRecentlyViewed] = useState<RecentView[]>([]);
  const [isSearchFocused, setIsSearchFocused] = useState(false);

  const pathname = usePathname();
  const router = useRouter();
  const searchRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleOverlay = (e: Event) => {
        const detail = (e as CustomEvent<{ active?: string }>).detail;
        if (detail?.active && !['SEARCH', 'NOTIFICATIONS'].includes(detail.active)) {
            setIsSearchFocused(false);
            setIsSearchOpen(false);
            setIsNotificationsOpen(false);
        }
    };
    window.addEventListener('ob-overlay-state', handleOverlay);
    return () => window.removeEventListener('ob-overlay-state', handleOverlay);
  }, []);

  useEffect(() => {
    if (isSearchFocused || isSearchOpen) {
        window.dispatchEvent(new CustomEvent('ob-overlay-state', { detail: { active: 'SEARCH' } }));
    }
  }, [isSearchFocused, isSearchOpen]);

  useEffect(() => {
    if (isNotificationsOpen) {
        window.dispatchEvent(new CustomEvent('ob-overlay-state', { detail: { active: 'NOTIFICATIONS' } }));
    }
  }, [isNotificationsOpen]);

  useEffect(() => {
    try {
        if (typeof window === 'undefined') return;
        const saved = localStorage.getItem('ob_recent_views');
        if (saved) {
            const parsed = JSON.parse(saved) as RecentView[];
            if (Array.isArray(parsed)) {
                setRecentlyViewed(parsed.slice(0, 3));
            }
        }
    } catch (e) {
        console.warn("Recent views parse error:", e);
        if (typeof window !== 'undefined') localStorage.removeItem('ob_recent_views');
    }
  }, [isSearchFocused]);

  useEffect(() => {
    const handleScroll = () => {
      setIsScrolled(window.scrollY > 10);
    };
    window.addEventListener("scroll", handleScroll);
    return () => window.removeEventListener("scroll", handleScroll);
  }, []);

  useEffect(() => {
    setIsMobileOpen(false);
    setSearchQuery("");
    setSearchResults([]);
    setIsSearchFocused(false);
  }, [pathname]);

  // Handle Outside Click for Search Results
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (searchRef.current && !searchRef.current.contains(event.target as Node)) {
        setSearchResults([]);
        setIsSearchFocused(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  // Live Search Logic (Hybrid DB + JSON)
  useEffect(() => {
    const delayDebounceFn = setTimeout(async () => {
      const query = searchQuery.trim().toLowerCase();
      if (query.length >= 2) {
        let results: SearchResult[] = [];

        // 1. Search Supabase
        if (supabase) {
            const { data } = await supabase
              .from('products')
              .select('id, name, price, image_url')
              .ilike('name', `%${searchQuery}%`)
              .limit(5);
            if (data && data.length > 0) results = data as SearchResult[];
        }

        // 2. No Fallback
        setSearchResults(results);
      } else {
        setSearchResults([]);
      }
    }, 300);

    return () => clearTimeout(delayDebounceFn);
  }, [searchQuery]);

  useEffect(() => {
    let isMounted = true;
    let channel: RealtimeChannel | null = null;

    async function initNotifications() {
        if (!supabase) return;
        const { data: { session } } = await supabase.auth.getSession();
        if (!session || !isMounted) return;

        // 1. Initial Fetch
        const [notifsRes, countRes] = await Promise.all([
            supabase.from('user_notifications').select('*').eq('user_id', session.user.id).order('created_at', { ascending: false }).limit(10),
            supabase.from('user_notifications').select('*', { count: 'exact', head: true }).eq('user_id', session.user.id).eq('is_read', false)
        ]);

        if (isMounted) {
            setNotifications((notifsRes.data as NotificationNode[]) || []);
            if (countRes.count !== null) setUnreadCount(countRes.count);
        }

        // 2. Real-time Subscription
        channel = supabase.channel(`header-notifs-${session.user.id}`)
            .on('postgres_changes', {
                event: 'INSERT',
                schema: 'public',
                table: 'user_notifications',
                filter: `user_id=eq.${session.user.id}`
            }, (payload) => {
                if (!isMounted) return;
                const newNode = payload.new as NotificationNode;
                setNotifications(prev => [newNode, ...prev.slice(0, 9)]);
                if (newNode.title === 'New message about an order' || newNode.title === 'New message from a merchant') {
                    setMessageToast(newNode);
                }
            })
            .on('postgres_changes', {
                event: 'UPDATE',
                schema: 'public',
                table: 'user_notifications',
                filter: `user_id=eq.${session.user.id}`
            }, (payload) => {
                if (!isMounted) return;
                const updated = payload.new as NotificationNode;
                setNotifications(current => current.map(n => n.id === updated.id ? updated : n));
            })
            .subscribe();
    }

    initNotifications();

    return () => {
        isMounted = false;
        if (channel && supabase) {
            supabase.removeChannel(channel);
        }
    };
  }, [pathname]);

  useEffect(() => {
      if (!messageToast) return;
      const timeout = window.setTimeout(() => {
          setMessageToast(current => current?.id === messageToast.id ? null : current);
      }, 8000);
      return () => window.clearTimeout(timeout);
  }, [messageToast]);

  // 🛡️ [STABILITY_NODE] Derive unread count from notifications state safely
  useEffect(() => {
      if (Array.isArray(notifications)) {
          const count = notifications.filter(n => !n.is_read).length;
          setUnreadCount(count);
      }
  }, [notifications]);

  const handleMarkAllRead = async () => {
      if (!supabase) return;
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) return;

      // Optimistic Update
      setNotifications(prev => prev.map(n => ({ ...n, is_read: true })));
      setUnreadCount(0);

      try {
          await supabase
            .from('user_notifications')
            .update({ is_read: true })
            .eq('user_id', session.user.id)
            .eq('is_read', false);
      } catch (err: unknown) {
          console.error("Mark read failed", err);
      }
  };

  const handleGlobalSearch = (term?: string) => {
      const finalTerm = term || searchQuery;
      if (!finalTerm.trim()) return;

      // Dispatch custom event to filter the ProductList component
      const event = new CustomEvent('ob-search', { detail: { query: finalTerm } });
      window.dispatchEvent(event);

      // Scroll to products
      const catalog = document.getElementById('catalog-start');
      if (catalog) {
          catalog.scrollIntoView({ behavior: 'smooth' });
      } else if (pathname !== '/') {
          router.push(`/?search=${encodeURIComponent(finalTerm)}`);
      }

      setIsSearchFocused(false);
      setIsSearchOpen(false);
  };

  const openLocationPreferences = () => {
    setIsMobileOpen(false);
    window.dispatchEvent(new Event('onbar:open-location-preferences'));
  };

  const christmasModeActive = isChristmasModeActive(settings.christmas_mode);
  const navItems = [
    ...(christmasModeActive ? [{ href: "/gifting", label: "Christmas Gifts" }] : []),
    { href: "/shop", label: "Build My Bar" },
    { href: "/beverages", label: "Drinks" },
    { href: "/bites", label: "Food" },
    { href: "/shop/snacks", label: "Munchies" },
    { href: "/souvenirs", label: "Souvenirs" },
    { href: "/shop/category/sale", label: "Deals" },
    { href: "/build-the-night", label: "Build the Night" },
    { href: "/blog", label: "Mixology" },
    { href: "/track", label: "Track" }
  ];
  const catalogNavItems = normalizeCatalogNavigation(settings.catalog?.navigation)
    .filter(item => item.enabled && !(christmasModeActive && (
      item.id.toLowerCase() === 'gifts' || item.label.trim().toLowerCase() === 'gifts'
    )));

  return (
    <header
      className={`sticky top-0 z-50 transition-all duration-300 ${
        christmasModeActive
          ? "christmas-after-dark-header bg-[#fbf5e8]/95 border-b border-amber-900/15 shadow-sm"
          : isScrolled
          ? "bg-white/95 backdrop-blur-xl border-b border-slate-100 shadow-xl shadow-slate-200/50"
          : "bg-white/80 backdrop-blur-md border-b border-slate-100 shadow-sm"
      }`}
    >
      {messageToast && (
        <div role="status" aria-live="polite" className="fixed right-4 top-24 z-[2100] flex w-[min(24rem,calc(100vw-2rem))] items-start gap-3 rounded-2xl border border-amber-200 bg-white p-4 text-left shadow-2xl">
          <div className="rounded-xl bg-amber-100 p-2 text-amber-900"><MessageSquare size={18} /></div>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-black text-slate-950">{messageToast.title}</p>
            <p className="mt-1 text-xs leading-5 text-slate-600">{messageToast.message}</p>
            {messageToast.action_url?.startsWith('/') && !messageToast.action_url.startsWith('//') && (
              <Link
                href={messageToast.action_url}
                onClick={() => setMessageToast(null)}
                className="mt-2 inline-block text-xs font-black text-amber-900 underline underline-offset-2"
              >
                Open conversation
              </Link>
            )}
          </div>
          <button type="button" onClick={() => setMessageToast(null)} aria-label="Dismiss message notification" className="rounded-full p-1 text-slate-500 hover:bg-slate-100">
            <X size={16} />
          </button>
        </div>
      )}
      <div className="container mx-auto px-4 max-[430px]:px-2 max-[360px]:px-2 sm:px-6 py-4 max-[360px]:py-3">
        <div className="flex items-center justify-between gap-2 max-[430px]:gap-1 max-[360px]:gap-1 lg:gap-4">
          <div className="flex items-center space-x-2 max-[430px]:space-x-1 max-[360px]:space-x-1 lg:space-x-4 shrink-0">
            <Link
              className="text-xl max-[430px]:text-base max-[360px]:text-base sm:text-2xl tracking-tighter font-black text-foreground hover:text-primary transition-colors flex items-center gap-2 max-[430px]:gap-1 max-[360px]:gap-1 uppercase whitespace-nowrap"
              href="/"
              aria-label="Online Bar home"
            >
              <span>Online<span className="text-primary">Bar</span></span>
            </Link>
            <span className="hidden text-[8px] font-bold uppercase tracking-wider text-slate-400 sm:inline">Nairobi delivery</span>

          </div>

          {/* Search Bar */}
          <div className="hidden lg:flex flex-1 max-w-xs xl:max-w-sm relative" ref={searchRef}>
            <div className="relative w-full">
              <input
                type="search"
                data-behavior-id="header.search_input"
                placeholder="Search wine, spirits, snacks..."
                value={searchQuery}
                onFocus={() => setIsSearchFocused(true)}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleGlobalSearch()}
                className="w-full pl-12 pr-4 py-3.5 text-[11px] font-bold uppercase tracking-widest border border-slate-100 rounded-2xl focus:outline-none focus:ring-4 focus:ring-primary/5 focus:border-primary transition-all bg-slate-50/50 shadow-inner"
              />
              <Search className="absolute left-4 top-1/2 transform -translate-y-1/2 h-4 w-4 text-slate-400" />
            </div>

            {/* Discovery Hub (Focus but no query) - Mega Menu Style */}
            {isSearchFocused && searchQuery.length === 0 && (
                <div className="absolute top-full left-1/2 -translate-x-1/2 mt-3 w-[800px] max-w-[95vw] bg-white rounded-[3rem] shadow-2xl border border-slate-100 overflow-hidden animate-in fade-in slide-in-from-top-4 duration-500 p-10 z-[70] ring-1 ring-primary/5">
                    <div className="grid grid-cols-12 gap-12">
                        <div className="col-span-7 space-y-8">
                            <div>
                                <p className="text-[10px] font-black uppercase tracking-[0.4em] text-primary mb-6 flex items-center gap-2">
                                    <Zap className="h-3 w-3 fill-current" /> Popular Selections
                                </p>
                                <div className="grid grid-cols-2 gap-4">
                                    {['Red Wine', 'Whiskey', 'Vodka', 'Gin', 'Beer', 'Chilled Snacks'].map(tag => (
                                        <button
                                            key={tag}
                                            data-behavior-id={`header.search_chip.${tag.toLowerCase().replace(' ', '_')}`}
                                            onClick={() => handleGlobalSearch(tag)}
                                            className="px-6 h-16 rounded-2xl bg-slate-50 text-[10px] font-black uppercase tracking-widest text-slate-600 hover:bg-primary hover:text-white transition-all shadow-sm border border-slate-100 flex items-center justify-between group/chip"
                                        >
                                            {tag}
                                            <ChevronRight className="h-4 w-4 opacity-0 group-hover/chip:opacity-100 group-hover/chip:translate-x-1 transition-all" />
                                        </button>
                                    ))}
                                </div>
                            </div>
                        </div>

                        <div className="col-span-5 space-y-8 border-l border-slate-100 pl-10">
                            <div>
                                <p className="text-[10px] font-black uppercase tracking-[0.4em] text-slate-400 mb-6 flex items-center gap-2">
                                    <History className="h-3 w-3" /> Recent Activity
                                </p>
                                <div className="space-y-4">
                                    {recentlyViewed.length > 0 ? recentlyViewed.slice(0, 3).map(item => (
                                        <Link key={item.id} href={`/shop/${item.id}`} className="flex items-center gap-4 p-3 hover:bg-slate-50 rounded-2xl transition-all group">
                                            <div className="h-12 w-12 rounded-xl bg-slate-50 border border-slate-100 p-1 flex items-center justify-center shrink-0 shadow-inner group-hover:scale-105 transition-transform">
                                                <Image src={item.image} alt="" width={40} height={40} className="max-h-full w-auto object-contain" />
                                            </div>
                                            <div className="min-w-0">
                                                <p className="text-[10px] font-black uppercase text-foreground truncate group-hover:text-primary transition-colors">{item.name}</p>
                                                <p className="text-[8px] font-bold text-slate-400 uppercase mt-0.5 tracking-tighter">
                                                    {item.category || 'Category not recorded'} · {getRecentViewLabel(item.viewedAt)}
                                                </p>
                                            </div>
                                        </Link>
                                    )) : (
                                        <div className="p-10 text-center space-y-3 opacity-20">
                                            <Search className="h-8 w-8 mx-auto" />
                                            <p className="text-[8px] font-black uppercase tracking-widest">No history found</p>
                                        </div>
                                    )}
                                </div>
                            </div>
                        </div>
                    </div>

                    <div className="mt-10 pt-6 border-t border-slate-50 text-center">
                        <p className="text-[8px] font-black uppercase text-slate-300 tracking-[0.5em]">Bar Hub Real-time Sync Active</p>
                    </div>
                </div>
            )}

            {/* Search Results Dropdown (Wider & Frosted) */}
            {searchResults.length > 0 && (
                <div className="absolute top-full left-1/2 -translate-x-1/2 mt-3 w-[700px] max-w-[95vw] bg-white rounded-[3rem] shadow-2xl border border-slate-100 overflow-hidden animate-in fade-in slide-in-from-top-2 duration-300 p-6 z-[70]">
                    <div className="p-4 border-b border-slate-50 flex items-center justify-between mb-4">
                        <p className="text-[10px] font-black uppercase tracking-[0.3em] text-slate-400">Payload matches</p>
                        <span className="text-[9px] font-black uppercase bg-primary/10 text-primary px-3 py-1 rounded-full border border-primary/20">{searchResults.length} Units Found</span>
                    </div>
                    <div className="grid grid-cols-1 gap-3">
                        {searchResults.map((product) => (
                            <Link key={product.id} href={`/shop/${product.id}`} className="flex items-center gap-6 p-4 hover:bg-slate-50 transition-all rounded-[2rem] group border border-transparent hover:border-slate-100 hover:shadow-xl" onClick={() => setSearchResults([])}>
                                <div className="h-16 w-16 rounded-2xl bg-white flex items-center justify-center overflow-hidden shrink-0 border border-slate-100 shadow-inner group-hover:scale-105 transition-transform">
                                    <Image src={normalizeImage(product.image_url)} alt="" width={60} height={60} className="max-h-full w-auto object-contain" />
                                </div>
                                <div className="flex-1 min-w-0 text-left">
                                    <p className="text-sm font-black uppercase text-foreground truncate tracking-tight">{product.name}</p>
                                    <p className="text-xs font-bold text-primary mt-1">{formatPrice(product.price)}</p>
                                </div>
                                <ChevronRight className="h-5 w-5 text-slate-200 group-hover:text-primary group-hover:translate-x-1 transition-all" />
                            </Link>
                        ))}
                    </div>
                    <button
                        onClick={() => handleGlobalSearch()}
                        className="w-full mt-4 py-6 text-[10px] font-black uppercase tracking-[0.3em] text-primary hover:bg-primary/5 transition-all rounded-b-[2rem] border-t border-slate-50 flex items-center justify-center gap-2 group/btn"
                    >
                        Initialize Full Search Protocol <ArrowRight className="h-3 w-3 group-hover/btn:translate-x-1 transition-transform" />
                    </button>
                </div>
            )}
          </div>

          <div className="flex items-center gap-1.5 max-[430px]:gap-1 sm:gap-3">
            <button
              type="button"
              onClick={openLocationPreferences}
              className="hidden items-center gap-1.5 rounded-full px-3 py-2 text-[10px] font-bold text-slate-600 transition-colors hover:bg-slate-50 hover:text-primary lg:inline-flex"
              aria-label="Choose delivery area"
            >
              <MapPin className="h-4 w-4" />
              Delivery area
            </button>
            <button
              onClick={() => setIsMobileOpen(!isMobileOpen)}
              className="lg:hidden p-1.5 max-[430px]:p-1 max-[360px]:p-1 sm:p-2 rounded-full hover:bg-slate-50 transition-all active:scale-95"
              aria-label="Toggle Menu"
            >
              {isMobileOpen ? <X className="h-5 w-5 text-slate-600" /> : <Menu className="h-5 w-5 text-slate-600" />}
            </button>

            <Link
              href="/wishlist"
              className="relative hidden sm:block p-2 rounded-full hover:bg-slate-50 transition-all duration-200 group active:scale-95"
              aria-label="Wishlist"
            >
              <Heart className={`h-6 w-6 text-slate-600 transition-colors ${wishlistCount > 0 ? 'fill-rose-500 text-rose-500' : 'group-hover:text-rose-500'}`} />
              {wishlistCount > 0 && (
                <span className="absolute -top-1 -right-1 bg-rose-500 text-white text-[9px] font-black rounded-full w-5 h-5 flex items-center justify-center shadow-lg shadow-rose-500/30">
                  {wishlistCount}
                </span>
              )}
            </Link>

            <div className="relative p-0 sm:p-2 rounded-full hover:bg-slate-50 transition-all duration-200 group cursor-pointer active:scale-95" onClick={() => setIsNotificationsOpen(!isNotificationsOpen)}>
                <Bell className="hidden sm:block h-6 w-6 text-slate-600 group-hover:text-primary" />
                {unreadCount > 0 && <span className="hidden sm:flex absolute top-2 right-2 h-4 w-4 bg-primary text-white text-[8px] font-black rounded-full items-center justify-center border-2 border-white animate-bounce">{unreadCount}</span>}

                {isNotificationsOpen && (
                    <div className="fixed left-4 right-4 top-20 w-auto max-w-none sm:absolute sm:left-auto sm:right-0 sm:top-full sm:mt-3 sm:w-[min(20rem,calc(100vw-2rem))] sm:max-w-[calc(100vw-2rem)] bg-white rounded-3xl shadow-2xl border border-slate-100 overflow-hidden animate-in fade-in slide-in-from-top-2 duration-300 z-[70] p-4 text-left">
                        <div className="flex items-center justify-between mb-4 pb-3 border-b border-slate-100">
                            <h3 className="text-xs font-black uppercase tracking-widest text-foreground">Notifications Hub</h3>
                            {unreadCount > 0 ? (
                                <button
                                    className="text-[10px] font-black text-primary uppercase hover:underline transition-all active:scale-95"
                                    onClick={(e) => { e.stopPropagation(); handleMarkAllRead(); }}
                                >
                                    Mark all read
                                </button>
                            ) : (
                                <Link href="/profile" className="text-[9px] font-black text-slate-300 uppercase hover:text-primary transition-colors">View All</Link>
                            )}
                        </div>
                        <div className="space-y-3 max-h-[400px] overflow-y-auto no-scrollbar pr-1">
                            {notifications.length > 0 ? (
                                notifications.map((n) => (
                                    <div key={n.id} className={cn(
                                        "p-4 rounded-2xl border transition-all flex gap-4 group/item",
                                        n.is_read ? "bg-white border-transparent opacity-60 grayscale" : "bg-slate-50 border-slate-100 hover:border-primary/20"
                                    )}>
                                        <div className="h-10 w-10 rounded-xl bg-white flex items-center justify-center text-primary shadow-sm shrink-0 border border-slate-100 group-hover/item:scale-110 transition-transform">
                                            {n.type === 'reward' || n.style === 'reward' || n.icon === 'Zap'
                                                ? <Zap className="h-5 w-5 fill-current" />
                                                : <Package className="h-5 w-5" />}
                                        </div>
                                        <div className="min-w-0 flex-1">
                                            <p className="text-[11px] font-black text-foreground uppercase leading-tight truncate">{n.title}</p>
                                            <p className="text-[10px] text-slate-500 mt-1.5 leading-relaxed font-medium line-clamp-2">{n.message}</p>
                                            {n.action_url?.startsWith('/') && !n.action_url.startsWith('//') && (
                                                <Link
                                                    href={n.action_url}
                                                    onClick={() => setIsNotificationsOpen(false)}
                                                    className="mt-2 inline-block text-[9px] font-black uppercase tracking-wide text-primary hover:underline"
                                                >
                                                    View offer
                                                </Link>
                                            )}
                                            <p className="text-[7px] font-black text-slate-300 uppercase mt-2 tracking-widest">{new Date(n.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</p>
                                        </div>
                                    </div>
                                ))
                            ) : (
                                <div className="py-12 text-center space-y-2 opacity-30">
                                    <CheckCircle className="h-10 w-10 mx-auto" />
                                    <p className="text-[10px] font-black uppercase tracking-widest">Cellar node silent.</p>
                                </div>
                            )}
                        </div>
                        <div className="mt-6 pt-4 border-t border-slate-100 text-center">
                            <p className="text-[8px] font-black text-slate-300 uppercase tracking-widest">Real-time alerts active</p>
                        </div>
                    </div>
                )}
            </div>

            <Link
              href="/checkout"
              data-cart-motion-target="cart"
              className="relative p-1.5 max-[430px]:p-1 sm:p-2 rounded-full hover:bg-slate-50 transition-all duration-200 group active:scale-95"
              aria-label="Go to checkout"
              title="Go to checkout"
            >
              <ShoppingCart className="h-6 w-6 max-[430px]:h-5 max-[430px]:w-5 max-[360px]:h-5 max-[360px]:w-5 text-slate-600 group-hover:text-primary transition-colors" />
              {cartCount > 0 && (
                <span className="absolute -top-1 -right-1 bg-primary text-white text-[9px] font-black rounded-full w-5 h-5 flex items-center justify-center shadow-lg shadow-rose-500/30">
                  {cartCount}
                </span>
              )}
            </Link>

            <button
              onClick={() => setIsSearchOpen(!isSearchOpen)}
              className="lg:hidden h-8 w-8 sm:h-10 sm:w-10 rounded-full border border-slate-100 bg-white flex items-center justify-center hover:bg-slate-50 transition-all active:scale-95"
              aria-label="Search"
              aria-expanded={isSearchOpen}
            >
              <Search className="h-4 w-4 sm:h-5 sm:w-5 text-slate-600" />
            </button>

            <div className="flex items-center border-l border-slate-100 pl-1 max-[430px]:pl-1 max-[360px]:pl-0.5 sm:pl-4">
              <UserMenu />
            </div>
          </div>
        </div>

        <nav
          className="mt-3 hidden items-center gap-1 overflow-x-auto border-t border-slate-100 pt-2 no-scrollbar lg:flex"
          role="navigation"
          aria-label="Shop and bar menus"
        >
          {navItems.map(({ href, label }) => {
            const active = pathname === href || (href === "/shop" && pathname?.startsWith("/shop"));
            return (
              <Link key={`desktop-${label}`} href={href}
                data-cart-motion-target={href === "/shop" ? "catalog" : undefined}
                prefetch
                aria-current={active ? "page" : undefined}
                className={`shrink-0 border-b-2 px-2.5 py-2 text-[11px] font-semibold transition-colors xl:px-3 ${
                  active ? "border-primary text-primary" : "border-transparent text-slate-800 hover:text-primary"
                }`}
              >
                {label}
              </Link>
            );
          })}
          {catalogNavItems.map(({ id, href, label }) => (
            <Link
              key={`desktop-category-${id}`}
              href={href}
              prefetch
              aria-current={pathname === href ? "page" : undefined}
              className={`shrink-0 border-b-2 px-2.5 py-2 text-[11px] font-semibold transition-colors xl:px-3 ${
                pathname === href
                  ? "border-rose-600 text-rose-600"
                  : "border-transparent text-slate-800 hover:text-rose-600"
              }`}
            >
              {label}
            </Link>
          ))}
        </nav>
        <nav
          className="-mx-2 mt-2 flex items-center gap-1 overflow-x-auto border-t border-slate-100 px-2 pt-1 no-scrollbar sm:-mx-6 sm:px-6 lg:hidden"
          role="navigation"
          aria-label="Shop categories"
        >
          {catalogNavItems.map(({ id, href, label }) => {
            const active = pathname === href || (id === "gifts" && pathname === "/gifting");
            return (
              <Link
                key={`mobile-${id}`}
                href={href}
                prefetch
                aria-current={active ? "page" : undefined}
                className={`shrink-0 border-b-2 px-3 py-2.5 text-[11px] font-semibold transition-colors ${
                  active
                    ? "border-rose-600 text-rose-600"
                    : "border-transparent text-slate-800 hover:text-rose-600"
                }`}
              >
                {label}
              </Link>
            );
          })}
        </nav>

        {/* Mobile Search Overlay */}
        {isSearchOpen && (
          <div className="lg:hidden mt-3 animate-in slide-in-from-top-4 duration-300 relative">
            <div className="flex gap-2">
                <div className="relative flex-1">
                <input
                    type="search"
                    placeholder="Search bottles..."
                    autoFocus
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && handleGlobalSearch()}
                    className="w-full pl-10 pr-4 py-3 sm:py-4 text-[11px] font-bold uppercase tracking-widest border-none bg-slate-50 rounded-2xl focus:ring-2 focus:ring-primary shadow-inner"
                />
                <Search className="absolute left-3 sm:left-4 top-1/2 transform -translate-y-1/2 h-4 w-4 text-slate-400" />
                </div>
                <button onClick={() => setIsSearchOpen(false)} aria-label="Close search" className="h-12 w-12 sm:h-14 sm:w-14 rounded-2xl bg-slate-50 flex items-center justify-center text-slate-400 active:scale-95 transition-all">
                    <X className="h-5 w-5" />
                </button>
            </div>

            {/* Mobile Search Results */}
            {searchResults.length > 0 && (
                <div className="absolute top-full left-0 right-0 mt-2 max-h-[65vh] overflow-y-auto bg-white rounded-3xl shadow-2xl border border-slate-100 z-[60] p-2">
                    {searchResults.map((product) => (
                        <Link
                            key={product.id}
                            href={`/shop/${product.id}`}
                            onClick={() => setIsSearchOpen(false)}
                            className="flex items-center gap-4 p-3 hover:bg-slate-50 transition-colors rounded-2xl"
                        >
                            <div className="h-10 w-10 rounded-xl bg-slate-50 flex items-center justify-center overflow-hidden shrink-0 border border-slate-100">
                                <Image src={normalizeImage(product.image_url)} alt="" width={40} height={40} className="max-h-full w-auto object-contain" />
                            </div>
                            <div className="flex-1 min-w-0">
                                <p className="text-[10px] font-black uppercase text-foreground truncate">{product.name}</p>
                                <p className="text-[9px] font-bold text-primary">{formatPrice(product.price)}</p>
                            </div>
                        </Link>
                    ))}
                </div>
            )}

            {searchQuery.length === 0 && (
                <div className="mt-3 max-h-[65vh] overflow-y-auto rounded-3xl border border-slate-100 bg-white p-4 shadow-xl">
                    <div>
                        <p className="mb-3 flex items-center gap-2 text-[9px] font-black uppercase tracking-[0.25em] text-primary">
                            <Zap className="h-3 w-3 fill-current" /> Popular Selections
                        </p>
                        <div className="grid grid-cols-2 gap-2">
                            {['Red Wine', 'Whiskey', 'Vodka', 'Gin', 'Beer', 'Chilled Snacks'].map(tag => (
                                <button
                                    key={tag}
                                    onClick={() => handleGlobalSearch(tag)}
                                    className="min-h-11 rounded-xl border border-slate-100 bg-slate-50 px-3 py-2 text-left text-[9px] font-black uppercase tracking-wide text-slate-600 transition-colors hover:bg-primary hover:text-white"
                                >
                                    {tag}
                                </button>
                            ))}
                        </div>
                    </div>

                    {recentlyViewed.length > 0 && (
                        <div className="mt-5 border-t border-slate-100 pt-4">
                            <p className="mb-2 flex items-center gap-2 text-[9px] font-black uppercase tracking-[0.25em] text-slate-400">
                                <History className="h-3 w-3" /> Recent Activity
                            </p>
                            <div className="space-y-1">
                                {recentlyViewed.slice(0, 3).map(item => (
                                    <Link key={item.id} href={`/shop/${item.id}`} onClick={() => setIsSearchOpen(false)} className="flex min-w-0 items-center gap-3 rounded-xl p-2 transition-colors hover:bg-slate-50">
                                        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-slate-100 bg-slate-50 p-1">
                                            <Image src={item.image} alt="" width={32} height={32} className="max-h-full w-auto object-contain" />
                                        </div>
                                        <span className="min-w-0 truncate text-[9px] font-black uppercase text-foreground">
                                            <span className="block truncate">{item.name}</span>
                                            <span className="mt-0.5 block truncate text-[8px] font-bold tracking-wide text-slate-400">
                                                {item.category || 'Category not recorded'} · {getRecentViewLabel(item.viewedAt)}
                                            </span>
                                        </span>
                                    </Link>
                                ))}
                            </div>
                        </div>
                    )}
                </div>
            )}
          </div>
        )}

        {isMobileOpen && (
          <nav className="lg:hidden mt-4 bg-slate-50 rounded-3xl p-4 sm:p-6 animate-in zoom-in-95 duration-200 shadow-xl border border-slate-100 pb-safe" role="navigation">
            <div className="mb-3 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={openLocationPreferences}
                className="flex items-center justify-center gap-2 rounded-xl bg-white px-3 py-3 text-[10px] font-black uppercase tracking-wide text-slate-600"
              >
                <MapPin className="h-4 w-4" /> Delivery area
              </button>
              <button
                onClick={() => {
                  setIsSearchOpen(true);
                  setIsMobileOpen(false);
                }}
                className="flex items-center justify-center gap-2 rounded-xl bg-white px-3 py-3 text-[10px] font-black uppercase tracking-wide text-slate-600"
              >
                <Search className="h-4 w-4" /> Search
              </button>
              <Link href="/wishlist" onClick={() => setIsMobileOpen(false)} className="flex items-center justify-center gap-2 rounded-xl bg-white px-3 py-3 text-[10px] font-black uppercase tracking-wide text-slate-600">
                <Heart className="h-4 w-4" /> Wishlist
              </Link>
              <button
                onClick={() => {
                  setIsNotificationsOpen(true);
                  setIsMobileOpen(false);
                }}
                className="flex items-center justify-center gap-2 rounded-xl bg-white px-3 py-3 text-[10px] font-black uppercase tracking-wide text-slate-600"
              >
                <Bell className="h-4 w-4" /> Notifications
              </button>
            </div>
            <div className="flex flex-col space-y-1.5">
              {navItems.map(({ href, label }) => (
                <Link
                  key={href}
                  href={href}
                  onClick={() => setIsMobileOpen(false)}
                  className={`text-[11px] font-black uppercase tracking-widest py-3.5 px-5 rounded-2xl transition-all active:scale-[0.98] ${
                    pathname === href ? "bg-white shadow-sm text-primary" : "text-slate-500 hover:bg-white/50"
                  }`}
                >
                  {label}
                </Link>
              ))}
            </div>
            <div className="mt-4 pt-4 border-t border-slate-200 flex justify-center">
              <UserMenu isMobileMenu />
            </div>
          </nav>
        )}
      </div>
      {isChristmasMomentEnabled(settings.christmas_mode, 'scrollProgress') && <ChristmasScrollProgress />}
    </header>
  );
}
