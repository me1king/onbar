BEGIN;

DO $$
BEGIN
  IF to_regclass('public.merchant_applications') IS NULL
     OR to_regclass('public.merchant_product_batches') IS NULL
     OR to_regclass('public.merchant_application_events') IS NULL THEN
    RAISE EXCEPTION 'Merchant smart stock alerts require merchant operations migrations.';
  END IF;
END;
$$;

CREATE TABLE IF NOT EXISTS public.merchant_stock_alert_settings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id UUID NOT NULL REFERENCES public.merchant_applications(id) ON DELETE CASCADE,
  product_id BIGINT NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
  threshold INTEGER NOT NULL CHECK (threshold BETWEEN 0 AND 1000000),
  low_stock_alerted BOOLEAN NOT NULL DEFAULT false,
  delivery_claimed BOOLEAN NOT NULL DEFAULT false,
  last_attempt_at TIMESTAMPTZ,
  last_sent_at TIMESTAMPTZ,
  last_error TEXT,
  updated_by TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (application_id, product_id)
);

ALTER TABLE public.merchant_stock_alert_settings
  ADD COLUMN IF NOT EXISTS delivery_claimed BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public.merchant_stock_alert_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.merchant_stock_alert_settings FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.merchant_stock_alert_settings TO service_role;

CREATE OR REPLACE FUNCTION public.claim_merchant_low_stock_alert(
  p_application_id UUID,
  p_product_id BIGINT,
  p_available_quantity INTEGER
)
RETURNS TABLE (claimed BOOLEAN, threshold INTEGER)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  alert_setting public.merchant_stock_alert_settings%ROWTYPE;
BEGIN
  SELECT * INTO alert_setting
  FROM public.merchant_stock_alert_settings AS setting
  WHERE setting.application_id = p_application_id
    AND setting.product_id = p_product_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN QUERY SELECT false, NULL::INTEGER;
    RETURN;
  END IF;

  IF p_available_quantity > alert_setting.threshold THEN
    UPDATE public.merchant_stock_alert_settings AS setting
    SET low_stock_alerted = false,
        updated_at = now()
    WHERE setting.id = alert_setting.id;
    RETURN QUERY SELECT false, alert_setting.threshold;
    RETURN;
  END IF;

  IF alert_setting.last_attempt_at IS NOT NULL
     AND alert_setting.delivery_claimed
     AND alert_setting.last_attempt_at > now() - INTERVAL '10 minutes' THEN
    RETURN QUERY SELECT false, alert_setting.threshold;
    RETURN;
  END IF;

  IF alert_setting.threshold = 0 OR alert_setting.low_stock_alerted THEN
    RETURN QUERY SELECT false, alert_setting.threshold;
    RETURN;
  END IF;

  UPDATE public.merchant_stock_alert_settings AS setting
  SET delivery_claimed = true,
      last_attempt_at = now(),
      last_error = NULL,
      updated_at = now()
  WHERE setting.id = alert_setting.id;
  RETURN QUERY SELECT true, alert_setting.threshold;
END;
$$;

CREATE OR REPLACE FUNCTION public.list_merchant_low_stock_candidates()
RETURNS TABLE (
  application_id UUID,
  product_id BIGINT,
  product_name TEXT,
  available_quantity INTEGER
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  UPDATE public.merchant_stock_alert_settings AS setting
  SET low_stock_alerted = false,
      updated_at = now()
  WHERE setting.low_stock_alerted
    AND setting.threshold > 0
    AND EXISTS (
      SELECT 1
      FROM public.merchant_applications AS application
      WHERE application.id = setting.application_id
        AND application.status = 'approved'
    )
    AND coalesce((
      SELECT stock.available_quantity
      FROM public.merchant_product_stock_summary AS stock
      WHERE stock.application_id = setting.application_id
        AND stock.product_id = setting.product_id
    ), 0) > setting.threshold;

  RETURN QUERY
  SELECT setting.application_id,
         setting.product_id,
         product.name::TEXT,
         coalesce(stock.available_quantity, 0)::INTEGER
  FROM public.merchant_stock_alert_settings AS setting
  JOIN public.merchant_applications AS application
    ON application.id = setting.application_id
  JOIN public.products AS product
    ON product.id = setting.product_id
  LEFT JOIN public.merchant_product_stock_summary AS stock
    ON stock.application_id = setting.application_id
   AND stock.product_id = setting.product_id
  WHERE application.status = 'approved'
    AND setting.threshold > 0
    AND NOT setting.low_stock_alerted
    AND coalesce(stock.available_quantity, 0) <= setting.threshold
    AND (
      setting.last_attempt_at IS NULL
      OR setting.last_attempt_at <= now() - INTERVAL '10 minutes'
    )
  ORDER BY setting.last_attempt_at NULLS FIRST, setting.application_id, setting.product_id
  LIMIT 25;
END;
$$;

CREATE OR REPLACE FUNCTION public.finish_merchant_low_stock_alert(
  p_application_id UUID,
  p_product_id BIGINT,
  p_sent BOOLEAN,
  p_error TEXT DEFAULT NULL
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  UPDATE public.merchant_stock_alert_settings AS setting
  SET low_stock_alerted = p_sent,
      delivery_claimed = false,
      last_sent_at = CASE WHEN p_sent THEN now() ELSE last_sent_at END,
      last_error = CASE WHEN p_sent THEN NULL ELSE left(coalesce(p_error, 'Push delivery unavailable.'), 1000) END,
      updated_at = now()
  WHERE setting.application_id = p_application_id
    AND setting.product_id = p_product_id;
  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_merchant_low_stock_alert(UUID, BIGINT, INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.list_merchant_low_stock_candidates() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.finish_merchant_low_stock_alert(UUID, BIGINT, BOOLEAN, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_merchant_low_stock_alert(UUID, BIGINT, INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.list_merchant_low_stock_candidates() TO service_role;
GRANT EXECUTE ON FUNCTION public.finish_merchant_low_stock_alert(UUID, BIGINT, BOOLEAN, TEXT) TO service_role;

COMMIT;
