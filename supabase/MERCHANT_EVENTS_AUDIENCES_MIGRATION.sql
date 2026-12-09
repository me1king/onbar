-- Merchant event promotion and customer groups derived only from opted-in
-- customers with completed orders at that merchant location.
-- Apply after MERCHANT_OPERATIONS_MIGRATION.sql and CRM_CONSENT_MESSAGING_MIGRATION.sql.

BEGIN;

DO $$
BEGIN
    IF to_regclass('public.merchant_applications') IS NULL
       OR to_regclass('public.merchant_fulfillment_events') IS NULL
       OR to_regclass('public.orders') IS NULL
       OR to_regclass('public.user_consent') IS NULL
       OR to_regclass('public.user_notifications') IS NULL THEN
        RAISE EXCEPTION 'Merchant events require merchant orders and CRM consent prerequisites.'
            USING HINT = 'Run MERCHANT_OPERATIONS_MIGRATION.sql and CRM_CONSENT_MESSAGING_MIGRATION.sql first.';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'user_consent'
          AND column_name = 'in_app_marketing'
    ) THEN
        RAISE EXCEPTION 'Merchant events require in-app marketing consent.'
            USING HINT = 'Run CRM_CONSENT_MESSAGING_MIGRATION.sql first.';
    END IF;
END;
$$;

CREATE TABLE IF NOT EXISTS public.merchant_customer_groups (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    application_id UUID NOT NULL REFERENCES public.merchant_applications(id) ON DELETE RESTRICT,
    name TEXT NOT NULL CHECK (char_length(trim(name)) BETWEEN 2 AND 100),
    spend_min_ksh NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (spend_min_ksh >= 0),
    orders_min INTEGER NOT NULL DEFAULT 1 CHECK (orders_min BETWEEN 0 AND 100000),
    last_order_days INTEGER CHECK (last_order_days IS NULL OR last_order_days BETWEEN 1 AND 3650),
    created_by UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (application_id, name)
);

CREATE TABLE IF NOT EXISTS public.merchant_promoted_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    application_id UUID NOT NULL REFERENCES public.merchant_applications(id) ON DELETE RESTRICT,
    audience_group_id UUID REFERENCES public.merchant_customer_groups(id) ON DELETE RESTRICT,
    title TEXT NOT NULL CHECK (char_length(trim(title)) BETWEEN 3 AND 160),
    description TEXT NOT NULL DEFAULT '' CHECK (char_length(description) <= 2000),
    venue_name TEXT NOT NULL CHECK (char_length(trim(venue_name)) BETWEEN 2 AND 180),
    starts_at TIMESTAMPTZ NOT NULL,
    status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'cancelled')),
    published_at TIMESTAMPTZ,
    recipient_count INTEGER NOT NULL DEFAULT 0 CHECK (recipient_count >= 0),
    created_by UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS merchant_customer_groups_location_idx
    ON public.merchant_customer_groups (application_id, created_at DESC);
CREATE INDEX IF NOT EXISTS merchant_promoted_events_location_idx
    ON public.merchant_promoted_events (application_id, starts_at DESC);

CREATE TABLE IF NOT EXISTS public.merchant_promoted_event_deliveries (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    event_id UUID NOT NULL REFERENCES public.merchant_promoted_events(id) ON DELETE RESTRICT,
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    notification_id UUID REFERENCES public.user_notifications(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (event_id, user_id)
);
CREATE INDEX IF NOT EXISTS merchant_event_deliveries_event_idx
    ON public.merchant_promoted_event_deliveries (event_id, created_at DESC);

ALTER TABLE public.merchant_customer_groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.merchant_promoted_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.merchant_promoted_event_deliveries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.merchant_customer_groups, public.merchant_promoted_events,
    public.merchant_promoted_event_deliveries FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.merchant_customer_groups, public.merchant_promoted_events,
    public.merchant_promoted_event_deliveries TO service_role;

CREATE OR REPLACE FUNCTION public.count_merchant_event_audience(
    p_application_id UUID,
    p_group_id UUID DEFAULT NULL
)
RETURNS BIGINT
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
    group_rules public.merchant_customer_groups%ROWTYPE;
BEGIN
    IF p_group_id IS NOT NULL THEN
        SELECT * INTO group_rules
        FROM public.merchant_customer_groups
        WHERE id = p_group_id AND application_id = p_application_id;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Choose a customer group belonging to this business location.';
        END IF;
    END IF;

    RETURN (
        WITH merchant_orders AS (
            SELECT DISTINCT order_record.id, order_record.user_id, order_record.total_price, order_record.created_at
            FROM public.orders AS order_record
            JOIN public.merchant_fulfillment_events AS fulfillment
              ON fulfillment.order_id = order_record.id
             AND fulfillment.application_id = p_application_id
            WHERE order_record.user_id IS NOT NULL
              AND lower(COALESCE(order_record.status, '')) IN ('paid', 'delivered')
        ),
        customer_totals AS (
            SELECT user_id,
                   sum(total_price) AS spend_ksh,
                   count(*) AS orders_count,
                   max(created_at) AS last_order_at
            FROM merchant_orders
            GROUP BY user_id
        )
        SELECT count(*)::BIGINT
        FROM customer_totals AS totals
        JOIN public.user_consent AS consent
          ON consent.user_id = totals.user_id
         AND consent.marketing = true
         AND consent.in_app_marketing = true
        WHERE (p_group_id IS NULL
            OR (totals.spend_ksh >= group_rules.spend_min_ksh
                AND totals.orders_count >= group_rules.orders_min
                AND (group_rules.last_order_days IS NULL
                    OR totals.last_order_at >= now() - make_interval(days => group_rules.last_order_days))))
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.publish_merchant_promoted_event(
    p_application_id UUID,
    p_event_id UUID
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
    promoted_event public.merchant_promoted_events%ROWTYPE;
    group_rules public.merchant_customer_groups%ROWTYPE;
    created_notifications INTEGER;
BEGIN
    SELECT * INTO promoted_event
    FROM public.merchant_promoted_events
    WHERE id = p_event_id AND application_id = p_application_id
    FOR UPDATE;
    IF NOT FOUND OR promoted_event.status <> 'draft' THEN
        RAISE EXCEPTION 'Only a draft event at this business location can be published.';
    END IF;
    IF promoted_event.starts_at <= now() THEN
        RAISE EXCEPTION 'Set the event start time in the future before publishing.';
    END IF;
    IF promoted_event.audience_group_id IS NOT NULL THEN
        SELECT * INTO group_rules
        FROM public.merchant_customer_groups
        WHERE id = promoted_event.audience_group_id
          AND application_id = p_application_id;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Choose a customer group belonging to this business location.';
        END IF;
    END IF;

    WITH merchant_orders AS (
        SELECT DISTINCT order_record.id, order_record.user_id, order_record.total_price, order_record.created_at
        FROM public.orders AS order_record
        JOIN public.merchant_fulfillment_events AS fulfillment
          ON fulfillment.order_id = order_record.id
         AND fulfillment.application_id = p_application_id
        WHERE order_record.user_id IS NOT NULL
          AND lower(COALESCE(order_record.status, '')) IN ('paid', 'delivered')
    ),
    customer_totals AS (
        SELECT user_id,
               sum(total_price) AS spend_ksh,
               count(*) AS orders_count,
               max(created_at) AS last_order_at
        FROM merchant_orders
        GROUP BY user_id
    ),
    opted_in_customers AS (
        SELECT totals.user_id
        FROM customer_totals AS totals
        JOIN public.user_consent AS consent
          ON consent.user_id = totals.user_id
         AND consent.marketing = true
         AND consent.in_app_marketing = true
        WHERE promoted_event.audience_group_id IS NULL
           OR (totals.spend_ksh >= group_rules.spend_min_ksh
               AND totals.orders_count >= group_rules.orders_min
               AND (group_rules.last_order_days IS NULL
                   OR totals.last_order_at >= now() - make_interval(days => group_rules.last_order_days)))
    ),
    new_notifications AS (
        INSERT INTO public.user_notifications (user_id, title, message, icon, style, action_url)
        SELECT opted_in.user_id,
               promoted_event.title,
               left(concat_ws(' - ',
                   NULLIF(trim(promoted_event.description), ''),
                   promoted_event.venue_name,
                   to_char(promoted_event.starts_at AT TIME ZONE 'Africa/Nairobi', 'DD Mon, HH24:MI')
               ), 500),
               'calendar',
               'merchant_event',
               NULL
        FROM opted_in_customers AS opted_in
        RETURNING id, user_id
    ),
    new_deliveries AS (
        INSERT INTO public.merchant_promoted_event_deliveries (event_id, user_id, notification_id)
        SELECT p_event_id, notifications.user_id, notifications.id
        FROM new_notifications AS notifications
        RETURNING user_id
    )
    SELECT count(*)::INTEGER INTO created_notifications
    FROM new_deliveries;

    UPDATE public.merchant_promoted_events
    SET status = 'published',
        published_at = now(),
        recipient_count = created_notifications,
        updated_at = now()
    WHERE id = p_event_id;
    RETURN created_notifications;
END;
$$;

REVOKE ALL ON FUNCTION public.count_merchant_event_audience(UUID, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.publish_merchant_promoted_event(UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.count_merchant_event_audience(UUID, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.publish_merchant_promoted_event(UUID, UUID) TO service_role;

COMMIT;
NOTIFY pgrst, 'reload schema';
