BEGIN;

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS tag_treat_customer_key TEXT;

CREATE INDEX IF NOT EXISTS orders_tag_treat_customer_created_idx
  ON public.orders (tag_treat_customer_key, created_at DESC)
  WHERE tag_treat_customer_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.tag_treat_campaigns (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT true,
  starts_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  max_participants INTEGER NOT NULL DEFAULT 200 CHECK (max_participants > 0),
  arm_size INTEGER NOT NULL DEFAULT 100 CHECK (arm_size > 0),
  reward_percent INTEGER NOT NULL DEFAULT 5 CHECK (reward_percent BETWEEN 1 AND 100),
  reward_cap_ksh INTEGER NOT NULL DEFAULT 200 CHECK (reward_cap_ksh > 0),
  minimum_order_ksh INTEGER NOT NULL DEFAULT 1500 CHECK (minimum_order_ksh > 0),
  reward_valid_days INTEGER NOT NULL DEFAULT 30 CHECK (reward_valid_days > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (max_participants = arm_size * 2)
);

INSERT INTO public.tag_treat_campaigns (id, title)
VALUES ('tag-and-treat-pilot', 'Online Bar Tag & Treat')
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.tag_treat_cohorts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id TEXT NOT NULL REFERENCES public.tag_treat_campaigns(id) ON DELETE CASCADE,
  customer_key TEXT NOT NULL,
  first_order_id BIGINT NOT NULL REFERENCES public.orders(id) ON DELETE RESTRICT,
  arm TEXT NOT NULL CHECK (arm IN ('treatment', 'control')),
  slot_number INTEGER NOT NULL CHECK (slot_number BETWEEN 1 AND 100),
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (campaign_id, customer_key),
  UNIQUE (campaign_id, arm, slot_number),
  UNIQUE (campaign_id, first_order_id)
);

CREATE TABLE IF NOT EXISTS public.tag_treat_claims (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cohort_id UUID NOT NULL UNIQUE REFERENCES public.tag_treat_cohorts(id) ON DELETE CASCADE,
  source_order_id BIGINT NOT NULL UNIQUE REFERENCES public.orders(id) ON DELETE RESTRICT,
  platform TEXT NOT NULL CHECK (platform IN ('instagram', 'facebook', 'whatsapp')),
  social_handle TEXT NOT NULL CHECK (length(social_handle) BETWEEN 1 AND 80),
  proof_path TEXT NOT NULL,
  purchase_reason TEXT NOT NULL CHECK (purchase_reason IN (
    'recommendation', 'price_or_offer', 'selection', 'delivery', 'other'
  )),
  repost_permission BOOLEAN NOT NULL DEFAULT false,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  reward_code TEXT UNIQUE,
  reward_expires_at TIMESTAMPTZ,
  reserved_order_id BIGINT REFERENCES public.orders(id) ON DELETE SET NULL,
  reserved_at TIMESTAMPTZ,
  redeemed_order_id BIGINT UNIQUE REFERENCES public.orders(id) ON DELETE SET NULL,
  redeemed_at TIMESTAMPTZ,
  rejection_reason TEXT,
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  reviewed_at TIMESTAMPTZ,
  reviewed_by TEXT,
  CHECK (
    (status = 'approved' AND reward_code IS NOT NULL AND reward_expires_at IS NOT NULL)
    OR status <> 'approved'
  )
);

CREATE INDEX IF NOT EXISTS tag_treat_claims_review_queue_idx
  ON public.tag_treat_claims (status, submitted_at DESC);
CREATE INDEX IF NOT EXISTS tag_treat_claims_platform_idx
  ON public.tag_treat_claims (platform, status);

ALTER TABLE public.tag_treat_campaigns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tag_treat_cohorts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tag_treat_claims ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.tag_treat_campaigns, public.tag_treat_cohorts, public.tag_treat_claims
  FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.tag_treat_campaigns, public.tag_treat_cohorts, public.tag_treat_claims
  TO service_role;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'tag-treat-proofs',
  'tag-treat-proofs',
  false,
  5242880,
  ARRAY['image/jpeg', 'image/png', 'image/webp']::TEXT[]
)
ON CONFLICT (id) DO UPDATE SET
  public = false,
  file_size_limit = 5242880,
  allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp']::TEXT[];

DROP POLICY IF EXISTS tag_treat_proofs_are_private ON storage.objects;
CREATE POLICY tag_treat_proofs_are_private
  ON storage.objects AS RESTRICTIVE
  FOR ALL TO anon, authenticated
  USING (bucket_id <> 'tag-treat-proofs')
  WITH CHECK (bucket_id <> 'tag-treat-proofs');

CREATE OR REPLACE FUNCTION public.enroll_tag_treat_customer(
  campaign_id_input TEXT,
  customer_key_input TEXT,
  order_id_input BIGINT
)
RETURNS TABLE (arm TEXT, slot_number INTEGER)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  campaign_row public.tag_treat_campaigns%ROWTYPE;
  existing_arm TEXT;
  existing_slot INTEGER;
  treatment_count INTEGER;
  control_count INTEGER;
  selected_arm TEXT;
  selected_slot INTEGER;
BEGIN
  IF customer_key_input IS NULL OR length(customer_key_input) < 32 OR order_id_input IS NULL THEN
    RAISE EXCEPTION 'A valid customer and completed order are required.';
  END IF;

  SELECT * INTO campaign_row
  FROM public.tag_treat_campaigns
  WHERE id = campaign_id_input
    AND is_active
    AND starts_at <= now()
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN;
  END IF;

  SELECT c.arm, c.slot_number INTO existing_arm, existing_slot
  FROM public.tag_treat_cohorts AS c
  WHERE c.campaign_id = campaign_id_input
    AND c.customer_key = customer_key_input;
  IF FOUND THEN
    RETURN QUERY SELECT existing_arm, existing_slot;
    RETURN;
  END IF;

  SELECT
    count(*) FILTER (WHERE c.arm = 'treatment')::INTEGER,
    count(*) FILTER (WHERE c.arm = 'control')::INTEGER
  INTO treatment_count, control_count
  FROM public.tag_treat_cohorts AS c
  WHERE c.campaign_id = campaign_id_input;

  IF treatment_count + control_count >= campaign_row.max_participants THEN
    RETURN;
  END IF;

  IF treatment_count < control_count THEN
    selected_arm := 'treatment';
  ELSIF control_count < treatment_count THEN
    selected_arm := 'control';
  ELSE
    selected_arm := CASE WHEN random() < 0.5 THEN 'treatment' ELSE 'control' END;
  END IF;
  selected_slot := CASE WHEN selected_arm = 'treatment' THEN treatment_count ELSE control_count END + 1;

  INSERT INTO public.tag_treat_cohorts (
    campaign_id, customer_key, first_order_id, arm, slot_number
  )
  VALUES (
    campaign_id_input, customer_key_input, order_id_input, selected_arm, selected_slot
  )
  ON CONFLICT (campaign_id, customer_key) DO NOTHING;

  SELECT c.arm, c.slot_number INTO existing_arm, existing_slot
  FROM public.tag_treat_cohorts AS c
  WHERE c.campaign_id = campaign_id_input
    AND c.customer_key = customer_key_input;
  RETURN QUERY SELECT existing_arm, existing_slot;
END;
$$;

CREATE OR REPLACE FUNCTION public.assign_tag_treat_cohort_after_order_completion()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.tag_treat_customer_key IS NOT NULL
     AND NEW.status IN ('Paid', 'Delivered', 'Completed')
     AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM NEW.status) THEN
    PERFORM public.enroll_tag_treat_customer(
      'tag-and-treat-pilot',
      NEW.tag_treat_customer_key,
      NEW.id
    );
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS orders_assign_tag_treat_cohort ON public.orders;
CREATE TRIGGER orders_assign_tag_treat_cohort
  AFTER INSERT OR UPDATE OF status ON public.orders
  FOR EACH ROW
  EXECUTE FUNCTION public.assign_tag_treat_cohort_after_order_completion();

CREATE OR REPLACE FUNCTION public.reserve_tag_treat_reward(
  claim_id_input UUID,
  reward_code_input TEXT,
  customer_key_input TEXT,
  order_id_input BIGINT,
  item_subtotal_input NUMERIC
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  claim_row public.tag_treat_claims%ROWTYPE;
  campaign_row public.tag_treat_campaigns%ROWTYPE;
  reserved_order_status TEXT;
  reserved_order_payment_method TEXT;
  reserved_order_created_at TIMESTAMPTZ;
  calculated_discount INTEGER;
BEGIN
  SELECT cl.* INTO claim_row
  FROM public.tag_treat_claims AS cl
  JOIN public.tag_treat_cohorts AS co ON co.id = cl.cohort_id
  WHERE cl.id = claim_id_input
    AND cl.reward_code = reward_code_input
    AND co.customer_key = customer_key_input
  FOR UPDATE OF cl;
  IF NOT FOUND OR claim_row.status <> 'approved' OR claim_row.reward_expires_at <= now() THEN
    RAISE EXCEPTION 'This Tag & Treat reward is invalid or expired.';
  END IF;

  IF claim_row.redeemed_order_id IS NOT NULL THEN
    IF claim_row.redeemed_order_id = order_id_input THEN
      SELECT * INTO campaign_row FROM public.tag_treat_campaigns
      WHERE id = 'tag-and-treat-pilot';
      RETURN LEAST(
        floor(item_subtotal_input * campaign_row.reward_percent / 100)::INTEGER,
        campaign_row.reward_cap_ksh
      );
    END IF;
    RAISE EXCEPTION 'This Tag & Treat reward has already been used.';
  END IF;

  SELECT * INTO campaign_row FROM public.tag_treat_campaigns
  WHERE id = 'tag-and-treat-pilot';
  IF NOT FOUND OR item_subtotal_input < campaign_row.minimum_order_ksh THEN
    RAISE EXCEPTION 'This Tag & Treat reward requires a KSh 1,500 item subtotal.';
  END IF;

  IF claim_row.reserved_order_id IS NOT NULL
     AND claim_row.reserved_order_id <> order_id_input THEN
    SELECT o.status, o.payment_method, o.created_at
    INTO reserved_order_status, reserved_order_payment_method, reserved_order_created_at
    FROM public.orders AS o
    WHERE o.id = claim_row.reserved_order_id;
    IF NOT FOUND
       OR reserved_order_status IN ('Cancelled', 'Payment Failed', 'Refunded', 'Returned')
       OR (
         reserved_order_status IN ('Pending', 'Payment Pending')
         AND reserved_order_payment_method IS DISTINCT FROM 'COD'
         AND reserved_order_created_at < now() - INTERVAL '24 hours'
       ) THEN
      UPDATE public.tag_treat_claims
      SET reserved_order_id = NULL, reserved_at = NULL
      WHERE id = claim_row.id;
    ELSE
      RAISE EXCEPTION 'This Tag & Treat reward is reserved for another order.';
    END IF;
  END IF;

  calculated_discount := LEAST(
    floor(item_subtotal_input * campaign_row.reward_percent / 100)::INTEGER,
    campaign_row.reward_cap_ksh
  );
  UPDATE public.tag_treat_claims
  SET reserved_order_id = order_id_input, reserved_at = now()
  WHERE id = claim_row.id
    AND redeemed_order_id IS NULL;
  RETURN calculated_discount;
END;
$$;

CREATE OR REPLACE FUNCTION public.finalize_tag_treat_reward_for_order()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.status IN ('Paid', 'Delivered', 'Completed') THEN
    UPDATE public.tag_treat_claims
    SET redeemed_order_id = NEW.id,
        redeemed_at = COALESCE(redeemed_at, now()),
        reserved_order_id = NULL,
        reserved_at = NULL
    WHERE reserved_order_id = NEW.id
      AND redeemed_order_id IS NULL;
  ELSIF NEW.status IN ('Cancelled', 'Payment Failed', 'Refunded', 'Returned') THEN
    UPDATE public.tag_treat_claims
    SET reserved_order_id = NULL, reserved_at = NULL
    WHERE reserved_order_id = NEW.id
      AND redeemed_order_id IS NULL;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS orders_finalize_tag_treat_reward ON public.orders;
CREATE TRIGGER orders_finalize_tag_treat_reward
  AFTER UPDATE OF status ON public.orders
  FOR EACH ROW
  WHEN (OLD.status IS DISTINCT FROM NEW.status)
  EXECUTE FUNCTION public.finalize_tag_treat_reward_for_order();

REVOKE ALL ON FUNCTION public.enroll_tag_treat_customer(TEXT, TEXT, BIGINT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.reserve_tag_treat_reward(UUID, TEXT, TEXT, BIGINT, NUMERIC) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enroll_tag_treat_customer(TEXT, TEXT, BIGINT) TO service_role;
GRANT EXECUTE ON FUNCTION public.reserve_tag_treat_reward(UUID, TEXT, TEXT, BIGINT, NUMERIC) TO service_role;

COMMIT;
