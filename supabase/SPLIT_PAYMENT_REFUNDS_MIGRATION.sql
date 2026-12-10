-- Auditable tracking for manually issued split-payment refunds.
-- Apply after SPLIT_ORDER_PAYMENTS_MIGRATION.sql and
-- PAYHERO_SPLIT_ORDER_PAYMENTS_MIGRATION.sql.

BEGIN;

DO $$
BEGIN
    IF to_regclass('public.split_order_payments') IS NULL THEN
        RAISE EXCEPTION 'Split-payment refunds require the split-payment tables.'
            USING HINT = 'Run SPLIT_ORDER_PAYMENTS_MIGRATION.sql and PAYHERO_SPLIT_ORDER_PAYMENTS_MIGRATION.sql first.';
    END IF;
END;
$$;

CREATE TABLE IF NOT EXISTS public.split_payment_refunds (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    payment_id BIGINT NOT NULL REFERENCES public.split_order_payments(id) ON DELETE RESTRICT,
    amount_ksh BIGINT NOT NULL CHECK (amount_ksh > 0),
    reason TEXT NOT NULL CHECK (char_length(trim(reason)) BETWEEN 5 AND 500),
    status TEXT NOT NULL DEFAULT 'requested'
        CHECK (status IN ('requested', 'issued', 'declined')),
    provider_reference TEXT UNIQUE,
    requested_by TEXT NOT NULL CHECK (char_length(trim(requested_by)) BETWEEN 1 AND 254),
    resolved_by TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (
        (status = 'issued' AND provider_reference IS NOT NULL AND char_length(trim(provider_reference)) > 0)
        OR (status <> 'issued' AND provider_reference IS NULL)
    ),
    CHECK (
        (status = 'requested' AND resolved_by IS NULL)
        OR (status <> 'requested' AND resolved_by IS NOT NULL AND char_length(trim(resolved_by)) > 0)
    )
);

CREATE INDEX IF NOT EXISTS split_payment_refunds_payment_idx
    ON public.split_payment_refunds (payment_id, created_at DESC);
CREATE INDEX IF NOT EXISTS split_payment_refunds_status_idx
    ON public.split_payment_refunds (status, created_at DESC);

ALTER TABLE public.split_payment_refunds ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.split_payment_refunds FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.split_payment_refunds TO service_role;

CREATE OR REPLACE FUNCTION public.create_split_payment_refund(
    p_payment_id BIGINT,
    p_amount_ksh BIGINT,
    p_reason TEXT,
    p_requested_by TEXT
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
    target_payment public.split_order_payments%ROWTYPE;
    reserved_ksh BIGINT;
    refund_id UUID;
BEGIN
    IF p_payment_id IS NULL
       OR p_amount_ksh IS NULL OR p_amount_ksh < 1
       OR char_length(trim(COALESCE(p_reason, ''))) NOT BETWEEN 5 AND 500
       OR char_length(trim(COALESCE(p_requested_by, ''))) NOT BETWEEN 1 AND 254 THEN
        RAISE EXCEPTION 'Refund amount, reason, or requester is invalid.';
    END IF;

    SELECT * INTO target_payment
    FROM public.split_order_payments
    WHERE id = p_payment_id
    FOR UPDATE;
    IF NOT FOUND OR target_payment.status <> 'paid' THEN
        RAISE EXCEPTION 'Only verified split-payment contributions can be refunded.';
    END IF;

    SELECT COALESCE(sum(amount_ksh), 0) INTO reserved_ksh
    FROM public.split_payment_refunds
    WHERE payment_id = p_payment_id
      AND status IN ('requested', 'issued');
    IF p_amount_ksh > target_payment.amount_ksh - reserved_ksh THEN
        RAISE EXCEPTION 'Refund exceeds the remaining refundable contribution amount.';
    END IF;

    INSERT INTO public.split_payment_refunds (
        payment_id, amount_ksh, reason, requested_by
    )
    VALUES (
        p_payment_id, p_amount_ksh, trim(p_reason), trim(p_requested_by)
    )
    RETURNING id INTO refund_id;
    RETURN refund_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.resolve_split_payment_refund(
    p_refund_id UUID,
    p_status TEXT,
    p_provider_reference TEXT,
    p_resolved_by TEXT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
    target_refund public.split_payment_refunds%ROWTYPE;
    normalized_reference TEXT := NULLIF(trim(COALESCE(p_provider_reference, '')), '');
    normalized_actor TEXT := trim(COALESCE(p_resolved_by, ''));
BEGIN
    IF p_refund_id IS NULL
       OR p_status NOT IN ('issued', 'declined')
       OR char_length(normalized_actor) NOT BETWEEN 1 AND 254
       OR (p_status = 'issued' AND normalized_reference IS NULL)
       OR (p_status = 'declined' AND normalized_reference IS NOT NULL) THEN
        RAISE EXCEPTION 'Refund decision or provider reference is invalid.';
    END IF;

    SELECT * INTO target_refund
    FROM public.split_payment_refunds
    WHERE id = p_refund_id
    FOR UPDATE;
    IF NOT FOUND THEN RETURN false; END IF;
    IF target_refund.status <> 'requested' THEN
        RETURN target_refund.status = p_status
           AND target_refund.provider_reference IS NOT DISTINCT FROM normalized_reference;
    END IF;

    UPDATE public.split_payment_refunds
    SET status = p_status,
        provider_reference = normalized_reference,
        resolved_by = normalized_actor,
        updated_at = now()
    WHERE id = target_refund.id;
    RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.create_split_payment_refund(BIGINT, BIGINT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.resolve_split_payment_refund(UUID, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_split_payment_refund(BIGINT, BIGINT, TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.resolve_split_payment_refund(UUID, TEXT, TEXT, TEXT) TO service_role;

COMMIT;
NOTIFY pgrst, 'reload schema';
