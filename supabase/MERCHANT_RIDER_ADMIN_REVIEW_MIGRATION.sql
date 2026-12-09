-- Rider-accepted merchant connections require an explicit OnBar review before
-- they are considered active for dispatch prioritization.

BEGIN;

DO $$
BEGIN
  IF to_regclass('public.merchant_rider_invites') IS NULL THEN
    RAISE EXCEPTION 'Apply MERCHANT_RIDER_CONNECTIONS_MIGRATION.sql before rider connection review.';
  END IF;
END;
$$;

ALTER TABLE public.merchant_rider_invites
  DROP CONSTRAINT IF EXISTS merchant_rider_invites_status_check;

ALTER TABLE public.merchant_rider_invites
  ADD CONSTRAINT merchant_rider_invites_status_check
  CHECK (status IN ('pending', 'awaiting_admin', 'accepted', 'declined', 'rejected', 'revoked'));

ALTER TABLE public.merchant_rider_invites
  ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS reviewed_by TEXT,
  ADD COLUMN IF NOT EXISTS review_note TEXT;

CREATE INDEX IF NOT EXISTS merchant_rider_invites_admin_review_idx
  ON public.merchant_rider_invites (created_at DESC)
  WHERE status = 'awaiting_admin';

COMMIT;
