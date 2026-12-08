-- Merchant employees use their own verified OnBar accounts. The PIN is a
-- short-lived terminal confirmation, not a substitute for account sign-in.
BEGIN;

DO $$
BEGIN
  IF to_regclass('public.merchant_applications') IS NULL
     OR to_regclass('public.merchant_application_events') IS NULL THEN
    RAISE EXCEPTION 'Apply MERCHANT_OPERATIONS_MIGRATION.sql before merchant staff roles.';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'merchant_applications'
      AND column_name = 'account_user_id'
  ) THEN
    RAISE EXCEPTION 'Apply MERCHANT_APPLICATION_ACCOUNT_LINK_MIGRATION.sql before merchant staff roles.';
  END IF;
END;
$$;

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS public.merchant_staff_memberships (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id UUID NOT NULL REFERENCES public.merchant_applications(id) ON DELETE CASCADE,
  user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  email TEXT NOT NULL CHECK (email = lower(trim(email))),
  role TEXT NOT NULL CHECK (role IN ('owner', 'manager', 'cashier')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
  pin_hash TEXT,
  pin_failed_attempts INTEGER NOT NULL DEFAULT 0 CHECK (pin_failed_attempts >= 0),
  pin_locked_until TIMESTAMPTZ,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  pin_updated_at TIMESTAMPTZ,
  UNIQUE (application_id, email)
);

CREATE UNIQUE INDEX IF NOT EXISTS merchant_staff_memberships_user_idx
  ON public.merchant_staff_memberships (application_id, user_id)
  WHERE user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS merchant_staff_memberships_user_status_idx
  ON public.merchant_staff_memberships (user_id, status)
  WHERE user_id IS NOT NULL;

INSERT INTO public.merchant_staff_memberships (
  application_id, user_id, email, role, status, created_at, updated_at
)
SELECT application.id, application.account_user_id, lower(trim(application.email)), 'owner', 'active',
  now(), now()
FROM public.merchant_applications AS application
WHERE application.status = 'approved'
  AND nullif(trim(application.email), '') IS NOT NULL
ON CONFLICT (application_id, email) DO NOTHING;

ALTER TABLE public.merchant_staff_memberships ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.merchant_staff_memberships FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.merchant_staff_memberships TO service_role;

CREATE OR REPLACE FUNCTION public.set_merchant_staff_pin(
  p_application_id UUID,
  p_user_id UUID,
  p_pin TEXT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, extensions
AS $$
BEGIN
  IF p_pin IS NULL OR p_pin !~ '^[0-9]{6}$' THEN
    RAISE EXCEPTION 'PIN must contain exactly six digits.';
  END IF;
  IF p_pin ~ '^([0-9])\1{5}$' OR p_pin IN ('012345', '123456', '654321', '543210') THEN
    RAISE EXCEPTION 'Choose a less predictable PIN.';
  END IF;

  UPDATE public.merchant_staff_memberships
  SET pin_hash = crypt(p_pin, gen_salt('bf', 12)),
      pin_failed_attempts = 0,
      pin_locked_until = NULL,
      pin_updated_at = now(),
      updated_at = now()
  WHERE application_id = p_application_id
    AND user_id = p_user_id
    AND status = 'active'
    AND role IN ('manager', 'cashier');
  RETURN FOUND;
END;
$$;

CREATE OR REPLACE FUNCTION public.reset_merchant_staff_pin(
  p_application_id UUID,
  p_membership_id UUID,
  p_actor_user_id UUID,
  p_actor_email TEXT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, extensions
AS $$
DECLARE
  target public.merchant_staff_memberships%ROWTYPE;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.merchant_staff_memberships AS owner_membership
    WHERE owner_membership.application_id = p_application_id
      AND owner_membership.role = 'owner'
      AND owner_membership.status = 'active'
      AND (owner_membership.user_id = p_actor_user_id
        OR owner_membership.email = lower(trim(coalesce(p_actor_email, ''))))
  ) THEN
    RAISE EXCEPTION 'Only the verified business owner can reset staff PINs.';
  END IF;

  SELECT * INTO target
  FROM public.merchant_staff_memberships
  WHERE application_id = p_application_id
    AND id = p_membership_id
    AND role IN ('manager', 'cashier')
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN false;
  END IF;

  UPDATE public.merchant_staff_memberships
  SET pin_hash = NULL,
      pin_failed_attempts = 0,
      pin_locked_until = NULL,
      pin_updated_at = NULL,
      updated_at = now()
  WHERE id = target.id;

  INSERT INTO public.merchant_application_events (application_id, event_type, actor, details)
  VALUES (
    p_application_id,
    'staff_pin_reset',
    lower(trim(coalesce(p_actor_email, ''))),
    jsonb_build_object('membership_id', target.id, 'email', target.email)
  );
  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.verify_merchant_staff_pin(
  p_application_id UUID,
  p_user_id UUID,
  p_pin TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, extensions
AS $$
DECLARE
  membership public.merchant_staff_memberships%ROWTYPE;
  next_failures INTEGER;
BEGIN
  SELECT * INTO membership
  FROM public.merchant_staff_memberships
  WHERE application_id = p_application_id
    AND user_id = p_user_id
    AND status = 'active'
    AND role IN ('manager', 'cashier')
  FOR UPDATE;

  IF NOT FOUND OR membership.pin_hash IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'locked_until', NULL);
  END IF;
  IF membership.pin_locked_until IS NOT NULL AND membership.pin_locked_until > now() THEN
    RETURN jsonb_build_object('ok', false, 'locked_until', membership.pin_locked_until);
  END IF;

  IF p_pin IS NOT NULL AND p_pin ~ '^[0-9]{6}$'
     AND crypt(p_pin, membership.pin_hash) = membership.pin_hash THEN
    UPDATE public.merchant_staff_memberships
    SET pin_failed_attempts = 0, pin_locked_until = NULL, updated_at = now()
    WHERE id = membership.id;
    RETURN jsonb_build_object('ok', true, 'locked_until', NULL);
  END IF;

  next_failures := membership.pin_failed_attempts + 1;
  UPDATE public.merchant_staff_memberships
  SET pin_failed_attempts = next_failures,
      pin_locked_until = CASE WHEN next_failures >= 5 THEN now() + interval '15 minutes' ELSE NULL END,
      updated_at = now()
  WHERE id = membership.id;
  RETURN jsonb_build_object(
    'ok', false,
    'locked_until', CASE WHEN next_failures >= 5 THEN now() + interval '15 minutes' ELSE NULL END
  );
END;
$$;

REVOKE ALL ON FUNCTION public.set_merchant_staff_pin(UUID, UUID, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.reset_merchant_staff_pin(UUID, UUID, UUID, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.verify_merchant_staff_pin(UUID, UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_merchant_staff_pin(UUID, UUID, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.reset_merchant_staff_pin(UUID, UUID, UUID, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.verify_merchant_staff_pin(UUID, UUID, TEXT) TO service_role;

COMMIT;
