-- Apply MERCHANT_OPERATIONS_TOOLKIT_MIGRATION.sql first.
BEGIN;

DO $$
BEGIN
  IF to_regclass('public.merchant_applications') IS NULL
     OR to_regclass('public.merchant_staff_shifts') IS NULL THEN
    RAISE EXCEPTION 'Apply MERCHANT_OPERATIONS_TOOLKIT_MIGRATION.sql before staff task lists.';
  END IF;
END;
$$;

CREATE TABLE IF NOT EXISTS public.merchant_staff_tasks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id UUID NOT NULL REFERENCES public.merchant_applications(id) ON DELETE CASCADE,
  title TEXT NOT NULL CHECK (char_length(trim(title)) BETWEEN 2 AND 160),
  task_group TEXT NOT NULL CHECK (task_group IN ('opening', 'closing', 'shift_handover', 'other')),
  assigned_to TEXT CHECK (assigned_to IS NULL OR char_length(trim(assigned_to)) <= 120),
  due_on DATE,
  is_complete BOOLEAN NOT NULL DEFAULT false,
  completed_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  completed_at TIMESTAMPTZ,
  created_by UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((is_complete AND completed_at IS NOT NULL) OR (NOT is_complete AND completed_at IS NULL))
);

CREATE INDEX IF NOT EXISTS merchant_staff_tasks_location_created_idx
  ON public.merchant_staff_tasks (application_id, created_at DESC);
CREATE INDEX IF NOT EXISTS merchant_staff_tasks_location_due_idx
  ON public.merchant_staff_tasks (application_id, due_on)
  WHERE is_complete = false;

ALTER TABLE public.merchant_staff_tasks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.merchant_staff_tasks FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.merchant_staff_tasks TO service_role;

COMMIT;
NOTIFY pgrst, 'reload schema';
