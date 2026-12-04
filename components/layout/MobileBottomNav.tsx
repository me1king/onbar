'use client';

import React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Gamepad2, Home, Moon, Sparkles, User } from 'lucide-react';
import { cn } from '@/lib/utils';

const NAV_ITEMS = [
    { label: 'Home', icon: Home, href: '/' },
    { label: 'See Night', icon: Moon, href: '/concierge' },
    { label: 'Build My Night', icon: Sparkles, href: '/build-the-night' },
    { label: 'Game Night', icon: Gamepad2, href: '/games' },
    { label: 'My Bar', icon: User, href: '/profile' }
];

export default function MobileBottomNav() {
    const pathname = usePathname();

    // Only show on mobile, and hide on admin pages
    if (pathname?.startsWith('/lord')
        || pathname?.startsWith('/market')
        || pathname === '/merchant/register'
        || pathname?.startsWith('/merchant/dashboard')
        || pathname?.startsWith('/merchant/portal')) return null;

    return (
        <nav data-mobile-bottom-nav className="fixed bottom-0 left-0 right-0 z-[1000] lg:hidden bg-white/95 backdrop-blur-xl border-t border-slate-100 pb-safe animate-in slide-in-from-bottom-full duration-500">
            <div className="grid h-[4.5rem] grid-cols-5 items-center px-1 sm:px-4">
                {NAV_ITEMS.map((item) => {
                    const Icon = item.icon;
                    const isActive = item.href === '/'
                        ? pathname === '/'
                        : pathname === item.href || pathname?.startsWith(`${item.href}/`);

                    return (
                        <Link
                            key={item.label}
                            href={item.href}
                            aria-current={isActive ? 'page' : undefined}
                            className="group relative flex h-full min-w-0 flex-col items-center justify-center"
                        >
                            <div className={cn(
                                "flex min-w-0 flex-col items-center gap-1 px-1 transition-colors duration-200",
                                isActive ? "text-primary" : "text-slate-500 group-active:text-slate-900"
                            )}>
                                <div className="relative shrink-0">
                                    <Icon className="h-5 w-5 sm:h-6 sm:w-6" aria-hidden="true" />
                                </div>
                                <span className={cn(
                                    "w-full truncate text-center text-[8px] font-bold leading-tight tracking-tight sm:text-[10px]",
                                    isActive ? "text-primary" : "text-slate-500"
                                )}>{item.label}</span>
                            </div>

                            {isActive && (
                                <div className="absolute top-0 h-1 w-8 rounded-b-full bg-primary" />
                            )}
                        </Link>
                    );
                })}
            </div>
        </nav>
    );
}
