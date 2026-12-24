-- Run after CRM_CONSENT_MESSAGING_MIGRATION.sql and CHECKOUT_EMAIL_MARKETING_OPTIN_MIGRATION.sql.
BEGIN;

DO $$
BEGIN
    IF to_regclass('public.newsletter_subscribers') IS NULL THEN
        RAISE EXCEPTION 'newsletter_subscribers does not exist.'
            USING HINT = 'Run FINAL_ESTABLISHMENT_SQL.sql and CRM_CONSENT_MESSAGING_MIGRATION.sql first.';
    END IF;
END;
$$;

ALTER TABLE public.newsletter_subscribers
    DROP CONSTRAINT IF EXISTS newsletter_subscribers_signup_source_check;

ALTER TABLE public.newsletter_subscribers
    ADD CONSTRAINT newsletter_subscribers_signup_source_check
        CHECK (signup_source IN ('newsletter', 'footer', 'checkout', 'drink_quiz'));

CREATE TABLE IF NOT EXISTS public.drink_quiz_profiles (
    email TEXT PRIMARY KEY,
    first_name TEXT NOT NULL,
    answers JSONB NOT NULL DEFAULT '{}'::JSONB,
    recommendations JSONB NOT NULL DEFAULT '[]'::JSONB,
    marketing_consent_at TIMESTAMPTZ NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.drink_quiz_profiles ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.drink_quiz_profiles FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.save_drink_quiz_profile(
    p_email TEXT,
    p_first_name TEXT,
    p_answers JSONB,
    p_recommendations JSONB
) RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    normalized_email TEXT := lower(trim(p_email));
BEGIN
    IF normalized_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' THEN
        RAISE EXCEPTION 'A valid email address is required.';
    END IF;
    IF trim(p_first_name) = '' OR length(p_first_name) > 80 THEN
        RAISE EXCEPTION 'A valid first name is required.';
    END IF;
    IF jsonb_typeof(p_answers) <> 'object' OR jsonb_typeof(p_recommendations) <> 'array' THEN
        RAISE EXCEPTION 'Quiz answers and recommendations have an invalid format.';
    END IF;

    INSERT INTO public.newsletter_subscribers (
        email, is_active, consented_at, unsubscribed_at, signup_source
    ) VALUES (
        normalized_email, true, now(), NULL, 'drink_quiz'
    )
    ON CONFLICT (email) DO UPDATE SET
        is_active = true,
        consented_at = now(),
        unsubscribed_at = NULL,
        signup_source = 'drink_quiz';

    INSERT INTO public.drink_quiz_profiles (
        email, first_name, answers, recommendations, marketing_consent_at, updated_at
    ) VALUES (
        normalized_email, trim(p_first_name), p_answers, p_recommendations, now(), now()
    )
    ON CONFLICT (email) DO UPDATE SET
        first_name = EXCLUDED.first_name,
        answers = EXCLUDED.answers,
        recommendations = EXCLUDED.recommendations,
        marketing_consent_at = EXCLUDED.marketing_consent_at,
        updated_at = now();
END;
$$;

REVOKE ALL ON FUNCTION public.save_drink_quiz_profile(TEXT, TEXT, JSONB, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_drink_quiz_profile(TEXT, TEXT, JSONB, JSONB) TO service_role;

COMMIT;
