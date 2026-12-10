-- Merchant-curated in-app offers for consented customers with a completed
-- order at that specific merchant location.
-- Apply FINAL_ESTABLISHMENT_SQL.sql, MERCHANT_OPERATIONS_MIGRATION.sql,
-- OPERATIONAL_FEATURES_MIGRATION.sql, CRM_CONSENT_MESSAGING_MIGRATION.sql,
-- MERCHANT_EVENTS_AUDIENCES_MIGRATION.sql,
-- MERCHANT_APPLICATION_ACCOUNT_LINK_MIGRATION.sql, and
-- MERCHANT_PILOT_BILLING_MIGRATION.sql before this migration.

BEGIN;

DO $$
DECLARE
    missing_relations TEXT[];
BEGIN
    SELECT array_agg(required_relation ORDER BY required_relation)
    INTO missing_relations
    FROM unnest(ARRAY[
        'public.merchant_applications',
        'public.merchant_fulfillment_events',
        'public.user_consent',
        'public.user_notifications',
        'public.merchant_pilot_enrollments',
        'public.merchant_pilot_invoices'
    ]) AS required(required_relation)
    WHERE to_regclass(required_relation) IS NULL;

    IF coalesce(array_length(missing_relations, 1), 0) > 0 THEN
        RAISE EXCEPTION 'Merchant offer prerequisites are missing: %', array_to_string(missing_relations, ', ')
            USING HINT = 'Apply FINAL_ESTABLISHMENT_SQL.sql, MERCHANT_OPERATIONS_MIGRATION.sql, OPERATIONAL_FEATURES_MIGRATION.sql, CRM_CONSENT_MESSAGING_MIGRATION.sql, MERCHANT_EVENTS_AUDIENCES_MIGRATION.sql, MERCHANT_APPLICATION_ACCOUNT_LINK_MIGRATION.sql, and MERCHANT_PILOT_BILLING_MIGRATION.sql before this migration.';
    END IF;
    IF NOT EXISTS (
        SELECT 1
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'user_consent'
          AND column_name = 'in_app_marketing'
    ) THEN
        RAISE EXCEPTION 'Merchant offer prerequisite is missing: public.user_consent.in_app_marketing.'
            USING HINT = 'Apply CRM_CONSENT_MESSAGING_MIGRATION.sql before this migration.';
    END IF;
END;
$$;

-- Ensure older databases have the audience-group table before adding offers.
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

CREATE INDEX IF NOT EXISTS merchant_customer_groups_location_idx
    ON public.merchant_customer_groups (application_id, created_at DESC);
ALTER TABLE public.merchant_customer_groups ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.merchant_customer_groups FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.merchant_customer_groups TO service_role;

CREATE TABLE IF NOT EXISTS public.merchant_promoted_offers (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    application_id UUID NOT NULL REFERENCES public.merchant_applications(id) ON DELETE RESTRICT,
    audience_group_id UUID REFERENCES public.merchant_customer_groups(id) ON DELETE RESTRICT,
    title TEXT NOT NULL CHECK (char_length(trim(title)) BETWEEN 3 AND 120),
    message TEXT NOT NULL CHECK (char_length(trim(message)) BETWEEN 10 AND 500),
    offer_code TEXT CHECK (offer_code IS NULL OR char_length(trim(offer_code)) BETWEEN 1 AND 40),
    terms TEXT CHECK (terms IS NULL OR char_length(terms) <= 500),
    expires_at TIMESTAMPTZ NOT NULL,
    status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'cancelled')),
    published_at TIMESTAMPTZ,
    recipient_count INTEGER NOT NULL DEFAULT 0 CHECK (recipient_count >= 0),
    created_by UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS merchant_promoted_offers_location_idx
    ON public.merchant_promoted_offers (application_id, expires_at DESC);

CREATE TABLE IF NOT EXISTS public.merchant_promoted_offer_deliveries (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    offer_id UUID NOT NULL REFERENCES public.merchant_promoted_offers(id) ON DELETE RESTRICT,
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    notification_id UUID REFERENCES public.user_notifications(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (offer_id, user_id)
);

CREATE INDEX IF NOT EXISTS merchant_promoted_offer_deliveries_offer_idx
    ON public.merchant_promoted_offer_deliveries (offer_id, created_at DESC);

CREATE OR REPLACE FUNCTION public.merchant_customer_behavior_snapshot(p_application_id UUID)
RETURNS JSONB
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
    WITH merchant_orders AS (
        SELECT DISTINCT order_record.id, order_record.user_id, order_record.total_price, order_record.created_at
        FROM public.orders AS order_record
        JOIN public.merchant_fulfillment_events AS fulfillment
          ON fulfillment.order_id = order_record.id
         AND fulfillment.application_id = p_application_id
        WHERE order_record.user_id IS NOT NULL
          AND lower(COALESCE(order_record.status, '')) IN ('paid', 'delivered')
          AND order_record.created_at >= now() - INTERVAL '30 days'
    ),
    opted_in_orders AS (
        SELECT merchant_orders.*
        FROM merchant_orders
        JOIN public.user_consent AS consent
          ON consent.user_id = merchant_orders.user_id
         AND consent.marketing = true
         AND consent.in_app_marketing = true
    ),
    customer_totals AS (
        SELECT user_id,
               count(*)::INTEGER AS order_count,
               sum(total_price) AS spend_ksh
        FROM opted_in_orders
        GROUP BY user_id
    ),
    customer_rollup AS (
        SELECT count(*)::INTEGER AS customer_count,
               count(*) FILTER (WHERE order_count >= 2)::INTEGER AS repeat_customer_count,
               coalesce(sum(order_count), 0)::INTEGER AS order_count,
               coalesce(avg(order_count), 0)::NUMERIC AS avg_orders_per_customer,
               coalesce(avg(spend_ksh), 0)::NUMERIC AS avg_customer_spend_ksh
        FROM customer_totals
    ),
    hourly_rollup AS (
        SELECT extract(hour FROM (created_at AT TIME ZONE 'Africa/Nairobi'))::INTEGER AS order_hour,
               count(DISTINCT id)::INTEGER AS orders,
               count(DISTINCT user_id)::INTEGER AS customers
        FROM opted_in_orders
        GROUP BY 1
    )
    SELECT jsonb_build_object(
        'windowDays', 30,
        'eligibleCustomers', customer_count,
        'completedOrders', order_count,
        'repeatCustomers', CASE WHEN customer_count >= 5 THEN repeat_customer_count ELSE NULL END,
        'repeatCustomerRatePercent', CASE
            WHEN customer_count >= 5 THEN round(repeat_customer_count * 100.0 / customer_count, 1)
            ELSE NULL
        END,
        'averageOrdersPerCustomer', CASE
            WHEN customer_count >= 5 THEN round(avg_orders_per_customer, 1)
            ELSE NULL
        END,
        'averageSpendPerCustomerKsh', CASE
            WHEN customer_count >= 5 THEN round(avg_customer_spend_ksh, 2)
            ELSE NULL
        END,
        'busiestOrderHour', (
            SELECT lpad(order_hour::TEXT, 2, '0') || ':00'
            FROM hourly_rollup
            WHERE orders >= 5 AND customers >= 5
            ORDER BY orders DESC, order_hour
            LIMIT 1
        ),
        'suppressedForPrivacy', customer_count < 5
    )
    FROM customer_rollup;
$$;

ALTER TABLE public.merchant_promoted_offers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.merchant_promoted_offer_deliveries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.merchant_promoted_offers, public.merchant_promoted_offer_deliveries FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.merchant_promoted_offers, public.merchant_promoted_offer_deliveries TO service_role;

CREATE OR REPLACE FUNCTION public.publish_merchant_promoted_offer(
    p_application_id UUID,
    p_offer_id UUID
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
    offer_row public.merchant_promoted_offers%ROWTYPE;
    group_rules public.merchant_customer_groups%ROWTYPE;
    created_notifications INTEGER;
BEGIN
    SELECT * INTO offer_row
    FROM public.merchant_promoted_offers
    WHERE id = p_offer_id AND application_id = p_application_id
    FOR UPDATE;
    IF NOT FOUND OR offer_row.status <> 'draft' THEN
        RAISE EXCEPTION 'Only a draft offer at this business location can be published.';
    END IF;
    IF offer_row.expires_at <= now() THEN
        RAISE EXCEPTION 'Set the offer expiry to a future time before publishing.';
    END IF;
    IF offer_row.audience_group_id IS NOT NULL THEN
        SELECT * INTO group_rules
        FROM public.merchant_customer_groups
        WHERE id = offer_row.audience_group_id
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
        WHERE offer_row.audience_group_id IS NULL
           OR (totals.spend_ksh >= group_rules.spend_min_ksh
               AND totals.orders_count >= group_rules.orders_min
               AND (group_rules.last_order_days IS NULL
                   OR totals.last_order_at >= now() - make_interval(days => group_rules.last_order_days)))
    ),
    new_notifications AS (
        INSERT INTO public.user_notifications (user_id, title, message, icon, style, action_url)
        SELECT opted_in.user_id,
               offer_row.title,
               left(concat_ws(E'\n',
                   offer_row.message,
                   CASE WHEN offer_row.offer_code IS NOT NULL THEN 'Offer code: ' || offer_row.offer_code END,
                   NULLIF(trim(offer_row.terms), ''),
                   'Offer ends ' || to_char(offer_row.expires_at AT TIME ZONE 'Africa/Nairobi', 'DD Mon, HH24:MI')
               ), 500),
               'tag',
               'merchant_offer',
               NULL
        FROM opted_in_customers AS opted_in
        RETURNING id, user_id
    ),
    new_deliveries AS (
        INSERT INTO public.merchant_promoted_offer_deliveries (offer_id, user_id, notification_id)
        SELECT p_offer_id, notifications.user_id, notifications.id
        FROM new_notifications AS notifications
        RETURNING user_id
    )
    SELECT count(*)::INTEGER INTO created_notifications
    FROM new_deliveries;

    UPDATE public.merchant_promoted_offers
    SET status = 'published',
        published_at = now(),
        recipient_count = created_notifications,
        updated_at = now()
    WHERE id = p_offer_id;
    RETURN created_notifications;
END;
$$;

REVOKE ALL ON FUNCTION public.publish_merchant_promoted_offer(UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.publish_merchant_promoted_offer(UUID, UUID) TO service_role;
REVOKE ALL ON FUNCTION public.merchant_customer_behavior_snapshot(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.merchant_customer_behavior_snapshot(UUID) TO service_role;

COMMIT;
NOTIFY pgrst, 'reload schema';
