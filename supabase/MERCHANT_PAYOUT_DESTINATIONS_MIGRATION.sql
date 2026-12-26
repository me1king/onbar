-- Secure merchant payout destination capture and review.
-- Apply after MERCHANT_OPERATIONS_MIGRATION.sql and
-- MERCHANT_APPLICATION_ACCOUNT_LINK_MIGRATION.sql.

DO $$
BEGIN
  IF to_regclass('public.merchant_applications') IS NULL
    OR to_regclass('public.merchant_application_events') IS NULL
    OR NOT EXISTS (
      SELECT 1
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'merchant_applications'
        AND column_name = 'account_user_id'
    ) THEN
    RAISE EXCEPTION 'Merchant payout destinations require the merchant operations and account-link migrations.'
      USING HINT = 'Apply MERCHANT_OPERATIONS_MIGRATION.sql and MERCHANT_APPLICATION_ACCOUNT_LINK_MIGRATION.sql first.';
  END IF;
END;
$$;

BEGIN;

CREATE TABLE IF NOT EXISTS public.merchant_payout_destinations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id UUID NOT NULL UNIQUE
    REFERENCES public.merchant_applications(id) ON DELETE RESTRICT,
  method TEXT NOT NULL CHECK (method IN ('mpesa', 'bank')),
  encrypted_details TEXT NOT NULL CHECK (char_length(encrypted_details) BETWEEN 40 AND 4096),
  account_last_four TEXT NOT NULL CHECK (account_last_four ~ '^[A-Za-z0-9]{4}$'),
  status TEXT NOT NULL DEFAULT 'pending_review'
    CHECK (status IN ('pending_review', 'verified', 'rejected')),
  submitted_by UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  reviewed_at TIMESTAMPTZ,
  reviewed_by TEXT,
  review_note TEXT CHECK (review_note IS NULL OR char_length(review_note) <= 1000),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT merchant_payout_destinations_review_state_check CHECK (
    (status = 'pending_review' AND reviewed_at IS NULL AND reviewed_by IS NULL)
    OR (status <> 'pending_review' AND reviewed_at IS NOT NULL AND reviewed_by IS NOT NULL)
  )
);

DO $$
DECLARE
  has_rows BOOLEAN;
  has_status BOOLEAN;
BEGIN
  SELECT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'merchant_payout_destinations'
      AND column_name = 'status'
  ) INTO has_status;

  IF NOT has_status THEN
    EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.merchant_payout_destinations LIMIT 1)'
      INTO has_rows;
    IF has_rows THEN
      RAISE EXCEPTION 'Existing public.merchant_payout_destinations contains rows but has no status column.'
        USING HINT = 'Back up and classify existing destinations before rerunning this migration; their review state cannot be inferred safely.';
    END IF;
    ALTER TABLE public.merchant_payout_destinations
      ADD COLUMN status TEXT NOT NULL DEFAULT 'pending_review'
      CHECK (status IN ('pending_review', 'verified', 'rejected'));
  END IF;

  ALTER TABLE public.merchant_payout_destinations
    ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ;
  ALTER TABLE public.merchant_payout_destinations
    ADD COLUMN IF NOT EXISTS reviewed_by TEXT;
  ALTER TABLE public.merchant_payout_destinations
    ADD COLUMN IF NOT EXISTS review_note TEXT;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'merchant_payout_destinations'
      AND column_name = 'submitted_at'
  ) THEN
    EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.merchant_payout_destinations LIMIT 1)'
      INTO has_rows;
    IF has_rows THEN
      RAISE EXCEPTION 'Existing public.merchant_payout_destinations contains rows but has no submitted_at column.'
        USING HINT = 'Back up and reconcile submission timestamps before rerunning this migration.';
    END IF;
    ALTER TABLE public.merchant_payout_destinations
      ADD COLUMN submitted_at TIMESTAMPTZ NOT NULL DEFAULT now();
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'merchant_payout_destinations'
      AND column_name = 'updated_at'
  ) THEN
    EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.merchant_payout_destinations LIMIT 1)'
      INTO has_rows;
    IF has_rows THEN
      RAISE EXCEPTION 'Existing public.merchant_payout_destinations contains rows but has no updated_at column.'
        USING HINT = 'Back up and reconcile update timestamps before rerunning this migration.';
    END IF;
    ALTER TABLE public.merchant_payout_destinations
      ADD COLUMN updated_at TIMESTAMPTZ NOT NULL DEFAULT now();
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.merchant_payout_destinations'::regclass
      AND conname = 'merchant_payout_destinations_review_state_check'
  ) THEN
    IF EXISTS (
      SELECT 1 FROM public.merchant_payout_destinations
      WHERE NOT (
        (status = 'pending_review' AND reviewed_at IS NULL AND reviewed_by IS NULL)
        OR (status IN ('verified', 'rejected') AND reviewed_at IS NOT NULL AND reviewed_by IS NOT NULL)
      )
    ) THEN
      RAISE EXCEPTION 'Existing payout destinations contain inconsistent review state.'
        USING HINT = 'Reconcile status, reviewed_at, and reviewed_by before rerunning this migration.';
    END IF;
    ALTER TABLE public.merchant_payout_destinations
      ADD CONSTRAINT merchant_payout_destinations_review_state_check CHECK (
        (status = 'pending_review' AND reviewed_at IS NULL AND reviewed_by IS NULL)
        OR (status IN ('verified', 'rejected') AND reviewed_at IS NOT NULL AND reviewed_by IS NOT NULL)
      );
  END IF;
END;
$$;

CREATE INDEX IF NOT EXISTS merchant_payout_destinations_review_idx
  ON public.merchant_payout_destinations (status, submitted_at DESC);

CREATE TABLE IF NOT EXISTS public.merchant_payout_destination_events (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  destination_id UUID NOT NULL REFERENCES public.merchant_payout_destinations(id) ON DELETE RESTRICT,
  application_id UUID NOT NULL REFERENCES public.merchant_applications(id) ON DELETE RESTRICT,
  event_type TEXT NOT NULL CHECK (event_type IN ('submitted', 'reviewed', 'viewed')),
  actor TEXT NOT NULL CHECK (char_length(actor) BETWEEN 1 AND 254),
  details JSONB NOT NULL DEFAULT '{}'::JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS merchant_payout_destination_events_idx
  ON public.merchant_payout_destination_events (destination_id, created_at DESC);

ALTER TABLE public.merchant_payout_destinations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.merchant_payout_destination_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.merchant_payout_destinations,
  public.merchant_payout_destination_events
  FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.merchant_payout_destinations TO service_role;
GRANT SELECT, INSERT ON TABLE public.merchant_payout_destination_events TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.merchant_payout_destination_events_id_seq TO service_role;

CREATE OR REPLACE FUNCTION public.reject_merchant_payout_destination_event_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'Merchant payout destination history is append-only.';
END;
$$;

DROP TRIGGER IF EXISTS merchant_payout_destination_events_append_only
  ON public.merchant_payout_destination_events;
CREATE TRIGGER merchant_payout_destination_events_append_only
  BEFORE UPDATE OR DELETE ON public.merchant_payout_destination_events
  FOR EACH ROW EXECUTE FUNCTION public.reject_merchant_payout_destination_event_mutation();

CREATE OR REPLACE FUNCTION public.save_merchant_payout_destination(
  p_user_id UUID,
  p_email TEXT,
  p_application_id UUID,
  p_method TEXT,
  p_encrypted_details TEXT,
  p_account_last_four TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  destination_row public.merchant_payout_destinations%ROWTYPE;
BEGIN
  IF p_user_id IS NULL
    OR p_email IS NULL OR length(trim(p_email)) > 254
    OR p_application_id IS NULL
    OR p_method IS NULL OR p_method NOT IN ('mpesa', 'bank')
    OR p_encrypted_details IS NULL OR p_encrypted_details !~ '^[A-Za-z0-9_-]{40,4096}$'
    OR p_account_last_four IS NULL OR p_account_last_four !~ '^[A-Za-z0-9]{4}$' THEN
    RAISE EXCEPTION 'Payout destination details are invalid.';
  END IF;

  PERFORM 1
  FROM public.merchant_applications
  WHERE id = p_application_id
    AND status = 'approved'
    AND (account_user_id = p_user_id OR lower(email) = lower(trim(p_email)))
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'An approved business linked to this account is required.';
  END IF;

  INSERT INTO public.merchant_payout_destinations (
    application_id, method, encrypted_details, account_last_four, status,
    submitted_by, submitted_at, reviewed_at, reviewed_by, review_note, updated_at
  ) VALUES (
    p_application_id, p_method, p_encrypted_details, p_account_last_four, 'pending_review',
    p_user_id, now(), NULL, NULL, NULL, now()
  )
  ON CONFLICT (application_id) DO UPDATE SET
    method = EXCLUDED.method,
    encrypted_details = EXCLUDED.encrypted_details,
    account_last_four = EXCLUDED.account_last_four,
    status = 'pending_review',
    submitted_by = EXCLUDED.submitted_by,
    submitted_at = now(),
    reviewed_at = NULL,
    reviewed_by = NULL,
    review_note = NULL,
    updated_at = now()
  RETURNING * INTO destination_row;

  INSERT INTO public.merchant_payout_destination_events (
    destination_id, application_id, event_type, actor, details
  ) VALUES (
    destination_row.id,
    p_application_id,
    'submitted',
    lower(trim(p_email)),
    jsonb_build_object(
      'method', p_method,
      'account_last_four', p_account_last_four,
      'status', 'pending_review'
    )
  );

  RETURN jsonb_build_object(
    'id', destination_row.id,
    'method', destination_row.method,
    'account_last_four', destination_row.account_last_four,
    'status', destination_row.status,
    'submitted_at', destination_row.submitted_at,
    'review_note', destination_row.review_note
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.review_merchant_payout_destination(
  p_destination_id UUID,
  p_application_id UUID,
  p_status TEXT,
  p_actor TEXT,
  p_review_note TEXT DEFAULT NULL,
  p_independently_verified BOOLEAN DEFAULT false
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  destination_row public.merchant_payout_destinations%ROWTYPE;
  clean_note TEXT := NULLIF(trim(COALESCE(p_review_note, '')), '');
BEGIN
  IF p_destination_id IS NULL OR p_application_id IS NULL
    OR p_status IS NULL OR p_status NOT IN ('verified', 'rejected')
    OR p_actor IS NULL OR length(trim(p_actor)) < 3 OR length(trim(p_actor)) > 254
    OR p_review_note IS NOT NULL AND length(p_review_note) > 1000
    OR p_independently_verified IS NULL
    OR p_status = 'verified' AND p_independently_verified IS NOT TRUE
    OR p_status = 'rejected' AND length(COALESCE(clean_note, '')) < 5 THEN
    RAISE EXCEPTION 'A valid payout destination review decision is required.';
  END IF;

  UPDATE public.merchant_payout_destinations
  SET status = p_status,
      reviewed_at = now(),
      reviewed_by = lower(trim(p_actor)),
      review_note = clean_note,
      updated_at = now()
  WHERE id = p_destination_id
    AND application_id = p_application_id
    AND status = 'pending_review'
  RETURNING * INTO destination_row;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'A pending payout destination for this business was not found.';
  END IF;

  INSERT INTO public.merchant_payout_destination_events (
    destination_id, application_id, event_type, actor, details
  ) VALUES (
    destination_row.id,
    destination_row.application_id,
    'reviewed',
    lower(trim(p_actor)),
    jsonb_build_object(
      'status', destination_row.status,
      'account_last_four', destination_row.account_last_four,
      'review_note', destination_row.review_note,
      'independently_verified', p_independently_verified
    )
  );

  RETURN jsonb_build_object(
    'id', destination_row.id,
    'status', destination_row.status,
    'reviewed_at', destination_row.reviewed_at,
    'reviewed_by', destination_row.reviewed_by,
    'review_note', destination_row.review_note
  );
END;
$$;

REVOKE ALL ON FUNCTION public.save_merchant_payout_destination(UUID, TEXT, UUID, TEXT, TEXT, TEXT)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.review_merchant_payout_destination(UUID, UUID, TEXT, TEXT, TEXT, BOOLEAN)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_merchant_payout_destination(UUID, TEXT, UUID, TEXT, TEXT, TEXT)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.review_merchant_payout_destination(UUID, UUID, TEXT, TEXT, TEXT, BOOLEAN)
  TO service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;

SELECT
  to_regclass('public.merchant_payout_destinations') IS NOT NULL AS payout_table_installed,
  to_regclass('public.merchant_payout_destination_events') IS NOT NULL AS audit_table_installed,
  to_regprocedure('public.save_merchant_payout_destination(uuid,text,uuid,text,text,text)') IS NOT NULL AS save_rpc_installed,
  to_regprocedure('public.review_merchant_payout_destination(uuid,uuid,text,text,text,boolean)') IS NOT NULL AS review_rpc_installed;
