import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { cookies } from 'next/headers';
import { verifySessionCookie } from '@/lib/adminAuth';

export const dynamic = 'force-dynamic';

function getAdminDatabase() {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !serviceKey) return null;
    return createClient(url, serviceKey, {
        auth: { autoRefreshToken: false, persistSession: false }
    });
}

async function authorizeAdmin() {
    const cookieStore = await cookies();
    const session = await verifySessionCookie(cookieStore.get('admin_session')?.value);
    return session && (
        session.role === 'owner'
        || session.role === 'admin'
        || session.permissions?.can_manage_marketing === true
    );
}

const WIDGET_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function attributionErrorMessage(error: { code?: string; message: string }) {
    if (['42703', 'PGRST204', 'PGRST205'].includes(error.code || '')) {
        return 'Apply supabase/CUSTOMER_CAMPAIGN_ATTRIBUTION_MIGRATION.sql to enable widget attribution.';
    }
    return error.message;
}

async function loadWidgetAttributionStats(database: NonNullable<ReturnType<typeof getAdminDatabase>>, widgetId: string) {
    const pageSize = 1000;
    const maxRows = 20_000;
    const sessionIds = new Set<string>();
    let analyticsError: string | null = null;
    let conversionError: string | null = null;
    let truncated = false;

    if (!WIDGET_ID_PATTERN.test(widgetId)) {
        return {
            stats: { visits: 0, convertedSessions: 0, orders: 0, revenue: 0 },
            analyticsError: 'A widget has an invalid ID; its attribution could not be loaded.',
            conversionError,
            truncated
        };
    }

    for (let offset = 0; offset < maxRows; offset += pageSize) {
        const { data, error } = await database.from('analytics_events')
            .select('session_id')
            .eq('event_name', 'campaign_landing')
            .filter('payload->>source', 'eq', 'mobile_widget')
            .filter('payload->>id', 'eq', widgetId)
            .order('created_at', { ascending: true })
            .range(offset, offset + pageSize - 1);
        if (error) {
            console.error('[MobileWidgets] Could not load widget landing visits:', error);
            analyticsError = error.message;
            break;
        }
        for (const event of data || []) {
            if (event.session_id) sessionIds.add(event.session_id);
        }
        if (!data || data.length < pageSize) break;
        if (offset + pageSize >= maxRows) truncated = true;
    }

    for (const includeLegacyFirstTouch of [false, true]) {
        for (let offset = 0; offset < maxRows; offset += pageSize) {
            let query = database.from('customer_sessions')
                .select('id')
                .eq('analytics_consent', true);
            query = includeLegacyFirstTouch
                ? query.is('last_touch_id', null).eq('attribution_id', widgetId)
                : query.eq('last_touch_id', widgetId);
            const { data, error } = await query.order('id', { ascending: true })
                .range(offset, offset + pageSize - 1);
            if (error) {
                console.error('[MobileWidgets] Could not load consented widget visits:', error);
                analyticsError = attributionErrorMessage(error);
                break;
            }
            for (const session of data || []) sessionIds.add(session.id);
            if (!data || data.length < pageSize) break;
            if (offset + pageSize >= maxRows) truncated = true;
        }
        if (analyticsError) break;
    }

    const seenOrders = new Set<string>();
    const convertedSessions = new Set<string>();
    let revenue = 0;
    let orderRowsRead = 0;
    const sessionBatchSize = 200;
    const sessionList = [...sessionIds];
    for (let offset = 0; offset < sessionList.length && orderRowsRead < maxRows; offset += sessionBatchSize) {
        const sessionBatch = sessionList.slice(offset, offset + sessionBatchSize);
        for (let orderOffset = 0; orderOffset < maxRows; orderOffset += pageSize) {
            const { data, error } = await database.from('orders')
                .select('id,analytics_session_id,attribution_id,last_touch_id,total_price')
                .in('analytics_session_id', sessionBatch)
                .in('status', ['Paid', 'Delivered', 'Completed', 'paid', 'delivered', 'completed'])
                .range(orderOffset, orderOffset + pageSize - 1);
            if (error) {
                console.error('[MobileWidgets] Could not load consented widget orders:', error);
                conversionError = attributionErrorMessage(error);
                break;
            }
            orderRowsRead += data?.length || 0;
            for (const order of data || []) {
                const creditedWidget = order.last_touch_id || order.attribution_id;
                if (creditedWidget !== widgetId || !order.id || seenOrders.has(String(order.id))) continue;
                seenOrders.add(String(order.id));
                if (order.analytics_session_id) convertedSessions.add(order.analytics_session_id);
                revenue += Number(order.total_price) || 0;
            }
            if (!data || data.length < pageSize) break;
            if (orderOffset + pageSize >= maxRows) truncated = true;
        }
        if (conversionError) break;
    }
    if (orderRowsRead >= maxRows) truncated = true;

    return {
        stats: {
            visits: sessionIds.size,
            convertedSessions: convertedSessions.size,
            orders: seenOrders.size,
            revenue
        },
        analyticsError,
        conversionError,
        truncated
    };
}

export async function GET() {
    if (!await authorizeAdmin()) {
        return NextResponse.json({ error: 'Admin access required.' }, { status: 401 });
    }

    const database = getAdminDatabase();
    if (!database) {
        return NextResponse.json({ error: 'Mobile widget database access is not configured on the server.' }, { status: 500 });
    }

    const { data: widgets, error: widgetsError } = await database
        .from('mobile_app_widgets')
        .select('*')
        .order('priority', { ascending: false });
    if (widgetsError) {
        console.error('[MobileWidgets] Could not load widgets:', widgetsError);
        const missingTable = widgetsError.code === '42P01' || widgetsError.code === 'PGRST205';
        return NextResponse.json({
            error: missingTable
                ? 'Mobile widget storage is missing. Run supabase/MOBILE_WIDGETS_MIGRATION.sql in Supabase.'
                : `Could not load mobile widgets: ${widgetsError.message}`
        }, { status: 500 });
    }

    const widgetIds = (widgets || []).map(widget => String(widget.id));
    const installEventQueries = [
        ['promptViews', 'install_prompt_viewed'],
        ['promptClicks', 'install_prompt_clicked'],
        ['promptDismissals', 'install_prompt_dismissed']
    ] as const;
    const [productsResult, installResult, installFunnelResults, widgetStats] = await Promise.all([
        database.from('products').select('id, name, image_url').limit(100),
        database.from('analytics_events').select('id', { count: 'exact', head: true })
            .eq('event_name', 'app_installed')
            .filter('payload->>source', 'in', '(install_prompt,standalone_launch)'),
        Promise.all(installEventQueries.map(([, eventName]) => database.from('analytics_events')
            .select('id', { count: 'exact', head: true })
            .eq('event_name', eventName))),
        Promise.all(widgetIds.map(id => loadWidgetAttributionStats(database, id)))
    ]);

    if (productsResult.error) {
        console.error('[MobileWidgets] Could not load products:', productsResult.error);
        return NextResponse.json({ error: `Could not load products: ${productsResult.error.message}` }, { status: 500 });
    }

    const conversions: Record<string, { visits: number; orders: number; revenue: number }> = {};
    let analyticsError: string | null = installResult.error?.message || null;
    const installStats: Record<string, number> = {
        installs: installResult.count || 0,
        promptViews: 0,
        promptClicks: 0,
        promptDismissals: 0
    };
    let conversionError: string | null = null;
    let ordersTruncated = false;
    if (installResult.error) console.error('[MobileWidgets] Could not load PWA install completions:', installResult.error);
    for (let index = 0; index < installFunnelResults.length; index++) {
        const result = installFunnelResults[index];
        const [key] = installEventQueries[index];
        if (result.error) {
            console.error('[MobileWidgets] Could not load install prompt analytics:', result.error);
            analyticsError = analyticsError || result.error.message;
        } else {
            installStats[key] = result.count || 0;
        }
    }
    for (let index = 0; index < widgetIds.length; index++) {
        const result = widgetStats[index];
        conversions[widgetIds[index]] = result.stats;
        analyticsError = analyticsError || result.analyticsError;
        conversionError = conversionError || result.conversionError;
        ordersTruncated ||= result.truncated;
    }

    return NextResponse.json({
        widgets: widgets || [],
        products: productsResult.data || [],
        conversions,
        conversionError,
        installStats,
        analyticsError,
        ordersTruncated
    });
}

export async function POST(request: Request) {
    if (!await authorizeAdmin()) {
        return NextResponse.json({ error: 'Admin access required.' }, { status: 401 });
    }

    let body: Record<string, unknown>;
    try {
        body = await request.json() as Record<string, unknown>;
    } catch {
        return NextResponse.json({ error: 'A valid mobile widget is required.' }, { status: 400 });
    }

    const title = typeof body.title === 'string' ? body.title.trim() : '';
    const contentType = body.content_type;
    const status = body.status;
    const priority = body.priority;
    const targetSegment = body.target_segment;
    const startAt = typeof body.start_at === 'string' ? new Date(body.start_at) : null;
    const allowedContentTypes = ['PRODUCT', 'TRENDING', 'ANNOUNCEMENT', 'ORDER'];
    const allowedStatuses = ['DRAFT', 'PUBLISHED', 'SCHEDULED', 'INACTIVE'];
    if (!title || !allowedContentTypes.includes(String(contentType))
        || !allowedStatuses.includes(String(status))
        || typeof priority !== 'number' || !Number.isInteger(priority)
        || typeof targetSegment !== 'string'
        || !startAt || !Number.isFinite(startAt.getTime())) {
        return NextResponse.json({ error: 'Enter a title, valid content type, status, priority, audience, and start time.' }, { status: 400 });
    }

    const expiresAt = body.expires_at === null || body.expires_at === ''
        ? null
        : typeof body.expires_at === 'string' && Number.isFinite(new Date(body.expires_at).getTime())
            ? new Date(body.expires_at).toISOString()
            : undefined;
    if (expiresAt === undefined) {
        return NextResponse.json({ error: 'Enter a valid expiry time or leave it empty.' }, { status: 400 });
    }

    const database = getAdminDatabase();
    if (!database) {
        return NextResponse.json({ error: 'Mobile widget database access is not configured on the server.' }, { status: 500 });
    }

    const payload = {
        ...(typeof body.id === 'string' ? { id: body.id } : {}),
        title,
        description: typeof body.description === 'string' ? body.description : '',
        content_type: contentType,
        image_url: typeof body.image_url === 'string' && body.image_url.trim() ? body.image_url.trim() : null,
        product_id: typeof body.product_id === 'string' && body.product_id ? body.product_id : null,
        cta_label: typeof body.cta_label === 'string' && body.cta_label.trim() ? body.cta_label.trim() : 'EXPLORE',
        deep_link: typeof body.deep_link === 'string' && body.deep_link.trim() ? body.deep_link.trim() : null,
        status,
        priority,
        target_segment: targetSegment,
        start_at: startAt.toISOString(),
        expires_at: expiresAt,
        updated_at: new Date().toISOString()
    };

    const { data, error } = await database
        .from('mobile_app_widgets')
        .upsert(payload)
        .select('*')
        .single();
    if (error) {
        console.error('[MobileWidgets] Could not save widget:', error);
        return NextResponse.json({ error: `Could not save mobile widget: ${error.message}` }, { status: 500 });
    }

    return NextResponse.json({ widget: data });
}

export async function DELETE(request: Request) {
    if (!await authorizeAdmin()) {
        return NextResponse.json({ error: 'Admin access required.' }, { status: 401 });
    }

    const id = new URL(request.url).searchParams.get('id');
    if (!id) return NextResponse.json({ error: 'A widget ID is required.' }, { status: 400 });

    const database = getAdminDatabase();
    if (!database) {
        return NextResponse.json({ error: 'Mobile widget database access is not configured on the server.' }, { status: 500 });
    }

    const { data, error } = await database
        .from('mobile_app_widgets')
        .delete()
        .eq('id', id)
        .select('id')
        .maybeSingle();
    if (error) {
        console.error('[MobileWidgets] Could not delete widget:', error);
        return NextResponse.json({ error: `Could not delete mobile widget: ${error.message}` }, { status: 500 });
    }
    if (!data) return NextResponse.json({ error: 'Mobile widget was not found.' }, { status: 404 });

    return NextResponse.json({ success: true });
}
