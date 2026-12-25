-- Run after DRINK_QUIZ_EXPERIMENTS_MIGRATION.sql.
BEGIN;

ALTER TABLE public.drink_quiz_experiments
    DROP CONSTRAINT IF EXISTS drink_quiz_experiments_answer_key_check;

ALTER TABLE public.drink_quiz_experiments
    ADD CONSTRAINT drink_quiz_experiments_answer_key_check
    CHECK (answer_key IN ('occasion', 'drinkType', 'strength', 'taste', 'budget', 'snack'));

ALTER TABLE public.drink_quiz_experiments
    DROP CONSTRAINT IF EXISTS drink_quiz_experiments_answer_check;

ALTER TABLE public.drink_quiz_experiments
    ADD CONSTRAINT drink_quiz_experiments_answer_check CHECK (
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
    );

COMMIT;
