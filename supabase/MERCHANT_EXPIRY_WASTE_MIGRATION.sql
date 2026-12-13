-- Apply MERCHANT_OPERATIONS_MIGRATION.sql and MERCHANT_STOCK_COUNTS_MIGRATION.sql first.
BEGIN;

DO $$
BEGIN
  IF to_regclass('public.merchant_product_batches') IS NULL
     OR to_regclass('public.merchant_inventory_movements') IS NULL
     OR to_regclass('public.merchant_product_stock_summary') IS NULL
     OR to_regclass('public.merchant_applications') IS NULL
     OR to_regclass('public.merchant_batch_holds') IS NULL
     OR to_regprocedure('public.reject_merchant_ledger_mutation()') IS NULL THEN
    RAISE EXCEPTION 'Apply MERCHANT_OPERATIONS_MIGRATION.sql and MERCHANT_STOCK_COUNTS_MIGRATION.sql before merchant expiry and waste.';
  END IF;
END;
$$;

CREATE TABLE IF NOT EXISTS public.merchant_expiry_actions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id UUID NOT NULL REFERENCES public.merchant_applications(id) ON DELETE RESTRICT,
  batch_id UUID NOT NULL REFERENCES public.merchant_product_batches(id) ON DELETE RESTRICT,
  action_type TEXT NOT NULL CHECK (action_type IN ('markdown_suggestion', 'write_off')),
  on_hand_quantity INTEGER NOT NULL CHECK (on_hand_quantity >= 0),
  quantity INTEGER CHECK (quantity > 0),
  markdown_percent NUMERIC(5, 2) CHECK (markdown_percent > 0 AND markdown_percent <= 90),
  movement_id BIGINT REFERENCES public.merchant_inventory_movements(id) ON DELETE RESTRICT,
  actor TEXT NOT NULL CHECK (char_length(trim(actor)) > 0),
  reason TEXT NOT NULL CHECK (char_length(trim(reason)) BETWEEN 5 AND 500),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (
    (action_type = 'markdown_suggestion'
      AND markdown_percent IS NOT NULL
      AND quantity IS NULL
      AND movement_id IS NULL)
    OR
    (action_type = 'write_off'
      AND markdown_percent IS NULL
      AND quantity IS NOT NULL
      AND movement_id IS NOT NULL)
  )
);
CREATE INDEX IF NOT EXISTS merchant_expiry_actions_application_created_idx
  ON public.merchant_expiry_actions (application_id, created_at DESC);
CREATE INDEX IF NOT EXISTS merchant_expiry_actions_batch_created_idx
  ON public.merchant_expiry_actions (batch_id, created_at DESC);

ALTER TABLE public.merchant_expiry_actions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.merchant_expiry_actions FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.merchant_expiry_actions TO service_role;

DROP TRIGGER IF EXISTS merchant_expiry_actions_immutable ON public.merchant_expiry_actions;
CREATE TRIGGER merchant_expiry_actions_immutable
  BEFORE UPDATE OR DELETE ON public.merchant_expiry_actions
  FOR EACH ROW EXECUTE FUNCTION public.reject_merchant_ledger_mutation();

CREATE OR REPLACE FUNCTION public.record_merchant_expiry_action(
  p_application_id UUID,
  p_batch_id UUID,
  p_action_type TEXT,
  p_quantity INTEGER,
  p_markdown_percent NUMERIC,
  p_reason TEXT,
  p_actor TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  batch_row public.merchant_product_batches%ROWTYPE;
  available_quantity INTEGER;
  active_hold BOOLEAN;
  movement_id BIGINT;
  action_id UUID;
  product_price NUMERIC;
  product_cost NUMERIC;
  suggested_price NUMERIC;
BEGIN
  IF p_application_id IS NULL
     OR p_batch_id IS NULL
     OR p_action_type IS NULL
     OR p_action_type NOT IN ('markdown_suggestion', 'write_off')
     OR char_length(trim(coalesce(p_actor, ''))) < 1
     OR char_length(trim(coalesce(p_reason, ''))) NOT BETWEEN 5 AND 500 THEN
    RAISE EXCEPTION 'A valid batch, action, actor, and reason are required.';
  END IF;

  IF p_action_type = 'write_off' THEN
    IF p_quantity IS NULL OR p_quantity NOT BETWEEN 1 AND 1000000
       OR p_markdown_percent IS NOT NULL THEN
      RAISE EXCEPTION 'Enter a valid positive write-off quantity.';
    END IF;
  ELSIF p_quantity IS NOT NULL
     OR p_markdown_percent IS NULL
     OR p_markdown_percent <= 0
     OR p_markdown_percent > 90 THEN
    RAISE EXCEPTION 'Enter a markdown suggestion between 0 and 90 percent.';
  END IF;

  SELECT batch.*
  INTO batch_row
  FROM public.merchant_product_batches AS batch
  JOIN public.merchant_applications AS application
    ON application.id = batch.application_id
  WHERE batch.id = p_batch_id
    AND batch.application_id = p_application_id
    AND batch.expiry_at IS NOT NULL
    AND application.status = 'approved'
  FOR UPDATE OF batch;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'An approved merchant expiry lot is required.';
  END IF;

  SELECT coalesce(sum(movement.quantity_delta), 0)::INTEGER
  INTO available_quantity
  FROM public.merchant_inventory_movements AS movement
  WHERE movement.batch_id = p_batch_id;
  available_quantity := greatest(available_quantity, 0);

  SELECT EXISTS (
    SELECT 1
    FROM public.merchant_batch_holds AS hold
    WHERE hold.batch_id = p_batch_id
      AND hold.released_at IS NULL
  )
  INTO active_hold;

  IF available_quantity < 1 THEN
    RAISE EXCEPTION 'This lot has no remaining stock.';
  END IF;
  IF active_hold THEN
    RAISE EXCEPTION 'This lot is on hold and cannot be changed.';
  END IF;
  IF p_action_type = 'markdown_suggestion' AND batch_row.expiry_at < CURRENT_DATE THEN
    RAISE EXCEPTION 'Markdown suggestions are only available for unexpired lots.';
  END IF;
  IF p_action_type = 'markdown_suggestion' THEN
    SELECT product.price, product.cost_price
    INTO product_price, product_cost
    FROM public.products AS product
    WHERE product.id = batch_row.product_id;
    IF product_price IS NULL OR product_price <= 0
       OR product_cost IS NULL OR product_cost <= 0 THEN
      RAISE EXCEPTION 'A valid recorded selling price and unit cost are required for a safe markdown.';
    END IF;
    suggested_price := round(product_price * (1 - p_markdown_percent / 100), 2);
    IF suggested_price < ceil(product_cost * 100) / 100 THEN
      RAISE EXCEPTION 'The markdown suggestion cannot reduce the price below recorded unit cost.';
    END IF;
  END IF;
  IF p_action_type = 'write_off' AND p_quantity > available_quantity THEN
    RAISE EXCEPTION 'Write-off quantity exceeds the lot stock remaining.';
  END IF;

  IF p_action_type = 'write_off' THEN
    INSERT INTO public.merchant_inventory_movements (
      batch_id, movement_type, quantity_delta, actor, note
    ) VALUES (
      p_batch_id, 'wasted', -p_quantity, trim(p_actor),
      'Expiry write-off: ' || trim(p_reason)
    )
    RETURNING id INTO movement_id;
  END IF;

  INSERT INTO public.merchant_expiry_actions (
    application_id, batch_id, action_type, on_hand_quantity, quantity,
    markdown_percent, movement_id, actor, reason
  ) VALUES (
    p_application_id, p_batch_id, p_action_type, available_quantity,
    CASE WHEN p_action_type = 'write_off' THEN p_quantity ELSE NULL END,
    CASE WHEN p_action_type = 'markdown_suggestion' THEN round(p_markdown_percent, 2) ELSE NULL END,
    movement_id, trim(p_actor), trim(p_reason)
  )
  RETURNING id INTO action_id;

  RETURN jsonb_build_object(
    'action_id', action_id,
    'action_type', p_action_type,
    'batch_id', p_batch_id,
    'on_hand_quantity', available_quantity,
    'quantity_written_off', CASE WHEN p_action_type = 'write_off' THEN p_quantity ELSE NULL END,
    'movement_id', movement_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.record_merchant_expiry_action(UUID, UUID, TEXT, INTEGER, NUMERIC, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_merchant_expiry_action(UUID, UUID, TEXT, INTEGER, NUMERIC, TEXT, TEXT) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
