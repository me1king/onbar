-- Extend shared order payments to support verified PayHero contributions.
-- Apply after PAYHERO_DRINK_ORDERS_MIGRATION.sql, DARAJA_CHECKOUT_MIGRATION.sql,
-- and SPLIT_ORDER_PAYMENTS_MIGRATION.sql.

BEGIN;

DO $$
BEGIN
    IF to_regclass('public.split_payment_sessions') IS NULL
       OR to_regclass('public.split_order_payments') IS NULL
       OR to_regclass('public.payhero_order_payment_attempts') IS NULL THEN
        RAISE EXCEPTION 'PayHero split payments require both PayHero and split-payment migrations.'
            USING HINT = 'Run PAYHERO_DRINK_ORDERS_MIGRATION.sql and SPLIT_ORDER_PAYMENTS_MIGRATION.sql first.';
    END IF;
END;
$$;

ALTER TABLE public.split_order_payments
    ADD COLUMN IF NOT EXISTS payhero_external_reference TEXT,
    ADD COLUMN IF NOT EXISTS payhero_reference TEXT,
    ADD COLUMN IF NOT EXISTS provider_reference TEXT;

ALTER TABLE public.split_order_payments
    DROP CONSTRAINT IF EXISTS split_order_payments_payhero_external_reference_check;
ALTER TABLE public.split_order_payments
    ADD CONSTRAINT split_order_payments_payhero_external_reference_check
    CHECK (
        payhero_external_reference IS NULL
        OR payhero_external_reference ~ '^OB-[0-9a-f-]{36}$'
    );

CREATE UNIQUE INDEX IF NOT EXISTS split_order_payments_payhero_external_reference_idx
    ON public.split_order_payments (payhero_external_reference)
    WHERE payhero_external_reference IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS split_order_payments_payhero_reference_idx
    ON public.split_order_payments (payhero_reference)
    WHERE payhero_reference IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS split_order_payments_provider_reference_idx
    ON public.split_order_payments (provider_reference)
    WHERE provider_reference IS NOT NULL;

ALTER TABLE public.payment_confirmations
    DROP CONSTRAINT IF EXISTS payment_confirmations_provider_check;
ALTER TABLE public.payment_confirmations
    ADD CONSTRAINT payment_confirmations_provider_check
    CHECK (provider IN ('Paystack', 'PayHero', 'Daraja'));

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
       OR target_order.payment_method IS NULL
       OR target_order.payment_method NOT IN ('Daraja', 'PayHero')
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
       OR target_order.payment_method IS NULL
       OR target_order.payment_method NOT IN ('Daraja', 'PayHero') THEN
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
           AND COALESCE(target_payment.provider_reference, target_payment.mpesa_receipt) = p_mpesa_receipt THEN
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
    IF NOT FOUND THEN
        RETURN jsonb_build_object('result', 'mismatch');
    END IF;
    SELECT * INTO target_order
    FROM public.orders
    WHERE id = target_session.order_id
    FOR UPDATE;
    IF NOT FOUND
       OR target_order.payment_method IS NULL
       OR target_order.payment_method NOT IN ('Daraja', 'PayHero') THEN
        RETURN jsonb_build_object('result', 'mismatch');
    END IF;

    UPDATE public.split_order_payments
    SET status = 'paid',
        checkout_request_id = p_checkout_request_id,
        mpesa_receipt = CASE
            WHEN target_order.payment_method = 'Daraja' THEN p_mpesa_receipt
            ELSE NULL
        END,
        provider_reference = p_mpesa_receipt,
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
            target_order.id, target_order.payment_method, target_order.checkout_request_id,
            paid_ksh * 100, 'KES', 'webhook'
        )
        ON CONFLICT (reference) DO NOTHING;

        IF NOT EXISTS (
            SELECT 1 FROM public.payment_confirmations
            WHERE order_id = target_order.id
              AND provider = target_order.payment_method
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

REVOKE ALL ON FUNCTION public.create_split_payment_session(BIGINT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.reserve_split_order_payment(TEXT, BIGINT, TEXT, TEXT, UUID, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.settle_split_order_payment(TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_split_payment_session(BIGINT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.reserve_split_order_payment(TEXT, BIGINT, TEXT, TEXT, UUID, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.settle_split_order_payment(TEXT, TEXT, TEXT, TEXT) TO service_role;

COMMIT;
NOTIFY pgrst, 'reload schema';
