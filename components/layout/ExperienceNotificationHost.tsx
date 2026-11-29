'use client';

import * as React from 'react';
import { supabase } from '@/lib/supabaseClient';
import ExperienceToast, { ToastProps } from './ExperienceToast';
import type { RealtimeChannel } from '@supabase/supabase-js';

interface NotificationLog {
    id: string;
    template_id: string | null;
    payload: Record<string, unknown>;
}

export default function ExperienceNotificationHost() {
    const [toasts, setToasts] = React.useState<ToastProps[]>([]);
    const removeToast = React.useCallback((id: string) => {
        setToasts(prev => prev.filter(t => t.id !== id));
    }, []);

    React.useEffect(() => {
        let isMounted = true;
        let channel: RealtimeChannel | null = null;
        let activeUserId: string | null = null;
        const handledNotifications = new Set<string>();
        const processingNotifications = new Set<string>();

        function hydrateTemplate(text: string, context: Record<string, unknown>): string {
            return text.replace(/{{(.*?)}}/g, (match, key) => {
                const value = context[key.trim()];
                return typeof value === 'string' || typeof value === 'number' ? String(value) : match;
            });
        }

        function rememberNotification(id: string, userId: string) {
            handledNotifications.add(id);
            try {
                const key = `ob_seen_notifications:${userId}`;
                const saved = sessionStorage.getItem(key);
                const ids = saved ? JSON.parse(saved) as unknown : [];
                const seen = Array.isArray(ids) ? ids.filter((value): value is string => typeof value === 'string') : [];
                sessionStorage.setItem(key, JSON.stringify([...new Set([...seen, id])].slice(-100)));
            } catch (error) {
                console.warn('[ExperienceHost] Could not persist notification history for this session:', error);
            }
        }

        async function showNotification(notification: NotificationLog, userId: string) {
            if (!isMounted || !supabase || handledNotifications.has(notification.id)
                || processingNotifications.has(notification.id)) return;
            processingNotifications.add(notification.id);
            try {
                const payload = notification.payload || {};
                let title = typeof payload.title === 'string' ? payload.title : '';
                let message = typeof payload.message === 'string' ? payload.message : '';
                let icon = typeof payload.icon === 'string' ? payload.icon : 'Bell';
                let style = typeof payload.style === 'string' ? payload.style : 'info';
                let actionUrl = typeof payload.action_url === 'string' ? payload.action_url : undefined;
                let duration = typeof payload.duration === 'number' ? payload.duration : 7;

                if (notification.template_id) {
                    const { data: template, error } = await supabase
                        .from('notification_templates')
                        .select('title, message, icon, style, cta_url, duration')
                        .eq('id', notification.template_id)
                        .maybeSingle();
                    if (error) throw error;
                    if (!template) {
                        console.warn('[ExperienceHost] Notification template is missing:', notification.template_id);
                        return;
                    }
                    title = hydrateTemplate(template.title, payload);
                    message = hydrateTemplate(template.message, payload);
                    icon = template.icon;
                    style = template.style;
                    actionUrl = template.cta_url ? hydrateTemplate(template.cta_url, payload) : undefined;
                    duration = Number(template.duration) || 7;
                }

                if (!title || !message) {
                    console.warn('[ExperienceHost] Skipping notification without a title or message:', notification.id);
                    return;
                }
                if (!isMounted || activeUserId !== userId) return;
                rememberNotification(notification.id, userId);
                const toast: ToastProps = {
                    id: notification.id,
                    title,
                    message,
                    icon,
                    style,
                    actionUrl,
                    duration,
                    onClose: removeToast
                };
                setToasts(current => [toast, ...current].slice(0, 3));
            } catch (error) {
                console.error('[ExperienceHost] Could not display notification:', error);
            } finally {
                processingNotifications.delete(notification.id);
            }
        }

        async function loadRecentNotifications(userId: string) {
            if (!supabase || !isMounted) return;
            const key = `ob_seen_notifications:${userId}`;
            try {
                const saved = sessionStorage.getItem(key);
                const ids = saved ? JSON.parse(saved) as unknown : [];
                if (Array.isArray(ids)) {
                    ids.forEach(id => {
                        if (typeof id === 'string') handledNotifications.add(id);
                    });
                }
            } catch (error) {
                console.warn('[ExperienceHost] Could not restore notification history for this session:', error);
            }

            const cutoff = new Date(Date.now() - 10 * 60 * 1000).toISOString();
            const { data, error } = await supabase
                .from('notifications_log')
                .select('id, template_id, payload')
                .eq('user_id', userId)
                .gte('created_at', cutoff)
                .order('created_at', { ascending: false })
                .limit(10);
            if (error) {
                console.error('[ExperienceHost] Unable to load recent notifications:', error);
                return;
            }
            for (const notification of (data || []).reverse()) {
                void showNotification(notification as NotificationLog, userId);
            }
        }

        async function connectToUser(userId: string | null) {
            if (!supabase || !isMounted || activeUserId === userId) return;
            activeUserId = userId;
            setToasts([]);
            if (channel) {
                await supabase.removeChannel(channel);
                channel = null;
            }
            if (!userId) return;

            channel = supabase
                .channel(`experience-alerts-${userId}`)
                .on(
                    'postgres_changes',
                    {
                        event: 'INSERT',
                        schema: 'public',
                        table: 'notifications_log',
                        filter: `user_id=eq.${userId}`
                    },
                    (change) => {
                        void showNotification(change.new as NotificationLog, userId);
                    }
                )
                .subscribe((status, error) => {
                    if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
                        console.error('[ExperienceHost] Realtime subscription failed:', error);
                    } else if (status === 'SUBSCRIBED') {
                        void loadRecentNotifications(userId);
                    }
                });
        }

        if (!supabase) return () => { isMounted = false; };

        const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
            void connectToUser(session?.user.id || null);
        });
        supabase.auth.getSession()
            .then(({ data: { session }, error }) => {
                if (error) throw error;
                return connectToUser(session?.user.id || null);
            })
            .catch(err => console.error('[ExperienceHost] Unable to initialize notifications:', err));

        return () => {
            isMounted = false;
            subscription.unsubscribe();
            if (channel && supabase) void supabase.removeChannel(channel);
        };
    }, [removeToast]);

    return (
        <div className="fixed top-6 right-6 lg:top-10 lg:right-10 z-[2000] flex flex-col gap-4 pointer-events-none w-full max-w-[400px]">
            {toasts.map((toast) => (
                <ExperienceToast key={toast.id} {...toast} />
            ))}
        </div>
    );
}
