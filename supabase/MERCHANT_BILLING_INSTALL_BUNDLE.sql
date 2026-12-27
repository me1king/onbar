-- One-shot SQL Editor bundle for merchant pilot and self-service billing.
-- Run only after the core schema and MERCHANT_OPERATIONS_MIGRATION.sql.
-- Includes source migrations in dependency order, plus bank-transfer reporting.
-- The preflight checks required core and merchant application tables.
-- All included changes run in one transaction and roll back together on failure.

BEGIN;

DO $$
BEGIN
    IF to_regclass('public.orders') IS NULL
       OR to_regclass('public.products') IS NULL
       OR to_regclass('public.merchant_applications') IS NULL THEN
        RAISE EXCEPTION 'Core schema and merchant operations are required before merchant billing.'
            USING HINT = 'Apply FINAL_ESTABLISHMENT_SQL.sql and MERCHANT_OPERATIONS_MIGRATION.sql first.';
    END IF;
END;
$$;


-- ===== MERCHANT_APPLICATION_ACCOUNT_LINK_MIGRATION.sql =====

-- Link merchant applications to the verified OnlineBar account that submitted them.
-- Run after MERCHANT_OPERATIONS_MIGRATION.sql.


DO $$
BEGIN
    IF to_regclass('public.merchant_applications') IS NULL THEN
        RAISE EXCEPTION 'Merchant operations migration is required first.'
            USING HINT = 'Run supabase/MERCHANT_OPERATIONS_MIGRATION.sql first.';
    END IF;
END;
$$;

ALTER TABLE public.merchant_applications
    ADD COLUMN IF NOT EXISTS account_user_id UUID
        REFERENCES auth.users(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS merchant_applications_account_user_idx
    ON public.merchant_applications (account_user_id, submitted_at DESC)
    WHERE account_user_id IS NOT NULL;


-- ===== MERCHANT_PILOT_BILLING_MIGRATION.sql =====

-- Admin-managed merchant pilot offers and invoice/payment tracking.
-- Payment collection is reconciled manually; this does not initiate M-Pesa STK.

CREATE TABLE IF NOT EXISTS public.merchant_pilot_enrollments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    application_id UUID NOT NULL REFERENCES public.merchant_applications(id) ON DELETE RESTRICT,
    plan TEXT NOT NULL CHECK (plan IN ('starter', 'growth', 'multi_location')),
    monthly_fee_kes INTEGER NOT NULL CHECK (monthly_fee_kes BETWEEN 0 AND 10000000),
    onboarding_fee_kes INTEGER NOT NULL CHECK (onboarding_fee_kes BETWEEN 0 AND 10000000),
    monthly_discount_percent INTEGER NOT NULL DEFAULT 0 CHECK (monthly_discount_percent BETWEEN 0 AND 100),
    trial_days INTEGER NOT NULL DEFAULT 35 CHECK (trial_days BETWEEN 0 AND 60),
    offer_note TEXT,
    status TEXT NOT NULL DEFAULT 'offered'
        CHECK (status IN ('offered', 'approved', 'rejected', 'active', 'completed', 'cancelled')),
    merchant_accepted_at TIMESTAMPTZ,
    activated_at TIMESTAMPTZ,
    reviewed_by TEXT,
    reviewed_at TIMESTAMPTZ,
    review_note TEXT,
    created_by TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.merchant_pilot_enrollments
    ALTER COLUMN trial_days SET DEFAULT 35;
ALTER TABLE public.merchant_pilot_enrollments
    DROP CONSTRAINT IF EXISTS merchant_pilot_enrollments_trial_days_check;
ALTER TABLE public.merchant_pilot_enrollments
    ADD CONSTRAINT merchant_pilot_enrollments_trial_days_check CHECK (trial_days BETWEEN 0 AND 60);

CREATE UNIQUE INDEX IF NOT EXISTS merchant_pilot_one_open_enrollment_per_application
    ON public.merchant_pilot_enrollments (application_id)
    WHERE status IN ('offered', 'approved', 'active');
CREATE INDEX IF NOT EXISTS merchant_pilot_enrollments_status_created_idx
    ON public.merchant_pilot_enrollments (status, created_at DESC);

CREATE TABLE IF NOT EXISTS public.merchant_pilot_invoices (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    invoice_number TEXT NOT NULL UNIQUE DEFAULT (
        'OBP-' || upper(substr(replace(gen_random_uuid()::TEXT, '-', ''), 1, 12))
    ),
    enrollment_id UUID NOT NULL REFERENCES public.merchant_pilot_enrollments(id) ON DELETE RESTRICT,
    invoice_type TEXT NOT NULL CHECK (invoice_type IN ('onboarding_fee', 'subscription')),
    amount_kes INTEGER NOT NULL CHECK (amount_kes > 0 AND amount_kes <= 10000000),
    due_date DATE NOT NULL,
    period_start DATE,
    period_end DATE,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'waived', 'void')),
    payment_reference TEXT,
    payment_method TEXT CHECK (payment_method IS NULL OR payment_method IN ('mpesa', 'bank', 'cash', 'other')),
    paid_at TIMESTAMPTZ,
    recorded_by TEXT,
    note TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (
        (period_start IS NULL AND period_end IS NULL)
        OR (period_start IS NOT NULL AND period_end IS NOT NULL AND period_end >= period_start)
    ),
    CHECK (
        (status = 'paid' AND char_length(trim(coalesce(payment_reference, ''))) >= 3 AND payment_method IS NOT NULL AND paid_at IS NOT NULL)
        OR status <> 'paid'
    )
);

CREATE UNIQUE INDEX IF NOT EXISTS merchant_pilot_one_onboarding_invoice
    ON public.merchant_pilot_invoices (enrollment_id)
    WHERE invoice_type = 'onboarding_fee';
CREATE UNIQUE INDEX IF NOT EXISTS merchant_pilot_unique_subscription_period
    ON public.merchant_pilot_invoices (enrollment_id, period_start, period_end)
    WHERE invoice_type = 'subscription' AND status <> 'void';
CREATE UNIQUE INDEX IF NOT EXISTS merchant_pilot_unique_paid_reference
    ON public.merchant_pilot_invoices (lower(payment_reference))
    WHERE status = 'paid' AND payment_reference IS NOT NULL;
CREATE INDEX IF NOT EXISTS merchant_pilot_invoices_due_status_idx
    ON public.merchant_pilot_invoices (status, due_date);

CREATE TABLE IF NOT EXISTS public.merchant_pilot_events (
    id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    enrollment_id UUID NOT NULL REFERENCES public.merchant_pilot_enrollments(id) ON DELETE RESTRICT,
    invoice_id UUID REFERENCES public.merchant_pilot_invoices(id) ON DELETE RESTRICT,
    event_type TEXT NOT NULL,
    actor TEXT NOT NULL,
    details JSONB NOT NULL DEFAULT '{}'::JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS merchant_pilot_events_enrollment_created_idx
    ON public.merchant_pilot_events (enrollment_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.merchant_pilot_weekly_reviews (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    enrollment_id UUID NOT NULL REFERENCES public.merchant_pilot_enrollments(id) ON DELETE RESTRICT,
    review_week INTEGER NOT NULL CHECK (review_week BETWEEN 1 AND 8),
    overall_rating INTEGER NOT NULL CHECK (overall_rating BETWEEN 1 AND 5),
    worked_well TEXT NOT NULL CHECK (char_length(trim(worked_well)) BETWEEN 3 AND 2000),
    needs_fixing TEXT NOT NULL CHECK (char_length(trim(needs_fixing)) BETWEEN 3 AND 2000),
    would_add TEXT NOT NULL CHECK (char_length(trim(would_add)) BETWEEN 3 AND 2000),
    would_remove TEXT NOT NULL CHECK (char_length(trim(would_remove)) BETWEEN 3 AND 2000),
    submitted_by TEXT NOT NULL,
    submitted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (enrollment_id, review_week)
);

CREATE INDEX IF NOT EXISTS merchant_pilot_weekly_reviews_submitted_idx
    ON public.merchant_pilot_weekly_reviews (enrollment_id, submitted_at DESC);

CREATE OR REPLACE FUNCTION public.prevent_merchant_pilot_event_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
    RAISE EXCEPTION 'Merchant pilot audit events are immutable.';
END;
$$;

DROP TRIGGER IF EXISTS merchant_pilot_events_immutable ON public.merchant_pilot_events;
CREATE TRIGGER merchant_pilot_events_immutable
    BEFORE UPDATE OR DELETE ON public.merchant_pilot_events
    FOR EACH ROW EXECUTE FUNCTION public.prevent_merchant_pilot_event_mutation();

DROP TRIGGER IF EXISTS merchant_pilot_weekly_reviews_immutable ON public.merchant_pilot_weekly_reviews;
CREATE TRIGGER merchant_pilot_weekly_reviews_immutable
    BEFORE UPDATE OR DELETE ON public.merchant_pilot_weekly_reviews
    FOR EACH ROW EXECUTE FUNCTION public.prevent_merchant_pilot_event_mutation();

CREATE OR REPLACE FUNCTION public.create_merchant_pilot_offer(
    p_application_id UUID,
    p_plan TEXT,
    p_monthly_fee_kes INTEGER,
    p_onboarding_fee_kes INTEGER,
    p_monthly_discount_percent INTEGER,
    p_trial_days INTEGER,
    p_offer_note TEXT,
    p_actor TEXT
)
RETURNS public.merchant_pilot_enrollments
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    application_status TEXT;
    enrollment public.merchant_pilot_enrollments;
BEGIN
    IF p_plan NOT IN ('starter', 'growth', 'multi_location')
       OR p_monthly_fee_kes NOT BETWEEN 0 AND 10000000
       OR p_onboarding_fee_kes NOT BETWEEN 0 AND 10000000
       OR p_monthly_discount_percent NOT BETWEEN 0 AND 100
       OR p_trial_days IS DISTINCT FROM 35
       OR char_length(trim(coalesce(p_actor, ''))) = 0 THEN
        RAISE EXCEPTION 'Invalid pilot offer terms.';
    END IF;

    SELECT status INTO application_status
    FROM public.merchant_applications
    WHERE id = p_application_id
    FOR SHARE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Merchant application not found.';
    END IF;
    IF application_status <> 'approved' THEN
        RAISE EXCEPTION 'Only approved merchants can receive a pilot offer.';
    END IF;
    IF EXISTS (
        SELECT 1 FROM public.merchant_pilot_enrollments
        WHERE application_id = p_application_id AND status IN ('offered', 'approved', 'active')
    ) THEN
        RAISE EXCEPTION 'This merchant already has an open pilot enrollment.';
    END IF;

    INSERT INTO public.merchant_pilot_enrollments (
        application_id, plan, monthly_fee_kes, onboarding_fee_kes,
        monthly_discount_percent, trial_days, offer_note, created_by
    )
    VALUES (
        p_application_id, p_plan, p_monthly_fee_kes, p_onboarding_fee_kes,
        p_monthly_discount_percent, p_trial_days,
        nullif(trim(coalesce(p_offer_note, '')), ''), trim(p_actor)
    )
    RETURNING * INTO enrollment;

    INSERT INTO public.merchant_pilot_events (enrollment_id, event_type, actor, details)
    VALUES (
        enrollment.id,
        'offer_created',
        trim(p_actor),
        jsonb_build_object(
            'plan', p_plan,
            'monthly_fee_kes', p_monthly_fee_kes,
            'onboarding_fee_kes', p_onboarding_fee_kes,
            'monthly_discount_percent', p_monthly_discount_percent,
            'trial_days', p_trial_days,
            'note', nullif(trim(coalesce(p_offer_note, '')), '')
        )
    );

    RETURN enrollment;
END;
$$;

CREATE OR REPLACE FUNCTION public.manage_merchant_pilot_enrollment(
    p_enrollment_id UUID,
    p_action TEXT,
    p_note TEXT,
    p_actor TEXT,
    p_merchant_accepted BOOLEAN DEFAULT false
)
RETURNS public.merchant_pilot_enrollments
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    enrollment public.merchant_pilot_enrollments;
    new_status TEXT;
    previous_status TEXT;
BEGIN
    IF p_action NOT IN ('merchant_accept', 'merchant_decline', 'activate', 'complete', 'cancel')
       OR char_length(trim(coalesce(p_actor, ''))) = 0 THEN
        RAISE EXCEPTION 'Invalid pilot action.';
    END IF;
    IF p_action = 'cancel' AND char_length(trim(coalesce(p_note, ''))) < 5 THEN
        RAISE EXCEPTION 'A note of at least five characters is required.';
    END IF;

    SELECT * INTO enrollment
    FROM public.merchant_pilot_enrollments
    WHERE id = p_enrollment_id
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Pilot enrollment not found.';
    END IF;
    previous_status := enrollment.status;

    new_status := CASE p_action
        WHEN 'merchant_accept' THEN 'approved'
        WHEN 'merchant_decline' THEN 'rejected'
        WHEN 'activate' THEN 'active'
        WHEN 'complete' THEN 'completed'
        WHEN 'cancel' THEN 'cancelled'
    END;

    IF (p_action IN ('merchant_accept', 'merchant_decline') AND enrollment.status <> 'offered')
       OR (p_action = 'activate' AND enrollment.status <> 'approved')
       OR (p_action = 'complete' AND enrollment.status <> 'active')
       OR (p_action = 'cancel' AND enrollment.status NOT IN ('offered', 'approved', 'active')) THEN
        RAISE EXCEPTION 'Pilot status transition is not permitted.';
    END IF;
    IF p_action = 'merchant_accept' AND p_merchant_accepted IS NOT TRUE THEN
        RAISE EXCEPTION 'Merchant acceptance must be explicitly confirmed.';
    END IF;

    UPDATE public.merchant_pilot_enrollments
    SET status = new_status,
        merchant_accepted_at = CASE WHEN p_action = 'merchant_accept' THEN now() ELSE merchant_accepted_at END,
        activated_at = CASE WHEN p_action = 'activate' THEN now() ELSE activated_at END,
        reviewed_by = trim(p_actor),
        reviewed_at = now(),
        review_note = nullif(trim(coalesce(p_note, '')), ''),
        updated_at = now()
    WHERE id = p_enrollment_id
    RETURNING * INTO enrollment;

    IF p_action = 'merchant_accept' AND enrollment.onboarding_fee_kes > 0 THEN
        WITH created_invoice AS (
            INSERT INTO public.merchant_pilot_invoices (
                enrollment_id, invoice_type, amount_kes, due_date, note
            )
            VALUES (
                enrollment.id, 'onboarding_fee', enrollment.onboarding_fee_kes,
                CURRENT_DATE + 7, 'One-time pilot onboarding fee'
            )
            ON CONFLICT DO NOTHING
            RETURNING id, invoice_number, amount_kes, due_date
        )
        INSERT INTO public.merchant_pilot_events (enrollment_id, invoice_id, event_type, actor, details)
        SELECT enrollment.id, id, 'invoice_created', trim(p_actor),
            jsonb_build_object(
                'invoice_number', invoice_number,
                'amount_kes', amount_kes,
                'due_date', due_date,
                'invoice_type', 'onboarding_fee'
            )
        FROM created_invoice;
    END IF;

    IF p_action IN ('cancel', 'complete') THEN
        WITH voided AS (
            UPDATE public.merchant_pilot_invoices
            SET status = 'void',
                note = concat_ws(E'\n', nullif(note, ''), 'Voided when pilot was ' || new_status),
                updated_at = now()
            WHERE enrollment_id = enrollment.id AND status = 'pending'
            RETURNING id, invoice_number, amount_kes
        )
        INSERT INTO public.merchant_pilot_events (enrollment_id, invoice_id, event_type, actor, details)
        SELECT enrollment.id, id, 'invoice_void', trim(p_actor),
            jsonb_build_object('invoice_number', invoice_number, 'amount_kes', amount_kes, 'reason', new_status)
        FROM voided;
    END IF;

    INSERT INTO public.merchant_pilot_events (enrollment_id, event_type, actor, details)
    VALUES (
        enrollment.id,
        'enrollment_' || new_status,
        trim(p_actor),
        jsonb_build_object(
            'previous_status', previous_status,
            'note', nullif(trim(coalesce(p_note, '')), ''),
            'merchant_confirmed', p_action = 'merchant_accept'
        )
    );

    RETURN enrollment;
END;
$$;

CREATE OR REPLACE FUNCTION public.create_merchant_pilot_invoice(
    p_enrollment_id UUID,
    p_due_date DATE,
    p_period_start DATE,
    p_period_end DATE,
    p_actor TEXT
)
RETURNS public.merchant_pilot_invoices
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    enrollment public.merchant_pilot_enrollments;
    invoice public.merchant_pilot_invoices;
    invoice_amount INTEGER;
BEGIN
    SELECT * INTO enrollment
    FROM public.merchant_pilot_enrollments
    WHERE id = p_enrollment_id
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Pilot enrollment not found.';
    END IF;
    IF enrollment.status <> 'active' THEN
        RAISE EXCEPTION 'Subscription invoices are only available for active pilots.';
    END IF;
    IF enrollment.monthly_fee_kes = 0 OR enrollment.monthly_discount_percent = 100 THEN
        RAISE EXCEPTION 'This pilot has no monthly charge.';
    END IF;
    IF p_period_start IS NULL OR p_period_end IS NULL
       OR p_period_end <> (p_period_start + INTERVAL '1 month' - INTERVAL '1 day')::DATE
       OR p_due_date IS NULL OR char_length(trim(coalesce(p_actor, ''))) = 0 THEN
        RAISE EXCEPTION 'Enter a one-calendar-month billing period and a due date.';
    END IF;
    IF p_period_start < (enrollment.activated_at::DATE + enrollment.trial_days) THEN
        RAISE EXCEPTION 'The billing period cannot start before the agreed trial ends.';
    END IF;
    IF EXISTS (
        SELECT 1
        FROM public.merchant_pilot_invoices existing
        WHERE existing.enrollment_id = enrollment.id
          AND existing.invoice_type = 'subscription'
          AND existing.status <> 'void'
          AND daterange(existing.period_start, existing.period_end, '[]')
              && daterange(p_period_start, p_period_end, '[]')
    ) THEN
        RAISE EXCEPTION 'The billing period overlaps an existing subscription invoice.';
    END IF;

    invoice_amount := round(enrollment.monthly_fee_kes * (100 - enrollment.monthly_discount_percent) / 100.0)::INTEGER;
    IF invoice_amount <= 0 THEN
        RAISE EXCEPTION 'The discounted invoice amount must be greater than zero.';
    END IF;

    INSERT INTO public.merchant_pilot_invoices (
        enrollment_id, invoice_type, amount_kes, due_date, period_start, period_end, recorded_by
    )
    VALUES (
        enrollment.id, 'subscription', invoice_amount, p_due_date, p_period_start, p_period_end, trim(p_actor)
    )
    RETURNING * INTO invoice;

    INSERT INTO public.merchant_pilot_events (enrollment_id, invoice_id, event_type, actor, details)
    VALUES (
        enrollment.id, invoice.id, 'invoice_created', trim(p_actor),
        jsonb_build_object(
            'invoice_number', invoice.invoice_number,
            'amount_kes', invoice.amount_kes,
            'period_start', invoice.period_start,
            'period_end', invoice.period_end,
            'due_date', invoice.due_date
        )
    );
    RETURN invoice;
END;
$$;

CREATE OR REPLACE FUNCTION public.submit_merchant_pilot_weekly_review(
    p_enrollment_id UUID,
    p_review_week INTEGER,
    p_overall_rating INTEGER,
    p_worked_well TEXT,
    p_needs_fixing TEXT,
    p_would_add TEXT,
    p_would_remove TEXT,
    p_actor TEXT
)
RETURNS public.merchant_pilot_weekly_reviews
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    enrollment public.merchant_pilot_enrollments;
    review public.merchant_pilot_weekly_reviews;
BEGIN
    SELECT * INTO enrollment
    FROM public.merchant_pilot_enrollments
    WHERE id = p_enrollment_id
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Pilot enrollment not found.';
    END IF;
    IF enrollment.status <> 'active' OR enrollment.activated_at IS NULL THEN
        RAISE EXCEPTION 'Weekly reviews are only available during an active pilot.';
    END IF;
    IF p_review_week IS NULL
       OR p_review_week NOT BETWEEN 1 AND floor(enrollment.trial_days / 7.0)::INTEGER
       OR now() < enrollment.activated_at + (p_review_week * INTERVAL '7 days') THEN
        RAISE EXCEPTION 'This weekly review is not due yet.';
    END IF;
    IF p_overall_rating IS NULL OR p_overall_rating NOT BETWEEN 1 AND 5
       OR char_length(trim(coalesce(p_worked_well, ''))) NOT BETWEEN 3 AND 2000
       OR char_length(trim(coalesce(p_needs_fixing, ''))) NOT BETWEEN 3 AND 2000
       OR char_length(trim(coalesce(p_would_add, ''))) NOT BETWEEN 3 AND 2000
       OR char_length(trim(coalesce(p_would_remove, ''))) NOT BETWEEN 3 AND 2000
       OR char_length(trim(coalesce(p_actor, ''))) = 0 THEN
        RAISE EXCEPTION 'Complete every weekly feedback field with 3 to 2000 characters.';
    END IF;

    INSERT INTO public.merchant_pilot_weekly_reviews (
        enrollment_id, review_week, overall_rating, worked_well,
        needs_fixing, would_add, would_remove, submitted_by
    )
    VALUES (
        enrollment.id, p_review_week, p_overall_rating, trim(p_worked_well),
        trim(p_needs_fixing), trim(p_would_add), trim(p_would_remove), trim(p_actor)
    )
    RETURNING * INTO review;

    INSERT INTO public.merchant_pilot_events (enrollment_id, event_type, actor, details)
    VALUES (
        enrollment.id, 'weekly_review_submitted', trim(p_actor),
        jsonb_build_object(
            'review_id', review.id,
            'review_week', review.review_week,
            'overall_rating', review.overall_rating
        )
    );
    RETURN review;
END;
$$;

CREATE OR REPLACE FUNCTION public.manage_merchant_pilot_invoice(
    p_invoice_id UUID,
    p_action TEXT,
    p_reference TEXT,
    p_method TEXT,
    p_note TEXT,
    p_actor TEXT
)
RETURNS public.merchant_pilot_invoices
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    invoice public.merchant_pilot_invoices;
    next_status TEXT;
BEGIN
    IF p_action NOT IN ('mark_paid', 'waive', 'void')
       OR char_length(trim(coalesce(p_actor, ''))) = 0 THEN
        RAISE EXCEPTION 'Invalid invoice action.';
    END IF;
    IF p_action = 'mark_paid'
       AND (char_length(trim(coalesce(p_reference, ''))) < 3
            OR p_method NOT IN ('mpesa', 'bank', 'cash', 'other')) THEN
        RAISE EXCEPTION 'A verified payment reference and method are required.';
    END IF;
    IF p_action IN ('waive', 'void') AND char_length(trim(coalesce(p_note, ''))) < 5 THEN
        RAISE EXCEPTION 'A note of at least five characters is required.';
    END IF;

    SELECT * INTO invoice
    FROM public.merchant_pilot_invoices
    WHERE id = p_invoice_id
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Pilot invoice not found.';
    END IF;
    IF invoice.status <> 'pending' THEN
        RAISE EXCEPTION 'Only pending invoices can be updated.';
    END IF;

    next_status := CASE p_action WHEN 'mark_paid' THEN 'paid' WHEN 'waive' THEN 'waived' ELSE 'void' END;
    UPDATE public.merchant_pilot_invoices
    SET status = next_status,
        payment_reference = CASE WHEN p_action = 'mark_paid' THEN trim(p_reference) ELSE NULL END,
        payment_method = CASE WHEN p_action = 'mark_paid' THEN p_method ELSE NULL END,
        paid_at = CASE WHEN p_action = 'mark_paid' THEN now() ELSE NULL END,
        recorded_by = trim(p_actor),
        note = nullif(trim(coalesce(p_note, '')), ''),
        updated_at = now()
    WHERE id = p_invoice_id
    RETURNING * INTO invoice;

    INSERT INTO public.merchant_pilot_events (enrollment_id, invoice_id, event_type, actor, details)
    VALUES (
        invoice.enrollment_id, invoice.id, 'invoice_' || next_status, trim(p_actor),
        jsonb_build_object(
            'invoice_number', invoice.invoice_number,
            'amount_kes', invoice.amount_kes,
            'payment_reference', invoice.payment_reference,
            'payment_method', invoice.payment_method,
            'note', invoice.note
        )
    );
    RETURN invoice;
END;
$$;

ALTER TABLE public.merchant_pilot_enrollments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.merchant_pilot_invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.merchant_pilot_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.merchant_pilot_weekly_reviews ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.merchant_pilot_enrollments,
    public.merchant_pilot_invoices,
    public.merchant_pilot_events,
    public.merchant_pilot_weekly_reviews
FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.merchant_pilot_enrollments,
    public.merchant_pilot_invoices,
    public.merchant_pilot_events,
    public.merchant_pilot_weekly_reviews
TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.merchant_pilot_events_id_seq TO service_role;

REVOKE ALL ON FUNCTION public.create_merchant_pilot_offer(UUID, TEXT, INTEGER, INTEGER, INTEGER, INTEGER, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.manage_merchant_pilot_enrollment(UUID, TEXT, TEXT, TEXT, BOOLEAN) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.create_merchant_pilot_invoice(UUID, DATE, DATE, DATE, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.submit_merchant_pilot_weekly_review(UUID, INTEGER, INTEGER, TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.manage_merchant_pilot_invoice(UUID, TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.prevent_merchant_pilot_event_mutation() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_merchant_pilot_offer(UUID, TEXT, INTEGER, INTEGER, INTEGER, INTEGER, TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.manage_merchant_pilot_enrollment(UUID, TEXT, TEXT, TEXT, BOOLEAN) TO service_role;
GRANT EXECUTE ON FUNCTION public.create_merchant_pilot_invoice(UUID, DATE, DATE, DATE, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.submit_merchant_pilot_weekly_review(UUID, INTEGER, INTEGER, TEXT, TEXT, TEXT, TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.manage_merchant_pilot_invoice(UUID, TEXT, TEXT, TEXT, TEXT, TEXT) TO service_role;


-- ===== MERCHANT_SUBSCRIPTION_PAYMENTS_MIGRATION.sql =====

-- Merchant-initiated PayHero M-Pesa payments for issued pilot invoices.
-- Apply after MERCHANT_PILOT_BILLING_MIGRATION.sql.


DO $$
BEGIN
    IF to_regclass('public.merchant_pilot_invoices') IS NULL THEN
        RAISE EXCEPTION 'Merchant subscription payments require merchant pilot invoices.'
            USING HINT = 'Run supabase/MERCHANT_PILOT_BILLING_MIGRATION.sql first.';
    END IF;
END;
$$;

CREATE TABLE IF NOT EXISTS public.merchant_subscription_payment_attempts (
    id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    invoice_id UUID NOT NULL REFERENCES public.merchant_pilot_invoices(id) ON DELETE RESTRICT,
    external_reference TEXT NOT NULL UNIQUE,
    payhero_reference TEXT UNIQUE,
    checkout_request_id TEXT UNIQUE,
    callback_secret_hash TEXT NOT NULL CHECK (callback_secret_hash ~ '^[0-9a-f]{64}$'),
    amount_kes INTEGER NOT NULL CHECK (amount_kes > 0),
    payer_phone TEXT NOT NULL CHECK (payer_phone ~ '^\+254[17][0-9]{8}$'),
    status TEXT NOT NULL DEFAULT 'initializing'
        CHECK (status IN ('initializing', 'queued', 'unknown', 'paid', 'failed', 'review')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS merchant_subscription_one_open_payment_per_invoice
    ON public.merchant_subscription_payment_attempts (invoice_id)
    WHERE status IN ('initializing', 'queued', 'unknown', 'review');
CREATE INDEX IF NOT EXISTS merchant_subscription_payments_status_idx
    ON public.merchant_subscription_payment_attempts (status, updated_at DESC);

ALTER TABLE public.merchant_subscription_payment_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.merchant_subscription_payment_attempts FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.merchant_subscription_payment_attempts TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.merchant_subscription_payment_attempts_id_seq TO service_role;

NOTIFY pgrst, 'reload schema';


-- ===== MERCHANT_SUBSCRIPTION_BANK_TRANSFER_MIGRATION.sql =====

-- Record customer-reported bank transfers without granting paid access.
-- An administrator must still verify the reference against the bank statement.


DO $$
BEGIN
    IF to_regclass('public.merchant_pilot_invoices') IS NULL
       OR to_regclass('public.merchant_pilot_events') IS NULL
       OR to_regclass('public.merchant_subscription_payment_attempts') IS NULL THEN
        RAISE EXCEPTION 'Merchant bank transfer reports require the subscription billing and payment migrations.'
            USING HINT = 'Apply MERCHANT_PILOT_BILLING_MIGRATION.sql and MERCHANT_SUBSCRIPTION_PAYMENTS_MIGRATION.sql first.';
    END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.guard_merchant_subscription_payment_attempt_invoice()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    invoice_row public.merchant_pilot_invoices%ROWTYPE;
BEGIN
    SELECT * INTO invoice_row
    FROM public.merchant_pilot_invoices
    WHERE id = NEW.invoice_id
    FOR UPDATE;
    IF NOT FOUND OR invoice_row.status <> 'pending' THEN
        RAISE EXCEPTION 'Only pending merchant invoices can receive a payment attempt.'
            USING ERRCODE = 'P0001';
    END IF;
    IF invoice_row.payment_reference IS NOT NULL OR invoice_row.payment_method IS NOT NULL THEN
        RAISE EXCEPTION 'A payment report already exists for this invoice. Contact OnlineBar before using another payment method.'
            USING ERRCODE = 'P0001';
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS merchant_subscription_payment_attempt_invoice_guard
    ON public.merchant_subscription_payment_attempts;
CREATE TRIGGER merchant_subscription_payment_attempt_invoice_guard
    BEFORE INSERT ON public.merchant_subscription_payment_attempts
    FOR EACH ROW
    EXECUTE FUNCTION public.guard_merchant_subscription_payment_attempt_invoice();

CREATE OR REPLACE FUNCTION public.report_merchant_subscription_bank_transfer(
    p_invoice_id UUID,
    p_actor_user_id UUID,
    p_payment_reference TEXT
)
RETURNS public.merchant_pilot_invoices
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    invoice_row public.merchant_pilot_invoices%ROWTYPE;
BEGIN
    IF p_invoice_id IS NULL
       OR p_actor_user_id IS NULL
       OR p_payment_reference IS NULL
       OR char_length(trim(p_payment_reference)) NOT BETWEEN 3 AND 100
       OR p_payment_reference ~ '[[:cntrl:]]' THEN
        RAISE EXCEPTION 'Enter a valid bank transfer reference.'
            USING ERRCODE = '22023';
    END IF;

    SELECT * INTO invoice_row
    FROM public.merchant_pilot_invoices
    WHERE id = p_invoice_id
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Merchant invoice not found.'
            USING ERRCODE = 'P0002';
    END IF;
    IF invoice_row.status <> 'pending' THEN
        RAISE EXCEPTION 'Only pending invoices can receive a transfer report.'
            USING ERRCODE = 'P0001';
    END IF;
    IF invoice_row.payment_reference IS NOT NULL OR invoice_row.payment_method IS NOT NULL THEN
        RAISE EXCEPTION 'A payment report already exists for this invoice. Contact OnlineBar before retrying.'
            USING ERRCODE = 'P0001';
    END IF;
    IF EXISTS (
        SELECT 1
        FROM public.merchant_subscription_payment_attempts AS attempt
        WHERE attempt.invoice_id = p_invoice_id
          AND attempt.status IN ('initializing', 'queued', 'unknown', 'review')
    ) THEN
        RAISE EXCEPTION 'An M-Pesa payment is still being confirmed. Resolve it before reporting a bank transfer.'
            USING ERRCODE = 'P0001';
    END IF;

    UPDATE public.merchant_pilot_invoices
    SET payment_reference = trim(p_payment_reference),
        payment_method = 'bank',
        note = concat_ws(
            ' ',
            nullif(trim(note), ''),
            'Customer reported a bank transfer; pending administrator verification.'
        ),
        updated_at = now()
    WHERE id = p_invoice_id
      AND status = 'pending'
      AND payment_reference IS NULL
      AND payment_method IS NULL
    RETURNING * INTO invoice_row;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'The invoice changed before the transfer report could be saved.'
            USING ERRCODE = 'P0001';
    END IF;

    INSERT INTO public.merchant_pilot_events (
        enrollment_id,
        invoice_id,
        event_type,
        actor,
        details
    )
    VALUES (
        invoice_row.enrollment_id,
        invoice_row.id,
        'bank_transfer_reported',
        p_actor_user_id::TEXT,
        jsonb_build_object(
            'invoice_number', invoice_row.invoice_number,
            'amount_kes', invoice_row.amount_kes,
            'payment_reference', invoice_row.payment_reference,
            'verification_required', true
        )
    );

    RETURN invoice_row;
END;
$$;

REVOKE ALL ON FUNCTION public.report_merchant_subscription_bank_transfer(UUID, UUID, TEXT)
    FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.report_merchant_subscription_bank_transfer(UUID, UUID, TEXT)
    TO service_role;
REVOKE ALL ON FUNCTION public.guard_merchant_subscription_payment_attempt_invoice()
    FROM PUBLIC, anon, authenticated;

NOTIFY pgrst, 'reload schema';


-- ===== MERCHANT_SELF_SERVICE_SUBSCRIPTIONS_MIGRATION.sql =====

-- Merchant-selected monthly subscriptions paid by an explicitly confirmed invoice.
-- Apply after MERCHANT_PILOT_BILLING_MIGRATION.sql and
-- MERCHANT_SUBSCRIPTION_PAYMENTS_MIGRATION.sql.


DO $$
BEGIN
    IF to_regclass('public.merchant_pilot_enrollments') IS NULL
       OR to_regclass('public.merchant_pilot_invoices') IS NULL
       OR to_regclass('public.merchant_pilot_events') IS NULL
       OR to_regclass('public.merchant_subscription_payment_attempts') IS NULL THEN
        RAISE EXCEPTION 'Self-service subscriptions require merchant billing and PayHero payment tables.'
            USING HINT = 'Apply MERCHANT_PILOT_BILLING_MIGRATION.sql and MERCHANT_SUBSCRIPTION_PAYMENTS_MIGRATION.sql first.';
    END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.purchase_merchant_subscription(
    p_application_id UUID,
    p_plan TEXT,
    p_actor_user_id UUID
)
RETURNS public.merchant_pilot_invoices
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
DECLARE
    application_row public.merchant_applications%ROWTYPE;
    enrollment public.merchant_pilot_enrollments%ROWTYPE;
    invoice public.merchant_pilot_invoices%ROWTYPE;
    monthly_price INTEGER;
    latest_paid_period_end DATE;
    period_start DATE;
    period_end DATE;
BEGIN
    IF p_application_id IS NULL
       OR p_actor_user_id IS NULL
       OR p_plan IS NULL
       OR p_plan NOT IN ('starter', 'growth', 'multi_location') THEN
        RAISE EXCEPTION 'Choose an approved merchant location and subscription plan.'
            USING ERRCODE = '22023';
    END IF;

    SELECT * INTO application_row
    FROM public.merchant_applications
    WHERE id = p_application_id
    FOR UPDATE;
    IF NOT FOUND OR application_row.status <> 'approved' THEN
        RAISE EXCEPTION 'Only an approved merchant location can purchase a subscription.'
            USING ERRCODE = 'P0001';
    END IF;
    IF application_row.account_user_id IS DISTINCT FROM p_actor_user_id
       AND NOT EXISTS (
           SELECT 1
           FROM auth.users AS account
           WHERE account.id = p_actor_user_id
             AND account.email_confirmed_at IS NOT NULL
             AND lower(trim(account.email)) = lower(trim(application_row.email))
       ) THEN
        RAISE EXCEPTION 'This merchant location is not linked to the signed-in owner.'
            USING ERRCODE = '42501';
    END IF;

    SELECT * INTO enrollment
    FROM public.merchant_pilot_enrollments
    WHERE application_id = p_application_id
      AND status = 'active'
    FOR UPDATE;

    IF FOUND THEN
        IF enrollment.created_by <> 'merchant_self_service' THEN
            RAISE EXCEPTION 'An active pilot already exists. Use its billing page to pay the issued invoice.'
                USING ERRCODE = 'P0001';
        END IF;
        IF enrollment.plan <> p_plan THEN
            RAISE EXCEPTION 'This location already has a self-service subscription on another plan. Contact OnlineBar to change plans.'
                USING ERRCODE = 'P0001';
        END IF;
    ELSE
        IF EXISTS (
            SELECT 1
            FROM public.merchant_pilot_enrollments
            WHERE application_id = p_application_id
              AND status IN ('offered', 'approved')
        ) THEN
            RAISE EXCEPTION 'A pilot offer is waiting for your response. Review it before starting a subscription.'
                USING ERRCODE = 'P0001';
        END IF;

        monthly_price := CASE p_plan
            WHEN 'starter' THEN 2500
            WHEN 'growth' THEN 5500
            WHEN 'multi_location' THEN 12000
        END;

        INSERT INTO public.merchant_pilot_enrollments (
            application_id, plan, monthly_fee_kes, onboarding_fee_kes,
            monthly_discount_percent, trial_days, status,
            activated_at, created_by
        )
        VALUES (
            p_application_id, p_plan, monthly_price, 0,
            0, 0, 'active', now(), 'merchant_self_service'
        )
        RETURNING * INTO enrollment;

        INSERT INTO public.merchant_pilot_events (enrollment_id, event_type, actor, details)
        VALUES (
            enrollment.id,
            'subscription_selected',
            p_actor_user_id::TEXT,
            jsonb_build_object(
                'plan', p_plan,
                'monthly_fee_kes', monthly_price,
                'payment_required_before_access', true
            )
        );
    END IF;

    SELECT * INTO invoice
    FROM public.merchant_pilot_invoices
    WHERE enrollment_id = enrollment.id
      AND invoice_type = 'subscription'
      AND status = 'pending'
    ORDER BY created_at DESC
    LIMIT 1
    FOR UPDATE;
    IF FOUND THEN
        IF invoice.period_end >= CURRENT_DATE THEN
            RETURN invoice;
        END IF;
        IF EXISTS (
            SELECT 1
            FROM public.merchant_subscription_payment_attempts AS attempt
            WHERE attempt.invoice_id = invoice.id
              AND attempt.status IN ('initializing', 'queued', 'unknown', 'review')
        ) THEN
            RAISE EXCEPTION 'A payment for the previous billing period is still being confirmed. Contact OnlineBar before retrying.'
                USING ERRCODE = 'P0001';
        END IF;

        UPDATE public.merchant_pilot_invoices
        SET status = 'void', updated_at = now()
        WHERE id = invoice.id
          AND status = 'pending';
        INSERT INTO public.merchant_pilot_events (enrollment_id, invoice_id, event_type, actor, details)
        VALUES (
            enrollment.id,
            invoice.id,
            'invoice_voided',
            p_actor_user_id::TEXT,
            jsonb_build_object('reason', 'Unpaid self-service billing period expired before purchase retry.')
        );
    END IF;

    SELECT max(existing.period_end) INTO latest_paid_period_end
    FROM public.merchant_pilot_invoices AS existing
    JOIN public.merchant_pilot_enrollments AS existing_enrollment
      ON existing_enrollment.id = existing.enrollment_id
    WHERE existing_enrollment.application_id = p_application_id
      AND existing.invoice_type = 'subscription'
      AND existing.status = 'paid'
      AND existing.period_end IS NOT NULL;

    period_start := GREATEST(CURRENT_DATE, COALESCE(latest_paid_period_end + 1, CURRENT_DATE));
    period_end := (period_start + INTERVAL '1 month' - INTERVAL '1 day')::DATE;
    RETURN public.create_merchant_pilot_invoice(
        enrollment.id,
        CURRENT_DATE,
        period_start,
        period_end,
        p_actor_user_id::TEXT
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.validate_merchant_subscription_payment_attempt()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    invoice_row RECORD;
BEGIN
    SELECT invoice.status, invoice.invoice_type, invoice.period_end, enrollment.created_by
    INTO invoice_row
    FROM public.merchant_pilot_invoices AS invoice
    JOIN public.merchant_pilot_enrollments AS enrollment
      ON enrollment.id = invoice.enrollment_id
    WHERE invoice.id = NEW.invoice_id
    FOR UPDATE OF invoice;

    IF NOT FOUND OR invoice_row.status <> 'pending' THEN
        RAISE EXCEPTION 'Only a pending merchant invoice can be paid.'
            USING ERRCODE = 'P0001';
    END IF;
    IF invoice_row.created_by = 'merchant_self_service'
       AND invoice_row.invoice_type = 'subscription'
       AND invoice_row.period_end < CURRENT_DATE THEN
        RAISE EXCEPTION 'This subscription invoice has expired. Select the plan again to create a current invoice.'
            USING ERRCODE = 'P0001';
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS merchant_subscription_attempt_requires_current_invoice
    ON public.merchant_subscription_payment_attempts;
CREATE TRIGGER merchant_subscription_attempt_requires_current_invoice
    BEFORE INSERT ON public.merchant_subscription_payment_attempts
    FOR EACH ROW EXECUTE FUNCTION public.validate_merchant_subscription_payment_attempt();

REVOKE ALL ON FUNCTION public.purchase_merchant_subscription(UUID, TEXT, UUID)
    FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.validate_merchant_subscription_payment_attempt()
    FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.purchase_merchant_subscription(UUID, TEXT, UUID)
    TO service_role;

NOTIFY pgrst, 'reload schema';


-- ===== ADMIN_CONTROLS_MIGRATION.sql =====

-- Database-backed actions used by the admin lockdown and autopilot controls.

CREATE TABLE IF NOT EXISTS public.settings (
    key TEXT PRIMARY KEY,
    value JSONB NOT NULL,
    is_published BOOLEAN NOT NULL DEFAULT true,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
GRANT ALL ON public.settings TO service_role;

CREATE TABLE IF NOT EXISTS public.growth_autopilot_rules (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    slot_day_of_week SMALLINT NOT NULL CHECK (slot_day_of_week BETWEEN 0 AND 6),
    slot_time TIME NOT NULL,
    platform TEXT NOT NULL,
    content_source TEXT NOT NULL CHECK (content_source IN ('TRENDING', 'LOW_STOCK', 'EDITORIAL')),
    is_active BOOLEAN NOT NULL DEFAULT true,
    last_generated_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.growth_autopilot_rules
    ADD COLUMN IF NOT EXISTS content_source TEXT NOT NULL DEFAULT 'TRENDING';

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conrelid = 'public.growth_autopilot_rules'::regclass
          AND conname = 'growth_autopilot_rules_content_source_check'
    ) THEN
        ALTER TABLE public.growth_autopilot_rules
            ADD CONSTRAINT growth_autopilot_rules_content_source_check
            CHECK (content_source IN ('TRENDING', 'LOW_STOCK', 'EDITORIAL'));
    END IF;
END;
$$;

ALTER TABLE public.growth_autopilot_rules ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.growth_autopilot_rules FROM anon, authenticated;
GRANT ALL ON public.growth_autopilot_rules TO service_role;

INSERT INTO public.settings (key, value)
VALUES ('system_lockdown', '{"active": false}'::JSONB)
ON CONFLICT (key) DO NOTHING;


-- ===== MERCHANT_PLAN_PRICING_MIGRATION.sql =====

-- Use admin-managed merchant plan list prices for new self-service enrollments.
-- Existing enrollment prices and invoices are intentionally unchanged.
-- Apply after MERCHANT_SELF_SERVICE_SUBSCRIPTIONS_MIGRATION.sql.


DO $$
BEGIN
    IF to_regclass('public.merchant_pilot_enrollments') IS NULL
       OR to_regclass('public.merchant_pilot_invoices') IS NULL
       OR to_regclass('public.merchant_pilot_events') IS NULL
       OR to_regclass('public.merchant_subscription_payment_attempts') IS NULL
       OR to_regclass('public.merchant_applications') IS NULL
       OR to_regclass('public.settings') IS NULL THEN
        RAISE EXCEPTION 'Admin-managed merchant plan prices require self-service billing and settings tables.'
            USING HINT = 'Apply MERCHANT_SELF_SERVICE_SUBSCRIPTIONS_MIGRATION.sql and the admin settings migration first.';
    END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.purchase_merchant_subscription(
    p_application_id UUID,
    p_plan TEXT,
    p_actor_user_id UUID
)
RETURNS public.merchant_pilot_invoices
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
DECLARE
    application_row public.merchant_applications%ROWTYPE;
    enrollment public.merchant_pilot_enrollments%ROWTYPE;
    invoice public.merchant_pilot_invoices%ROWTYPE;
    monthly_price INTEGER;
    latest_paid_period_end DATE;
    period_start DATE;
    period_end DATE;
BEGIN
    IF p_application_id IS NULL
       OR p_actor_user_id IS NULL
       OR p_plan IS NULL
       OR p_plan NOT IN ('starter', 'growth', 'multi_location') THEN
        RAISE EXCEPTION 'Choose an approved merchant location and subscription plan.'
            USING ERRCODE = '22023';
    END IF;

    SELECT * INTO application_row
    FROM public.merchant_applications
    WHERE id = p_application_id
    FOR UPDATE;
    IF NOT FOUND OR application_row.status <> 'approved' THEN
        RAISE EXCEPTION 'Only an approved merchant location can purchase a subscription.'
            USING ERRCODE = 'P0001';
    END IF;
    IF application_row.account_user_id IS DISTINCT FROM p_actor_user_id
       AND NOT EXISTS (
           SELECT 1
           FROM auth.users AS account
           WHERE account.id = p_actor_user_id
             AND account.email_confirmed_at IS NOT NULL
             AND lower(trim(account.email)) = lower(trim(application_row.email))
       ) THEN
        RAISE EXCEPTION 'This merchant location is not linked to the signed-in owner.'
            USING ERRCODE = '42501';
    END IF;

    SELECT * INTO enrollment
    FROM public.merchant_pilot_enrollments
    WHERE application_id = p_application_id
      AND status = 'active'
    FOR UPDATE;

    IF FOUND THEN
        IF enrollment.created_by <> 'merchant_self_service' THEN
            RAISE EXCEPTION 'An active pilot already exists. Use its billing page to pay the issued invoice.'
                USING ERRCODE = 'P0001';
        END IF;
        IF enrollment.plan <> p_plan THEN
            RAISE EXCEPTION 'This location already has a self-service subscription on another plan. Contact OnlineBar to change plans.'
                USING ERRCODE = 'P0001';
        END IF;
    ELSE
        IF EXISTS (
            SELECT 1
            FROM public.merchant_pilot_enrollments
            WHERE application_id = p_application_id
              AND status IN ('offered', 'approved')
        ) THEN
            RAISE EXCEPTION 'A pilot offer is waiting for your response. Review it before starting a subscription.'
                USING ERRCODE = 'P0001';
        END IF;

        SELECT CASE
            WHEN jsonb_typeof(value->'planMonthlyPricesKes'->p_plan) = 'number'
             AND (value->'planMonthlyPricesKes'->>p_plan) ~ '^(0|[1-9][0-9]{0,7})$'
            THEN CASE
                WHEN (value->'planMonthlyPricesKes'->>p_plan)::NUMERIC BETWEEN 1 AND 10000000
                THEN (value->'planMonthlyPricesKes'->>p_plan)::INTEGER
                ELSE NULL
            END
            ELSE NULL
        END
        INTO monthly_price
        FROM public.settings
        WHERE key = 'merchant_billing_config';

        monthly_price := COALESCE(monthly_price, CASE p_plan
            WHEN 'starter' THEN 2500
            WHEN 'growth' THEN 5500
            WHEN 'multi_location' THEN 12000
        END);

        INSERT INTO public.merchant_pilot_enrollments (
            application_id, plan, monthly_fee_kes, onboarding_fee_kes,
            monthly_discount_percent, trial_days, status,
            activated_at, created_by
        )
        VALUES (
            p_application_id, p_plan, monthly_price, 0,
            0, 0, 'active', now(), 'merchant_self_service'
        )
        RETURNING * INTO enrollment;

        INSERT INTO public.merchant_pilot_events (enrollment_id, event_type, actor, details)
        VALUES (
            enrollment.id,
            'subscription_selected',
            p_actor_user_id::TEXT,
            jsonb_build_object(
                'plan', p_plan,
                'monthly_fee_kes', monthly_price,
                'payment_required_before_access', true
            )
        );
    END IF;

    SELECT * INTO invoice
    FROM public.merchant_pilot_invoices
    WHERE enrollment_id = enrollment.id
      AND invoice_type = 'subscription'
      AND status = 'pending'
    ORDER BY created_at DESC
    LIMIT 1
    FOR UPDATE;
    IF FOUND THEN
        IF invoice.period_end >= CURRENT_DATE THEN
            RETURN invoice;
        END IF;
        IF EXISTS (
            SELECT 1
            FROM public.merchant_subscription_payment_attempts AS attempt
            WHERE attempt.invoice_id = invoice.id
              AND attempt.status IN ('initializing', 'queued', 'unknown', 'review')
        ) THEN
            RAISE EXCEPTION 'A payment for the previous billing period is still being confirmed. Contact OnlineBar before retrying.'
                USING ERRCODE = 'P0001';
        END IF;

        UPDATE public.merchant_pilot_invoices
        SET status = 'void', updated_at = now()
        WHERE id = invoice.id
          AND status = 'pending';
        INSERT INTO public.merchant_pilot_events (enrollment_id, invoice_id, event_type, actor, details)
        VALUES (
            enrollment.id,
            invoice.id,
            'invoice_voided',
            p_actor_user_id::TEXT,
            jsonb_build_object('reason', 'Unpaid self-service billing period expired before purchase retry.')
        );
    END IF;

    SELECT max(existing.period_end) INTO latest_paid_period_end
    FROM public.merchant_pilot_invoices AS existing
    JOIN public.merchant_pilot_enrollments AS existing_enrollment
      ON existing_enrollment.id = existing.enrollment_id
    WHERE existing_enrollment.application_id = p_application_id
      AND existing.invoice_type = 'subscription'
      AND existing.status = 'paid'
      AND existing.period_end IS NOT NULL;

    period_start := GREATEST(CURRENT_DATE, COALESCE(latest_paid_period_end + 1, CURRENT_DATE));
    period_end := (period_start + INTERVAL '1 month' - INTERVAL '1 day')::DATE;
    RETURN public.create_merchant_pilot_invoice(
        enrollment.id,
        CURRENT_DATE,
        period_start,
        period_end,
        p_actor_user_id::TEXT
    );
END;
$$;

-- A dedicated RPC name makes older deployments fail closed instead of creating
-- an invoice at the old hard-coded price while the pricing migration is pending.
CREATE OR REPLACE FUNCTION public.purchase_merchant_subscription_with_configured_price(
    p_application_id UUID,
    p_plan TEXT,
    p_actor_user_id UUID
)
RETURNS public.merchant_pilot_invoices
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
    SELECT public.purchase_merchant_subscription(
        p_application_id,
        p_plan,
        p_actor_user_id
    );
$$;

REVOKE ALL ON FUNCTION public.purchase_merchant_subscription(UUID, TEXT, UUID)
    FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.purchase_merchant_subscription_with_configured_price(UUID, TEXT, UUID)
    FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.purchase_merchant_subscription(UUID, TEXT, UUID)
    TO service_role;
GRANT EXECUTE ON FUNCTION public.purchase_merchant_subscription_with_configured_price(UUID, TEXT, UUID)
    TO service_role;

NOTIFY pgrst, 'reload schema';

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'merchant_applications'
          AND column_name = 'account_user_id'
    ) OR to_regclass('public.merchant_pilot_enrollments') IS NULL
       OR to_regclass('public.merchant_pilot_invoices') IS NULL
       OR to_regclass('public.merchant_subscription_payment_attempts') IS NULL
       OR to_regclass('public.settings') IS NULL
       OR to_regprocedure('public.report_merchant_subscription_bank_transfer(uuid,uuid,text)') IS NULL
       OR to_regprocedure('public.purchase_merchant_subscription_with_configured_price(uuid,text,uuid)') IS NULL THEN
        RAISE EXCEPTION 'Merchant billing bundle post-check failed; transaction will roll back.';
    END IF;
END;
$$;

COMMIT;
