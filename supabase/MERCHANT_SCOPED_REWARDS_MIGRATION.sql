-- Merchant-scoped loyalty is isolated from the platform loyalty points ledger.
-- Apply after MIDNIGHT_MARKET_FOUNDATION.sql and the core profiles/auth schema.

CREATE TABLE IF NOT EXISTS public.merchant_loyalty_programs (
  merchant_id UUID PRIMARY KEY REFERENCES public.mm_merchants(id) ON DELETE CASCADE,
  enabled BOOLEAN NOT NULL DEFAULT false,
  points_per_100_ksh INTEGER NOT NULL DEFAULT 10
    CHECK (points_per_100_ksh BETWEEN 1 AND 10000),
  updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.merchant_loyalty_rewards (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id UUID NOT NULL REFERENCES public.merchant_loyalty_programs(merchant_id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 2 AND 100),
  description TEXT NOT NULL DEFAULT '' CHECK (length(description) <= 500),
  points_cost INTEGER NOT NULL CHECK (points_cost BETWEEN 1 AND 1000000),
  active BOOLEAN NOT NULL DEFAULT true,
  updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (merchant_id, id)
);

CREATE INDEX IF NOT EXISTS merchant_loyalty_rewards_active_idx
  ON public.merchant_loyalty_rewards (merchant_id, active, created_at DESC);

CREATE TABLE IF NOT EXISTS public.merchant_loyalty_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id UUID NOT NULL REFERENCES public.merchant_loyalty_programs(merchant_id) ON DELETE CASCADE,
  customer_user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  actor_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  entry_type TEXT NOT NULL CHECK (entry_type IN ('manual_earn', 'redemption')),
  points_delta INTEGER NOT NULL CHECK (points_delta <> 0 AND abs(points_delta) <= 1000000),
  source_reference TEXT,
  purchase_amount_ksh NUMERIC(12, 2) CHECK (purchase_amount_ksh IS NULL OR purchase_amount_ksh > 0),
  points_per_100_ksh INTEGER CHECK (points_per_100_ksh IS NULL OR points_per_100_ksh BETWEEN 1 AND 10000),
  request_key UUID,
  reward_id UUID,
  reward_name_snapshot TEXT,
  redemption_code TEXT UNIQUE,
  redemption_status TEXT CHECK (redemption_status IN ('pending', 'fulfilled')),
  fulfilled_at TIMESTAMPTZ,
  fulfilled_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  description TEXT NOT NULL CHECK (length(trim(description)) BETWEEN 2 AND 240),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT merchant_loyalty_entry_shape_check CHECK (
    (entry_type = 'manual_earn'
      AND points_delta > 0
      AND source_reference IS NOT NULL
      AND purchase_amount_ksh IS NOT NULL
      AND points_per_100_ksh IS NOT NULL
      AND request_key IS NULL
      AND reward_id IS NULL
      AND redemption_code IS NULL
      AND redemption_status IS NULL)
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
      AND redemption_status IS NOT NULL)
  )
);

ALTER TABLE public.merchant_loyalty_entries
  DROP CONSTRAINT IF EXISTS merchant_loyalty_entries_reward_id_fkey;
ALTER TABLE public.merchant_loyalty_entries
  ADD CONSTRAINT merchant_loyalty_entries_reward_id_fkey
  FOREIGN KEY (merchant_id, reward_id)
  REFERENCES public.merchant_loyalty_rewards (merchant_id, id)
  ON DELETE RESTRICT;

CREATE UNIQUE INDEX IF NOT EXISTS merchant_loyalty_manual_reference_uidx
  ON public.merchant_loyalty_entries (merchant_id, source_reference)
  WHERE entry_type = 'manual_earn';
CREATE UNIQUE INDEX IF NOT EXISTS merchant_loyalty_redemption_request_uidx
  ON public.merchant_loyalty_entries (merchant_id, customer_user_id, request_key)
  WHERE entry_type = 'redemption';
CREATE INDEX IF NOT EXISTS merchant_loyalty_customer_history_idx
  ON public.merchant_loyalty_entries (customer_user_id, merchant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS merchant_loyalty_merchant_history_idx
  ON public.merchant_loyalty_entries (merchant_id, created_at DESC);

ALTER TABLE public.merchant_loyalty_programs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.merchant_loyalty_rewards ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.merchant_loyalty_entries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.merchant_loyalty_programs, public.merchant_loyalty_rewards,
  public.merchant_loyalty_entries FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.merchant_loyalty_programs,
  public.merchant_loyalty_rewards TO service_role;
GRANT SELECT ON public.merchant_loyalty_entries TO service_role;

CREATE OR REPLACE FUNCTION public.get_member_merchant_loyalty_balances(customer_input UUID)
RETURNS TABLE(merchant_id UUID, balance BIGINT)
LANGUAGE SQL
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT entry.merchant_id, sum(entry.points_delta)
  FROM public.merchant_loyalty_entries AS entry
  WHERE entry.customer_user_id = customer_input
  GROUP BY entry.merchant_id
$$;

CREATE OR REPLACE FUNCTION public.award_merchant_loyalty_points(
  merchant_input UUID,
  customer_input UUID,
  actor_input UUID,
  source_reference_input TEXT,
  purchase_amount_ksh_input NUMERIC,
  note_input TEXT
)
RETURNS TABLE(points_awarded INTEGER, balance BIGINT, already_processed BOOLEAN)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  program_row public.merchant_loyalty_programs%ROWTYPE;
  existing_entry public.merchant_loyalty_entries%ROWTYPE;
  normalized_reference TEXT;
  award_amount NUMERIC;
  awarded INTEGER;
BEGIN
  normalized_reference := upper(trim(COALESCE(source_reference_input, '')));
  IF merchant_input IS NULL OR customer_input IS NULL OR actor_input IS NULL
     OR length(normalized_reference) NOT BETWEEN 3 AND 100
     OR purchase_amount_ksh_input IS NULL
     OR purchase_amount_ksh_input <= 0
     OR purchase_amount_ksh_input > 10000000
     OR length(trim(COALESCE(note_input, ''))) NOT BETWEEN 3 AND 240 THEN
    RAISE EXCEPTION 'A customer, valid order reference, eligible amount, and audit note are required.'
      USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext(merchant_input::TEXT), hashtext(normalized_reference));

  SELECT * INTO program_row
  FROM public.merchant_loyalty_programs
  WHERE merchant_id = merchant_input AND enabled = true;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This merchant rewards program is not active.' USING ERRCODE = 'P0001';
  END IF;

  PERFORM profile.id
  FROM public.profiles AS profile
  WHERE profile.id = customer_input
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Customer profile was not found.' USING ERRCODE = 'P0001';
  END IF;

  SELECT * INTO existing_entry
  FROM public.merchant_loyalty_entries AS entry
  WHERE entry.merchant_id = merchant_input
    AND entry.entry_type = 'manual_earn'
    AND entry.source_reference = normalized_reference;
  IF FOUND THEN
    IF existing_entry.customer_user_id <> customer_input THEN
      RAISE EXCEPTION 'This order reference has already been awarded to another customer.'
        USING ERRCODE = '23505';
    END IF;
    RETURN QUERY
      SELECT existing_entry.points_delta,
        COALESCE((SELECT sum(entry.points_delta)
          FROM public.merchant_loyalty_entries AS entry
          WHERE entry.merchant_id = merchant_input
            AND entry.customer_user_id = customer_input), 0),
        true;
    RETURN;
  END IF;

  award_amount := floor(purchase_amount_ksh_input * program_row.points_per_100_ksh / 100);
  IF award_amount < 1 OR award_amount > 1000000 THEN
    RAISE EXCEPTION 'The eligible amount does not produce a valid points award.' USING ERRCODE = '22023';
  END IF;
  awarded := award_amount::INTEGER;

  INSERT INTO public.merchant_loyalty_entries (
    merchant_id, customer_user_id, actor_user_id, entry_type, points_delta,
    source_reference, purchase_amount_ksh, points_per_100_ksh, description
  ) VALUES (
    merchant_input, customer_input, actor_input, 'manual_earn', awarded,
    normalized_reference, purchase_amount_ksh_input, program_row.points_per_100_ksh,
    left(trim(note_input), 240)
  );

  RETURN QUERY
    SELECT awarded,
      (SELECT sum(entry.points_delta)
        FROM public.merchant_loyalty_entries AS entry
        WHERE entry.merchant_id = merchant_input
          AND entry.customer_user_id = customer_input),
      false;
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
SET search_path = public, pg_temp
AS $$
DECLARE
  reward_row public.merchant_loyalty_rewards%ROWTYPE;
  existing_entry public.merchant_loyalty_entries%ROWTYPE;
  current_balance BIGINT;
BEGIN
  IF merchant_input IS NULL OR customer_input IS NULL OR reward_input IS NULL
     OR request_key_input IS NULL
     OR redemption_code_input !~ '^MR-[A-F0-9]{12}$' THEN
    RAISE EXCEPTION 'A valid merchant reward redemption is required.' USING ERRCODE = '22023';
  END IF;

  PERFORM profile.id
  FROM public.profiles AS profile
  WHERE profile.id = customer_input
  FOR UPDATE;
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
      RAISE EXCEPTION 'This redemption request key was already used.' USING ERRCODE = '23505';
    END IF;
    RETURN QUERY
      SELECT -existing_entry.points_delta,
        COALESCE((SELECT sum(entry.points_delta)
          FROM public.merchant_loyalty_entries AS entry
          WHERE entry.merchant_id = merchant_input
            AND entry.customer_user_id = customer_input), 0),
        existing_entry.redemption_code,
        true;
    RETURN;
  END IF;

  SELECT reward.* INTO reward_row
  FROM public.merchant_loyalty_rewards AS reward
  JOIN public.merchant_loyalty_programs AS program
    ON program.merchant_id = reward.merchant_id AND program.enabled = true
  WHERE reward.id = reward_input
    AND reward.merchant_id = merchant_input
    AND reward.active = true;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This merchant reward is unavailable.' USING ERRCODE = 'P0001';
  END IF;

  SELECT COALESCE(sum(entry.points_delta), 0) INTO current_balance
  FROM public.merchant_loyalty_entries AS entry
  WHERE entry.merchant_id = merchant_input
    AND entry.customer_user_id = customer_input;
  IF current_balance < reward_row.points_cost THEN
    RAISE EXCEPTION 'You do not have enough points for this reward.' USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO public.merchant_loyalty_entries (
    merchant_id, customer_user_id, entry_type, points_delta, request_key,
    reward_id, reward_name_snapshot, redemption_code, redemption_status, description
  ) VALUES (
    merchant_input, customer_input, 'redemption', -reward_row.points_cost,
    request_key_input, reward_row.id, reward_row.name, redemption_code_input,
    'pending', 'Redeemed merchant reward: ' || reward_row.name
  );

  RETURN QUERY
    SELECT reward_row.points_cost,
      current_balance - reward_row.points_cost,
      redemption_code_input,
      false;
END;
$$;

CREATE OR REPLACE FUNCTION public.fulfill_merchant_loyalty_redemption(
  merchant_input UUID,
  entry_input UUID,
  actor_input UUID
)
RETURNS TABLE(redemption_status TEXT, already_fulfilled BOOLEAN)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  entry_row public.merchant_loyalty_entries%ROWTYPE;
BEGIN
  IF merchant_input IS NULL OR entry_input IS NULL OR actor_input IS NULL THEN
    RAISE EXCEPTION 'A valid redemption is required.' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO entry_row
  FROM public.merchant_loyalty_entries AS entry
  WHERE entry.id = entry_input
    AND entry.merchant_id = merchant_input
    AND entry.entry_type = 'redemption'
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Redemption was not found for this merchant.' USING ERRCODE = 'P0001';
  END IF;

  IF entry_row.redemption_status = 'fulfilled' THEN
    RETURN QUERY SELECT 'fulfilled'::TEXT, true;
    RETURN;
  END IF;

  UPDATE public.merchant_loyalty_entries
  SET redemption_status = 'fulfilled',
      fulfilled_at = now(),
      fulfilled_by = actor_input
  WHERE id = entry_input;

  RETURN QUERY SELECT 'fulfilled'::TEXT, false;
END;
$$;

REVOKE ALL ON FUNCTION public.award_merchant_loyalty_points(UUID, UUID, UUID, TEXT, NUMERIC, TEXT)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.redeem_merchant_loyalty_reward(UUID, UUID, UUID, UUID, TEXT)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fulfill_merchant_loyalty_redemption(UUID, UUID, UUID)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_member_merchant_loyalty_balances(UUID)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.award_merchant_loyalty_points(UUID, UUID, UUID, TEXT, NUMERIC, TEXT)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.redeem_merchant_loyalty_reward(UUID, UUID, UUID, UUID, TEXT)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.fulfill_merchant_loyalty_redemption(UUID, UUID, UUID)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.get_member_merchant_loyalty_balances(UUID)
  TO service_role;
