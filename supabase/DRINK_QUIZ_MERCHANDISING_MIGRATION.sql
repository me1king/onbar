-- Run after FINAL_ESTABLISHMENT_SQL.sql and DRINK_QUIZ_MIGRATION.sql.
BEGIN;

CREATE TABLE IF NOT EXISTS public.drink_quiz_product_rules (
    product_id BIGINT NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
    answer_key TEXT NOT NULL,
    answer_value TEXT NOT NULL,
    priority INTEGER NOT NULL DEFAULT 100 CHECK (priority BETWEEN 1 AND 1000),
    ad_label TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (product_id, answer_key, answer_value),
    CONSTRAINT drink_quiz_product_rules_answer_check CHECK (
        (answer_key = 'occasion' AND answer_value IN (
            'A night in', 'Date night', 'Dinner with friends', 'A party', 'A celebration'
        ))
        OR (answer_key = 'drinkType' AND answer_value IN (
            'Beer or cider', 'Wine or bubbles', 'Spirits', 'Cocktails or mixers', 'Alcohol-free', 'Surprise me'
        ))
        OR (answer_key = 'strength' AND answer_value IN (
            'No alcohol', 'Light (up to 5% ABV)', 'Medium (5–15% ABV)', 'Strong (over 15% ABV)', 'No preference'
        ))
        OR (answer_key = 'taste' AND answer_value IN (
            'Crisp and fresh', 'Sweet and fruity', 'Smooth and mellow', 'Smoky and bold', 'No preference'
        ))
        OR (answer_key = 'budget' AND answer_value IN (
            'Under KSh 3,000', 'KSh 3,000–6,000', 'Over KSh 6,000'
        ))
        OR (answer_key = 'snack' AND answer_value IN (
            'Salty bites', 'Cheese and savoury', 'Something sweet', 'Nyama choma style', 'No snack, thanks'
        ))
    ),
    CONSTRAINT drink_quiz_product_rules_ad_label_check CHECK (
        ad_label IS NULL OR char_length(ad_label) <= 120
    )
);

CREATE INDEX IF NOT EXISTS drink_quiz_product_rules_match_idx
    ON public.drink_quiz_product_rules (answer_key, answer_value, priority);

ALTER TABLE public.drink_quiz_product_rules ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.drink_quiz_product_rules FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.drink_quiz_product_rules TO service_role;

CREATE OR REPLACE FUNCTION public.replace_drink_quiz_product_rules(p_rules JSONB)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF p_rules IS NULL OR jsonb_typeof(p_rules) <> 'array' OR jsonb_array_length(p_rules) > 5000 THEN
        RAISE EXCEPTION 'Drink quiz rules must be an array of at most 5,000 entries.';
    END IF;

    DELETE FROM public.drink_quiz_product_rules;

    INSERT INTO public.drink_quiz_product_rules (
        product_id, answer_key, answer_value, priority, ad_label, updated_at
    )
    SELECT
        rule.product_id,
        rule.answer_key,
        rule.answer_value,
        rule.priority,
        nullif(trim(rule.ad_label), ''),
        now()
    FROM jsonb_to_recordset(p_rules) AS rule(
        product_id BIGINT,
        answer_key TEXT,
        answer_value TEXT,
        priority INTEGER,
        ad_label TEXT
    );
END;
$$;

REVOKE ALL ON FUNCTION public.replace_drink_quiz_product_rules(JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.replace_drink_quiz_product_rules(JSONB) TO service_role;

CREATE TABLE IF NOT EXISTS public.drink_quiz_ad_spend (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    source TEXT NOT NULL CHECK (char_length(trim(source)) BETWEEN 1 AND 100),
    campaign TEXT NOT NULL CHECK (char_length(trim(campaign)) BETWEEN 1 AND 120),
    spend_ksh NUMERIC(12, 2) NOT NULL CHECK (spend_ksh >= 0),
    period_start DATE NOT NULL,
    period_end DATE NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT drink_quiz_ad_spend_period_check CHECK (period_end >= period_start),
    CONSTRAINT drink_quiz_ad_spend_campaign_period_unique
        UNIQUE (source, campaign, period_start, period_end)
);

CREATE INDEX IF NOT EXISTS drink_quiz_ad_spend_period_idx
    ON public.drink_quiz_ad_spend (period_start, period_end, source, campaign);

ALTER TABLE public.drink_quiz_ad_spend ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.drink_quiz_ad_spend FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.drink_quiz_ad_spend TO service_role;

CREATE INDEX IF NOT EXISTS drink_quiz_analytics_events_idx
    ON public.analytics_events (event_name, created_at DESC, session_id);
CREATE INDEX IF NOT EXISTS drink_quiz_orders_session_status_idx
    ON public.orders (session_id, status, created_at DESC)
    WHERE session_id IS NOT NULL;

COMMIT;
