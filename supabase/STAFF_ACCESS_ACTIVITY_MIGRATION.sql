BEGIN;

ALTER TABLE public.staff
  ADD COLUMN IF NOT EXISTS access_suspended BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS session_version INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS public.staff_page_activity (
  session_id UUID PRIMARY KEY,
  staff_id UUID NOT NULL REFERENCES public.staff(id) ON DELETE CASCADE,
  route TEXT NOT NULL CHECK (char_length(route) <= 200),
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ended_at TIMESTAMPTZ,
  active_seconds INTEGER NOT NULL DEFAULT 0
    CHECK (active_seconds >= 0 AND active_seconds <= 86400)
);

CREATE INDEX IF NOT EXISTS staff_page_activity_staff_started_idx
  ON public.staff_page_activity (staff_id, started_at DESC);

CREATE INDEX IF NOT EXISTS staff_page_activity_live_sessions_idx
  ON public.staff_page_activity (last_seen_at DESC, staff_id)
  WHERE ended_at IS NULL;

ALTER TABLE public.staff_page_activity ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.staff_page_activity FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.staff_page_activity TO service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;

SELECT
  EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'staff'
      AND column_name = 'access_suspended'
  ) AS staff_access_suspension_ready,
  EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'staff'
      AND column_name = 'session_version'
  ) AS staff_session_revocation_ready,
  to_regclass('public.staff_page_activity') IS NOT NULL AS staff_activity_tracking_ready;
