BEGIN;

DO $$
BEGIN
    IF to_regclass('public.merchant_applications') IS NULL
       OR to_regclass('public.merchant_fulfillment_events') IS NULL
       OR to_regclass('public.merchant_order_item_trace') IS NULL
       OR to_regclass('public.merchant_incidents') IS NULL THEN
        RAISE EXCEPTION 'Merchant daily closeout requires the merchant operations migration.'
            USING HINT = 'Apply MERCHANT_OPERATIONS_MIGRATION.sql first.';
    END IF;
END;
$$;

CREATE TABLE IF NOT EXISTS public.merchant_daily_closeouts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    application_id UUID NOT NULL REFERENCES public.merchant_applications(id) ON DELETE RESTRICT,
    closeout_date DATE NOT NULL,
    delivered_item_value_ksh NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (delivered_item_value_ksh >= 0),
    cash_collected_ksh NUMERIC(14, 2) NOT NULL CHECK (cash_collected_ksh >= 0),
    mpesa_collected_ksh NUMERIC(14, 2) NOT NULL CHECK (mpesa_collected_ksh >= 0),
    refunds_ksh NUMERIC(14, 2) NOT NULL CHECK (refunds_ksh >= 0),
    fees_ksh NUMERIC(14, 2) NOT NULL CHECK (fees_ksh >= 0),
    collection_gap_ksh NUMERIC(14, 2) NOT NULL DEFAULT 0,
    notes TEXT CHECK (notes IS NULL OR char_length(notes) <= 500),
    submitted_by UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
    submitted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (application_id, closeout_date)
);

CREATE INDEX IF NOT EXISTS merchant_daily_closeouts_application_date_idx
    ON public.merchant_daily_closeouts (application_id, closeout_date DESC);

CREATE TABLE IF NOT EXISTS public.merchant_daily_closeout_events (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    closeout_id UUID NOT NULL REFERENCES public.merchant_daily_closeouts(id) ON DELETE RESTRICT,
    application_id UUID NOT NULL REFERENCES public.merchant_applications(id) ON DELETE RESTRICT,
    closeout_date DATE NOT NULL,
    event_type TEXT NOT NULL CHECK (event_type IN ('submitted', 'updated')),
    snapshot JSONB NOT NULL,
    actor UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS merchant_daily_closeout_events_closeout_idx
    ON public.merchant_daily_closeout_events (closeout_id, created_at DESC);

CREATE OR REPLACE FUNCTION public.audit_merchant_daily_closeout()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    INSERT INTO public.merchant_daily_closeout_events (
        closeout_id, application_id, closeout_date, event_type, snapshot, actor
    ) VALUES (
        NEW.id,
        NEW.application_id,
        NEW.closeout_date,
        CASE WHEN TG_OP = 'INSERT' THEN 'submitted' ELSE 'updated' END,
        to_jsonb(NEW),
        NEW.submitted_by
    );
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS merchant_daily_closeout_audit ON public.merchant_daily_closeouts;
CREATE TRIGGER merchant_daily_closeout_audit
    AFTER INSERT OR UPDATE ON public.merchant_daily_closeouts
    FOR EACH ROW EXECUTE FUNCTION public.audit_merchant_daily_closeout();

DROP TRIGGER IF EXISTS merchant_daily_closeout_events_immutable ON public.merchant_daily_closeout_events;
CREATE TRIGGER merchant_daily_closeout_events_immutable
    BEFORE UPDATE OR DELETE ON public.merchant_daily_closeout_events
    FOR EACH ROW EXECUTE FUNCTION public.reject_merchant_ledger_mutation();

ALTER TABLE public.merchant_daily_closeouts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.merchant_daily_closeout_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.merchant_daily_closeouts, public.merchant_daily_closeout_events FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.merchant_daily_closeouts TO service_role;
GRANT SELECT, INSERT ON public.merchant_daily_closeout_events TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.merchant_daily_closeout_events_id_seq TO service_role;
REVOKE ALL ON FUNCTION public.audit_merchant_daily_closeout() FROM PUBLIC, anon, authenticated;

ALTER TABLE public.merchant_incidents
    DROP CONSTRAINT IF EXISTS merchant_incidents_category_check;
ALTER TABLE public.merchant_incidents
    ADD CONSTRAINT merchant_incidents_category_check CHECK (category IN (
        'product_quality', 'food_safety', 'missing_item', 'wrong_item', 'customer_dispute',
        'delivery', 'conduct', 'other', 'age_check_failed', 'suspected_counterfeit'
    ));

NOTIFY pgrst, 'reload schema';
COMMIT;
