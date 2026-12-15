-- Auditable inter-branch stock transfers and explicitly approved shared controls.
-- Apply after MERCHANT_BUSINESS_BRANCHES_MIGRATION.sql,
-- MERCHANT_STOCK_COUNTS_MIGRATION.sql, and
-- MERCHANT_CATALOG_PRICE_REVIEW_MIGRATION.sql,
-- MERCHANT_SMART_STOCK_ALERTS_MIGRATION.sql, and
-- MERCHANT_SUPPLIER_INVOICE_COSTS_MIGRATION.sql.

BEGIN;

DO $$
BEGIN
    IF to_regclass('public.merchant_businesses') IS NULL
       OR to_regclass('public.merchant_applications') IS NULL
       OR to_regclass('public.merchant_product_batches') IS NULL
       OR to_regclass('public.merchant_inventory_movements') IS NULL
       OR to_regclass('public.merchant_batch_holds') IS NULL
       OR to_regclass('public.merchant_product_stock_summary') IS NULL
       OR to_regclass('public.merchant_pilot_enrollments') IS NULL
       OR to_regclass('public.merchant_pilot_invoices') IS NULL
       OR to_regclass('public.merchant_stock_alert_settings') IS NULL
       OR to_regclass('public.merchant_product_costs') IS NULL THEN
        RAISE EXCEPTION 'Multi-location controls require merchant branches, inventory, and subscription migrations.'
            USING HINT = 'Apply merchant operations, branches, stock counts, smart stock alerts, supplier invoice costs, catalog price review, and billing/subscription migrations first.';
    END IF;
END;
$$;

ALTER TABLE public.merchant_inventory_movements
    DROP CONSTRAINT IF EXISTS merchant_inventory_movements_movement_type_check;
ALTER TABLE public.merchant_inventory_movements
    ADD CONSTRAINT merchant_inventory_movements_movement_type_check CHECK (
        movement_type IN (
            'received', 'allocated', 'returned', 'adjusted', 'wasted', 'recalled',
            'transfer_out', 'transfer_in'
        )
    );

CREATE TABLE IF NOT EXISTS public.merchant_business_stock_transfers (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    business_id UUID NOT NULL REFERENCES public.merchant_businesses(id) ON DELETE RESTRICT,
    source_application_id UUID NOT NULL REFERENCES public.merchant_applications(id) ON DELETE RESTRICT,
    destination_application_id UUID NOT NULL REFERENCES public.merchant_applications(id) ON DELETE RESTRICT,
    product_id BIGINT NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
    quantity INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 1000000),
    created_by UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (source_application_id <> destination_application_id)
);

CREATE INDEX IF NOT EXISTS merchant_business_stock_transfers_business_idx
    ON public.merchant_business_stock_transfers (business_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.merchant_business_stock_transfer_lines (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    transfer_id UUID NOT NULL REFERENCES public.merchant_business_stock_transfers(id) ON DELETE RESTRICT,
    source_batch_id UUID NOT NULL REFERENCES public.merchant_product_batches(id) ON DELETE RESTRICT,
    destination_batch_id UUID NOT NULL REFERENCES public.merchant_product_batches(id) ON DELETE RESTRICT,
    quantity INTEGER NOT NULL CHECK (quantity > 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (transfer_id, source_batch_id),
    UNIQUE (destination_batch_id)
);

CREATE TABLE IF NOT EXISTS public.merchant_business_control_requests (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    business_id UUID NOT NULL REFERENCES public.merchant_businesses(id) ON DELETE RESTRICT,
    product_id BIGINT NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
    control_type TEXT NOT NULL CHECK (control_type IN ('shared_price', 'stock_target')),
    proposed_value NUMERIC(12, 2) NOT NULL CHECK (proposed_value > 0 AND proposed_value <= 10000000),
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
    requested_by UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
    reviewed_by UUID REFERENCES auth.users(id) ON DELETE RESTRICT,
    reviewed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (
        (control_type = 'shared_price' AND proposed_value = round(proposed_value, 2))
        OR (control_type = 'stock_target'
            AND proposed_value = trunc(proposed_value)
            AND proposed_value <= 1000000)
    ),
    CHECK (
        (status = 'pending' AND reviewed_by IS NULL AND reviewed_at IS NULL)
        OR (status IN ('approved', 'rejected') AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL)
    )
);

CREATE INDEX IF NOT EXISTS merchant_business_control_requests_business_idx
    ON public.merchant_business_control_requests (business_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS public.merchant_business_product_controls (
    business_id UUID NOT NULL REFERENCES public.merchant_businesses(id) ON DELETE RESTRICT,
    product_id BIGINT NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
    shared_price NUMERIC(12, 2) CHECK (shared_price IS NULL OR shared_price BETWEEN 0.01 AND 10000000),
    stock_target INTEGER CHECK (stock_target IS NULL OR stock_target BETWEEN 1 AND 1000000),
    updated_by UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (business_id, product_id),
    CHECK (shared_price IS NOT NULL OR stock_target IS NOT NULL)
);

ALTER TABLE public.merchant_business_stock_transfers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.merchant_business_stock_transfer_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.merchant_business_control_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.merchant_business_product_controls ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.merchant_business_stock_transfers,
    public.merchant_business_stock_transfer_lines,
    public.merchant_business_control_requests,
    public.merchant_business_product_controls
    FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.merchant_business_stock_transfers,
    public.merchant_business_stock_transfer_lines,
    public.merchant_business_control_requests,
    public.merchant_business_product_controls
    TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.merchant_business_stock_transfer_lines_id_seq TO service_role;

CREATE OR REPLACE FUNCTION public.transfer_merchant_business_stock(
    p_owner_user_id UUID,
    p_business_id UUID,
    p_source_application_id UUID,
    p_destination_application_id UUID,
    p_product_id BIGINT,
    p_quantity INTEGER
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
    business_row public.merchant_businesses%ROWTYPE;
    source_row public.merchant_applications%ROWTYPE;
    destination_row public.merchant_applications%ROWTYPE;
    source_batch RECORD;
    transfer_id UUID;
    remaining_quantity INTEGER;
    moved_quantity INTEGER;
    destination_batch_id UUID;
    source_total INTEGER := 0;
BEGIN
    IF p_owner_user_id IS NULL OR p_business_id IS NULL
       OR p_source_application_id IS NULL OR p_destination_application_id IS NULL
       OR p_product_id IS NULL OR p_product_id < 1
       OR p_quantity IS NULL OR p_quantity NOT BETWEEN 1 AND 1000000
       OR p_source_application_id = p_destination_application_id THEN
        RAISE EXCEPTION 'Choose two different approved locations, a product, and a valid quantity.'
            USING ERRCODE = '22023';
    END IF;

    SELECT * INTO business_row
    FROM public.merchant_businesses
    WHERE id = p_business_id AND owner_user_id = p_owner_user_id
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'This business account is not owned by the signed-in user.'
            USING ERRCODE = '42501';
    END IF;

    PERFORM 1 FROM public.merchant_applications
    WHERE id IN (p_source_application_id, p_destination_application_id)
    ORDER BY id FOR UPDATE;
    SELECT * INTO source_row
    FROM public.merchant_applications
    WHERE id = p_source_application_id AND business_id = p_business_id AND status = 'approved';
    IF NOT FOUND THEN
        RAISE EXCEPTION 'The source must be an approved location in this business account.';
    END IF;
    SELECT * INTO destination_row
    FROM public.merchant_applications
    WHERE id = p_destination_application_id AND business_id = p_business_id AND status = 'approved';
    IF NOT FOUND THEN
        RAISE EXCEPTION 'The destination must be an approved location in this business account.';
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM public.products WHERE id = p_product_id
    ) OR NOT EXISTS (
        SELECT 1 FROM jsonb_array_elements(coalesce(source_row.offered_goods_pricing, '[]'::JSONB)) offer(value)
        WHERE offer.value->>'product_id' = p_product_id::TEXT
    ) THEN
        RAISE EXCEPTION 'The product is not approved at the source location.';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM jsonb_array_elements(coalesce(destination_row.offered_goods_pricing, '[]'::JSONB)) offer(value)
        WHERE offer.value->>'product_id' = p_product_id::TEXT
    ) THEN
        RAISE EXCEPTION 'The product must be approved at the destination before it can receive stock.';
    END IF;

    PERFORM 1 FROM public.merchant_product_batches
    WHERE application_id = p_source_application_id AND product_id = p_product_id
    ORDER BY id FOR UPDATE;

    SELECT coalesce(sum(greatest(coalesce(stock.available, 0), 0)), 0)::INTEGER
    INTO source_total
    FROM public.merchant_product_batches batch
    LEFT JOIN LATERAL (
        SELECT sum(movement.quantity_delta)::INTEGER AS available
        FROM public.merchant_inventory_movements movement
        WHERE movement.batch_id = batch.id
    ) stock ON true
    WHERE batch.application_id = p_source_application_id
      AND batch.product_id = p_product_id
      AND (batch.expiry_at IS NULL OR batch.expiry_at >= CURRENT_DATE)
      AND NOT EXISTS (
          SELECT 1 FROM public.merchant_batch_holds hold
          WHERE hold.batch_id = batch.id AND hold.released_at IS NULL
      );
    IF source_total < p_quantity THEN
        RAISE EXCEPTION 'The source location does not have enough available stock for this transfer.';
    END IF;

    INSERT INTO public.merchant_business_stock_transfers (
        business_id, source_application_id, destination_application_id,
        product_id, quantity, created_by
    ) VALUES (
        p_business_id, p_source_application_id, p_destination_application_id,
        p_product_id, p_quantity, p_owner_user_id
    ) RETURNING id INTO transfer_id;

    remaining_quantity := p_quantity;
    FOR source_batch IN
        SELECT batch.id, batch.lot_code, batch.supplier_name, batch.expiry_at,
               batch.excise_stamp_confirmed, batch.unit_cost_ksh, batch.unit_cost_unit,
               greatest(coalesce(sum(movement.quantity_delta), 0), 0)::INTEGER AS available
        FROM public.merchant_product_batches batch
        LEFT JOIN public.merchant_inventory_movements movement ON movement.batch_id = batch.id
        WHERE batch.application_id = p_source_application_id
          AND batch.product_id = p_product_id
          AND (batch.expiry_at IS NULL OR batch.expiry_at >= CURRENT_DATE)
          AND NOT EXISTS (
              SELECT 1 FROM public.merchant_batch_holds hold
              WHERE hold.batch_id = batch.id AND hold.released_at IS NULL
          )
        GROUP BY batch.id
        HAVING sum(coalesce(movement.quantity_delta, 0)) > 0
        ORDER BY batch.received_at, batch.id
    LOOP
        EXIT WHEN remaining_quantity = 0;
        moved_quantity := least(remaining_quantity, source_batch.available);
        INSERT INTO public.merchant_product_batches (
            application_id, product_id, lot_code, supplier_name, expiry_at,
            quantity_received, storage_notes, created_by, excise_stamp_confirmed,
            unit_cost_ksh, unit_cost_unit
        ) VALUES (
            p_destination_application_id, p_product_id,
            'TRANSFER-' || transfer_id::TEXT || '-' || source_batch.id::TEXT,
            source_batch.supplier_name, source_batch.expiry_at, moved_quantity,
            'Transferred from branch; source lot: ' || source_batch.lot_code,
            business_row.owner_email, source_batch.excise_stamp_confirmed,
            source_batch.unit_cost_ksh, source_batch.unit_cost_unit
        ) RETURNING id INTO destination_batch_id;

        INSERT INTO public.merchant_inventory_movements (
            batch_id, movement_type, quantity_delta, actor, note
        ) VALUES (
            source_batch.id, 'transfer_out', -moved_quantity, business_row.owner_email,
            'Business stock transfer ' || transfer_id::TEXT || ' to location ' || p_destination_application_id::TEXT
        ), (
            destination_batch_id, 'transfer_in', moved_quantity, business_row.owner_email,
            'Business stock transfer ' || transfer_id::TEXT || ' from location ' || p_source_application_id::TEXT
        );
        INSERT INTO public.merchant_business_stock_transfer_lines (
            transfer_id, source_batch_id, destination_batch_id, quantity
        ) VALUES (transfer_id, source_batch.id, destination_batch_id, moved_quantity);
        remaining_quantity := remaining_quantity - moved_quantity;
    END LOOP;

    IF remaining_quantity <> 0 THEN
        RAISE EXCEPTION 'Available stock changed while saving. Refresh and retry the transfer.';
    END IF;

    RETURN jsonb_build_object(
        'transfer_id', transfer_id,
        'source_application_id', p_source_application_id,
        'destination_application_id', p_destination_application_id,
        'product_id', p_product_id,
        'quantity', p_quantity,
        'status', 'completed'
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.request_merchant_business_control(
    p_owner_user_id UUID,
    p_business_id UUID,
    p_product_id BIGINT,
    p_control_type TEXT,
    p_proposed_value NUMERIC
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
    business_row public.merchant_businesses%ROWTYPE;
    request_id UUID;
BEGIN
    IF p_owner_user_id IS NULL OR p_business_id IS NULL OR p_product_id IS NULL
       OR p_product_id < 1 OR p_control_type NOT IN ('shared_price', 'stock_target')
       OR p_proposed_value IS NULL OR p_proposed_value <= 0
       OR p_proposed_value > 10000000
       OR (p_control_type = 'shared_price' AND p_proposed_value <> round(p_proposed_value, 2))
       OR (p_control_type = 'stock_target' AND (
           p_proposed_value <> trunc(p_proposed_value) OR p_proposed_value > 1000000
       )) THEN
        RAISE EXCEPTION 'Enter a valid shared price or whole-number stock target.'
            USING ERRCODE = '22023';
    END IF;

    SELECT * INTO business_row
    FROM public.merchant_businesses
    WHERE id = p_business_id AND owner_user_id = p_owner_user_id
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'This business account is not owned by the signed-in user.'
            USING ERRCODE = '42501';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM public.products WHERE id = p_product_id
    ) OR NOT EXISTS (
        SELECT 1 FROM public.merchant_applications application
        CROSS JOIN LATERAL jsonb_array_elements(coalesce(application.offered_goods_pricing, '[]'::JSONB)) offer(value)
        WHERE application.business_id = p_business_id AND application.status = 'approved'
          AND offer.value->>'product_id' = p_product_id::TEXT
    ) THEN
        RAISE EXCEPTION 'The product must be approved at an active business location.'
            USING ERRCODE = '22023';
    END IF;
    IF EXISTS (
        SELECT 1 FROM public.merchant_business_control_requests
        WHERE business_id = p_business_id AND product_id = p_product_id
          AND control_type = p_control_type AND status = 'pending'
    ) THEN
        RAISE EXCEPTION 'A control request for this product is already waiting for approval.';
    END IF;

    INSERT INTO public.merchant_business_control_requests (
        business_id, product_id, control_type, proposed_value, requested_by
    ) VALUES (
        p_business_id, p_product_id, p_control_type, p_proposed_value, p_owner_user_id
    ) RETURNING id INTO request_id;
    RETURN request_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.review_merchant_business_control(
    p_owner_user_id UUID,
    p_business_id UUID,
    p_request_id UUID,
    p_decision TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
    business_row public.merchant_businesses%ROWTYPE;
    request_row public.merchant_business_control_requests%ROWTYPE;
BEGIN
    IF p_owner_user_id IS NULL OR p_business_id IS NULL OR p_request_id IS NULL
       OR p_decision NOT IN ('approve', 'reject') THEN
        RAISE EXCEPTION 'Choose a pending control request and an explicit approval decision.'
            USING ERRCODE = '22023';
    END IF;
    SELECT * INTO business_row
    FROM public.merchant_businesses
    WHERE id = p_business_id AND owner_user_id = p_owner_user_id
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'This business account is not owned by the signed-in user.'
            USING ERRCODE = '42501';
    END IF;

    SELECT * INTO request_row
    FROM public.merchant_business_control_requests
    WHERE id = p_request_id AND business_id = p_business_id AND status = 'pending'
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'This control request is no longer pending.';
    END IF;

    UPDATE public.merchant_business_control_requests
    SET status = CASE p_decision WHEN 'approve' THEN 'approved' ELSE 'rejected' END,
        reviewed_by = p_owner_user_id,
        reviewed_at = now()
    WHERE id = request_row.id;

    IF p_decision = 'approve' THEN
        INSERT INTO public.merchant_business_product_controls (
            business_id, product_id, shared_price, stock_target, updated_by, updated_at
        ) VALUES (
            p_business_id,
            request_row.product_id,
            CASE WHEN request_row.control_type = 'shared_price' THEN request_row.proposed_value END,
            CASE WHEN request_row.control_type = 'stock_target' THEN request_row.proposed_value::INTEGER END,
            p_owner_user_id,
            now()
        )
        ON CONFLICT (business_id, product_id) DO UPDATE SET
            shared_price = CASE WHEN request_row.control_type = 'shared_price'
                THEN EXCLUDED.shared_price ELSE merchant_business_product_controls.shared_price END,
            stock_target = CASE WHEN request_row.control_type = 'stock_target'
                THEN EXCLUDED.stock_target ELSE merchant_business_product_controls.stock_target END,
            updated_by = EXCLUDED.updated_by,
            updated_at = EXCLUDED.updated_at;

        IF request_row.control_type = 'shared_price' THEN
            UPDATE public.merchant_applications application
            SET offered_goods_pricing = (
                SELECT coalesce(jsonb_agg(
                    CASE
                        WHEN offer.value->>'product_id' = request_row.product_id::TEXT
                        THEN jsonb_set(offer.value, '{price}', to_jsonb(request_row.proposed_value), true)
                        ELSE offer.value
                    END ORDER BY offer.ordinality
                ), '[]'::JSONB)
                FROM jsonb_array_elements(coalesce(application.offered_goods_pricing, '[]'::JSONB))
                    WITH ORDINALITY AS offer(value, ordinality)
            )
            WHERE application.business_id = p_business_id
              AND application.status = 'approved'
              AND EXISTS (
                  SELECT 1
                  FROM jsonb_array_elements(coalesce(application.offered_goods_pricing, '[]'::JSONB)) AS offer(value)
                  WHERE offer.value->>'product_id' = request_row.product_id::TEXT
              );
        ELSE
            INSERT INTO public.merchant_stock_alert_settings (
                application_id, product_id, threshold, low_stock_alerted,
                delivery_claimed, updated_by, updated_at
            )
            SELECT application.id, request_row.product_id, request_row.proposed_value::INTEGER,
                   false, false, business_row.owner_email, now()
            FROM public.merchant_applications application
            WHERE application.business_id = p_business_id
              AND application.status = 'approved'
              AND EXISTS (
                  SELECT 1
                  FROM jsonb_array_elements(coalesce(application.offered_goods_pricing, '[]'::JSONB)) AS offer(value)
                  WHERE offer.value->>'product_id' = request_row.product_id::TEXT
              )
            ON CONFLICT (application_id, product_id) DO UPDATE SET
                threshold = EXCLUDED.threshold,
                low_stock_alerted = false,
                delivery_claimed = false,
                updated_by = EXCLUDED.updated_by,
                updated_at = EXCLUDED.updated_at;
        END IF;
    END IF;

    RETURN jsonb_build_object(
        'request_id', request_row.id,
        'decision', p_decision,
        'product_id', request_row.product_id,
        'control_type', request_row.control_type,
        'proposed_value', request_row.proposed_value
    );
END;
$$;

REVOKE ALL ON FUNCTION public.transfer_merchant_business_stock(UUID, UUID, UUID, UUID, BIGINT, INTEGER)
    FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.request_merchant_business_control(UUID, UUID, BIGINT, TEXT, NUMERIC)
    FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.review_merchant_business_control(UUID, UUID, UUID, TEXT)
    FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.transfer_merchant_business_stock(UUID, UUID, UUID, UUID, BIGINT, INTEGER)
    TO service_role;
GRANT EXECUTE ON FUNCTION public.request_merchant_business_control(UUID, UUID, BIGINT, TEXT, NUMERIC)
    TO service_role;
GRANT EXECUTE ON FUNCTION public.review_merchant_business_control(UUID, UUID, UUID, TEXT)
    TO service_role;

COMMIT;
NOTIFY pgrst, 'reload schema';
