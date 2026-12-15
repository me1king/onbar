BEGIN;

ALTER TABLE public.merchant_product_batches
    ADD COLUMN IF NOT EXISTS unit_cost_ksh NUMERIC(12, 2)
    CHECK (unit_cost_ksh IS NULL OR unit_cost_ksh > 0);
ALTER TABLE public.merchant_product_batches
    ADD COLUMN IF NOT EXISTS unit_cost_unit TEXT
    CHECK (unit_cost_unit IS NULL OR char_length(unit_cost_unit) BETWEEN 1 AND 30);

CREATE TABLE IF NOT EXISTS public.merchant_supplier_invoices (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    application_id UUID NOT NULL REFERENCES public.merchant_applications(id) ON DELETE RESTRICT,
    quote_id UUID NOT NULL UNIQUE REFERENCES public.merchant_supplier_quotes(id) ON DELETE RESTRICT,
    storage_path TEXT NOT NULL UNIQUE
        CHECK (storage_path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}[.](pdf|jpg|png|webp)$'),
    original_filename TEXT NOT NULL CHECK (char_length(original_filename) BETWEEN 1 AND 180),
    content_type TEXT NOT NULL CHECK (content_type IN ('application/pdf', 'image/jpeg', 'image/png', 'image/webp')),
    file_size_bytes INTEGER NOT NULL CHECK (file_size_bytes BETWEEN 1 AND 10485760),
    sha256 TEXT NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
    invoice_reference TEXT NOT NULL CHECK (char_length(invoice_reference) BETWEEN 1 AND 120),
    invoice_total_ksh NUMERIC(12, 2) NOT NULL CHECK (invoice_total_ksh >= 0),
    status TEXT NOT NULL DEFAULT 'uploaded' CHECK (status IN ('uploaded', 'confirmed')),
    created_by UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    confirmed_by UUID REFERENCES auth.users(id) ON DELETE RESTRICT,
    confirmed_at TIMESTAMPTZ,
    CHECK ((status = 'uploaded' AND confirmed_by IS NULL AND confirmed_at IS NULL)
        OR (status = 'confirmed' AND confirmed_by IS NOT NULL AND confirmed_at IS NOT NULL))
);

CREATE TABLE IF NOT EXISTS public.merchant_supplier_invoice_lines (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    invoice_id UUID NOT NULL REFERENCES public.merchant_supplier_invoices(id) ON DELETE RESTRICT,
    application_id UUID NOT NULL REFERENCES public.merchant_applications(id) ON DELETE RESTRICT,
    product_id BIGINT NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
    batch_id UUID REFERENCES public.merchant_product_batches(id) ON DELETE RESTRICT,
    description TEXT NOT NULL CHECK (char_length(description) BETWEEN 1 AND 120),
    quantity NUMERIC(12, 3) NOT NULL CHECK (quantity > 0),
    unit TEXT NOT NULL CHECK (char_length(unit) BETWEEN 1 AND 30),
    unit_cost_ksh NUMERIC(12, 2) NOT NULL CHECK (unit_cost_ksh > 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (invoice_id, product_id)
);

CREATE TABLE IF NOT EXISTS public.merchant_product_costs (
    application_id UUID NOT NULL REFERENCES public.merchant_applications(id) ON DELETE RESTRICT,
    product_id BIGINT NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
    unit_cost_ksh NUMERIC(12, 2) NOT NULL CHECK (unit_cost_ksh > 0),
    cost_unit TEXT NOT NULL CHECK (char_length(cost_unit) BETWEEN 1 AND 30),
    source_invoice_id UUID NOT NULL REFERENCES public.merchant_supplier_invoices(id) ON DELETE RESTRICT,
    source_invoice_line_id UUID NOT NULL REFERENCES public.merchant_supplier_invoice_lines(id) ON DELETE RESTRICT,
    updated_by UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (application_id, product_id)
);

CREATE TABLE IF NOT EXISTS public.merchant_product_cost_audit (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    application_id UUID NOT NULL REFERENCES public.merchant_applications(id) ON DELETE RESTRICT,
    product_id BIGINT NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
    batch_id UUID REFERENCES public.merchant_product_batches(id) ON DELETE RESTRICT,
    invoice_id UUID NOT NULL REFERENCES public.merchant_supplier_invoices(id) ON DELETE RESTRICT,
    invoice_line_id UUID NOT NULL REFERENCES public.merchant_supplier_invoice_lines(id) ON DELETE RESTRICT,
    previous_item_cost_ksh NUMERIC(12, 2),
    new_item_cost_ksh NUMERIC(12, 2) NOT NULL CHECK (new_item_cost_ksh > 0),
    previous_item_cost_unit TEXT,
    new_item_cost_unit TEXT NOT NULL CHECK (char_length(new_item_cost_unit) BETWEEN 1 AND 30),
    previous_batch_cost_ksh NUMERIC(12, 2),
    new_batch_cost_ksh NUMERIC(12, 2),
    previous_batch_cost_unit TEXT,
    new_batch_cost_unit TEXT,
    changed_by UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
    changed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS merchant_supplier_invoices_location_idx
    ON public.merchant_supplier_invoices (application_id, created_at DESC);
CREATE INDEX IF NOT EXISTS merchant_supplier_invoice_lines_product_idx
    ON public.merchant_supplier_invoice_lines (application_id, product_id);
CREATE INDEX IF NOT EXISTS merchant_product_cost_audit_item_idx
    ON public.merchant_product_cost_audit (application_id, product_id, changed_at DESC);
CREATE INDEX IF NOT EXISTS merchant_product_batches_location_cost_idx
    ON public.merchant_product_batches (application_id, product_id, received_at DESC);

ALTER TABLE public.merchant_supplier_invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.merchant_supplier_invoice_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.merchant_product_costs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.merchant_product_cost_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.merchant_supplier_invoices, public.merchant_supplier_invoice_lines,
    public.merchant_product_costs, public.merchant_product_cost_audit
    FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.merchant_supplier_invoices, public.merchant_supplier_invoice_lines,
    public.merchant_product_costs, public.merchant_product_cost_audit TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.merchant_product_cost_audit_id_seq TO service_role;

DROP TRIGGER IF EXISTS merchant_supplier_invoice_lines_immutable ON public.merchant_supplier_invoice_lines;
CREATE TRIGGER merchant_supplier_invoice_lines_immutable
    BEFORE UPDATE OR DELETE ON public.merchant_supplier_invoice_lines
    FOR EACH ROW EXECUTE FUNCTION public.reject_merchant_ledger_mutation();
DROP TRIGGER IF EXISTS merchant_product_cost_audit_immutable ON public.merchant_product_cost_audit;
CREATE TRIGGER merchant_product_cost_audit_immutable
    BEFORE UPDATE OR DELETE ON public.merchant_product_cost_audit
    FOR EACH ROW EXECUTE FUNCTION public.reject_merchant_ledger_mutation();

CREATE OR REPLACE FUNCTION public.confirm_merchant_supplier_invoice_costs(
    p_application_id UUID,
    p_invoice_id UUID,
    p_actor UUID,
    p_lines JSONB
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    invoice_row public.merchant_supplier_invoices%ROWTYPE;
    application_row public.merchant_applications%ROWTYPE;
    line JSONB;
    line_count INTEGER;
    v_product_id BIGINT;
    v_batch_id UUID;
    v_description TEXT;
    v_unit TEXT;
    v_quantity NUMERIC(12, 3);
    v_unit_cost NUMERIC(12, 2);
    v_previous_item_cost NUMERIC(12, 2);
    v_previous_batch_cost NUMERIC(12, 2);
    v_previous_item_unit TEXT;
    v_previous_batch_unit TEXT;
    v_invoice_line_id UUID;
BEGIN
    IF p_actor IS NULL OR p_lines IS NULL OR jsonb_typeof(p_lines) <> 'array' THEN
        RAISE EXCEPTION 'Verified product costs and a merchant identity are required.';
    END IF;
    line_count := jsonb_array_length(p_lines);
    IF line_count < 1 OR line_count > 100 THEN
        RAISE EXCEPTION 'Add between 1 and 100 verified invoice lines.';
    END IF;

    SELECT * INTO invoice_row
    FROM public.merchant_supplier_invoices
    WHERE id = p_invoice_id AND application_id = p_application_id
    FOR UPDATE;
    IF NOT FOUND OR invoice_row.status <> 'uploaded' THEN
        RAISE EXCEPTION 'This invoice is unavailable or has already been confirmed.';
    END IF;
    IF NOT EXISTS (
        SELECT 1
        FROM public.merchant_supplier_quotes quote
        JOIN public.merchant_procurement_requests request ON request.id = quote.request_id
        WHERE quote.id = invoice_row.quote_id
          AND request.application_id = p_application_id
          AND quote.status = 'received'
    ) THEN
        RAISE EXCEPTION 'Confirm delivery before syncing invoice costs.';
    END IF;
    SELECT * INTO application_row
    FROM public.merchant_applications
    WHERE id = p_application_id AND status = 'approved'
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'The approved merchant location is required.';
    END IF;

    FOR line IN SELECT value FROM jsonb_array_elements(p_lines)
    LOOP
        IF jsonb_typeof(line) <> 'object'
          OR coalesce(line->>'productId', '') !~ '^[1-9][0-9]{0,17}$'
          OR btrim(coalesce(line->>'description', '')) = ''
          OR char_length(line->>'description') > 120
          OR btrim(coalesce(line->>'unit', '')) = ''
          OR char_length(line->>'unit') > 30
          OR coalesce(line->>'quantity', '') !~ '^[0-9]+(\.[0-9]{1,3})?$'
          OR coalesce(line->>'unitCostKsh', '') !~ '^[0-9]+(\.[0-9]{1,2})?$' THEN
            RAISE EXCEPTION 'Invoice lines must contain explicit product quantities and unit costs.';
        END IF;
        v_product_id := (line->>'productId')::BIGINT;
        v_quantity := (line->>'quantity')::NUMERIC;
        v_unit_cost := (line->>'unitCostKsh')::NUMERIC;
        v_description := trim(line->>'description');
        v_unit := trim(line->>'unit');
        IF v_quantity <= 0 OR v_quantity > 1000000 OR v_unit_cost <= 0 OR v_unit_cost > 100000000 THEN
            RAISE EXCEPTION 'Invoice line quantity or unit cost is outside the supported range.';
        END IF;
        IF EXISTS (
            SELECT 1 FROM public.merchant_supplier_invoice_lines existing_line
            WHERE existing_line.invoice_id = p_invoice_id
              AND existing_line.product_id = v_product_id
        ) THEN
            RAISE EXCEPTION 'Use one verified invoice line per catalog product.';
        END IF;
        IF NOT EXISTS (
            SELECT 1
            FROM jsonb_array_elements(coalesce(application_row.offered_goods_pricing, '[]'::JSONB)) offer(value)
            WHERE offer.value->>'product_id' = v_product_id::TEXT
        ) THEN
            RAISE EXCEPTION 'The selected product is not in this merchant location catalog.';
        END IF;

        v_batch_id := NULL;
        IF nullif(line->>'batchId', '') IS NOT NULL THEN
            IF (line->>'batchId') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' THEN
                RAISE EXCEPTION 'Choose a valid stock lot for this invoice line.';
            END IF;
            v_batch_id := (line->>'batchId')::UUID;
            SELECT batch.unit_cost_ksh, batch.unit_cost_unit
            INTO v_previous_batch_cost, v_previous_batch_unit
            FROM public.merchant_product_batches batch
            WHERE batch.id = v_batch_id
              AND batch.application_id = p_application_id
              AND batch.product_id = v_product_id
            FOR UPDATE;
            IF NOT FOUND THEN
                RAISE EXCEPTION 'The selected stock lot does not match this location and product.';
            END IF;
        ELSE
            v_previous_batch_cost := NULL;
            v_previous_batch_unit := NULL;
        END IF;

        SELECT costs.unit_cost_ksh, costs.cost_unit
        INTO v_previous_item_cost, v_previous_item_unit
        FROM public.merchant_product_costs costs
        WHERE application_id = p_application_id AND product_id = v_product_id
        FOR UPDATE;
        INSERT INTO public.merchant_supplier_invoice_lines (
            invoice_id, application_id, product_id, batch_id, description,
            quantity, unit, unit_cost_ksh
        ) VALUES (
            p_invoice_id, p_application_id, v_product_id, v_batch_id, v_description,
            v_quantity, v_unit, v_unit_cost
        ) RETURNING id INTO v_invoice_line_id;

        INSERT INTO public.merchant_product_costs (
            application_id, product_id, unit_cost_ksh, cost_unit,
            source_invoice_id, source_invoice_line_id, updated_by, updated_at
        ) VALUES (
            p_application_id, v_product_id, v_unit_cost, v_unit,
            p_invoice_id, v_invoice_line_id, p_actor, now()
        )
        ON CONFLICT (application_id, product_id) DO UPDATE SET
            unit_cost_ksh = EXCLUDED.unit_cost_ksh,
            cost_unit = EXCLUDED.cost_unit,
            source_invoice_id = EXCLUDED.source_invoice_id,
            source_invoice_line_id = EXCLUDED.source_invoice_line_id,
            updated_by = EXCLUDED.updated_by,
            updated_at = now();
        IF v_batch_id IS NOT NULL THEN
            UPDATE public.merchant_product_batches
            SET unit_cost_ksh = v_unit_cost, unit_cost_unit = v_unit
            WHERE id = v_batch_id
              AND application_id = p_application_id
              AND product_id = v_product_id;
        END IF;
        INSERT INTO public.merchant_product_cost_audit (
            application_id, product_id, batch_id, invoice_id, invoice_line_id,
            previous_item_cost_ksh, new_item_cost_ksh, previous_item_cost_unit,
            new_item_cost_unit, previous_batch_cost_ksh, new_batch_cost_ksh,
            previous_batch_cost_unit, new_batch_cost_unit, changed_by
        ) VALUES (
            p_application_id, v_product_id, v_batch_id, p_invoice_id, v_invoice_line_id,
            v_previous_item_cost, v_unit_cost, v_previous_item_unit, v_unit,
            v_previous_batch_cost, CASE WHEN v_batch_id IS NULL THEN NULL ELSE v_unit_cost END,
            v_previous_batch_unit, CASE WHEN v_batch_id IS NULL THEN NULL ELSE v_unit END, p_actor
        );
    END LOOP;

    UPDATE public.merchant_supplier_invoices
    SET status = 'confirmed', confirmed_by = p_actor, confirmed_at = now()
    WHERE id = p_invoice_id AND application_id = p_application_id AND status = 'uploaded';
    RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.confirm_merchant_supplier_invoice_costs(UUID, UUID, UUID, JSONB)
    FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_merchant_supplier_invoice_costs(UUID, UUID, UUID, JSONB)
    TO service_role;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
    'merchant-supplier-invoices',
    'merchant-supplier-invoices',
    false,
    10485760,
    ARRAY['application/pdf', 'image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO UPDATE SET
    public = false,
    file_size_limit = 10485760,
    allowed_mime_types = ARRAY['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];

COMMIT;
NOTIFY pgrst, 'reload schema';
