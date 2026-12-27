'use client';

import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useState, useEffect } from 'react';
import {
  LayoutDashboard,
  ShoppingCart,
  Users,
  MessageSquare,
  MessageCircle,
  LogOut,
  Menu,
  X,
  Store,
  Globe,
  Tag,
  Star,
  ShieldCheck,
  ShieldAlert as SecurityIcon,
  Wine,
  Cookie,
  Bot,
  Flame,
  History as HistoryIcon,
  Settings,
  Target,
  Trophy,
  TrendingUp,
  DollarSign,
  Truck,
  CreditCard,
  Search,
  Bell,
  Activity,
  Layout as LayoutIcon,
  Lock,
  PanelLeftClose,
  PanelLeftOpen,
  GlassWater,
  Beer,
  Calendar,
  Smartphone,
  Zap,
  Utensils,
  Gift,
  Coffee,
  Camera as CameraIcon,
  MapPin,
  PackageSearch,
  UserRoundPlus,
  ClipboardList,
  Mail,
  Clapperboard
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { AdminProvider, Permissions } from '@/context/AdminContext';
import AdminErrorBoundary from '@/components/admin/AdminErrorBoundary';
import GlobalCommandPalette from '@/components/admin/GlobalCommandPalette';
import LiveActivitySidebar from '@/components/admin/LiveActivitySidebar';
import NotificationCenter from '@/components/admin/NotificationCenter';
import StaffActivityTracker from '@/components/admin/StaffActivityTracker';
import { logAuditAction } from '@/lib/auditService';
import { supabase } from '@/lib/supabaseClient';

interface AdminLayoutClientProps {
  children: React.ReactNode;
  role: 'owner' | 'admin' | 'staff' | 'supplier' | 'viewer';
  email: string;
  permissions: Permissions;
  supplier_id?: string | null;
}

export default function AdminLayoutClient({
  children,
  role,
  email,
  permissions,
  supplier_id,
}: AdminLayoutClientProps) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [isActivityOpen, setIsActivityOpen] = useState(false);
  const [isNotificationsOpen, setIsNotificationsOpen] = useState(false);
  const [pendingSubmissions, setPendingSubmissions] = useState<number | null>(null);
  const [pendingMarketSubmissions, setPendingMarketSubmissions] = useState<number | null>(null);
  const [onlineStaffCount, setOnlineStaffCount] = useState<number | null>(null);

  useEffect(() => {
      const syncSidebarForViewport = () => {
          const isDesktop = window.innerWidth >= 1024;
          const shouldCollapse = isDesktop && localStorage.getItem('admin_sidebar_collapsed') === 'true';
          setIsSidebarCollapsed(shouldCollapse);
          if (isDesktop) setIsSidebarOpen(false);
      };
      syncSidebarForViewport();
      window.addEventListener('resize', syncSidebarForViewport);
      const closeMobileNavigation = (event: KeyboardEvent) => {
          if (event.key === 'Escape') setIsSidebarOpen(false);
      };
      window.addEventListener('keydown', closeMobileNavigation);

      const handleKeyDown = (e: KeyboardEvent) => {
          if ((e.ctrlKey || e.metaKey) && e.key === 'k') {
              e.preventDefault();
              setIsSearchOpen(true);
          }
      };
      window.addEventListener('keydown', handleKeyDown);

      // Phase 9: Bar Grid Bridge (Offline Sync Node)
      const barWindow = window as unknown as {
        onTitanOfflineSync: boolean;
        onTitanSyncOrder: (orderId: string) => Promise<void>;
      };

      barWindow.onTitanOfflineSync = true;
      barWindow.onTitanSyncOrder = async (orderId: string) => {
          if (!supabase) return;
          try {
              const { error } = await supabase
                  .from('orders')
                  .update({ status: 'Delivered', captured_by: 'bar-offline-sync' })
                  .eq('id', parseInt(orderId));

              if (error) throw error;
          } catch (err) {
              console.error(`📡 [BAR_BRIDGE] Sync Failed: ${orderId}`, err);
          }
      };

      return () => {
          window.removeEventListener('keydown', handleKeyDown);
          window.removeEventListener('keydown', closeMobileNavigation);
          window.removeEventListener('resize', syncSidebarForViewport);
          delete (barWindow as unknown as Record<string, unknown>).onTitanOfflineSync;
          delete (barWindow as unknown as Record<string, unknown>).onTitanSyncOrder;
      };
  }, []);

  useEffect(() => {
      if (!isSidebarOpen) return;
      const originalOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
      return () => {
          document.body.style.overflow = originalOverflow;
      };
  }, [isSidebarOpen]);

  const toggleSidebarCollapse = () => {
      const next = !isSidebarCollapsed;
      setIsSidebarCollapsed(next);
      localStorage.setItem('admin_sidebar_collapsed', String(next));
  };

  const handleLogout = async () => {
    setIsLoggingOut(true);
    try {
      await logAuditAction(email, 'OS_SESSION_END', { duration: 'calculated-on-server' });
      const response = await fetch('/api/admin/logout', { method: 'POST' });
      if (!response.ok) throw new Error('Could not end the admin session.');
      router.push('/lord/login');
    } catch (error) {
      console.error('Logout failed:', error);
      setIsLoggingOut(false);
    }
  };

  const isOwner = role === 'owner';
  const isAdmin = role === 'admin' || isOwner;

  useEffect(() => {
    if (!isAdmin) return;
    let active = true;
    const loadSubmissionCount = async () => {
      try {
        const response = await fetch('/api/admin/merchant-applications?summary=1', { cache: 'no-store' });
        const result = await response.json() as {
          submittedCount?: number;
          marketSubmittedCount?: number;
          error?: string;
        };
        if (
          !response.ok
          || typeof result.submittedCount !== 'number'
          || !Number.isSafeInteger(result.submittedCount)
          || result.submittedCount < 0
          || typeof result.marketSubmittedCount !== 'number'
          || !Number.isSafeInteger(result.marketSubmittedCount)
          || result.marketSubmittedCount < 0
        ) {
          throw new Error(result.error || 'Merchant submission alerts could not be loaded.');
        }
        if (active) {
          setPendingSubmissions(result.submittedCount);
          setPendingMarketSubmissions(result.marketSubmittedCount);
        }
      } catch (error) {
        console.error('[AdminNavigation] Could not refresh merchant submission alerts:', error);
      }
    };

    void loadSubmissionCount();
    const interval = window.setInterval(() => void loadSubmissionCount(), 60_000);
    window.addEventListener('merchant-submissions-updated', loadSubmissionCount);
    return () => {
      active = false;
      window.clearInterval(interval);
      window.removeEventListener('merchant-submissions-updated', loadSubmissionCount);
    };
  }, [isAdmin]);

  useEffect(() => {
    if (!permissions.can_manage_staff) {
      setOnlineStaffCount(null);
      return;
    }
    let active = true;
    const loadStaffPresence = async () => {
      try {
        const response = await fetch('/api/admin/staff?summary=presence', { cache: 'no-store' });
        const result = await response.json() as { onlineCount?: unknown; error?: string };
        if (!response.ok || typeof result.onlineCount !== 'number') {
          throw new Error(result.error || 'Staff presence could not be loaded.');
        }
        if (active) setOnlineStaffCount(result.onlineCount);
      } catch (error) {
        console.error('[AdminNavigation] Could not refresh live staff presence:', error);
        if (active) setOnlineStaffCount(null);
      }
    };

    void loadStaffPresence();
    const interval = window.setInterval(() => void loadStaffPresence(), 30_000);
    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, [permissions.can_manage_staff]);

  const allNavItems = [
    { group: 'SHIFT CONTROL', items: [
      { name: 'Shift Console', href: '/lord', icon: LayoutDashboard, minRole: 'viewer' },
      { name: 'Operations Command Center', href: '/lord/operations', icon: Activity, permission: 'can_manage_orders' },
    ]},
    { group: 'INVENTORY', items: [
      { name: 'Cellar Hub', href: '/lord/upload', icon: Wine, permission: 'can_manage_inventory' },
      { name: 'Extras Studio', href: '/lord/upload?category=extras', icon: PackageSearch, permission: 'can_manage_inventory' },
      { name: 'Beverage Vault', href: '/lord/inventory/beverages', icon: Coffee, permission: 'can_manage_inventory' },
      { name: 'Product Forge', href: '/lord/forge', icon: Zap, permission: 'can_manage_inventory' },
      { name: 'Bite Command', href: '/lord/bites', icon: Utensils, permission: 'can_manage_inventory' },
      { name: 'Kitchen Control', href: '/lord/kitchen', icon: Flame, permission: 'can_manage_kitchen' },
      { name: 'Munchie Hub', href: '/lord/munchies', icon: Cookie, permission: 'can_manage_inventory' },
      { name: 'Souvenir Forge', href: '/lord/souvenirs', icon: Gift, permission: 'can_manage_inventory' },
      { name: 'Engraving Production', href: '/lord/engraving-production', icon: ClipboardList, permission: 'can_manage_orders' },
      { name: 'Dispatch Queue', href: '/lord/orders', icon: ShoppingCart, permission: 'can_manage_orders' },
    ]},
    { group: 'EXPERIENCE', items: [
      { name: 'Web Widgets', href: '/lord/experience/widgets', icon: LayoutIcon, permission: 'can_manage_settings' },
      { name: 'App Widgets', href: '/lord/experience/mobile-widgets', icon: Smartphone, permission: 'can_manage_settings' },
      { name: 'Concierge Trainer', href: '/lord/concierge-trainer', icon: MessageCircle, permission: 'can_manage_settings' },
    ]},
    { group: 'OPERATIONS', items: [
      { name: 'Live Runners', href: '/lord/dispatch', icon: Truck, permission: 'can_manage_orders' },
      { name: 'Delivery Flow', href: '/lord/delivery', icon: Truck, permission: 'can_manage_orders' },
      { name: 'Delivery Zone Map', href: '/lord/delivery-zones', icon: MapPin, permission: 'can_manage_settings' },
      { name: 'Vendor Scorecard', href: '/lord/delivery/scorecard', icon: Store, permission: 'can_manage_orders' },
      { name: 'The Buzz Hub', href: '/lord/buzz', icon: Flame, permission: 'can_manage_marketing' },
      { name: 'Tasks Board', href: '/lord/operations/tasks', icon: LayoutIcon, permission: 'can_manage_orders' },
      { name: 'Vendor Launch Pipeline', href: '/lord/vendor-onboarding', icon: ClipboardList, minRole: 'admin' },
      { name: 'Partner Submissions', href: '/lord/merchants', icon: ClipboardList, minRole: 'admin' },
      { name: 'Merchant Pilots & Billing', href: '/lord/merchant-pilots', icon: DollarSign, minRole: 'admin' },
      { name: 'Market Seller Applications & Operations', href: '/lord/market', icon: Store, permission: 'can_manage_inventory', minRole: 'admin' },
      { name: 'Traceability & Incidents', href: '/lord/traceability', icon: PackageSearch, permission: 'can_manage_orders' },
      { name: 'Partner Bars', href: '/lord/operations/vendors', icon: Store, permission: 'can_manage_settings' },
      { name: 'Global Supply', href: '/lord/operations/sourcing', icon: Globe, permission: 'can_manage_inventory' },
      { name: 'Distributors', href: '/lord/operations/suppliers', icon: Beer, permission: 'can_manage_inventory' },
    ]},
    { group: 'COMMUNICATIONS', items: [
      { name: 'Directory', href: '/lord/customers', icon: Users, permission: 'can_manage_communications' },
      { name: 'Early Access Waitlist', href: '/lord/waitlist', icon: UserRoundPlus, permission: 'can_manage_communications' },
      { name: 'Email Command Center', href: '/lord/communications/email', icon: Mail, permission: 'can_manage_communications' },
      { name: 'WhatsApp Command', href: '/lord/communications/whatsapp', icon: MessageCircle, permission: 'can_manage_communications' },
      { name: 'Message Command', href: '/lord/communications/command', icon: MessageSquare, permission: 'can_manage_communications' },
      { name: 'Message Automation', href: '/lord/communications/automation', icon: MessageCircle, permission: 'can_manage_communications' },
      { name: 'SMS Control', href: '/lord/communications/sms', icon: MessageSquare, permission: 'can_manage_communications' },
      { name: 'Popup Manager', href: '/lord/communications/popups', icon: Bell, permission: 'can_manage_communications' },
      { name: 'Platform Updates', href: '/lord/updates', icon: Bell, permission: 'can_manage_marketing' },
      { name: 'Support Inbox', href: '/lord/messages', icon: MessageSquare, permission: 'can_manage_communications' },
      { name: 'AI Shift Log', href: '/lord/messages?filter=ai', icon: Bot, permission: 'can_manage_customer_care' },
    ]},
    { group: 'PATRONS', items: [
      { name: 'Taste Reviews', href: '/lord/reviews', icon: Star, permission: 'can_manage_communications' },
      { name: 'VIP Rewards', href: '/lord/gamification', icon: Trophy, permission: 'can_manage_settings' },
    ]},
    { group: 'GROWTH', items: [
      { name: 'Tactical Camera', href: '/lord/growth/camera', icon: CameraIcon, permission: 'can_manage_marketing' },
      { name: 'Content Studio', href: '/lord/growth/content', icon: LayoutIcon, permission: 'can_manage_marketing' },
      { name: 'Reelhouse Studio', href: '/lord/merchant-reel-studio/studio', icon: Clapperboard, permission: 'can_manage_marketing' },
      { name: 'Tactical Calendar', href: '/lord/growth/calendar', icon: Calendar, permission: 'can_manage_marketing' },
      { name: 'Smart Autopilot', href: '/lord/growth/autopilot', icon: Bot, permission: 'can_manage_marketing' },
      { name: 'Social Nodes', href: '/lord/growth/accounts', icon: Globe, permission: 'can_manage_marketing' },
      { name: 'Marketing Hub', href: '/lord/marketing', icon: TrendingUp, permission: 'can_manage_marketing' },
      { name: 'Leads & Acquisition', href: '/lord/leads', icon: Users, permission: 'can_manage_marketing' },
      { name: 'AI Ad Agency', href: '/lord/marketing/ai-agency', icon: Target, permission: 'can_manage_marketing' },
      { name: 'Checkout A/B Testing', href: '/lord/marketing/experiments', icon: Activity, permission: 'can_manage_marketing' },
      { name: 'Affiliates', href: '/lord/affiliates', icon: Users, permission: 'can_manage_affiliates' },
      { name: 'Drink Deals', href: '/lord/coupons', icon: Tag, permission: 'can_manage_marketing' },
    ]},
    { group: 'FINANCE', items: [
      { name: 'Finance Vault', href: '/lord/finance', icon: DollarSign, permission: 'can_view_revenue' },
      { name: 'Merchant Settlements', href: '/lord/merchant-payouts', icon: CreditCard, permission: 'can_execute_payouts' },
      { name: 'Payout Requests', href: '/lord/payouts', icon: CreditCard, permission: 'can_execute_payouts' },
      { name: 'Split Payment Usage', href: '/admin/reports', icon: CreditCard, permission: 'can_view_revenue' },
      { name: 'Paid Merchant Subscriptions', href: '/admin/merchant-payments', icon: CreditCard, permission: 'can_view_revenue' },
      { name: 'Merchant MRR Forecast', href: '/lord/merchant-revenue-forecast', icon: TrendingUp, permission: 'can_view_revenue' },
      { name: 'Ledger Audit', href: '/lord/vault', icon: Lock, permission: 'can_view_revenue' },
    ]},
    { group: 'INTELLIGENCE', items: [
      { name: 'Bar Analytics', href: '/lord/analytics', icon: Activity, permission: 'can_view_revenue' },
      { name: 'Customer Economics', href: '/lord/customer-intelligence', icon: Users, permission: 'can_view_revenue' },
      { name: 'Demand Intelligence', href: '/lord/demand', icon: MapPin, permission: 'can_view_revenue' },
      { name: 'Halloween Demand', href: '/lord/halloween-intelligence', icon: Activity, permission: 'can_view_revenue' },
      { name: 'Behavioral OS', href: '/lord/behavior', icon: Target, permission: 'can_view_revenue' },
    ]},
    { group: 'ENTERPRISE', items: [
      { name: 'Launch Readiness', href: '/lord/launch', icon: ShieldCheck, minRole: 'admin' },
      { name: 'Staff Control', href: '/lord/staff', icon: ShieldCheck, permission: 'can_manage_staff' },
      { name: 'Audit Logs', href: '/lord/audit', icon: HistoryIcon, permission: 'can_view_audit_logs' },
      { name: 'Security Hub', href: '/lord/security', icon: SecurityIcon, permission: 'can_manage_settings' },
      { name: 'Bar Settings', href: '/lord/settings', icon: Settings, permission: 'can_manage_settings' },
    ]},
  ];

  const visibleNavGroups = allNavItems.map(group => ({
      ...group,
      items: group.items.filter(item => {
          if (!role) return false;
          if (isOwner) return true;
          if (item.href === '/lord') return permissions.can_view_revenue;
          if ('minRole' in item && item.minRole === 'viewer') return true;
          if (item.href === '/lord/waitlist'
            && (permissions.can_manage_communications || permissions.can_manage_customer_care)) return true;
          if (item.permission && permissions && permissions[item.permission as keyof Permissions]) return true;
          if ('minRole' in item && item.minRole === 'admin') return isAdmin;
          if ('minRole' in item && item.minRole === 'owner') return isOwner;
          return false;
      })
  })).filter(group => group.items.length > 0);

  const searchablePages = visibleNavGroups.flatMap(group =>
    group.items.map(item => ({ name: item.name, href: item.href, group: group.group }))
  );

  const isActive = (href: string) => {
    if (href === '/lord') return pathname === '/lord';
    if (href === '/lord/upload?category=extras') {
      return pathname === '/lord/upload' && searchParams.get('category') === 'extras';
    }
    if (href === '/lord/upload') {
      return pathname === '/lord/upload' && searchParams.get('category') !== 'extras';
    }
    return pathname?.startsWith(href) || false;
  };

  return (
    <AdminProvider role={role} email={email} permissions={permissions} supplier_id={supplier_id}>
      <AdminErrorBoundary>
          <div className="min-h-[100dvh] overflow-x-clip bg-background flex flex-col lg:flex-row text-left lg:h-[100dvh] lg:overflow-hidden">

          <GlobalCommandPalette isOpen={isSearchOpen} setIsOpen={setIsSearchOpen} pages={searchablePages} />
          <LiveActivitySidebar isOpen={isActivityOpen} setIsOpen={setIsActivityOpen} />
          <NotificationCenter
            isOpen={isNotificationsOpen}
            setIsOpen={setIsNotificationsOpen}
            pendingSubmissions={pendingSubmissions || 0}
            pendingMarketSubmissions={pendingMarketSubmissions || 0}
          />

          {/* Mobile Header */}
          <div className="lg:hidden flex items-center justify-between px-4 py-3 pt-[max(0.75rem,env(safe-area-inset-top))] bg-background border-b border-border sticky top-0 z-50 shadow-sm">
            <div className="flex items-center gap-2">
              <div className="h-8 w-8 bg-primary rounded-lg flex items-center justify-center shadow-lg shadow-primary/20">
                <Wine className="h-5 w-5 text-white" />
              </div>
              <span className="font-black text-foreground uppercase tracking-tighter text-sm">Bar Admin</span>
            </div>
            <div className="flex items-center gap-2">
                {onlineStaffCount !== null && (
                  <Link
                    href="/lord/staff"
                    title={`${onlineStaffCount} staff currently online`}
                    className="inline-flex h-9 items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-2.5 text-[9px] font-black uppercase text-emerald-800 sm:px-3"
                  >
                    <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-500" />
                    <span>{onlineStaffCount}<span className="hidden sm:inline"> staff online</span></span>
                  </Link>
                )}
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="rounded-xl h-11 w-11 text-foreground"
                  aria-label="Search admin pages and catalogs"
                  onClick={() => {
                    setIsSidebarOpen(false);
                    setIsSearchOpen(true);
                  }}
                >
                  <Search className="h-5 w-5" />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="rounded-xl h-11 w-11 text-foreground"
                  aria-label={isSidebarOpen ? 'Close admin navigation' : 'Open admin navigation'}
                  aria-expanded={isSidebarOpen}
                  aria-controls="admin-navigation"
                  onClick={() => setIsSidebarOpen(!isSidebarOpen)}
                >
                  {isSidebarOpen ? <X className="h-6 w-6" /> : <Menu className="h-6 w-6" />}
                </Button>
            </div>
          </div>

          {/* Sidebar */}
          {isSidebarOpen && (
            <button
              type="button"
              className="fixed inset-0 z-40 bg-black/40 lg:hidden"
              aria-label="Close admin navigation"
              onClick={() => setIsSidebarOpen(false)}
            />
          )}
          <aside className={cn(
            "fixed inset-y-0 left-0 z-50 w-[min(20rem,88vw)] transition-all duration-300 ease-in-out lg:relative lg:h-[100dvh] lg:w-64 lg:flex-none lg:overflow-hidden shadow-sm border-r border-border bg-background",
            isSidebarOpen ? "translate-x-0" : "-translate-x-full lg:translate-x-0",
            isSidebarCollapsed && "lg:w-20"
          )} id="admin-navigation" aria-label="Admin navigation">
            <div className="h-full min-h-0 flex flex-col">
              {/* Sidebar Header */}
                <div className={cn("p-4 sm:p-8 border-b border-border flex items-center justify-between", isSidebarCollapsed && "lg:p-6")}>
                <div className="flex items-center gap-3">
                    <div className="h-10 w-10 bg-primary rounded-xl flex items-center justify-center shadow-lg shadow-primary/20 shrink-0">
                      <GlassWater className="h-6 w-6 text-white" />
                    </div>
                    {!isSidebarCollapsed && (
                        <div className="animate-in fade-in duration-500 text-left min-w-0 flex-1">
                              <p className="font-black text-brand-secondary uppercase tracking-tight text-sm truncate">Online Bar</p>
                              <p className="text-[9px] font-black text-primary uppercase tracking-[0.2em] mt-1.5 truncate">Admin dashboard</p>
                    </div>
                    )}
                </div>
                {!isSidebarCollapsed && (
                    <button onClick={toggleSidebarCollapse} className="text-muted-foreground hover:text-primary transition-colors hidden lg:block">
                        <PanelLeftClose className="h-4 w-4" />
                    </button>
                )}
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-11 w-11 shrink-0 lg:hidden"
                  aria-label="Close admin navigation"
                  onClick={() => setIsSidebarOpen(false)}
                >
                  <X className="h-5 w-5" />
                </Button>
              </div>

              {/* Nav Links */}
              <nav className="min-h-0 flex-1 overflow-y-auto overscroll-contain touch-pan-y admin-vertical-scroll p-4 sm:p-6 space-y-6 sm:space-y-8">
                {visibleNavGroups.map((group) => (
                  <div key={group.group} className="space-y-3">
                    {!isSidebarCollapsed && (
                      <p className="px-5 text-[8px] font-black text-slate-400 uppercase tracking-[0.3em] whitespace-nowrap">
                        {group.group}
                      </p>
                    )}
                    <div className="space-y-1">
                      {group.items.map((item) => (
                        <Link
                          key={item.name}
                          href={item.href}
                          title={isSidebarCollapsed
                            ? item.href === '/lord/merchants' && pendingSubmissions
                              ? `${item.name}: ${pendingSubmissions} awaiting review`
                              : item.href === '/lord/market' && pendingMarketSubmissions
                                ? `${item.name}: ${pendingMarketSubmissions} awaiting review`
                                : item.name
                            : ""}
                          aria-label={item.href === '/lord/merchants' && pendingSubmissions
                            ? `${item.name}, ${pendingSubmissions} awaiting review`
                            : item.href === '/lord/market' && pendingMarketSubmissions
                              ? `${item.name}, ${pendingMarketSubmissions} awaiting review`
                              : item.name}
                          onClick={() => setIsSidebarOpen(false)}
                          className={cn(
                            "relative flex items-center rounded-2xl text-[10px] font-black uppercase tracking-widest transition-all duration-300 group overflow-hidden",
                            isSidebarCollapsed ? "justify-center p-3.5" : "gap-4 px-5 py-3",
                            isActive(item.href)
                              ? "bg-primary text-white shadow-lg shadow-primary/20"
                              : "text-slate-400 hover:bg-brand-accent/10 hover:text-foreground"
                          )}
                        >
                          <item.icon className={cn(
                            "h-4 w-4 transition-colors shrink-0",
                            isActive(item.href) ? "text-white" : "text-slate-300 group-hover:text-slate-500"
                          )} />
                          {!isSidebarCollapsed && <span className="truncate flex-1">{item.name}</span>}
                          {item.href === '/lord/merchants' && Boolean(pendingSubmissions) && (
                            <span className={cn(
                              "shrink-0 rounded-full px-2 py-0.5 text-[9px] font-black tabular-nums",
                              isActive(item.href) ? "bg-white/20 text-white" : "bg-rose-100 text-rose-700",
                              isSidebarCollapsed && "absolute right-1 top-1 px-1.5"
                            )}>
                              {pendingSubmissions}
                            </span>
                          )}
                          {item.href === '/lord/market' && Boolean(pendingMarketSubmissions) && (
                            <span className={cn(
                              "shrink-0 rounded-full px-2 py-0.5 text-[9px] font-black tabular-nums",
                              isActive(item.href) ? "bg-white/20 text-white" : "bg-rose-100 text-rose-700",
                              isSidebarCollapsed && "absolute right-1 top-1 px-1.5"
                            )}>
                              {pendingMarketSubmissions}
                            </span>
                          )}
                        </Link>
                      ))}
                    </div>
                  </div>
                ))}
              </nav>

              {/* Sidebar Footer */}
              <div className="p-4 sm:p-6 pb-[calc(1.5rem+env(safe-area-inset-bottom))] border-t border-border">
                <Button
                  variant="ghost"
                  className={cn(
                      "w-full justify-start text-muted-foreground hover:text-primary hover:bg-primary/5 rounded-2xl h-12 font-black uppercase tracking-widest text-[10px]",
                      isSidebarCollapsed ? "justify-center px-0" : "gap-4 px-5"
                  )}
                  onClick={handleLogout}
                  disabled={isLoggingOut}
                >
                  <LogOut className="h-5 w-5" />
                  {!isSidebarCollapsed && (isLoggingOut ? 'Leaving...' : 'Logout')}
                </Button>

                {isSidebarCollapsed ? (
                    <button onClick={toggleSidebarCollapse} className="mt-6 w-full flex justify-center text-muted-foreground hover:text-primary transition-all">
                        <PanelLeftOpen className="h-5 w-5" />
                    </button>
                ) : (
                    <div className="mt-6 p-4 bg-secondary rounded-3xl flex items-center gap-4 border border-border">
                      <div className="h-10 w-10 rounded-2xl bg-primary flex items-center justify-center text-white text-xs font-black shadow-lg shadow-primary/20 shrink-0">
                          {(role || 'A').substring(0, 1).toUpperCase()}
                      </div>
                      <div className="flex-1 overflow-hidden">
                        <p className="font-black text-foreground uppercase text-[10px] tracking-tight truncate">{role || 'Admin'}</p>
                        <p className="text-[9px] font-bold text-primary uppercase tracking-widest mt-0.5 truncate">{email || 'Not Signed In'}</p>
                      </div>
                    </div>
                )}
              </div>
            </div>
          </aside>

          {isSidebarOpen && (
            <button
              type="button"
              aria-label="Close admin navigation"
              onClick={() => setIsSidebarOpen(false)}
              className="fixed inset-0 z-40 bg-slate-950/30 lg:hidden"
            />
          )}

          {/* Main Content Area */}
          <div className="flex-1 flex flex-col min-w-0 min-h-0 lg:h-[100dvh] lg:overflow-hidden bg-background">

              {/* TOP NAVIGATION BAR */}
              <header className="h-16 bg-background border-b border-border flex items-center justify-between px-6 shrink-0 z-40 hidden lg:flex sticky top-0">
                  <div className="flex items-center gap-4">
                      <button
                        onClick={() => setIsSearchOpen(true)}
                        className="flex items-center gap-3 px-4 h-10 rounded-xl bg-secondary border border-border text-muted-foreground hover:border-primary/30 transition-all group min-w-0 xl:min-w-[300px] 2xl:min-w-[400px]"
                      >
                          <Search className="h-3.5 w-3.5 group-hover:text-primary transition-colors shrink-0" />
                          <span className="text-[9px] font-black uppercase tracking-widest group-hover:text-foreground transition-colors">Search Protocol...</span>
                          <kbd className="ml-auto bg-background px-1.5 py-0.5 rounded-md border border-border text-[7px] font-black text-muted-foreground group-hover:text-primary transition-colors">Ctrl + K</kbd>
                      </button>
                  </div>

                  <div className="flex items-center gap-4 lg:gap-6">
                      <div className="flex items-center gap-2 lg:gap-3">
                          {onlineStaffCount !== null && (
                            <Link
                              href="/lord/staff"
                              title={`${onlineStaffCount} staff currently online`}
                              className="inline-flex h-9 items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 text-[9px] font-black uppercase text-emerald-800"
                            >
                              <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-500" />
                              {onlineStaffCount} staff online
                            </Link>
                          )}
                          <Button onClick={() => setIsActivityOpen(true)} variant="ghost" size="icon" className="h-10 w-10 rounded-xl text-muted-foreground hover:text-primary hover:bg-primary/5 relative">
                              <Activity className="h-4 w-4" />
                          </Button>

                          <Button onClick={() => setIsNotificationsOpen(true)} variant="ghost" size="icon" className="h-10 w-10 rounded-xl text-muted-foreground hover:text-primary hover:bg-primary/5 relative">
                              <Bell className="h-4 w-4" />
                              {(pendingSubmissions || 0) + (pendingMarketSubmissions || 0) > 0 ? (
                                <span className="absolute -right-1 -top-1 min-w-4 rounded-full border-2 border-background bg-rose-600 px-1 text-[8px] font-black leading-3 text-white">
                                  {(pendingSubmissions || 0) + (pendingMarketSubmissions || 0)}
                                </span>
                              ) : (
                                <span className="absolute top-2.5 right-2.5 h-1.5 w-1.5 bg-primary rounded-full border-2 border-background"></span>
                              )}
                          </Button>
                      </div>

                      <div className="h-5 w-px bg-border mx-1 opacity-50"></div>

                      <Link href="/lord/upload">
                          <Button className="h-10 px-6 rounded-xl bg-primary text-white font-black uppercase text-[9px] tracking-widest shadow-xl shadow-primary/20 hover:scale-105 active:scale-95 transition-all flex items-center gap-2">
                              <Wine className="h-3.5 w-3.5" /> Stock Cellar
                          </Button>
                      </Link>
                  </div>
              </header>

              <main data-admin-content className="admin-vertical-scroll flex-1 min-w-0 overflow-x-auto overflow-y-auto overscroll-x-contain overscroll-y-contain touch-pan-y p-3 sm:p-6 lg:p-8 relative scroll-smooth break-words">
                <div className="mx-auto w-full max-w-[1400px] space-y-5 sm:space-y-10">
                  <StaffActivityTracker role={role} />
                  {children}
                </div>
              </main>
          </div>
        </div>
      </AdminErrorBoundary>
    </AdminProvider>
  );
}
