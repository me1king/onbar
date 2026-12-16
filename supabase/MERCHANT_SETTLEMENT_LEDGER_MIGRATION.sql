-- Audited settlement batches for verified, delivered merchant orders.
-- Apply after MERCHANT_OPERATIONS_MIGRATION.sql,
-- MERCHANT_APPLICATION_ACCOUNT_LINK_MIGRATION.sql, and
-- MERCHANT_PAYOUT_DESTINATIONS_MIGRATION.sql.

DO $$
BEGIN
  IF to_regclass('public.merchant_applications') IS NULL
    OR to_regclass('public.merchant_application_events') IS NULL
    OR to_regclass('public.merchant_fulfillment_events') IS NULL
    OR to_regclass('public.merchant_order_item_trace') IS NULL
    OR to_regclass('public.merchant_inventory_movements') IS NULL
    OR to_regclass('public.merchant_payout_destinations') IS NULL
    OR to_regclass('public.orders') IS NULL
    OR to_regclass('public.order_items') IS NULL THEN
    RAISE EXCEPTION 'Merchant settlement ledger prerequisites are missing.'
      USING HINT = 'Apply merchant operations, account-link, and payout-destination migrations first.';
  END IF;
END;
$$;

BEGIN;

CREATE TABLE IF NOT EXISTS public.merchant_settlement_batches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id UUID NOT NULL REFERENCES public.merchant_applications(id) ON DELETE RESTRICT,
  statement_request_id BIGINT NOT NULL UNIQUE REFERENCES public.merchant_application_events(id) ON DELETE RESTRICT,
  destination_id UUID NOT NULL REFERENCES public.merchant_payout_destinations(id) ON DELETE RESTRICT,
  destination_last_four TEXT NOT NULL CHECK (destination_last_four ~ '^[A-Za-z0-9]{4}$'),
  destination_updated_at TIMESTAMPTZ NOT NULL,
  gross_sales_ksh NUMERIC(14, 2) NOT NULL CHECK (gross_sales_ksh > 0 AND gross_sales_ksh <= 100000000),
  commission_ksh NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (commission_ksh >= 0),
  allocated_refunds_ksh NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (allocated_refunds_ksh >= 0),
  allocated_gateway_fees_ksh NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (allocated_gateway_fees_ksh >= 0),
  adjustment_ksh NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (adjustment_ksh BETWEEN -100000000 AND 100000000),
  net_amount_ksh NUMERIC(14, 2) GENERATED ALWAYS AS (
    gross_sales_ksh - commission_ksh - allocated_refunds_ksh - allocated_gateway_fees_ksh + adjustment_ksh
  ) STORED CHECK (net_amount_ksh > 0 AND net_amount_ksh <= 100000000),
  basis_note TEXT NOT NULL CHECK (char_length(trim(basis_note)) BETWEEN 5 AND 1000),
  status TEXT NOT NULL DEFAULT 'pending_review'
    CHECK (status IN ('pending_review', 'approved', 'processing', 'paid', 'failed', 'rejected')),
  created_by TEXT NOT NULL CHECK (char_length(trim(created_by)) BETWEEN 3 AND 254),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  approved_by TEXT,
  approved_at TIMESTAMPTZ,
  review_note TEXT CHECK (review_note IS NULL OR char_length(review_note) <= 1000),
  paid_by TEXT,
  paid_at TIMESTAMPTZ,
  payment_reference TEXT,
  CHECK (
    (status IN ('pending_review', 'rejected') AND approved_at IS NULL AND approved_by IS NULL)
    OR (status IN ('approved', 'processing', 'failed', 'paid') AND approved_at IS NOT NULL AND approved_by IS NOT NULL)
  ),
  CHECK (
    (status = 'paid' AND paid_at IS NOT NULL AND paid_by IS NOT NULL AND payment_reference IS NOT NULL)
    OR (status <> 'paid' AND paid_at IS NULL AND paid_by IS NULL AND payment_reference IS NULL)
  )
);

CREATE INDEX IF NOT EXISTS merchant_settlement_batches_status_idx
  ON public.merchant_settlement_batches (status, created_at DESC);
CREATE INDEX IF NOT EXISTS merchant_settlement_batches_application_idx
  ON public.merchant_settlement_batches (application_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.merchant_settlement_orders (
  batch_id UUID NOT NULL REFERENCES public.merchant_settlement_batches(id) ON DELETE RESTRICT,
  application_id UUID NOT NULL REFERENCES public.merchant_applications(id) ON DELETE RESTRICT,
  order_id BIGINT NOT NULL REFERENCES public.orders(id) ON DELETE RESTRICT,
  gross_sales_ksh NUMERIC(14, 2) NOT NULL CHECK (gross_sales_ksh > 0),
  PRIMARY KEY (batch_id, order_id),
  UNIQUE (application_id, order_id)
);

CREATE INDEX IF NOT EXISTS merchant_settlement_orders_order_idx
  ON public.merchant_settlement_orders (order_id);

CREATE TABLE IF NOT EXISTS public.merchant_settlement_attempts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id UUID NOT NULL REFERENCES public.merchant_settlement_batches(id) ON DELETE RESTRICT,
  attempt_number INTEGER NOT NULL CHECK (attempt_number > 0),
  provider TEXT NOT NULL DEFAULT 'manual' CHECK (provider = 'manual'),
  status TEXT NOT NULL DEFAULT 'processing' CHECK (status IN ('processing', 'paid', 'failed')),
  started_by TEXT NOT NULL,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_by TEXT,
  completed_at TIMESTAMPTZ,
  external_reference TEXT UNIQUE CHECK (external_reference IS NULL OR char_length(trim(external_reference)) BETWEEN 1 AND 160),
  failure_reason TEXT CHECK (failure_reason IS NULL OR char_length(trim(failure_reason)) BETWEEN 5 AND 1000),
  UNIQUE (batch_id, attempt_number),
  CHECK (
    (status = 'processing' AND completed_by IS NULL AND completed_at IS NULL AND external_reference IS NULL AND failure_reason IS NULL)
    OR (status = 'paid' AND completed_by IS NOT NULL AND completed_at IS NOT NULL AND external_reference IS NOT NULL AND failure_reason IS NULL)
    OR (status = 'failed' AND completed_by IS NOT NULL AND completed_at IS NOT NULL AND external_reference IS NULL AND failure_reason IS NOT NULL)
  )
);

CREATE TABLE IF NOT EXISTS public.merchant_settlement_events (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  batch_id UUID NOT NULL REFERENCES public.merchant_settlement_batches(id) ON DELETE RESTRICT,
  application_id UUID NOT NULL REFERENCES public.merchant_applications(id) ON DELETE RESTRICT,
  attempt_id UUID REFERENCES public.merchant_settlement_attempts(id) ON DELETE RESTRICT,
  event_type TEXT NOT NULL CHECK (event_type IN (
    'created', 'approved', 'rejected', 'processing', 'paid', 'failed', 'retry_approved'
  )),
  actor TEXT NOT NULL CHECK (char_length(trim(actor)) BETWEEN 3 AND 254),
  details JSONB NOT NULL DEFAULT '{}'::JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

DO $$
DECLARE
  relation_name TEXT;
  has_rows BOOLEAN;
  has_batch_id BOOLEAN;
  has_null_batch_id BOOLEAN;
BEGIN
  FOREACH relation_name IN ARRAY ARRAY[
    'merchant_settlement_orders',
    'merchant_settlement_attempts',
    'merchant_settlement_events'
  ]
  LOOP
    SELECT EXISTS (
      SELECT 1
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = relation_name
        AND column_name = 'batch_id'
    ) INTO has_batch_id;

    IF NOT has_batch_id THEN
      EXECUTE format('SELECT EXISTS (SELECT 1 FROM public.%I LIMIT 1)', relation_name)
        INTO has_rows;
      IF has_rows THEN
        RAISE EXCEPTION 'Existing public.% table contains rows but has no batch_id column.', relation_name
          USING HINT = 'Back up and reconcile this table before rerunning the settlement migration.';
      END IF;
      EXECUTE format(
        'ALTER TABLE public.%I ADD COLUMN batch_id UUID REFERENCES public.merchant_settlement_batches(id) ON DELETE RESTRICT',
        relation_name
      );
    ELSE
      EXECUTE format('SELECT EXISTS (SELECT 1 FROM public.%I WHERE batch_id IS NULL LIMIT 1)', relation_name)
        INTO has_null_batch_id;
      IF has_null_batch_id THEN
        RAISE EXCEPTION 'Existing public.% table contains rows without batch_id values.', relation_name
          USING HINT = 'Back up and reconcile these rows before rerunning the settlement migration.';
      END IF;
    END IF;

    EXECUTE format('ALTER TABLE public.%I ALTER COLUMN batch_id SET NOT NULL', relation_name);

    IF NOT EXISTS (
      SELECT 1
      FROM pg_constraint
      WHERE conrelid = format('public.%I', relation_name)::regclass
        AND conname = relation_name || '_batch_id_fkey'
    ) THEN
      EXECUTE format(
        'ALTER TABLE public.%I ADD CONSTRAINT %I FOREIGN KEY (batch_id) REFERENCES public.merchant_settlement_batches(id) ON DELETE RESTRICT',
        relation_name,
        relation_name || '_batch_id_fkey'
      );
    END IF;
  END LOOP;
END;
$$;

CREATE INDEX IF NOT EXISTS merchant_settlement_attempts_batch_idx
  ON public.merchant_settlement_attempts (batch_id, attempt_number DESC);

CREATE INDEX IF NOT EXISTS merchant_settlement_events_batch_idx
  ON public.merchant_settlement_events (batch_id, created_at DESC);

ALTER TABLE public.merchant_settlement_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.merchant_settlement_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.merchant_settlement_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.merchant_settlement_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.merchant_settlement_batches,
  public.merchant_settlement_orders,
  public.merchant_settlement_attempts,
  public.merchant_settlement_events
  FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.merchant_settlement_batches TO service_role;
GRANT SELECT, INSERT ON TABLE public.merchant_settlement_orders TO service_role;
GRANT SELECT, INSERT, UPDATE ON TABLE public.merchant_settlement_attempts TO service_role;
GRANT SELECT, INSERT ON TABLE public.merchant_settlement_events TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.merchant_settlement_events_id_seq TO service_role;

CREATE OR REPLACE FUNCTION public.reject_merchant_settlement_event_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'Merchant settlement history is append-only.';
END;
$$;

DROP TRIGGER IF EXISTS merchant_settlement_events_append_only
  ON public.merchant_settlement_events;
CREATE TRIGGER merchant_settlement_events_append_only
  BEFORE UPDATE OR DELETE ON public.merchant_settlement_events
  FOR EACH ROW EXECUTE FUNCTION public.reject_merchant_settlement_event_mutation();

CREATE OR REPLACE FUNCTION public.create_merchant_settlement_batch(
  p_application_id UUID,
  p_statement_request_id BIGINT,
  p_order_ids BIGINT[],
  p_commission_ksh NUMERIC,
  p_allocated_refunds_ksh NUMERIC,
  p_allocated_gateway_fees_ksh NUMERIC,
  p_adjustment_ksh NUMERIC,
  p_basis_note TEXT,
  p_actor TEXT
)
RETURNS public.merchant_settlement_batches
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  settlement_row public.merchant_settlement_batches%ROWTYPE;
  request_details JSONB;
  requested_count INTEGER;
  order_id_value BIGINT;
  order_value NUMERIC(14, 2);
  gross_value NUMERIC(14, 2) := 0;
  order_details JSONB := '[]'::JSONB;
  destination_row public.merchant_payout_destinations%ROWTYPE;
  order_count INTEGER;
BEGIN
  IF p_application_id IS NULL OR p_statement_request_id IS NULL
    OR p_order_ids IS NULL OR cardinality(p_order_ids) < 1 OR cardinality(p_order_ids) > 100
    OR p_commission_ksh IS NULL OR p_commission_ksh < 0 OR p_commission_ksh * 100 <> trunc(p_commission_ksh * 100)
    OR p_allocated_refunds_ksh IS NULL OR p_allocated_refunds_ksh < 0 OR p_allocated_refunds_ksh * 100 <> trunc(p_allocated_refunds_ksh * 100)
    OR p_allocated_gateway_fees_ksh IS NULL OR p_allocated_gateway_fees_ksh < 0 OR p_allocated_gateway_fees_ksh * 100 <> trunc(p_allocated_gateway_fees_ksh * 100)
    OR p_adjustment_ksh IS NULL OR abs(p_adjustment_ksh) > 100000000 OR p_adjustment_ksh * 100 <> trunc(p_adjustment_ksh * 100)
    OR p_basis_note IS NULL OR char_length(trim(p_basis_note)) NOT BETWEEN 5 AND 1000
    OR p_actor IS NULL OR char_length(trim(p_actor)) NOT BETWEEN 3 AND 254 THEN
    RAISE EXCEPTION 'A valid merchant settlement and evidence note are required.';
  END IF;
  IF (SELECT count(DISTINCT id) FROM unnest(p_order_ids) AS requested(id)) <> cardinality(p_order_ids) THEN
    RAISE EXCEPTION 'The settlement request contains duplicate orders.';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.merchant_applications
    WHERE id = p_application_id AND status = 'approved'
  ) THEN
    RAISE EXCEPTION 'An approved merchant business is required.';
  END IF;

  SELECT * INTO destination_row
  FROM public.merchant_payout_destinations
  WHERE application_id = p_application_id AND status = 'verified'
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'The merchant payout destination must be independently verified first.';
  END IF;

  SELECT details INTO request_details
  FROM public.merchant_application_events
  WHERE id = p_statement_request_id
    AND application_id = p_application_id
    AND event_type = 'payment_statement_requested';
  IF NOT FOUND OR jsonb_typeof(request_details->'order_ids') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'A valid merchant statement request is required.';
  END IF;
  SELECT count(DISTINCT value::BIGINT) INTO requested_count
  FROM jsonb_array_elements_text(request_details->'order_ids') AS requested(value);
  IF requested_count <> cardinality(p_order_ids)
    OR EXISTS (
      SELECT 1
      FROM unnest(p_order_ids) AS selected(id)
      WHERE NOT EXISTS (
        SELECT 1
        FROM jsonb_array_elements_text(request_details->'order_ids') AS requested(value)
        WHERE value::BIGINT = selected.id
      )
    ) THEN
    RAISE EXCEPTION 'The selected orders must exactly match the merchant statement request.';
  END IF;

  FOREACH order_id_value IN ARRAY p_order_ids
  LOOP
    IF NOT EXISTS (
      SELECT 1
      FROM public.orders order_row
      WHERE order_row.id = order_id_value
        AND order_row.payment_verified_at IS NOT NULL
        AND lower(coalesce(order_row.status, '')) IN ('delivered', 'completed')
        AND (
          SELECT event.event_type
          FROM public.merchant_fulfillment_events event
          WHERE event.application_id = p_application_id
            AND event.order_id = order_id_value
          ORDER BY event.occurred_at DESC, event.id DESC
          LIMIT 1
        ) = 'delivered'
    ) THEN
      RAISE EXCEPTION 'Every settlement order must be payment-verified and delivered for this merchant.';
    END IF;

    IF EXISTS (
      SELECT 1
      FROM public.order_items item
      JOIN public.merchant_order_item_trace trace ON trace.order_item_id = item.id
      JOIN public.merchant_product_batches batch ON batch.id = trace.batch_id
      WHERE item.order_id = order_id_value
      GROUP BY item.id, item.quantity
      HAVING sum(trace.quantity) > coalesce(item.quantity, 1)
    ) THEN
      RAISE EXCEPTION 'An order contains over-allocated merchant item trace quantities.';
    END IF;

    SELECT round(coalesce(sum(
      greatest(0, coalesce(item.unit_price, 0) * greatest(
        0,
        trace.quantity - coalesce(returned.quantity, 0)
      ))
    ), 0), 2)
    INTO order_value
    FROM public.order_items item
    JOIN public.merchant_order_item_trace trace ON trace.order_item_id = item.id
    JOIN public.merchant_product_batches batch
      ON batch.id = trace.batch_id AND batch.application_id = p_application_id
    LEFT JOIN LATERAL (
      SELECT sum(movement.quantity_delta) AS quantity
      FROM public.merchant_inventory_movements movement
      WHERE movement.batch_id = trace.batch_id
        AND movement.order_item_id = trace.order_item_id
        AND movement.movement_type = 'returned'
        AND movement.note = 'Returned for offline merchant redistribution'
    ) returned ON true
    WHERE item.order_id = order_id_value;

    IF order_value IS NULL OR order_value <= 0 THEN
      RAISE EXCEPTION 'Every settlement order must have a positive item value traced to this merchant.';
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.merchant_settlement_orders
      WHERE application_id = p_application_id AND order_id = order_id_value
    ) THEN
      RAISE EXCEPTION 'A merchant order cannot be included in more than one settlement.';
    END IF;

    order_details := order_details || jsonb_build_array(jsonb_build_object(
      'order_id', order_id_value,
      'gross_sales_ksh', order_value
    ));
    gross_value := gross_value + order_value;
  END LOOP;

  IF gross_value <= 0 OR gross_value > 100000000
    OR gross_value - p_commission_ksh - p_allocated_refunds_ksh
      - p_allocated_gateway_fees_ksh + p_adjustment_ksh <= 0
    OR gross_value - p_commission_ksh - p_allocated_refunds_ksh
      - p_allocated_gateway_fees_ksh + p_adjustment_ksh > 100000000 THEN
    RAISE EXCEPTION 'The calculated settlement must be positive and within the supported KES range.';
  END IF;

  INSERT INTO public.merchant_settlement_batches (
    application_id, statement_request_id, destination_id, destination_last_four, destination_updated_at,
    gross_sales_ksh, commission_ksh, allocated_refunds_ksh, allocated_gateway_fees_ksh,
    adjustment_ksh, basis_note, status, created_by
  ) VALUES (
    p_application_id, p_statement_request_id, destination_row.id, destination_row.account_last_four,
    destination_row.updated_at, gross_value, p_commission_ksh, p_allocated_refunds_ksh,
    p_allocated_gateway_fees_ksh, p_adjustment_ksh, trim(p_basis_note), 'pending_review', lower(trim(p_actor))
  ) RETURNING * INTO settlement_row;

  INSERT INTO public.merchant_settlement_orders (batch_id, application_id, order_id, gross_sales_ksh)
  SELECT settlement_row.id, p_application_id, order_line.order_id, order_line.gross_sales_ksh
  FROM jsonb_to_recordset(order_details) AS order_line(order_id BIGINT, gross_sales_ksh NUMERIC(14, 2));
  GET DIAGNOSTICS order_count = ROW_COUNT;
  IF order_count <> cardinality(p_order_ids) THEN
    RAISE EXCEPTION 'The settlement order details could not be recorded.';
  END IF;

  INSERT INTO public.merchant_settlement_events (batch_id, application_id, event_type, actor, details)
  VALUES (
    settlement_row.id, p_application_id, 'created', lower(trim(p_actor)),
    jsonb_build_object(
      'gross_sales_ksh', gross_value,
      'commission_ksh', p_commission_ksh,
      'allocated_refunds_ksh', p_allocated_refunds_ksh,
      'allocated_gateway_fees_ksh', p_allocated_gateway_fees_ksh,
      'adjustment_ksh', p_adjustment_ksh,
      'net_amount_ksh', settlement_row.net_amount_ksh,
      'order_count', order_count
    )
  );
  INSERT INTO public.merchant_application_events (application_id, event_type, actor, details)
  VALUES (
    p_application_id, 'merchant_payout_pending_review', 'OnBar Finance',
    jsonb_build_object('batch_id', settlement_row.id, 'status', settlement_row.status, 'amount_ksh', settlement_row.net_amount_ksh)
  );
  RETURN settlement_row;
END;
$$;

CREATE OR REPLACE FUNCTION public.review_merchant_settlement_batch(
  p_batch_id UUID,
  p_decision TEXT,
  p_note TEXT,
  p_actor TEXT
)
RETURNS public.merchant_settlement_batches
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  settlement_row public.merchant_settlement_batches%ROWTYPE;
  latest_attempt public.merchant_settlement_attempts%ROWTYPE;
  destination_row public.merchant_payout_destinations%ROWTYPE;
  event_name TEXT;
BEGIN
  IF p_batch_id IS NULL OR p_decision IS NULL OR p_decision NOT IN ('approved', 'rejected')
    OR p_actor IS NULL OR char_length(trim(p_actor)) NOT BETWEEN 3 AND 254
    OR p_note IS NOT NULL AND char_length(p_note) > 1000
    OR p_decision = 'rejected' AND char_length(trim(coalesce(p_note, ''))) < 5
    OR p_decision = 'approved' AND char_length(trim(coalesce(p_note, ''))) < 5 THEN
    RAISE EXCEPTION 'A valid independent settlement review and note are required.';
  END IF;
  SELECT * INTO settlement_row
  FROM public.merchant_settlement_batches
  WHERE id = p_batch_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Merchant settlement was not found.'; END IF;

  IF settlement_row.status = 'pending_review' AND p_decision IN ('approved', 'rejected') THEN
    IF lower(trim(p_actor)) = settlement_row.created_by THEN
      RAISE EXCEPTION 'The settlement creator cannot approve their own settlement.';
    END IF;
    IF p_decision = 'approved' THEN
      SELECT * INTO destination_row
      FROM public.merchant_payout_destinations
      WHERE id = settlement_row.destination_id
      FOR UPDATE;
      IF NOT FOUND OR destination_row.status <> 'verified'
        OR destination_row.updated_at <> settlement_row.destination_updated_at THEN
        RAISE EXCEPTION 'The verified payout destination changed; create a new settlement after re-verification.';
      END IF;
    END IF;
    UPDATE public.merchant_settlement_batches
    SET status = p_decision,
        approved_by = CASE WHEN p_decision = 'approved' THEN lower(trim(p_actor)) ELSE NULL END,
        approved_at = CASE WHEN p_decision = 'approved' THEN now() ELSE NULL END,
        review_note = nullif(trim(p_note), '')
    WHERE id = settlement_row.id
    RETURNING * INTO settlement_row;
    event_name := p_decision;
  ELSIF settlement_row.status = 'failed' AND p_decision = 'approved' THEN
    IF char_length(trim(coalesce(p_note, ''))) < 5 THEN
      RAISE EXCEPTION 'A retry approval requires a new review note.';
    END IF;
    SELECT * INTO latest_attempt
    FROM public.merchant_settlement_attempts
    WHERE batch_id = settlement_row.id
    ORDER BY attempt_number DESC
    LIMIT 1;
    IF latest_attempt.status <> 'failed'
      OR lower(trim(p_actor)) = settlement_row.created_by
      OR lower(trim(p_actor)) = lower(trim(latest_attempt.completed_by)) THEN
      RAISE EXCEPTION 'A different payout reviewer must approve the retry after confirmed failure.';
    END IF;
    UPDATE public.merchant_settlement_batches
    SET status = 'approved',
        approved_by = lower(trim(p_actor)),
        approved_at = now(),
        review_note = trim(p_note),
        paid_by = NULL,
        paid_at = NULL,
        payment_reference = NULL
    WHERE id = settlement_row.id
    RETURNING * INTO settlement_row;
    event_name := 'retry_approved';
  ELSE
    RAISE EXCEPTION 'A settlement in % status cannot be reviewed as %.', settlement_row.status, p_decision;
  END IF;

  INSERT INTO public.merchant_settlement_events (batch_id, application_id, event_type, actor, details)
  VALUES (
    settlement_row.id, settlement_row.application_id, event_name, lower(trim(p_actor)),
    jsonb_build_object('status', settlement_row.status, 'note', settlement_row.review_note)
  );
  INSERT INTO public.merchant_application_events (application_id, event_type, actor, details)
  VALUES (
    settlement_row.application_id,
    CASE WHEN settlement_row.status = 'rejected' THEN 'merchant_payout_rejected' ELSE 'merchant_payout_approved' END,
    'OnBar Finance',
    jsonb_build_object('batch_id', settlement_row.id, 'status', settlement_row.status, 'amount_ksh', settlement_row.net_amount_ksh)
  );
  RETURN settlement_row;
END;
$$;

CREATE OR REPLACE FUNCTION public.begin_merchant_settlement_attempt(
  p_batch_id UUID,
  p_actor TEXT
)
RETURNS public.merchant_settlement_attempts
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  settlement_row public.merchant_settlement_batches%ROWTYPE;
  previous_attempt public.merchant_settlement_attempts%ROWTYPE;
  attempt_row public.merchant_settlement_attempts%ROWTYPE;
  destination_row public.merchant_payout_destinations%ROWTYPE;
  next_attempt INTEGER;
BEGIN
  IF p_batch_id IS NULL OR p_actor IS NULL OR char_length(trim(p_actor)) NOT BETWEEN 3 AND 254 THEN
    RAISE EXCEPTION 'A valid settlement and payout operator are required.';
  END IF;
  SELECT * INTO settlement_row
  FROM public.merchant_settlement_batches
  WHERE id = p_batch_id
  FOR UPDATE;
  IF NOT FOUND OR settlement_row.status <> 'approved' THEN
    RAISE EXCEPTION 'Only an approved settlement can begin a payout attempt.';
  END IF;
  IF lower(trim(p_actor)) = settlement_row.created_by THEN
    RAISE EXCEPTION 'The settlement creator cannot initiate its payout.';
  END IF;
  SELECT * INTO previous_attempt
  FROM public.merchant_settlement_attempts
  WHERE batch_id = settlement_row.id
  ORDER BY attempt_number DESC
  LIMIT 1;
  IF FOUND AND (
    previous_attempt.status <> 'failed'
    OR lower(trim(p_actor)) = lower(trim(previous_attempt.completed_by))
  ) THEN
    RAISE EXCEPTION 'A retry requires a separately approved, confirmed failed attempt.';
  END IF;
  SELECT * INTO destination_row
  FROM public.merchant_payout_destinations
  WHERE id = settlement_row.destination_id
  FOR UPDATE;
  IF NOT FOUND OR destination_row.status <> 'verified'
    OR destination_row.updated_at <> settlement_row.destination_updated_at THEN
    RAISE EXCEPTION 'The verified payout destination changed; re-verify it before payment.';
  END IF;
  SELECT coalesce(max(attempt_number), 0) + 1 INTO next_attempt
  FROM public.merchant_settlement_attempts
  WHERE batch_id = settlement_row.id;
  INSERT INTO public.merchant_settlement_attempts (batch_id, attempt_number, started_by)
  VALUES (settlement_row.id, next_attempt, lower(trim(p_actor)))
  RETURNING * INTO attempt_row;
  UPDATE public.merchant_settlement_batches
  SET status = 'processing'
  WHERE id = settlement_row.id;
  INSERT INTO public.merchant_settlement_events (batch_id, application_id, attempt_id, event_type, actor, details)
  VALUES (
    settlement_row.id, settlement_row.application_id, attempt_row.id, 'processing', lower(trim(p_actor)),
    jsonb_build_object('attempt_number', next_attempt, 'provider', 'manual')
  );
  INSERT INTO public.merchant_application_events (application_id, event_type, actor, details)
  VALUES (
    settlement_row.application_id, 'merchant_payout_processing', 'OnBar Finance',
    jsonb_build_object('batch_id', settlement_row.id, 'status', 'processing', 'amount_ksh', settlement_row.net_amount_ksh)
  );
  RETURN attempt_row;
END;
$$;

CREATE OR REPLACE FUNCTION public.complete_merchant_settlement_attempt(
  p_batch_id UUID,
  p_result TEXT,
  p_external_reference TEXT,
  p_note TEXT,
  p_actor TEXT
)
RETURNS public.merchant_settlement_batches
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  settlement_row public.merchant_settlement_batches%ROWTYPE;
  attempt_row public.merchant_settlement_attempts%ROWTYPE;
BEGIN
  IF p_batch_id IS NULL OR p_result IS NULL OR p_result NOT IN ('paid', 'failed')
    OR p_actor IS NULL OR char_length(trim(p_actor)) NOT BETWEEN 3 AND 254
    OR p_result = 'paid' AND (p_external_reference IS NULL OR char_length(trim(p_external_reference)) NOT BETWEEN 1 AND 160)
    OR p_result = 'failed' AND char_length(trim(coalesce(p_note, ''))) NOT BETWEEN 5 AND 1000 THEN
    RAISE EXCEPTION 'A valid external payment result and evidence are required.';
  END IF;
  SELECT * INTO settlement_row
  FROM public.merchant_settlement_batches
  WHERE id = p_batch_id AND status = 'processing'
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'No active payout attempt exists for this settlement.'; END IF;
  SELECT * INTO attempt_row
  FROM public.merchant_settlement_attempts
  WHERE batch_id = settlement_row.id AND status = 'processing'
  ORDER BY attempt_number DESC
  LIMIT 1
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'The active payout attempt was not found.'; END IF;

  UPDATE public.merchant_settlement_attempts
  SET status = p_result,
      completed_by = lower(trim(p_actor)),
      completed_at = now(),
      external_reference = CASE WHEN p_result = 'paid' THEN trim(p_external_reference) ELSE NULL END,
      failure_reason = CASE WHEN p_result = 'failed' THEN trim(p_note) ELSE NULL END
  WHERE id = attempt_row.id
  RETURNING * INTO attempt_row;
  UPDATE public.merchant_settlement_batches
  SET status = p_result,
      paid_by = CASE WHEN p_result = 'paid' THEN lower(trim(p_actor)) ELSE NULL END,
      paid_at = CASE WHEN p_result = 'paid' THEN now() ELSE NULL END,
      payment_reference = CASE WHEN p_result = 'paid' THEN trim(p_external_reference) ELSE NULL END,
      review_note = CASE WHEN p_result = 'failed' THEN trim(p_note) ELSE review_note END
  WHERE id = settlement_row.id
  RETURNING * INTO settlement_row;

  INSERT INTO public.merchant_settlement_events (batch_id, application_id, attempt_id, event_type, actor, details)
  VALUES (
    settlement_row.id, settlement_row.application_id, attempt_row.id, p_result, lower(trim(p_actor)),
    jsonb_build_object(
      'status', settlement_row.status,
      'attempt_number', attempt_row.attempt_number,
      'external_reference', attempt_row.external_reference,
      'failure_reason', attempt_row.failure_reason
    )
  );
  INSERT INTO public.merchant_application_events (application_id, event_type, actor, details)
  VALUES (
    settlement_row.application_id,
    CASE WHEN p_result = 'paid' THEN 'merchant_payout_paid' ELSE 'merchant_payout_failed' END,
    'OnBar Finance',
    jsonb_build_object(
      'batch_id', settlement_row.id,
      'status', settlement_row.status,
      'amount_ksh', settlement_row.net_amount_ksh,
      'payment_reference', settlement_row.payment_reference
    )
  );
  RETURN settlement_row;
END;
$$;

REVOKE ALL ON FUNCTION public.create_merchant_settlement_batch(UUID, BIGINT, BIGINT[], NUMERIC, NUMERIC, NUMERIC, NUMERIC, TEXT, TEXT)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.review_merchant_settlement_batch(UUID, TEXT, TEXT, TEXT)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.begin_merchant_settlement_attempt(UUID, TEXT)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.complete_merchant_settlement_attempt(UUID, TEXT, TEXT, TEXT, TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_merchant_settlement_batch(UUID, BIGINT, BIGINT[], NUMERIC, NUMERIC, NUMERIC, NUMERIC, TEXT, TEXT)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.review_merchant_settlement_batch(UUID, TEXT, TEXT, TEXT)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.begin_merchant_settlement_attempt(UUID, TEXT)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.complete_merchant_settlement_attempt(UUID, TEXT, TEXT, TEXT, TEXT)
  TO service_role;

COMMIT;
