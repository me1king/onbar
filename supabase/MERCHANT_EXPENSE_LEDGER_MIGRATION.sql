BEGIN;

CREATE TABLE IF NOT EXISTS public.merchant_expense_entries (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    application_id UUID NOT NULL REFERENCES public.merchant_applications(id) ON DELETE CASCADE,
    created_by UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
    incurred_on DATE NOT NULL DEFAULT CURRENT_DATE,
    category TEXT NOT NULL CHECK (category IN (
        'stock', 'rent', 'payroll', 'utilities', 'delivery', 'maintenance', 'marketing', 'other'
    )),
    description TEXT NOT NULL CHECK (char_length(description) BETWEEN 1 AND 240),
    amount_ksh NUMERIC(12, 2) NOT NULL CHECK (amount_ksh > 0 AND amount_ksh <= 100000000),
    receipt_reference TEXT CHECK (receipt_reference IS NULL OR char_length(receipt_reference) <= 120),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.merchant_expense_entries
    DROP CONSTRAINT IF EXISTS merchant_expense_entries_category_check;
ALTER TABLE public.merchant_expense_entries
    ADD CONSTRAINT merchant_expense_entries_category_check CHECK (category IN (
        'stock', 'rent', 'payroll', 'utilities', 'delivery', 'maintenance',
        'marketing', 'gateway_fee', 'tax', 'refund', 'other'
    ));

CREATE INDEX IF NOT EXISTS merchant_expense_entries_location_date_idx
    ON public.merchant_expense_entries (application_id, incurred_on DESC);

ALTER TABLE public.merchant_expense_entries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.merchant_expense_entries FROM anon, authenticated;
GRANT ALL ON public.merchant_expense_entries TO service_role;

COMMIT;
NOTIFY pgrst, 'reload schema';
