-- Run after DRINK_QUIZ_MIGRATION.sql and DRINK_QUIZ_MERCHANDISING_MIGRATION.sql.
BEGIN;

CREATE TABLE IF NOT EXISTS public.drink_quiz_experiments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL CHECK (char_length(trim(name)) BETWEEN 1 AND 120),
    hypothesis TEXT NOT NULL CHECK (char_length(trim(hypothesis)) BETWEEN 1 AND 500),
    answer_key TEXT NOT NULL CHECK (answer_key IN ('occasion', 'drinkType', 'strength', 'taste', 'budget', 'snack')),
    answer_value TEXT NOT NULL,
    product_a_id BIGINT NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
    product_b_id BIGINT NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
    status TEXT NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'paused', 'completed')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT drink_quiz_experiments_distinct_products CHECK (product_a_id <> product_b_id),
    CONSTRAINT drink_quiz_experiments_answer_check CHECK (
        (answer_key = 'occasion' AND answer_value IN (
            'A night in', 'Date night', 'Dinner with friends', 'A party', 'A celebration'
        ))
        OR
        (answer_key = 'drinkType' AND answer_value IN (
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
    )
);

CREATE UNIQUE INDEX IF NOT EXISTS drink_quiz_experiments_one_running_idx
    ON public.drink_quiz_experiments ((status))
    WHERE status = 'running';
CREATE INDEX IF NOT EXISTS drink_quiz_experiments_status_created_idx
    ON public.drink_quiz_experiments (status, created_at DESC);

ALTER TABLE public.drink_quiz_experiments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.drink_quiz_experiments FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.drink_quiz_experiments TO service_role;

COMMIT;
