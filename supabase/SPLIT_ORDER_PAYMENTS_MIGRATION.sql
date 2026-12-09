-- M-Pesa split contributions for one order. Apply after
-- DARAJA_CHECKOUT_MIGRATION.sql and CHECKOUT_IDEMPOTENCY_MIGRATION.sql.

BEGIN;

DO $$
BEGIN
    IF to_regclass('public.orders') IS NULL
       OR to_regclass('public.payment_confirmations') IS NULL
       OR to_regclass('public.daraja_order_payment_attempts') IS NULL THEN
        RAISE EXCEPTION 'Split order payments require orders, payment confirmations, and Daraja checkout.'
            USING HINT = 'Run FINAL_ESTABLISHMENT_SQL.sql and DARAJA_CHECKOUT_MIGRATION.sql first.';
    END IF;
END;
$$;

CREATE TABLE IF NOT EXISTS public.split_payment_sessions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    order_id BIGINT NOT NULL UNIQUE REFERENCES public.orders(id) ON DELETE CASCADE,
    share_token_hash TEXT NOT NULL UNIQUE CHECK (share_token_hash ~ '^[0-9a-f]{64}$'),
    status TEXT NOT NULL DEFAULT 'active'
        CHECK (status IN ('active', 'paid', 'expired', 'refund_required')),
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.split_order_payments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    session_id UUID NOT NULL REFERENCES public.split_payment_sessions(id) ON DELETE RESTRICT,
    idempotency_key UUID NOT NULL,
    callback_token_hash TEXT NOT NULL UNIQUE CHECK (callback_token_hash ~ '^[0-9a-f]{64}$'),
    amount_ksh BIGINT NOT NULL CHECK (amount_ksh > 0),
    payer_name TEXT NOT NULL CHECK (char_length(trim(payer_name)) BETWEEN 2 AND 100),
    payer_phone_e164 TEXT NOT NULL CHECK (payer_phone_e164 ~ '^\+254[17][0-9]{8}$'),
    checkout_request_id TEXT UNIQUE,
    mpesa_receipt TEXT UNIQUE,
    status TEXT NOT NULL DEFAULT 'initializing'
        CHECK (status IN ('initializing', 'pending', 'unknown', 'paid', 'failed', 'review')),
    error_message TEXT CHECK (error_message IS NULL OR char_length(error_message) <= 1000),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (session_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS split_payment_sessions_status_expiry_idx
    ON public.split_payment_sessions (status, expires_at);
CREATE INDEX IF NOT EXISTS split_order_payments_session_status_idx
    ON public.split_order_payments (session_id, status, created_at);

ALTER TABLE public.split_payment_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.split_order_payments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.split_payment_sessions, public.split_order_payments FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.split_payment_sessions, public.split_order_payments TO service_role;

CREATE OR REPLACE FUNCTION public.create_split_payment_session(
    p_order_id BIGINT,
    p_share_token_hash TEXT
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
    target_order public.orders%ROWTYPE;
    created_session UUID;
BEGIN
    IF p_share_token_hash IS NULL OR p_share_token_hash !~ '^[0-9a-f]{64}$' THEN
        RAISE EXCEPTION 'Split payment link is invalid.';
    END IF;
    SELECT * INTO target_order
    FROM public.orders
    WHERE id = p_order_id
    FOR UPDATE;
    IF NOT FOUND
       OR target_order.payment_method <> 'Daraja'
       OR target_order.status <> 'Pending'
       OR target_order.checkout_request_id NOT LIKE 'SPLIT-%'
       OR target_order.total_price <= 0
       OR target_order.total_price <> trunc(target_order.total_price) THEN
        RAISE EXCEPTION 'The order is not eligible for split M-Pesa payments.';
    END IF;

    INSERT INTO public.split_payment_sessions (order_id, share_token_hash, expires_at)
    VALUES (p_order_id, p_share_token_hash, now() + interval '15 minutes')
    ON CONFLICT (order_id) DO NOTHING
    RETURNING id INTO created_session;

    IF created_session IS NULL THEN
        SELECT id INTO created_session
        FROM public.split_payment_sessions
        WHERE order_id = p_order_id AND share_token_hash = p_share_token_hash;
        IF created_session IS NULL THEN
            RAISE EXCEPTION 'A different split payment session already exists for this order.';
        END IF;
    END IF;
    RETURN created_session;
END;
$$;

CREATE OR REPLACE FUNCTION public.reserve_split_order_payment(
    p_share_token_hash TEXT,
    p_amount_ksh BIGINT,
    p_payer_name TEXT,
    p_payer_phone_e164 TEXT,
    p_idempotency_key UUID,
    p_callback_token_hash TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
    target_session public.split_payment_sessions%ROWTYPE;
    target_order public.orders%ROWTYPE;
    existing_payment public.split_order_payments%ROWTYPE;
    reserved_ksh BIGINT;
    paid_ksh BIGINT;
    new_payment public.split_order_payments%ROWTYPE;
BEGIN
    IF p_share_token_hash IS NULL OR p_share_token_hash !~ '^[0-9a-f]{64}$'
       OR p_callback_token_hash IS NULL OR p_callback_token_hash !~ '^[0-9a-f]{64}$'
       OR p_amount_ksh IS NULL OR p_amount_ksh < 1
       OR p_idempotency_key IS NULL
       OR char_length(trim(COALESCE(p_payer_name, ''))) NOT BETWEEN 2 AND 100
       OR p_payer_phone_e164 !~ '^\+254[17][0-9]{8}$' THEN
        RAISE EXCEPTION 'Check the amount, payer name, phone, and payment key.';
    END IF;

    SELECT * INTO target_session
    FROM public.split_payment_sessions
    WHERE share_token_hash = p_share_token_hash
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'This split payment link is invalid.';
    END IF;

    SELECT * INTO target_order
    FROM public.orders
    WHERE id = target_session.order_id
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'This order is no longer available.';
    END IF;

    SELECT * INTO existing_payment
    FROM public.split_order_payments
    WHERE session_id = target_session.id AND idempotency_key = p_idempotency_key;
    IF FOUND THEN
        IF existing_payment.amount_ksh <> p_amount_ksh
           OR existing_payment.payer_name <> trim(p_payer_name)
           OR existing_payment.payer_phone_e164 <> p_payer_phone_e164 THEN
            RAISE EXCEPTION 'This payment key was already used with different details.';
        END IF;
        RETURN jsonb_build_object(
            'payment_id', existing_payment.id,
            'status', existing_payment.status,
            'amount_ksh', existing_payment.amount_ksh,
            'replayed', true
        );
    END IF;

    IF target_session.status <> 'active'
       OR target_session.expires_at <= now()
       OR target_order.status <> 'Pending'
       OR target_order.payment_method <> 'Daraja' THEN
        RAISE EXCEPTION 'This split payment has expired or is no longer accepting payments.';
    END IF;

    SELECT COALESCE(sum(amount_ksh) FILTER (WHERE status = 'paid'), 0),
           COALESCE(sum(amount_ksh) FILTER (WHERE status IN ('initializing', 'pending', 'unknown')), 0)
    INTO paid_ksh, reserved_ksh
    FROM public.split_order_payments
    WHERE session_id = target_session.id;

    IF p_amount_ksh > round(target_order.total_price)::BIGINT - paid_ksh - reserved_ksh THEN
        RAISE EXCEPTION 'That amount is more than the remaining balance.';
    END IF;

    INSERT INTO public.split_order_payments (
        session_id, idempotency_key, callback_token_hash, amount_ksh,
        payer_name, payer_phone_e164, status
    )
    VALUES (
        target_session.id, p_idempotency_key, p_callback_token_hash, p_amount_ksh,
        trim(p_payer_name), p_payer_phone_e164, 'initializing'
    )
    RETURNING * INTO new_payment;

    RETURN jsonb_build_object(
        'payment_id', new_payment.id,
        'order_id', target_order.id,
        'status', new_payment.status,
        'amount_ksh', new_payment.amount_ksh,
        'replayed', false
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.expire_split_payment_session(p_share_token_hash TEXT)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
    target_session public.split_payment_sessions%ROWTYPE;
    paid_ksh BIGINT;
BEGIN
    SELECT * INTO target_session
    FROM public.split_payment_sessions
    WHERE share_token_hash = p_share_token_hash
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'This split payment link is invalid.';
    END IF;
    IF target_session.status <> 'active' OR target_session.expires_at > now() THEN
        RETURN target_session.status;
    END IF;

    SELECT COALESCE(sum(amount_ksh), 0) INTO paid_ksh
    FROM public.split_order_payments
    WHERE session_id = target_session.id AND status = 'paid';

    UPDATE public.split_payment_sessions
    SET status = CASE WHEN paid_ksh > 0 THEN 'refund_required' ELSE 'expired' END,
        updated_at = now()
    WHERE id = target_session.id;
    RETURN CASE WHEN paid_ksh > 0 THEN 'refund_required' ELSE 'expired' END;
END;
$$;

CREATE OR REPLACE FUNCTION public.settle_split_order_payment(
    p_callback_token_hash TEXT,
    p_checkout_request_id TEXT,
    p_mpesa_receipt TEXT,
    p_verified_phone_e164 TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
    target_payment public.split_order_payments%ROWTYPE;
    target_session public.split_payment_sessions%ROWTYPE;
    target_order public.orders%ROWTYPE;
    paid_ksh BIGINT;
BEGIN
    SELECT * INTO target_payment
    FROM public.split_order_payments
    WHERE callback_token_hash = p_callback_token_hash
    FOR UPDATE;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('result', 'not_found');
    END IF;
    IF target_payment.status = 'paid' THEN
        IF target_payment.checkout_request_id = p_checkout_request_id
           AND target_payment.mpesa_receipt = p_mpesa_receipt THEN
            RETURN jsonb_build_object('result', 'already_paid');
        END IF;
        RETURN jsonb_build_object('result', 'mismatch');
    END IF;
    IF target_payment.status NOT IN ('initializing', 'pending', 'unknown')
       OR char_length(COALESCE(p_checkout_request_id, '')) < 1
       OR char_length(COALESCE(p_mpesa_receipt, '')) < 1
       OR (target_payment.checkout_request_id IS NOT NULL
           AND target_payment.checkout_request_id IS DISTINCT FROM p_checkout_request_id)
       OR p_verified_phone_e164 IS DISTINCT FROM target_payment.payer_phone_e164 THEN
        RETURN jsonb_build_object('result', 'mismatch');
    END IF;

    SELECT * INTO target_session
    FROM public.split_payment_sessions
    WHERE id = target_payment.session_id
    FOR UPDATE;
    SELECT * INTO target_order
    FROM public.orders
    WHERE id = target_session.order_id
    FOR UPDATE;
    IF NOT FOUND OR target_order.payment_method <> 'Daraja' THEN
        RETURN jsonb_build_object('result', 'mismatch');
    END IF;

    UPDATE public.split_order_payments
    SET status = 'paid',
        checkout_request_id = p_checkout_request_id,
        mpesa_receipt = p_mpesa_receipt,
        error_message = NULL,
        updated_at = now()
    WHERE id = target_payment.id;

    SELECT COALESCE(sum(amount_ksh), 0) INTO paid_ksh
    FROM public.split_order_payments
    WHERE session_id = target_session.id AND status = 'paid';
    IF paid_ksh > round(target_order.total_price)::BIGINT THEN
        RAISE EXCEPTION 'Verified split payments exceed the order total; order requires reconciliation.';
    END IF;

    IF paid_ksh = round(target_order.total_price)::BIGINT THEN
        INSERT INTO public.payment_confirmations (
            order_id, provider, reference, amount_kobo, currency, confirmation_source
        )
        VALUES (
            target_order.id, 'Daraja', target_order.checkout_request_id,
            paid_ksh * 100, 'KES', 'webhook'
        )
        ON CONFLICT (reference) DO NOTHING;

        IF NOT EXISTS (
            SELECT 1 FROM public.payment_confirmations
            WHERE order_id = target_order.id
              AND provider = 'Daraja'
              AND reference = target_order.checkout_request_id
              AND amount_kobo = round(target_order.total_price * 100)::BIGINT
              AND currency = 'KES'
        ) THEN
            RAISE EXCEPTION 'The aggregate split payment record does not match the order.';
        END IF;

        UPDATE public.orders
        SET status = 'Paid', payment_verified_at = now()
        WHERE id = target_order.id AND status = 'Pending';
        UPDATE public.split_payment_sessions
        SET status = 'paid', updated_at = now()
        WHERE id = target_session.id;
    END IF;

    RETURN jsonb_build_object('result', 'paid', 'order_paid', paid_ksh = round(target_order.total_price)::BIGINT);
END;
$$;

CREATE OR REPLACE FUNCTION public.fail_split_order_payment(
    p_callback_token_hash TEXT,
    p_checkout_request_id TEXT,
    p_result_description TEXT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
    target_payment public.split_order_payments%ROWTYPE;
BEGIN
    SELECT * INTO target_payment
    FROM public.split_order_payments
    WHERE callback_token_hash = p_callback_token_hash
    FOR UPDATE;
    IF NOT FOUND THEN RETURN false; END IF;
    IF target_payment.status = 'failed' THEN RETURN true; END IF;
    IF target_payment.status NOT IN ('initializing', 'pending', 'unknown')
       OR (target_payment.checkout_request_id IS NOT NULL
           AND target_payment.checkout_request_id IS DISTINCT FROM p_checkout_request_id) THEN
        RETURN false;
    END IF;
    UPDATE public.split_order_payments
    SET status = 'failed',
        checkout_request_id = p_checkout_request_id,
        error_message = left(COALESCE(NULLIF(trim(p_result_description), ''), 'M-Pesa payment was not completed.'), 1000),
        updated_at = now()
    WHERE id = target_payment.id;
    RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.create_split_payment_session(BIGINT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.reserve_split_order_payment(TEXT, BIGINT, TEXT, TEXT, UUID, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.expire_split_payment_session(TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.settle_split_order_payment(TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fail_split_order_payment(TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_split_payment_session(BIGINT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.reserve_split_order_payment(TEXT, BIGINT, TEXT, TEXT, UUID, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.expire_split_payment_session(TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.settle_split_order_payment(TEXT, TEXT, TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.fail_split_order_payment(TEXT, TEXT, TEXT) TO service_role;

COMMIT;
NOTIFY pgrst, 'reload schema';
