-- Consent-gated merchant birthday, milestone, and referral rewards.
-- Automated bonuses require verified delivered orders with complete item-cost
-- and order-financial evidence. The margin budget is gross product margin only;
-- it excludes fees, taxes, delivery, and other operating costs.
-- Apply after MIDNIGHT_MARKET_FOUNDATION.sql, MERCHANT_OPERATIONS_MIGRATION.sql,
-- MERCHANT_APPLICATION_ACCOUNT_LINK_MIGRATION.sql,
-- ORDER_FINANCIAL_LEDGER_MIGRATION.sql, and
-- MERCHANT_SCOPED_REWARDS_MIGRATION.sql.

BEGIN;

DO $$
BEGIN
  IF to_regclass('public.merchant_loyalty_programs') IS NULL
     OR to_regclass('public.merchant_loyalty_rewards') IS NULL
     OR to_regclass('public.merchant_loyalty_entries') IS NULL
     OR to_regclass('public.merchant_fulfillment_events') IS NULL
     OR to_regclass('public.merchant_product_batches') IS NULL
     OR to_regclass('public.merchant_applications') IS NULL
     OR to_regclass('public.financial_ledger') IS NULL
     OR to_regclass('public.orders') IS NULL
     OR to_regclass('public.order_items') IS NULL THEN
    RAISE EXCEPTION 'Merchant reward incentives require the merchant order and financial schemas.'
      USING HINT = 'Apply the listed merchant operations, financial ledger, and merchant-scoped rewards migrations first.';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'merchant_applications'
      AND column_name = 'account_user_id'
  ) THEN
    RAISE EXCEPTION 'Merchant reward incentives require merchant application account linking.'
      USING HINT = 'Apply MERCHANT_APPLICATION_ACCOUNT_LINK_MIGRATION.sql first.';
  END IF;
END;
$$;

ALTER TABLE public.merchant_loyalty_programs
  ADD COLUMN IF NOT EXISTS birthday_enabled BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS birthday_points INTEGER NOT NULL DEFAULT 0
    CHECK (birthday_points BETWEEN 0 AND 1000000),
  ADD COLUMN IF NOT EXISTS milestone_enabled BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS milestone_order_count INTEGER NOT NULL DEFAULT 0
    CHECK (milestone_order_count BETWEEN 0 AND 1000000),
  ADD COLUMN IF NOT EXISTS milestone_points INTEGER NOT NULL DEFAULT 0
    CHECK (milestone_points BETWEEN 0 AND 1000000),
  ADD COLUMN IF NOT EXISTS referral_enabled BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS referral_points INTEGER NOT NULL DEFAULT 0
    CHECK (referral_points BETWEEN 0 AND 1000000),
  ADD COLUMN IF NOT EXISTS point_value_ksh NUMERIC(12, 6)
    CHECK (point_value_ksh IS NULL OR point_value_ksh BETWEEN 0.000001 AND 1000),
  ADD COLUMN IF NOT EXISTS max_reward_cost_pct_of_margin NUMERIC(5, 2) NOT NULL DEFAULT 0
    CHECK (max_reward_cost_pct_of_margin BETWEEN 0 AND 100),
  ADD COLUMN IF NOT EXISTS order_application_id UUID
    REFERENCES public.merchant_applications(id) ON DELETE SET NULL;

CREATE UNIQUE INDEX IF NOT EXISTS merchant_loyalty_order_application_uidx
  ON public.merchant_loyalty_programs (order_application_id)
  WHERE order_application_id IS NOT NULL;

ALTER TABLE public.merchant_loyalty_rewards
  ADD COLUMN IF NOT EXISTS cost_ksh NUMERIC(12, 2)
    CHECK (cost_ksh IS NULL OR cost_ksh > 0);

ALTER TABLE public.merchant_loyalty_entries
  ADD COLUMN IF NOT EXISTS verified_order_id BIGINT REFERENCES public.orders(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS bonus_key TEXT,
  ADD COLUMN IF NOT EXISTS reward_cost_ksh NUMERIC(12, 2)
    CHECK (reward_cost_ksh IS NULL OR reward_cost_ksh >= 0);

ALTER TABLE public.merchant_loyalty_entries
  DROP CONSTRAINT IF EXISTS merchant_loyalty_entry_shape_check;
ALTER TABLE public.merchant_loyalty_entries
  ADD CONSTRAINT merchant_loyalty_entry_shape_check CHECK (
    (entry_type = 'manual_earn'
      AND points_delta > 0
      AND source_reference IS NOT NULL
      AND purchase_amount_ksh IS NOT NULL
      AND points_per_100_ksh IS NOT NULL
      AND request_key IS NULL
      AND reward_id IS NULL
      AND redemption_code IS NULL
      AND redemption_status IS NULL
      AND bonus_key IS NULL)
    OR
    (entry_type = 'redemption'
      AND points_delta < 0
      AND source_reference IS NULL
      AND purchase_amount_ksh IS NULL
      AND points_per_100_ksh IS NULL
      AND request_key IS NOT NULL
      AND reward_id IS NOT NULL
      AND reward_name_snapshot IS NOT NULL
      AND redemption_code IS NOT NULL
      AND redemption_status IS NOT NULL
      AND bonus_key IS NULL)
    OR
    (entry_type IN ('birthday_earn', 'milestone_earn', 'referral_earn')
      AND points_delta > 0
      AND source_reference IS NOT NULL
      AND purchase_amount_ksh IS NULL
      AND points_per_100_ksh IS NULL
      AND request_key IS NULL
      AND reward_id IS NULL
      AND redemption_code IS NULL
      AND redemption_status IS NULL
      AND verified_order_id IS NOT NULL
      AND bonus_key IS NOT NULL
      AND length(trim(bonus_key)) BETWEEN 1 AND 120)
  );

CREATE UNIQUE INDEX IF NOT EXISTS merchant_loyalty_bonus_once_uidx
  ON public.merchant_loyalty_entries (merchant_id, customer_user_id, entry_type, bonus_key)
  WHERE entry_type IN ('birthday_earn', 'milestone_earn', 'referral_earn');

CREATE TABLE IF NOT EXISTS public.merchant_loyalty_customer_consents (
  merchant_id UUID NOT NULL REFERENCES public.merchant_loyalty_programs(merchant_id) ON DELETE CASCADE,
  customer_user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  birthday_opt_in BOOLEAN NOT NULL DEFAULT false,
  birthday_consented_at TIMESTAMPTZ,
  milestone_opt_in BOOLEAN NOT NULL DEFAULT false,
  milestone_consented_at TIMESTAMPTZ,
  referral_opt_in BOOLEAN NOT NULL DEFAULT false,
  referral_consented_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (merchant_id, customer_user_id),
  CHECK (birthday_opt_in = (birthday_consented_at IS NOT NULL)),
  CHECK (milestone_opt_in = (milestone_consented_at IS NOT NULL)),
  CHECK (referral_opt_in = (referral_consented_at IS NOT NULL))
);

CREATE TABLE IF NOT EXISTS public.merchant_loyalty_referral_codes (
  merchant_id UUID NOT NULL REFERENCES public.merchant_loyalty_programs(merchant_id) ON DELETE CASCADE,
  customer_user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  code TEXT NOT NULL UNIQUE CHECK (code ~ '^[A-Z0-9]{12}$'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (merchant_id, customer_user_id)
);

CREATE TABLE IF NOT EXISTS public.merchant_loyalty_referrals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id UUID NOT NULL REFERENCES public.merchant_loyalty_programs(merchant_id) ON DELETE CASCADE,
  referrer_user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  referred_user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  referral_code TEXT NOT NULL REFERENCES public.merchant_loyalty_referral_codes(code) ON DELETE RESTRICT,
  status TEXT NOT NULL DEFAULT 'accepted'
    CHECK (status IN ('accepted', 'qualified')),
  accepted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  qualified_at TIMESTAMPTZ,
  qualified_order_id BIGINT REFERENCES public.orders(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (merchant_id, referred_user_id),
  CHECK (referrer_user_id <> referred_user_id),
  CHECK (
    (status = 'accepted' AND qualified_at IS NULL AND qualified_order_id IS NULL)
    OR
    (status = 'qualified' AND qualified_at IS NOT NULL AND qualified_order_id IS NOT NULL)
  )
);

CREATE TABLE IF NOT EXISTS public.merchant_loyalty_order_budgets (
  merchant_id UUID NOT NULL REFERENCES public.merchant_loyalty_programs(merchant_id) ON DELETE CASCADE,
  order_id BIGINT NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  customer_user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  revenue_ksh NUMERIC(12, 2) NOT NULL CHECK (revenue_ksh > 0),
  item_cost_ksh NUMERIC(12, 2) NOT NULL CHECK (item_cost_ksh > 0),
  gross_margin_ksh NUMERIC(12, 2) NOT NULL CHECK (gross_margin_ksh > 0),
  reward_budget_ksh NUMERIC(12, 2) NOT NULL CHECK (reward_budget_ksh > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (merchant_id, order_id, customer_user_id)
);

CREATE INDEX IF NOT EXISTS merchant_loyalty_referrals_inviter_idx
  ON public.merchant_loyalty_referrals (merchant_id, referrer_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS merchant_loyalty_order_budgets_customer_idx
  ON public.merchant_loyalty_order_budgets (merchant_id, customer_user_id, created_at DESC);

ALTER TABLE public.merchant_loyalty_customer_consents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.merchant_loyalty_referral_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.merchant_loyalty_referrals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.merchant_loyalty_order_budgets ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.merchant_loyalty_customer_consents,
  public.merchant_loyalty_referral_codes,
  public.merchant_loyalty_referrals,
  public.merchant_loyalty_order_budgets FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.merchant_loyalty_customer_consents,
  public.merchant_loyalty_referral_codes, public.merchant_loyalty_referrals,
  public.merchant_loyalty_order_budgets TO service_role;
GRANT SELECT, INSERT, UPDATE ON public.merchant_loyalty_entries TO service_role;

CREATE OR REPLACE FUNCTION public.merchant_loyalty_order_margin_evidence(
  order_input BIGINT,
  customer_input UUID,
  application_input UUID
)
RETURNS TABLE(revenue_ksh NUMERIC, item_cost_ksh NUMERIC, gross_margin_ksh NUMERIC)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  order_row public.orders%ROWTYPE;
  item_count BIGINT;
  item_cost NUMERIC;
  revenue_count BIGINT;
  cost_count BIGINT;
  recorded_revenue NUMERIC;
  recorded_cost NUMERIC;
BEGIN
  SELECT * INTO order_row
  FROM public.orders
  WHERE id = order_input AND user_id = customer_input
    AND status = 'Delivered'
  FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Only the customer’s delivered order can qualify for merchant rewards.'
      USING ERRCODE = 'P0001';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.merchant_fulfillment_events AS event
    WHERE event.order_id = order_input
      AND event.application_id = application_input
      AND event.event_type = 'delivered'
  ) OR NOT EXISTS (
    SELECT 1 FROM public.merchant_applications AS application
    WHERE application.id = application_input
      AND application.status = 'approved'
  ) THEN
    RAISE EXCEPTION 'The delivered order is not verified for this approved merchant.'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT count(*)::BIGINT,
         COALESCE(sum(item.unit_cost * item.quantity), 0)
    INTO item_count, item_cost
  FROM public.order_items AS item
  WHERE item.order_id = order_input
    AND item.quantity > 0
    AND item.unit_price > 0
    AND item.unit_cost IS NOT NULL
    AND item.unit_cost > 0
    AND item.product_id IS NOT NULL
    AND EXISTS (
      SELECT 1 FROM public.merchant_product_batches AS batch
      WHERE batch.application_id = application_input
        AND batch.product_id = item.product_id
    );

  IF item_count = 0 OR EXISTS (
    SELECT 1 FROM public.order_items AS item
    WHERE item.order_id = order_input
      AND (item.quantity IS NULL OR item.quantity <= 0
        OR item.unit_price IS NULL OR item.unit_price <= 0
        OR item.unit_cost IS NULL OR item.unit_cost <= 0
        OR item.product_id IS NULL
        OR NOT EXISTS (
          SELECT 1 FROM public.merchant_product_batches AS batch
          WHERE batch.application_id = application_input
            AND batch.product_id = item.product_id
        ))
  ) THEN
    RAISE EXCEPTION 'Complete positive item costs and a single-merchant order are required for margin qualification.'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT count(*) FILTER (WHERE ledger.entry_type = 'REVENUE'),
         count(*) FILTER (WHERE ledger.entry_type = 'COST'),
         sum(ledger.amount) FILTER (WHERE ledger.entry_type = 'REVENUE'),
         sum(ledger.amount) FILTER (WHERE ledger.entry_type = 'COST')
    INTO revenue_count, cost_count, recorded_revenue, recorded_cost
  FROM public.financial_ledger AS ledger
  WHERE ledger.order_id = order_input
    AND ledger.entry_type IN ('REVENUE', 'COST');

  IF revenue_count <> 1 OR cost_count <> 1
     OR recorded_revenue IS NULL OR recorded_revenue <= 0
     OR recorded_cost IS NULL OR recorded_cost <= 0
     OR order_row.total_price IS NULL OR order_row.total_price <= 0
     OR abs(recorded_revenue - order_row.total_price) > 0.01
     OR abs(recorded_cost - item_cost) > 0.01
     OR recorded_revenue <= recorded_cost THEN
    RAISE EXCEPTION 'Recorded order revenue, item costs, and positive gross margin must reconcile before rewards qualify.'
      USING ERRCODE = 'P0001';
  END IF;

  RETURN QUERY SELECT round(recorded_revenue, 2), round(recorded_cost, 2),
    round(recorded_revenue - recorded_cost, 2);
END;
$$;

CREATE OR REPLACE FUNCTION public.merchant_loyalty_points_capacity(
  merchant_input UUID,
  customer_input UUID,
  point_value_input NUMERIC
)
RETURNS BIGINT
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  budget_total NUMERIC;
  spent_total NUMERIC;
  current_balance BIGINT;
BEGIN
  IF point_value_input IS NULL OR point_value_input <= 0
     OR EXISTS (
       SELECT 1 FROM public.merchant_loyalty_entries AS entry
       WHERE entry.merchant_id = merchant_input
         AND entry.customer_user_id = customer_input
         AND entry.entry_type = 'redemption'
         AND entry.reward_cost_ksh IS NULL
     ) THEN
    RETURN 0;
  END IF;
  SELECT COALESCE(sum(budget.reward_budget_ksh), 0)
    INTO budget_total
  FROM public.merchant_loyalty_order_budgets AS budget
  WHERE budget.merchant_id = merchant_input
    AND budget.customer_user_id = customer_input;
  SELECT COALESCE(sum(entry.reward_cost_ksh), 0)
    INTO spent_total
  FROM public.merchant_loyalty_entries AS entry
  WHERE entry.merchant_id = merchant_input
    AND entry.customer_user_id = customer_input
    AND entry.entry_type = 'redemption';
  SELECT COALESCE(sum(entry.points_delta), 0)::BIGINT
    INTO current_balance
  FROM public.merchant_loyalty_entries AS entry
  WHERE entry.merchant_id = merchant_input
    AND entry.customer_user_id = customer_input;
  RETURN GREATEST(0, floor(
    (budget_total - spent_total - GREATEST(current_balance, 0) * point_value_input)
    / point_value_input
  ))::BIGINT;
END;
$$;

CREATE OR REPLACE FUNCTION public.award_merchant_loyalty_bonus(
  merchant_input UUID,
  customer_input UUID,
  actor_input UUID,
  order_input BIGINT,
  entry_type_input TEXT,
  bonus_key_input TEXT,
  desired_points_input INTEGER,
  point_value_input NUMERIC,
  note_input TEXT
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  capacity BIGINT;
  awarded INTEGER;
BEGIN
  IF entry_type_input NOT IN ('birthday_earn', 'milestone_earn', 'referral_earn')
     OR desired_points_input < 1 OR point_value_input IS NULL OR point_value_input <= 0 THEN
    RETURN 0;
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.merchant_loyalty_entries AS entry
    WHERE entry.merchant_id = merchant_input
      AND entry.customer_user_id = customer_input
      AND entry.entry_type = entry_type_input
      AND entry.bonus_key = bonus_key_input
  ) THEN
    RETURN 0;
  END IF;
  capacity := public.merchant_loyalty_points_capacity(
    merchant_input, customer_input, point_value_input
  );
  awarded := LEAST(desired_points_input::BIGINT, capacity)::INTEGER;
  IF awarded < 1 THEN
    RETURN 0;
  END IF;
  INSERT INTO public.merchant_loyalty_entries (
    merchant_id, customer_user_id, actor_user_id, entry_type, points_delta,
    source_reference, verified_order_id, bonus_key, reward_cost_ksh, description
  ) VALUES (
    merchant_input, customer_input, actor_input, entry_type_input, awarded,
    order_input::TEXT, order_input, bonus_key_input,
    round(awarded * point_value_input, 2), left(trim(note_input), 240)
  );
  RETURN awarded;
END;
$$;

CREATE OR REPLACE FUNCTION public.set_member_merchant_reward_preferences(
  merchant_input UUID,
  customer_input UUID,
  birthday_input BOOLEAN,
  milestone_input BOOLEAN,
  referral_input BOOLEAN
)
RETURNS TABLE(birthday_opt_in BOOLEAN, milestone_opt_in BOOLEAN, referral_opt_in BOOLEAN, referral_code TEXT)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  program_row public.merchant_loyalty_programs%ROWTYPE;
  code_value TEXT;
BEGIN
  IF merchant_input IS NULL OR customer_input IS NULL
     OR birthday_input IS NULL OR milestone_input IS NULL OR referral_input IS NULL THEN
    RAISE EXCEPTION 'Choose each merchant reward consent setting.'
      USING ERRCODE = '22023';
  END IF;
  SELECT * INTO program_row
  FROM public.merchant_loyalty_programs
  WHERE merchant_id = merchant_input AND enabled = true;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This merchant rewards program is not active.'
      USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO public.merchant_loyalty_customer_consents (
    merchant_id, customer_user_id, birthday_opt_in, birthday_consented_at,
    milestone_opt_in, milestone_consented_at, referral_opt_in, referral_consented_at
  ) VALUES (
    merchant_input, customer_input,
    birthday_input, CASE WHEN birthday_input THEN now() END,
    milestone_input, CASE WHEN milestone_input THEN now() END,
    referral_input, CASE WHEN referral_input THEN now() END
  )
  ON CONFLICT (merchant_id, customer_user_id) DO UPDATE SET
    birthday_opt_in = EXCLUDED.birthday_opt_in,
    birthday_consented_at = EXCLUDED.birthday_consented_at,
    milestone_opt_in = EXCLUDED.milestone_opt_in,
    milestone_consented_at = EXCLUDED.milestone_consented_at,
    referral_opt_in = EXCLUDED.referral_opt_in,
    referral_consented_at = EXCLUDED.referral_consented_at,
    updated_at = now();

  IF referral_input AND program_row.referral_enabled THEN
    INSERT INTO public.merchant_loyalty_referral_codes (merchant_id, customer_user_id, code)
    VALUES (merchant_input, customer_input,
      upper(substr(encode(gen_random_bytes(8), 'hex'), 1, 12)))
    ON CONFLICT (merchant_id, customer_user_id) DO NOTHING;
  END IF;
  SELECT referral.code INTO code_value
  FROM public.merchant_loyalty_referral_codes AS referral
  WHERE referral.merchant_id = merchant_input
    AND referral.customer_user_id = customer_input
    AND referral_input;
  RETURN QUERY SELECT birthday_input, milestone_input, referral_input, code_value;
END;
$$;

CREATE OR REPLACE FUNCTION public.accept_member_merchant_referral(
  merchant_input UUID,
  customer_input UUID,
  referral_code_input TEXT
)
RETURNS TABLE(accepted BOOLEAN)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  referrer UUID;
BEGIN
  IF merchant_input IS NULL OR customer_input IS NULL
     OR referral_code_input !~ '^[A-Z0-9]{12}$' THEN
    RAISE EXCEPTION 'Enter a valid merchant referral code.'
      USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (
    SELECT 1
    FROM public.merchant_loyalty_programs AS program
    JOIN public.merchant_loyalty_customer_consents AS consent
      ON consent.merchant_id = program.merchant_id
     AND consent.customer_user_id = customer_input
     AND consent.referral_opt_in
    WHERE program.merchant_id = merchant_input
      AND program.enabled AND program.referral_enabled
  ) THEN
    RAISE EXCEPTION 'Opt in to this merchant’s referral rewards before accepting a referral.'
      USING ERRCODE = 'P0001';
  END IF;
  SELECT referral.customer_user_id INTO referrer
  FROM public.merchant_loyalty_referral_codes AS referral
  WHERE referral.merchant_id = merchant_input
    AND referral.code = referral_code_input;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This referral code is not valid for the selected merchant.'
      USING ERRCODE = 'P0001';
  END IF;
  IF referrer = customer_input THEN
    RAISE EXCEPTION 'You cannot use your own referral code.'
      USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.merchant_loyalty_customer_consents AS consent
    WHERE consent.merchant_id = merchant_input
      AND consent.customer_user_id = referrer
      AND consent.referral_opt_in
  ) THEN
    RAISE EXCEPTION 'This referral is unavailable because its owner has not opted in.'
      USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO public.merchant_loyalty_referrals (
    merchant_id, referrer_user_id, referred_user_id, referral_code
  ) VALUES (
    merchant_input, referrer, customer_input, referral_code_input
  )
  ON CONFLICT (merchant_id, referred_user_id) DO NOTHING;
  IF NOT FOUND THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.merchant_loyalty_referrals AS referral
      WHERE referral.merchant_id = merchant_input
        AND referral.referred_user_id = customer_input
        AND referral.referrer_user_id = referrer
    ) THEN
      RAISE EXCEPTION 'This customer already used a referral for this merchant.'
        USING ERRCODE = '23505';
    END IF;
  END IF;
  RETURN QUERY SELECT true;
END;
$$;

CREATE OR REPLACE FUNCTION public.qualify_member_merchant_reward_order(
  merchant_input UUID,
  customer_input UUID,
  order_input BIGINT
)
RETURNS TABLE(
  already_verified BOOLEAN,
  birthday_points_awarded INTEGER,
  milestone_points_awarded INTEGER,
  referral_points_each INTEGER,
  verified_gross_margin_ksh NUMERIC
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  program_row public.merchant_loyalty_programs%ROWTYPE;
  order_row public.orders%ROWTYPE;
  margin_row RECORD;
  consent_row public.merchant_loyalty_customer_consents%ROWTYPE;
  referral_row public.merchant_loyalty_referrals%ROWTYPE;
  order_count BIGINT;
  buyer_budget NUMERIC;
  inviter_budget NUMERIC;
  buyer_capacity BIGINT;
  inviter_capacity BIGINT;
  birthday_award INTEGER := 0;
  milestone_award INTEGER := 0;
  referral_award INTEGER := 0;
  was_verified BOOLEAN;
  birthday_year INTEGER;
  buyer_has_referral BOOLEAN := false;
BEGIN
  IF merchant_input IS NULL OR customer_input IS NULL OR order_input IS NULL THEN
    RAISE EXCEPTION 'A merchant, customer, and completed order are required.'
      USING ERRCODE = '22023';
  END IF;
  SELECT * INTO program_row
  FROM public.merchant_loyalty_programs
  WHERE merchant_id = merchant_input AND enabled = true;
  IF NOT FOUND OR program_row.order_application_id IS NULL
     OR program_row.point_value_ksh IS NULL
     OR program_row.max_reward_cost_pct_of_margin <= 0 THEN
    RAISE EXCEPTION 'Verified-order bonuses are not configured for this merchant.'
      USING ERRCODE = 'P0001';
  END IF;
  SELECT * INTO order_row
  FROM public.orders
  WHERE id = order_input AND user_id = customer_input
    AND status = 'Delivered'
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Only your delivered order can qualify for merchant rewards.'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT * INTO margin_row
  FROM public.merchant_loyalty_order_margin_evidence(
    order_input, customer_input, program_row.order_application_id
  );

  SELECT * INTO consent_row
  FROM public.merchant_loyalty_customer_consents
  WHERE merchant_id = merchant_input AND customer_user_id = customer_input;

  SELECT EXISTS (
    SELECT 1
    FROM public.merchant_loyalty_referrals AS referral
    JOIN public.merchant_loyalty_customer_consents AS referrer_consent
      ON referrer_consent.merchant_id = referral.merchant_id
     AND referrer_consent.customer_user_id = referral.referrer_user_id
     AND referrer_consent.referral_opt_in
     AND referrer_consent.referral_consented_at <= order_row.created_at
    WHERE referral.merchant_id = merchant_input
      AND referral.referred_user_id = customer_input
      AND referral.status = 'accepted'
      AND referral.accepted_at <= order_row.created_at
      AND COALESCE(consent_row.referral_opt_in, false)
      AND consent_row.referral_consented_at <= order_row.created_at
  ) INTO buyer_has_referral;

  buyer_budget := margin_row.gross_margin_ksh
    * program_row.max_reward_cost_pct_of_margin / 100;
  IF buyer_has_referral THEN
    buyer_budget := round(buyer_budget / 2, 2);
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.merchant_loyalty_order_budgets AS budget
    WHERE budget.merchant_id = merchant_input
      AND budget.order_id = order_input
      AND budget.customer_user_id = customer_input
  ) INTO was_verified;
  INSERT INTO public.merchant_loyalty_order_budgets (
    merchant_id, order_id, customer_user_id, revenue_ksh, item_cost_ksh,
    gross_margin_ksh, reward_budget_ksh
  ) VALUES (
    merchant_input, order_input, customer_input, margin_row.revenue_ksh,
    margin_row.item_cost_ksh, margin_row.gross_margin_ksh, buyer_budget
  )
  ON CONFLICT (merchant_id, order_id, customer_user_id) DO NOTHING;

  IF buyer_has_referral THEN
    SELECT * INTO referral_row
    FROM public.merchant_loyalty_referrals AS referral
    WHERE referral.merchant_id = merchant_input
      AND referral.referred_user_id = customer_input
      AND referral.status = 'accepted'
      AND referral.accepted_at <= order_row.created_at
    FOR UPDATE;
    inviter_budget := margin_row.gross_margin_ksh
      * program_row.max_reward_cost_pct_of_margin / 100 - buyer_budget;
    INSERT INTO public.merchant_loyalty_order_budgets (
      merchant_id, order_id, customer_user_id, revenue_ksh, item_cost_ksh,
      gross_margin_ksh, reward_budget_ksh
    ) VALUES (
      merchant_input, order_input, referral_row.referrer_user_id,
      margin_row.revenue_ksh, margin_row.item_cost_ksh,
      margin_row.gross_margin_ksh, inviter_budget
    )
    ON CONFLICT (merchant_id, order_id, customer_user_id) DO NOTHING;
    buyer_capacity := public.merchant_loyalty_points_capacity(
      merchant_input, customer_input, program_row.point_value_ksh
    );
    inviter_capacity := public.merchant_loyalty_points_capacity(
      merchant_input, referral_row.referrer_user_id, program_row.point_value_ksh
    );
    referral_award := LEAST(
      program_row.referral_points::BIGINT,
      buyer_capacity,
      inviter_capacity
    )::INTEGER;
    IF program_row.referral_enabled AND referral_award > 0 THEN
      PERFORM public.award_merchant_loyalty_bonus(
        merchant_input, customer_input, NULL, order_input, 'referral_earn',
        'referral-' || referral_row.id::TEXT, referral_award,
        program_row.point_value_ksh, 'Two-sided merchant referral reward'
      );
      PERFORM public.award_merchant_loyalty_bonus(
        merchant_input, referral_row.referrer_user_id, NULL, order_input,
        'referral_earn', 'referral-' || referral_row.id::TEXT, referral_award,
        program_row.point_value_ksh, 'Two-sided merchant referral reward'
      );
      UPDATE public.merchant_loyalty_referrals
      SET status = 'qualified', qualified_at = now(), qualified_order_id = order_input
      WHERE id = referral_row.id AND status = 'accepted';
    ELSE
      referral_award := 0;
    END IF;
  END IF;

  IF COALESCE(consent_row.birthday_opt_in, false)
     AND consent_row.birthday_consented_at <= order_row.created_at
     AND program_row.birthday_enabled
     AND program_row.birthday_points > 0
     AND EXISTS (
       SELECT 1 FROM public.profiles AS profile
       WHERE profile.id = customer_input
         AND profile.birth_date IS NOT NULL
         AND extract(month FROM profile.birth_date) =
             extract(month FROM (now() AT TIME ZONE 'Africa/Nairobi')::DATE)
         AND extract(day FROM profile.birth_date) =
             extract(day FROM (now() AT TIME ZONE 'Africa/Nairobi')::DATE)
     ) THEN
    birthday_year := extract(year FROM (now() AT TIME ZONE 'Africa/Nairobi')::DATE)::INTEGER;
    birthday_award := public.award_merchant_loyalty_bonus(
      merchant_input, customer_input, NULL, order_input, 'birthday_earn',
      'birthday-' || birthday_year::TEXT, program_row.birthday_points,
      program_row.point_value_ksh, 'Opted-in merchant birthday reward'
    );
  END IF;

  SELECT count(DISTINCT budget.order_id)::BIGINT INTO order_count
  FROM public.merchant_loyalty_order_budgets AS budget
  WHERE budget.merchant_id = merchant_input
    AND budget.customer_user_id = customer_input;
  IF COALESCE(consent_row.milestone_opt_in, false)
     AND consent_row.milestone_consented_at <= order_row.created_at
     AND program_row.milestone_enabled
     AND program_row.milestone_order_count > 0
     AND program_row.milestone_points > 0
     AND order_count = program_row.milestone_order_count THEN
    milestone_award := public.award_merchant_loyalty_bonus(
      merchant_input, customer_input, NULL, order_input, 'milestone_earn',
      'milestone-' || program_row.milestone_order_count::TEXT,
      program_row.milestone_points, program_row.point_value_ksh,
      'Opted-in merchant purchase milestone reward'
    );
  END IF;

  RETURN QUERY SELECT was_verified, birthday_award, milestone_award,
    referral_award, margin_row.gross_margin_ksh;
END;
$$;

CREATE OR REPLACE FUNCTION public.redeem_merchant_loyalty_reward(
  merchant_input UUID,
  customer_input UUID,
  reward_input UUID,
  request_key_input UUID,
  redemption_code_input TEXT
)
RETURNS TABLE(points_spent INTEGER, balance BIGINT, redemption_code TEXT, already_processed BOOLEAN)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  reward_row public.merchant_loyalty_rewards%ROWTYPE;
  existing_entry public.merchant_loyalty_entries%ROWTYPE;
  current_balance BIGINT;
  margin_budget NUMERIC;
  redeemed_cost NUMERIC;
  point_value NUMERIC;
BEGIN
  IF merchant_input IS NULL OR customer_input IS NULL OR reward_input IS NULL
     OR request_key_input IS NULL
     OR redemption_code_input !~ '^MR-[A-F0-9]{12}$' THEN
    RAISE EXCEPTION 'A valid merchant reward redemption is required.'
      USING ERRCODE = '22023';
  END IF;
  PERFORM profile.id FROM public.profiles AS profile
  WHERE profile.id = customer_input FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Customer profile was not found.' USING ERRCODE = 'P0001';
  END IF;

  SELECT * INTO existing_entry
  FROM public.merchant_loyalty_entries AS entry
  WHERE entry.merchant_id = merchant_input
    AND entry.customer_user_id = customer_input
    AND entry.entry_type = 'redemption'
    AND entry.request_key = request_key_input;
  IF FOUND THEN
    IF existing_entry.reward_id <> reward_input THEN
      RAISE EXCEPTION 'This redemption request key was already used.'
        USING ERRCODE = '23505';
    END IF;
    RETURN QUERY SELECT -existing_entry.points_delta,
      COALESCE((SELECT sum(entry.points_delta)
        FROM public.merchant_loyalty_entries AS entry
        WHERE entry.merchant_id = merchant_input
          AND entry.customer_user_id = customer_input), 0),
      existing_entry.redemption_code, true;
    RETURN;
  END IF;

  SELECT reward.* INTO reward_row
  FROM public.merchant_loyalty_rewards AS reward
  JOIN public.merchant_loyalty_programs AS program
    ON program.merchant_id = reward.merchant_id AND program.enabled = true
  WHERE reward.id = reward_input
    AND reward.merchant_id = merchant_input
    AND reward.active = true
    AND reward.cost_ksh IS NOT NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This reward needs a recorded merchant cost before redemption.'
      USING ERRCODE = 'P0001';
  END IF;
  SELECT program.point_value_ksh INTO point_value
  FROM public.merchant_loyalty_programs AS program
  WHERE program.merchant_id = merchant_input;
  IF point_value IS NULL OR point_value <= 0 THEN
    RAISE EXCEPTION 'A KSh value per point is required before cost-limited redemption.'
      USING ERRCODE = 'P0001';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.merchant_loyalty_entries AS entry
    WHERE entry.merchant_id = merchant_input
      AND entry.customer_user_id = customer_input
      AND entry.entry_type = 'redemption'
      AND entry.reward_cost_ksh IS NULL
  ) THEN
    RAISE EXCEPTION 'Earlier redemption costs are not recorded; this account is locked from further cost-limited redemption.'
      USING ERRCODE = 'P0001';
  END IF;
  IF reward_row.cost_ksh > reward_row.points_cost * point_value THEN
    RAISE EXCEPTION 'The reward cost exceeds the configured value of its points.'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT COALESCE(sum(budget.reward_budget_ksh), 0)
    INTO margin_budget
  FROM public.merchant_loyalty_order_budgets AS budget
  WHERE budget.merchant_id = merchant_input
    AND budget.customer_user_id = customer_input;
  SELECT COALESCE(sum(entry.reward_cost_ksh), 0)
    INTO redeemed_cost
  FROM public.merchant_loyalty_entries AS entry
  WHERE entry.merchant_id = merchant_input
    AND entry.customer_user_id = customer_input
    AND entry.entry_type = 'redemption';
  IF margin_budget <= 0 OR redeemed_cost + reward_row.cost_ksh > margin_budget THEN
    RAISE EXCEPTION 'Verified order margin does not provide enough remaining reward-cost budget.'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT COALESCE(sum(entry.points_delta), 0) INTO current_balance
  FROM public.merchant_loyalty_entries AS entry
  WHERE entry.merchant_id = merchant_input
    AND entry.customer_user_id = customer_input;
  IF current_balance < reward_row.points_cost THEN
    RAISE EXCEPTION 'You do not have enough points for this reward.'
      USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO public.merchant_loyalty_entries (
    merchant_id, customer_user_id, entry_type, points_delta, request_key,
    reward_id, reward_name_snapshot, redemption_code, redemption_status,
    reward_cost_ksh, description
  ) VALUES (
    merchant_input, customer_input, 'redemption', -reward_row.points_cost,
    request_key_input, reward_row.id, reward_row.name, redemption_code_input,
    'pending', reward_row.cost_ksh, 'Redeemed merchant reward: ' || reward_row.name
  );
  RETURN QUERY SELECT reward_row.points_cost,
    current_balance - reward_row.points_cost,
    redemption_code_input, false;
END;
$$;

REVOKE ALL ON FUNCTION public.merchant_loyalty_order_margin_evidence(BIGINT, UUID, UUID)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.merchant_loyalty_points_capacity(UUID, UUID, NUMERIC)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.award_merchant_loyalty_bonus(UUID, UUID, UUID, BIGINT, TEXT, TEXT, INTEGER, NUMERIC, TEXT)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.set_member_merchant_reward_preferences(UUID, UUID, BOOLEAN, BOOLEAN, BOOLEAN)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.accept_member_merchant_referral(UUID, UUID, TEXT)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.qualify_member_merchant_reward_order(UUID, UUID, BIGINT)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.redeem_merchant_loyalty_reward(UUID, UUID, UUID, UUID, TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_member_merchant_reward_preferences(UUID, UUID, BOOLEAN, BOOLEAN, BOOLEAN)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.accept_member_merchant_referral(UUID, UUID, TEXT)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.qualify_member_merchant_reward_order(UUID, UUID, BIGINT)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.redeem_merchant_loyalty_reward(UUID, UUID, UUID, UUID, TEXT)
  TO service_role;

COMMIT;
NOTIFY pgrst, 'reload schema';
