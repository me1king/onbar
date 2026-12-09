BEGIN;

CREATE TABLE IF NOT EXISTS public.merchant_procurement_requests (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    application_id UUID NOT NULL REFERENCES public.merchant_applications(id) ON DELETE RESTRICT,
    title TEXT NOT NULL CHECK (char_length(title) BETWEEN 3 AND 160),
    requested_items JSONB NOT NULL CHECK (
        CASE
            WHEN jsonb_typeof(requested_items) = 'array'
                THEN jsonb_array_length(requested_items) BETWEEN 1 AND 100
            ELSE false
        END
    ),
    status TEXT NOT NULL DEFAULT 'open'
        CHECK (status IN ('open', 'awarded', 'closed', 'cancelled')),
    awarded_quote_id UUID,
    created_by UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.merchant_supplier_quotes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    request_id UUID NOT NULL REFERENCES public.merchant_procurement_requests(id) ON DELETE RESTRICT,
    supplier_name TEXT NOT NULL CHECK (char_length(supplier_name) BETWEEN 2 AND 160),
    supplier_email TEXT NOT NULL CHECK (char_length(supplier_email) <= 254),
    access_token_hash TEXT NOT NULL UNIQUE CHECK (access_token_hash ~ '^[0-9a-f]{64}$'),
    status TEXT NOT NULL DEFAULT 'invited'
        CHECK (status IN ('invited', 'quoted', 'awarded', 'declined', 'accepted', 'in_transit', 'received')),
    quote_items JSONB NOT NULL DEFAULT '[]'::JSONB CHECK (jsonb_typeof(quote_items) = 'array'),
    quoted_total_ksh NUMERIC(12, 2) CHECK (quoted_total_ksh IS NULL OR quoted_total_ksh >= 0),
    expected_delivery_on DATE,
    supplier_note TEXT CHECK (supplier_note IS NULL OR char_length(supplier_note) <= 1000),
    invoice_reference TEXT CHECK (invoice_reference IS NULL OR char_length(invoice_reference) <= 120),
    invoice_total_ksh NUMERIC(12, 2) CHECK (invoice_total_ksh IS NULL OR invoice_total_ksh >= 0),
    access_expires_at TIMESTAMPTZ NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.merchant_procurement_requests
    DROP CONSTRAINT IF EXISTS merchant_procurement_awarded_quote_fk;
ALTER TABLE public.merchant_procurement_requests
    ADD CONSTRAINT merchant_procurement_awarded_quote_fk
    FOREIGN KEY (awarded_quote_id) REFERENCES public.merchant_supplier_quotes(id) ON DELETE RESTRICT;

CREATE INDEX IF NOT EXISTS merchant_procurement_location_created_idx
    ON public.merchant_procurement_requests (application_id, created_at DESC);
CREATE INDEX IF NOT EXISTS merchant_supplier_quotes_request_status_idx
    ON public.merchant_supplier_quotes (request_id, status, quoted_total_ksh);

CREATE OR REPLACE FUNCTION public.award_merchant_supplier_quote(
    p_application_id UUID,
    p_request_id UUID,
    p_quote_id UUID
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    request_status TEXT;
BEGIN
    SELECT status INTO request_status
    FROM public.merchant_procurement_requests
    WHERE id = p_request_id AND application_id = p_application_id
    FOR UPDATE;
    IF request_status IS DISTINCT FROM 'open' THEN
        RAISE EXCEPTION 'This procurement request is not open.';
    END IF;
    IF NOT EXISTS (
        SELECT 1
        FROM public.merchant_supplier_quotes
        WHERE id = p_quote_id AND request_id = p_request_id AND status = 'quoted'
    ) THEN
        RAISE EXCEPTION 'Choose a supplier quote that has been submitted.';
    END IF;
    UPDATE public.merchant_supplier_quotes
    SET status = CASE WHEN id = p_quote_id THEN 'awarded' ELSE 'declined' END,
        updated_at = now()
    WHERE request_id = p_request_id AND status IN ('invited', 'quoted');
    UPDATE public.merchant_procurement_requests
    SET status = 'awarded', awarded_quote_id = p_quote_id, updated_at = now()
    WHERE id = p_request_id;
    RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.award_merchant_supplier_quote(UUID, UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.award_merchant_supplier_quote(UUID, UUID, UUID) TO service_role;

ALTER TABLE public.merchant_procurement_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.merchant_supplier_quotes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.merchant_procurement_requests, public.merchant_supplier_quotes FROM anon, authenticated;
GRANT ALL ON public.merchant_procurement_requests, public.merchant_supplier_quotes TO service_role;

COMMIT;
NOTIFY pgrst, 'reload schema';
