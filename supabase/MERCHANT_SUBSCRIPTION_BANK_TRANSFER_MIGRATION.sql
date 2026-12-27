-- Record customer-reported bank transfers without granting paid access.
-- An administrator must still verify the reference against the bank statement.

BEGIN;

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

COMMIT;
NOTIFY pgrst, 'reload schema';
