-- Use admin-managed merchant plan list prices for new self-service enrollments.
-- Existing enrollment prices and invoices are intentionally unchanged.
-- Apply after MERCHANT_SELF_SERVICE_SUBSCRIPTIONS_MIGRATION.sql.

BEGIN;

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

COMMIT;
NOTIFY pgrst, 'reload schema';
