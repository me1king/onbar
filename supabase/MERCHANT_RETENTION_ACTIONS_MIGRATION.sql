-- Consent-aware merchant retention cohorts and aggregate post-outreach offer outcomes.
-- Apply after MERCHANT_EVENTS_AUDIENCES_MIGRATION.sql and
-- MERCHANT_PROMOTED_OFFERS_MIGRATION.sql, which themselves require merchant
-- operations, CRM consent, and merchant pilot billing migrations.

BEGIN;

DO $$
BEGIN
    IF to_regclass('public.merchant_customer_groups') IS NULL
       OR to_regclass('public.merchant_promoted_events') IS NULL
       OR to_regclass('public.merchant_promoted_offers') IS NULL
       OR to_regclass('public.merchant_promoted_event_deliveries') IS NULL
       OR to_regclass('public.merchant_promoted_offer_deliveries') IS NULL
       OR to_regclass('public.merchant_fulfillment_events') IS NULL
       OR to_regclass('public.orders') IS NULL
       OR to_regclass('public.user_consent') IS NULL THEN
        RAISE EXCEPTION 'Merchant retention actions require the existing consent-gated events and offers flow.'
            USING HINT = 'Apply MERCHANT_EVENTS_AUDIENCES_MIGRATION.sql and MERCHANT_PROMOTED_OFFERS_MIGRATION.sql first.';
    END IF;
    IF NOT EXISTS (
        SELECT 1
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'user_consent'
          AND column_name = 'marketing'
    ) OR NOT EXISTS (
        SELECT 1
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'user_consent'
          AND column_name = 'in_app_marketing'
    ) THEN
        RAISE EXCEPTION 'Merchant retention actions require both marketing consent flags.'
            USING HINT = 'Apply CRM_CONSENT_MESSAGING_MIGRATION.sql before merchant event and offer migrations.';
    END IF;
END;
$$;

ALTER TABLE public.merchant_customer_groups
    ADD COLUMN IF NOT EXISTS cohort_type TEXT NOT NULL DEFAULT 'standard';

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conrelid = 'public.merchant_customer_groups'::regclass
          AND conname = 'merchant_customer_groups_cohort_type_check'
    ) THEN
        ALTER TABLE public.merchant_customer_groups
            ADD CONSTRAINT merchant_customer_groups_cohort_type_check
            CHECK (cohort_type IN ('standard', 'lapsed', 'repeat_buyer'));
    END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.merchant_customer_group_matches(
    p_application_id UUID,
    p_group_id UUID,
    p_spend_ksh NUMERIC,
    p_orders_count BIGINT,
    p_last_order_at TIMESTAMPTZ
)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
    group_rules public.merchant_customer_groups%ROWTYPE;
BEGIN
    IF p_group_id IS NULL THEN
        RETURN TRUE;
    END IF;
    SELECT * INTO group_rules
    FROM public.merchant_customer_groups
    WHERE id = p_group_id
      AND application_id = p_application_id;
    IF NOT FOUND THEN
        RETURN FALSE;
    END IF;

    IF group_rules.cohort_type = 'lapsed' THEN
        RETURN p_orders_count >= 1
           AND p_last_order_at < now() - INTERVAL '30 days'
           AND p_last_order_at >= now() - INTERVAL '180 days';
    ELSIF group_rules.cohort_type = 'repeat_buyer' THEN
        RETURN p_orders_count >= 2;
    END IF;

    RETURN p_spend_ksh >= group_rules.spend_min_ksh
       AND p_orders_count >= group_rules.orders_min
       AND (group_rules.last_order_days IS NULL
            OR p_last_order_at >= now() - make_interval(days => group_rules.last_order_days));
END;
$$;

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
BEGIN
    IF p_group_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.merchant_customer_groups
        WHERE id = p_group_id AND application_id = p_application_id
    ) THEN
        RAISE EXCEPTION 'Choose a customer group belonging to this business location.';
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
         AND consent.marketing = TRUE
         AND consent.in_app_marketing = TRUE
        WHERE public.merchant_customer_group_matches(
            p_application_id, p_group_id, totals.spend_ksh, totals.orders_count, totals.last_order_at
        )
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
    IF promoted_event.audience_group_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.merchant_customer_groups
        WHERE id = promoted_event.audience_group_id AND application_id = p_application_id
    ) THEN
        RAISE EXCEPTION 'Choose a customer group belonging to this business location.';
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
         AND consent.marketing = TRUE
         AND consent.in_app_marketing = TRUE
        WHERE public.merchant_customer_group_matches(
            p_application_id,
            promoted_event.audience_group_id,
            totals.spend_ksh,
            totals.orders_count,
            totals.last_order_at
        )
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
    IF offer_row.audience_group_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.merchant_customer_groups
        WHERE id = offer_row.audience_group_id AND application_id = p_application_id
    ) THEN
        RAISE EXCEPTION 'Choose a customer group belonging to this business location.';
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
         AND consent.marketing = TRUE
         AND consent.in_app_marketing = TRUE
        WHERE public.merchant_customer_group_matches(
            p_application_id,
            offer_row.audience_group_id,
            totals.spend_ksh,
            totals.orders_count,
            totals.last_order_at
        )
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

CREATE OR REPLACE FUNCTION public.merchant_offer_post_outreach_snapshot(p_application_id UUID)
RETURNS TABLE (
    offer_id UUID,
    eligible_recipients INTEGER,
    post_outreach_customers INTEGER,
    post_outreach_orders INTEGER,
    suppressed_for_privacy BOOLEAN
)
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
    WITH published_offers AS (
        SELECT id, published_at
        FROM public.merchant_promoted_offers
        WHERE application_id = p_application_id
          AND status = 'published'
          AND published_at IS NOT NULL
    ),
    eligible_recipients AS (
        SELECT DISTINCT delivery.offer_id, delivery.user_id
        FROM public.merchant_promoted_offer_deliveries AS delivery
        JOIN published_offers AS offer ON offer.id = delivery.offer_id
        JOIN public.user_consent AS consent
          ON consent.user_id = delivery.user_id
         AND consent.marketing = TRUE
         AND consent.in_app_marketing = TRUE
    ),
    recipient_totals AS (
        SELECT offer.id AS offer_id,
               count(DISTINCT recipient.user_id)::INTEGER AS eligible_recipients
        FROM published_offers AS offer
        LEFT JOIN eligible_recipients AS recipient ON recipient.offer_id = offer.id
        GROUP BY offer.id
    ),
    outcome_totals AS (
        SELECT offer.id AS offer_id,
               count(DISTINCT recipient.user_id)::INTEGER AS post_outreach_customers,
               count(DISTINCT order_record.id)::INTEGER AS post_outreach_orders
        FROM published_offers AS offer
        LEFT JOIN eligible_recipients AS recipient ON recipient.offer_id = offer.id
        LEFT JOIN public.merchant_fulfillment_events AS fulfillment
          ON fulfillment.application_id = p_application_id
        LEFT JOIN public.orders AS order_record
          ON order_record.id = fulfillment.order_id
         AND order_record.user_id = recipient.user_id
         AND order_record.created_at > offer.published_at
         AND lower(COALESCE(order_record.status, '')) IN ('paid', 'delivered')
        GROUP BY offer.id
    )
    SELECT recipients.offer_id,
           CASE WHEN recipients.eligible_recipients >= 5 THEN recipients.eligible_recipients ELSE NULL END,
           CASE WHEN recipients.eligible_recipients >= 5 THEN outcomes.post_outreach_customers ELSE NULL END,
           CASE WHEN recipients.eligible_recipients >= 5 THEN outcomes.post_outreach_orders ELSE NULL END,
           recipients.eligible_recipients < 5
    FROM recipient_totals AS recipients
    JOIN outcome_totals AS outcomes USING (offer_id);
$$;

REVOKE ALL ON FUNCTION public.merchant_customer_group_matches(UUID, UUID, NUMERIC, BIGINT, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.count_merchant_event_audience(UUID, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.publish_merchant_promoted_event(UUID, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.publish_merchant_promoted_offer(UUID, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.merchant_offer_post_outreach_snapshot(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.merchant_customer_group_matches(UUID, UUID, NUMERIC, BIGINT, TIMESTAMPTZ) TO service_role;
GRANT EXECUTE ON FUNCTION public.count_merchant_event_audience(UUID, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.publish_merchant_promoted_event(UUID, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.publish_merchant_promoted_offer(UUID, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.merchant_offer_post_outreach_snapshot(UUID) TO service_role;

COMMIT;
NOTIFY pgrst, 'reload schema';
