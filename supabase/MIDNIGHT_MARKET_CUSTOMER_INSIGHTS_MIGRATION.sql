-- Consent-gated, merchant-scoped product interest insights and in-app offers.
-- Apply after MIDNIGHT_MARKET_FOUNDATION.sql,
-- MIDNIGHT_MARKET_MERCHANT_STUDIO_MIGRATION.sql, and CRM_CONSENT_MESSAGING_MIGRATION.sql.

BEGIN;

DO $$
BEGIN
  IF to_regclass('public.mm_products') IS NULL
     OR to_regclass('public.mm_product_variants') IS NULL
     OR to_regclass('public.mm_merchant_memberships') IS NULL
     OR to_regclass('public.user_consent') IS NULL
     OR to_regclass('public.customer_consent_audit') IS NULL
     OR to_regclass('public.user_notifications') IS NULL THEN
    RAISE EXCEPTION 'Midnight Market customer insights prerequisites are missing.'
      USING HINT = 'Apply the Midnight Market foundation, Merchant Studio, and CRM consent migrations first.';
  END IF;
END;
$$;

ALTER TABLE public.user_consent
  ADD COLUMN IF NOT EXISTS merchant_personalization BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public.customer_consent_audit
  DROP CONSTRAINT IF EXISTS customer_consent_audit_channel_check;
ALTER TABLE public.customer_consent_audit
  ADD CONSTRAINT customer_consent_audit_channel_check
  CHECK (channel IN ('in_app_marketing', 'merchant_personalization'));

CREATE TABLE IF NOT EXISTS public.mm_customer_product_visits (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  merchant_id UUID NOT NULL REFERENCES public.mm_merchants(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES public.mm_products(id) ON DELETE CASCADE,
  variant_id UUID NOT NULL REFERENCES public.mm_product_variants(id) ON DELETE CASCADE,
  visit_key UUID NOT NULL,
  price_minor BIGINT NOT NULL CHECK (price_minor > 0),
  max_scroll_pct SMALLINT NOT NULL DEFAULT 0 CHECK (max_scroll_pct BETWEEN 0 AND 100),
  active_time_ms INTEGER NOT NULL DEFAULT 0 CHECK (active_time_ms BETWEEN 0 AND 600000),
  visited_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, visit_key)
);

CREATE INDEX IF NOT EXISTS mm_customer_product_visits_merchant_time_idx
  ON public.mm_customer_product_visits (merchant_id, visited_at DESC);
CREATE INDEX IF NOT EXISTS mm_customer_product_visits_product_time_idx
  ON public.mm_customer_product_visits (merchant_id, product_id, visited_at DESC);
CREATE INDEX IF NOT EXISTS mm_customer_product_visits_user_idx
  ON public.mm_customer_product_visits (user_id, visited_at DESC);
CREATE INDEX IF NOT EXISTS mm_customer_product_visits_visited_at_idx
  ON public.mm_customer_product_visits (visited_at);

CREATE TABLE IF NOT EXISTS public.mm_product_interest_offers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id UUID NOT NULL REFERENCES public.mm_merchants(id) ON DELETE CASCADE,
  target_product_id UUID NOT NULL REFERENCES public.mm_products(id) ON DELETE CASCADE,
  created_by UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  title TEXT NOT NULL CHECK (length(trim(title)) BETWEEN 3 AND 120),
  message TEXT NOT NULL CHECK (length(trim(message)) BETWEEN 10 AND 500),
  offer_code TEXT CHECK (offer_code IS NULL OR length(offer_code) <= 40),
  expires_at TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'expired')),
  recipient_count INTEGER CHECK (recipient_count IS NULL OR recipient_count >= 5),
  published_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS mm_product_interest_offers_merchant_created_idx
  ON public.mm_product_interest_offers (merchant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.mm_product_interest_offer_deliveries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  offer_id UUID NOT NULL REFERENCES public.mm_product_interest_offers(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  notification_id UUID NOT NULL UNIQUE REFERENCES public.user_notifications(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (offer_id, user_id)
);

CREATE INDEX IF NOT EXISTS mm_product_interest_offer_deliveries_user_idx
  ON public.mm_product_interest_offer_deliveries (user_id, created_at DESC);

ALTER TABLE public.mm_customer_product_visits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mm_product_interest_offers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mm_product_interest_offer_deliveries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.mm_customer_product_visits,
  public.mm_product_interest_offers,
  public.mm_product_interest_offer_deliveries FROM anon, authenticated;
GRANT ALL ON TABLE public.mm_customer_product_visits,
  public.mm_product_interest_offers,
  public.mm_product_interest_offer_deliveries TO service_role;

CREATE OR REPLACE FUNCTION public.save_customer_merchant_personalization(
  p_enabled BOOLEAN,
  p_source TEXT DEFAULT 'profile'
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_previous BOOLEAN;
  v_source TEXT := left(COALESCE(NULLIF(trim(p_source), ''), 'profile'), 80);
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Sign in to update merchant personalization preferences.';
  END IF;
  IF p_enabled IS NULL THEN
    RAISE EXCEPTION 'A merchant personalization preference is required.';
  END IF;

  SELECT consent.merchant_personalization
    INTO v_previous
    FROM public.user_consent AS consent
   WHERE consent.user_id = v_user_id
   FOR UPDATE;

  INSERT INTO public.user_consent (
    user_id, merchant_personalization, consent_source, consent_policy_version, updated_at
  )
  VALUES (v_user_id, p_enabled, v_source, 'mm-product-insights-v1', now())
  ON CONFLICT (user_id) DO UPDATE
    SET merchant_personalization = EXCLUDED.merchant_personalization,
        consent_source = EXCLUDED.consent_source,
        consent_policy_version = EXCLUDED.consent_policy_version,
        updated_at = now();

  IF v_previous IS DISTINCT FROM p_enabled THEN
    INSERT INTO public.customer_consent_audit (
      user_id, channel, granted, source, policy_version
    )
    VALUES (v_user_id, 'merchant_personalization', p_enabled, v_source, 'mm-product-insights-v1');
  END IF;

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.save_customer_merchant_personalization(BOOLEAN, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_customer_merchant_personalization(BOOLEAN, TEXT) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.mm_purge_customer_product_visits()
RETURNS BIGINT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_deleted BIGINT;
BEGIN
  DELETE FROM public.mm_customer_product_visits
   WHERE visited_at < now() - interval '90 days';
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  DELETE FROM public.user_notifications AS notification
   USING public.mm_product_interest_offer_deliveries AS delivery,
         public.mm_product_interest_offers AS offer
   WHERE delivery.notification_id = notification.id
     AND delivery.offer_id = offer.id
     AND offer.expires_at <= now();
  DELETE FROM public.mm_product_interest_offer_deliveries AS delivery
   USING public.mm_product_interest_offers AS offer
   WHERE delivery.offer_id = offer.id
     AND offer.expires_at <= now();
  UPDATE public.mm_product_interest_offers
     SET status = 'expired'
   WHERE expires_at <= now()
     AND status IN ('draft', 'published');
  RETURN v_deleted;
END;
$$;

REVOKE ALL ON FUNCTION public.mm_purge_customer_product_visits() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mm_purge_customer_product_visits() TO service_role;

CREATE OR REPLACE FUNCTION public.mm_handle_customer_insights_consent_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.analytics IS DISTINCT FROM TRUE
     OR NEW.merchant_personalization IS DISTINCT FROM TRUE THEN
    DELETE FROM public.mm_customer_product_visits
     WHERE user_id = NEW.user_id;
  END IF;

  IF NEW.analytics IS DISTINCT FROM TRUE
     OR NEW.merchant_personalization IS DISTINCT FROM TRUE
     OR NEW.marketing IS DISTINCT FROM TRUE
     OR NEW.in_app_marketing IS DISTINCT FROM TRUE THEN
    DELETE FROM public.user_notifications AS notification
     USING public.mm_product_interest_offer_deliveries AS delivery
     WHERE delivery.user_id = NEW.user_id
       AND notification.id = delivery.notification_id;
    DELETE FROM public.mm_product_interest_offer_deliveries
     WHERE user_id = NEW.user_id;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS mm_customer_insights_consent_changed ON public.user_consent;
CREATE TRIGGER mm_customer_insights_consent_changed
AFTER INSERT OR UPDATE OF analytics, merchant_personalization, marketing, in_app_marketing
ON public.user_consent
FOR EACH ROW
EXECUTE FUNCTION public.mm_handle_customer_insights_consent_change();

CREATE OR REPLACE FUNCTION public.mm_merchant_customer_interest_snapshot(p_merchant_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_snapshot JSONB;
BEGIN
  WITH eligible_visits AS (
    SELECT visit.user_id, visit.product_id, visit.price_minor,
           visit.max_scroll_pct, visit.active_time_ms, visit.visited_at,
           product.name AS product_name, product.category_id,
           category.name AS category_name
      FROM public.mm_customer_product_visits AS visit
      JOIN public.mm_products AS product ON product.id = visit.product_id
      LEFT JOIN public.mm_categories AS category ON category.id = product.category_id
      JOIN public.user_consent AS consent
        ON consent.user_id = visit.user_id
       AND consent.analytics = TRUE
       AND consent.merchant_personalization = TRUE
     WHERE visit.merchant_id = p_merchant_id
       AND visit.visited_at >= now() - interval '30 days'
  ),
  totals AS (
    SELECT count(DISTINCT user_id)::INTEGER AS customers,
           count(*)::INTEGER AS visits,
           avg(active_time_ms)::INTEGER AS avg_active_time_ms,
           avg(max_scroll_pct)::INTEGER AS avg_scroll_pct,
           min(price_minor)::BIGINT AS min_price_minor,
           max(price_minor)::BIGINT AS max_price_minor
      FROM eligible_visits
  ),
  products AS (
    SELECT product_id, product_name,
           count(*)::INTEGER AS visits,
           count(DISTINCT user_id)::INTEGER AS customers,
           avg(active_time_ms)::INTEGER AS avg_active_time_ms,
           avg(max_scroll_pct)::INTEGER AS avg_scroll_pct,
           min(price_minor)::BIGINT AS min_price_minor,
           max(price_minor)::BIGINT AS max_price_minor
      FROM eligible_visits
     GROUP BY product_id, product_name
    HAVING count(DISTINCT user_id) >= 5
     ORDER BY count(DISTINCT user_id) DESC, count(*) DESC
     LIMIT 10
  ),
  categories AS (
    SELECT category_id, category_name,
           count(*)::INTEGER AS visits,
           count(DISTINCT user_id)::INTEGER AS customers
      FROM eligible_visits
     WHERE category_id IS NOT NULL
     GROUP BY category_id, category_name
    HAVING count(DISTINCT user_id) >= 5
     ORDER BY count(DISTINCT user_id) DESC, count(*) DESC
     LIMIT 8
  )
  SELECT jsonb_build_object(
    'periodDays', 30,
    'suppressedForPrivacy', totals.customers < 5,
    'eligibleCustomers', CASE WHEN totals.customers >= 5 THEN totals.customers END,
    'visits', CASE WHEN totals.customers >= 5 THEN totals.visits END,
    'averageActiveTimeMs', CASE WHEN totals.customers >= 5 THEN totals.avg_active_time_ms END,
    'averageScrollPercent', CASE WHEN totals.customers >= 5 THEN totals.avg_scroll_pct END,
    'viewedPriceRangeMinor', CASE WHEN totals.customers >= 5
      THEN jsonb_build_object('minimum', totals.min_price_minor, 'maximum', totals.max_price_minor) END,
    'topProducts', CASE WHEN totals.customers >= 5 THEN COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'productId', product_id, 'name', product_name, 'visits', visits,
        'customers', customers, 'averageActiveTimeMs', avg_active_time_ms,
        'averageScrollPercent', avg_scroll_pct,
        'viewedPriceRangeMinor', jsonb_build_object('minimum', min_price_minor, 'maximum', max_price_minor)
      )) FROM products
    ), '[]'::jsonb) ELSE '[]'::jsonb END,
    'topCategories', CASE WHEN totals.customers >= 5 THEN COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'categoryId', category_id, 'name', category_name, 'visits', visits, 'customers', customers
      )) FROM categories
    ), '[]'::jsonb) ELSE '[]'::jsonb END
  )
    INTO v_snapshot
    FROM totals;

  RETURN v_snapshot;
END;
$$;

REVOKE ALL ON FUNCTION public.mm_merchant_customer_interest_snapshot(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mm_merchant_customer_interest_snapshot(UUID) TO service_role;

CREATE OR REPLACE FUNCTION public.mm_publish_product_interest_offer(
  p_user_id UUID,
  p_merchant_id UUID,
  p_offer_id UUID
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  offer_row public.mm_product_interest_offers%ROWTYPE;
  target_row RECORD;
  v_recipient_count INTEGER;
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM public.mm_merchant_memberships AS membership
      JOIN public.mm_merchants AS merchant ON merchant.id = membership.merchant_id
     WHERE membership.user_id = p_user_id
       AND membership.merchant_id = p_merchant_id
       AND membership.status = 'active'
       AND membership.role IN ('owner', 'manager')
       AND merchant.status = 'approved'
  ) THEN
    RAISE EXCEPTION 'An approved merchant owner or manager is required.';
  END IF;

  SELECT * INTO offer_row
    FROM public.mm_product_interest_offers
   WHERE id = p_offer_id AND merchant_id = p_merchant_id
   FOR UPDATE;
  IF NOT FOUND OR offer_row.status <> 'draft' THEN
    RAISE EXCEPTION 'Choose a draft product offer belonging to this merchant.';
  END IF;
  IF offer_row.expires_at <= now() OR offer_row.expires_at > now() + interval '30 days' THEN
    RAISE EXCEPTION 'Offer expiry must be within the next 30 days.';
  END IF;

  SELECT product.id, product.slug, product.name, product.category_id,
         min(variant.price_minor)::BIGINT AS min_price_minor,
         max(variant.price_minor)::BIGINT AS max_price_minor
    INTO target_row
    FROM public.mm_products AS product
    JOIN public.mm_product_variants AS variant
      ON variant.product_id = product.id AND variant.active = TRUE
    JOIN public.mm_inventory AS inventory
      ON inventory.variant_id = variant.id
     AND inventory.quantity_available > inventory.quantity_reserved
   WHERE product.id = offer_row.target_product_id
     AND product.merchant_id = p_merchant_id
     AND product.status = 'published'
   GROUP BY product.id, product.slug, product.name, product.category_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Choose an available published product for this offer.';
  END IF;

  PERFORM consent.user_id
    FROM public.user_consent AS consent
   WHERE consent.analytics = TRUE
     AND consent.merchant_personalization = TRUE
     AND consent.marketing = TRUE
     AND consent.in_app_marketing = TRUE
     AND EXISTS (
       SELECT 1
         FROM public.mm_customer_product_visits AS visit
         JOIN public.mm_products AS viewed_product ON viewed_product.id = visit.product_id
        WHERE visit.user_id = consent.user_id
          AND visit.merchant_id = p_merchant_id
          AND visit.visited_at >= now() - interval '30 days'
          AND (
            visit.product_id = target_row.id
            OR (target_row.category_id IS NOT NULL AND viewed_product.category_id = target_row.category_id)
          )
          AND visit.price_minor BETWEEN target_row.min_price_minor * 0.75
                                    AND target_row.max_price_minor * 1.25
     )
   ORDER BY consent.user_id
   FOR UPDATE OF consent;

  WITH eligible_recipients AS (
    SELECT DISTINCT visit.user_id
      FROM public.mm_customer_product_visits AS visit
      JOIN public.mm_products AS viewed_product ON viewed_product.id = visit.product_id
      JOIN public.user_consent AS consent
        ON consent.user_id = visit.user_id
       AND consent.analytics = TRUE
       AND consent.merchant_personalization = TRUE
       AND consent.marketing = TRUE
       AND consent.in_app_marketing = TRUE
     WHERE visit.merchant_id = p_merchant_id
       AND visit.visited_at >= now() - interval '30 days'
       AND (
         visit.product_id = target_row.id
         OR (target_row.category_id IS NOT NULL AND viewed_product.category_id = target_row.category_id)
       )
       AND visit.price_minor BETWEEN target_row.min_price_minor * 0.75
                                 AND target_row.max_price_minor * 1.25
  ),
  recipient_count AS (
    SELECT count(*)::INTEGER AS eligible_count FROM eligible_recipients
  ),
  notifications AS (
    INSERT INTO public.user_notifications (user_id, title, message, icon, style, action_url)
    SELECT recipient.user_id, offer_row.title,
           offer_row.message || CASE WHEN offer_row.offer_code IS NULL THEN '' ELSE ' Use code: ' || offer_row.offer_code END,
           'Tag', 'offer',
           '/market/product/' || target_row.slug || '?store=' || merchant.slug
      FROM eligible_recipients AS recipient
      CROSS JOIN recipient_count
      JOIN public.mm_merchants AS merchant ON merchant.id = p_merchant_id
     WHERE recipient_count.eligible_count >= 5
    RETURNING id, user_id
  )
  INSERT INTO public.mm_product_interest_offer_deliveries (offer_id, user_id, notification_id)
  SELECT p_offer_id, notification.user_id, notification.id
    FROM notifications AS notification;
  GET DIAGNOSTICS v_recipient_count = ROW_COUNT;
  IF v_recipient_count < 5 THEN
    RAISE EXCEPTION 'At least five eligible customers are required before an offer can be published.';
  END IF;

  UPDATE public.mm_product_interest_offers
     SET status = 'published',
         recipient_count = v_recipient_count,
         published_at = now()
   WHERE id = p_offer_id;

  RETURN v_recipient_count;
END;
$$;

REVOKE ALL ON FUNCTION public.mm_publish_product_interest_offer(UUID, UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mm_publish_product_interest_offer(UUID, UUID, UUID) TO service_role;

DO $$
DECLARE
  v_job_exists BOOLEAN := FALSE;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron')
     AND to_regclass('cron.job') IS NOT NULL THEN
    EXECUTE 'SELECT EXISTS (SELECT 1 FROM cron.job WHERE jobname = $1)'
      INTO v_job_exists
      USING 'mm-purge-customer-product-visits';
    IF NOT v_job_exists THEN
      EXECUTE 'SELECT cron.schedule($1, $2, $3)'
        USING 'mm-purge-customer-product-visits',
              '17 3 * * *',
              'SELECT public.mm_purge_customer_product_visits();';
    END IF;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.mm_handle_deleted_customer_insights_consent()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  DELETE FROM public.mm_customer_product_visits WHERE user_id = OLD.user_id;
  DELETE FROM public.user_notifications AS notification
   USING public.mm_product_interest_offer_deliveries AS delivery
   WHERE delivery.user_id = OLD.user_id
     AND notification.id = delivery.notification_id;
  DELETE FROM public.mm_product_interest_offer_deliveries WHERE user_id = OLD.user_id;
  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS mm_customer_insights_consent_deleted ON public.user_consent;
CREATE TRIGGER mm_customer_insights_consent_deleted
AFTER DELETE ON public.user_consent
FOR EACH ROW
EXECUTE FUNCTION public.mm_handle_deleted_customer_insights_consent();

COMMIT;
