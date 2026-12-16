-- Track merchant campaign codes on checkout orders and report completed delivery matches.
-- Apply after FINAL_ESTABLISHMENT_SQL.sql, MERCHANT_OPERATIONS_MIGRATION.sql,
-- and MERCHANT_PROMOTED_OFFERS_MIGRATION.sql with all of that migration's
-- prerequisites applied.

BEGIN;

DO $$
DECLARE
    missing_relations TEXT[];
BEGIN
    SELECT array_agg(required_relation ORDER BY required_relation)
    INTO missing_relations
    FROM unnest(ARRAY[
        'public.merchant_promoted_offers',
        'public.merchant_applications',
        'public.merchant_fulfillment_events',
        'public.orders'
    ]) AS required(required_relation)
    WHERE to_regclass(required_relation) IS NULL;

    IF coalesce(array_length(missing_relations, 1), 0) > 0 THEN
        RAISE EXCEPTION 'Merchant offer-code attribution prerequisites are missing: %',
            array_to_string(missing_relations, ', ')
            USING HINT = 'Run these first, in order: FINAL_ESTABLISHMENT_SQL.sql, MERCHANT_OPERATIONS_MIGRATION.sql, OPERATIONAL_FEATURES_MIGRATION.sql, CRM_CONSENT_MESSAGING_MIGRATION.sql, MERCHANT_EVENTS_AUDIENCES_MIGRATION.sql, MERCHANT_APPLICATION_ACCOUNT_LINK_MIGRATION.sql, MERCHANT_PILOT_BILLING_MIGRATION.sql, MERCHANT_PROMOTED_OFFERS_MIGRATION.sql. Then rerun this migration.';
    END IF;
END;
$$;

CREATE TABLE IF NOT EXISTS public.merchant_offer_code_redemptions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    offer_id UUID NOT NULL REFERENCES public.merchant_promoted_offers(id) ON DELETE RESTRICT,
    application_id UUID NOT NULL REFERENCES public.merchant_applications(id) ON DELETE RESTRICT,
    order_id BIGINT NOT NULL REFERENCES public.orders(id) ON DELETE RESTRICT,
    user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    recorded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (offer_id, order_id)
);

CREATE INDEX IF NOT EXISTS merchant_offer_code_redemptions_location_idx
    ON public.merchant_offer_code_redemptions (application_id, recorded_at DESC);
CREATE INDEX IF NOT EXISTS merchant_offer_code_redemptions_order_idx
    ON public.merchant_offer_code_redemptions (order_id);

ALTER TABLE public.merchant_offer_code_redemptions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.merchant_offer_code_redemptions FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.merchant_offer_code_redemptions TO service_role;

CREATE OR REPLACE FUNCTION public.merchant_offer_code_attribution_snapshot(p_application_id UUID)
RETURNS TABLE (
    offer_id UUID,
    delivered_attributed_orders INTEGER,
    suppressed_for_privacy BOOLEAN
)
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
    WITH eligible AS (
        SELECT offer.id AS offer_id,
               count(DISTINCT CASE
                   WHEN fulfillment.order_id IS NOT NULL THEN redemption.order_id
               END)::INTEGER AS delivered_orders
        FROM public.merchant_promoted_offers AS offer
        LEFT JOIN public.merchant_offer_code_redemptions AS redemption
          ON redemption.offer_id = offer.id
         AND redemption.application_id = offer.application_id
        LEFT JOIN public.merchant_fulfillment_events AS fulfillment
          ON fulfillment.application_id = redemption.application_id
         AND fulfillment.order_id = redemption.order_id
         AND fulfillment.event_type = 'delivered'
        WHERE offer.application_id = p_application_id
          AND offer.offer_code IS NOT NULL
        GROUP BY offer.id
    )
    SELECT eligible.offer_id,
           CASE WHEN eligible.delivered_orders >= 5 THEN eligible.delivered_orders ELSE NULL END,
           eligible.delivered_orders < 5
    FROM eligible;
$$;

REVOKE ALL ON FUNCTION public.merchant_offer_code_attribution_snapshot(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.merchant_offer_code_attribution_snapshot(UUID) TO service_role;

COMMIT;
NOTIFY pgrst, 'reload schema';
