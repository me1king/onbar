BEGIN;

CREATE TABLE IF NOT EXISTS public.merchant_staff_shifts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    application_id UUID NOT NULL REFERENCES public.merchant_applications(id) ON DELETE CASCADE,
    staff_name TEXT NOT NULL CHECK (char_length(staff_name) BETWEEN 1 AND 120),
    staff_email TEXT,
    role_title TEXT NOT NULL CHECK (char_length(role_title) BETWEEN 1 AND 80),
    starts_at TIMESTAMPTZ NOT NULL,
    ends_at TIMESTAMPTZ NOT NULL,
    note TEXT CHECK (note IS NULL OR char_length(note) <= 240),
    created_by UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (ends_at > starts_at)
);

CREATE INDEX IF NOT EXISTS merchant_staff_shifts_location_start_idx
    ON public.merchant_staff_shifts (application_id, starts_at);

CREATE TABLE IF NOT EXISTS public.merchant_container_movements (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    application_id UUID NOT NULL REFERENCES public.merchant_applications(id) ON DELETE CASCADE,
    container_type TEXT NOT NULL CHECK (container_type IN ('crate', 'bottle', 'keg', 'other')),
    movement_type TEXT NOT NULL CHECK (movement_type IN ('issued', 'returned', 'damaged', 'written_off')),
    quantity INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 100000),
    counterparty TEXT NOT NULL CHECK (char_length(counterparty) BETWEEN 1 AND 160),
    deposit_per_unit_ksh NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (deposit_per_unit_ksh >= 0),
    reference TEXT CHECK (reference IS NULL OR char_length(reference) <= 120),
    occurred_on DATE NOT NULL DEFAULT CURRENT_DATE,
    created_by UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS merchant_container_movements_location_date_idx
    ON public.merchant_container_movements (application_id, occurred_on DESC);

ALTER TABLE public.merchant_staff_shifts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.merchant_container_movements ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.merchant_staff_shifts, public.merchant_container_movements FROM anon, authenticated;
GRANT ALL ON public.merchant_staff_shifts, public.merchant_container_movements TO service_role;

COMMIT;
NOTIFY pgrst, 'reload schema';
