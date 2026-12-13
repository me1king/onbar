CREATE TABLE IF NOT EXISTS public.merchant_substitution_rules (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    application_id UUID NOT NULL REFERENCES public.merchant_applications(id) ON DELETE RESTRICT,
    original_product_id BIGINT NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
    replacement_product_id BIGINT NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
    created_by TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (original_product_id <> replacement_product_id),
    UNIQUE (application_id, original_product_id)
);

CREATE INDEX IF NOT EXISTS merchant_substitution_rules_application_idx
    ON public.merchant_substitution_rules (application_id);
ALTER TABLE public.merchant_substitution_rules ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.merchant_substitution_rules FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.merchant_substitution_rules TO service_role;

CREATE TABLE IF NOT EXISTS public.merchant_substitution_proposals (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    application_id UUID NOT NULL REFERENCES public.merchant_applications(id) ON DELETE RESTRICT,
    order_id BIGINT NOT NULL REFERENCES public.orders(id) ON DELETE RESTRICT,
    order_item_id BIGINT NOT NULL REFERENCES public.order_items(id) ON DELETE RESTRICT,
    customer_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
    original_product_id BIGINT NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
    replacement_product_id BIGINT NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
    original_product_name TEXT NOT NULL,
    replacement_product_name TEXT NOT NULL,
    quantity INTEGER NOT NULL CHECK (quantity > 0),
    unit_price NUMERIC NOT NULL CHECK (unit_price >= 0),
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN (
        'pending', 'accepted', 'rejected', 'applied', 'expired'
    )),
    created_by TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at TIMESTAMPTZ NOT NULL,
    responded_at TIMESTAMPTZ,
    applied_at TIMESTAMPTZ,
    CHECK (original_product_id <> replacement_product_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS merchant_substitution_one_pending_item_idx
    ON public.merchant_substitution_proposals (order_item_id)
    WHERE status IN ('pending', 'accepted');
CREATE INDEX IF NOT EXISTS merchant_substitution_application_created_idx
    ON public.merchant_substitution_proposals (application_id, created_at DESC);
CREATE INDEX IF NOT EXISTS merchant_substitution_customer_created_idx
    ON public.merchant_substitution_proposals (customer_user_id, created_at DESC);

ALTER TABLE public.merchant_substitution_proposals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.merchant_substitution_proposals FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.merchant_substitution_proposals TO service_role;

CREATE OR REPLACE FUNCTION public.respond_to_merchant_substitution(
    p_proposal_id UUID,
    p_customer_user_id UUID,
    p_decision TEXT
)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    proposal public.merchant_substitution_proposals%ROWTYPE;
    order_status TEXT;
    merchant_user_id UUID;
BEGIN
    IF p_decision NOT IN ('accepted', 'rejected') THEN
        RAISE EXCEPTION 'Choose accept or reject.';
    END IF;

    SELECT * INTO proposal
    FROM public.merchant_substitution_proposals
    WHERE id = p_proposal_id AND customer_user_id = p_customer_user_id
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Substitution request not found.';
    END IF;
    IF proposal.status <> 'pending' THEN
        RAISE EXCEPTION 'This substitution request has already been answered or expired.';
    END IF;
    IF proposal.expires_at <= now() THEN
        UPDATE public.merchant_substitution_proposals
        SET status = 'expired'
        WHERE id = proposal.id;
        RETURN 'expired';
    END IF;

    SELECT status INTO order_status
    FROM public.orders
    WHERE id = proposal.order_id
    FOR UPDATE;
    IF order_status IS NULL OR lower(order_status) IN ('delivered', 'completed', 'cancelled', 'canceled') THEN
        UPDATE public.merchant_substitution_proposals
        SET status = 'expired'
        WHERE id = proposal.id;
        RETURN 'order_ineligible';
    END IF;

    UPDATE public.merchant_substitution_proposals
    SET status = p_decision, responded_at = now()
    WHERE id = proposal.id;

    SELECT account_user_id INTO merchant_user_id
    FROM public.merchant_applications
    WHERE id = proposal.application_id;

    IF merchant_user_id IS NOT NULL THEN
        INSERT INTO public.user_notifications (user_id, title, message, icon, style, action_url)
        VALUES (
            merchant_user_id,
            'Customer substitution decision',
            CASE p_decision
                WHEN 'accepted' THEN 'The customer approved the replacement. Apply it before fulfilling the order.'
                ELSE 'The customer declined the replacement. Contact them to resolve the unavailable item.'
            END,
            CASE p_decision WHEN 'accepted' THEN 'CheckCircle' ELSE 'AlertTriangle' END,
            CASE p_decision WHEN 'accepted' THEN 'success' ELSE 'error' END,
            '/merchant/substitutions?applicationId=' || proposal.application_id::TEXT
        );
    END IF;

    RETURN p_decision;
END;
$$;

CREATE OR REPLACE FUNCTION public.apply_merchant_substitution(
    p_proposal_id UUID,
    p_application_id UUID,
    p_actor TEXT
)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    proposal public.merchant_substitution_proposals%ROWTYPE;
    order_item public.order_items%ROWTYPE;
    order_status TEXT;
    trace_row RECORD;
    replacement_batch RECORD;
    total_active_quantity INTEGER;
    remaining_quantity INTEGER;
    allocation_quantity INTEGER;
    product_cost NUMERIC;
BEGIN
    SELECT * INTO proposal
    FROM public.merchant_substitution_proposals
    WHERE id = p_proposal_id AND application_id = p_application_id
    FOR UPDATE;
    IF NOT FOUND OR proposal.status <> 'accepted' THEN
        RAISE EXCEPTION 'Only a customer-approved substitution can be applied.';
    END IF;

    SELECT * INTO order_item
    FROM public.order_items
    WHERE id = proposal.order_item_id AND order_id = proposal.order_id
    FOR UPDATE;
    IF NOT FOUND
       OR order_item.product_id IS DISTINCT FROM proposal.original_product_id
       OR order_item.quantity IS DISTINCT FROM proposal.quantity
       OR abs(order_item.unit_price - proposal.unit_price) > 0.005 THEN
        RAISE EXCEPTION 'The order item changed after the customer reviewed this proposal.';
    END IF;

    SELECT status INTO order_status
    FROM public.orders
    WHERE id = proposal.order_id
    FOR UPDATE;
    IF order_status IS NULL OR lower(order_status) IN ('delivered', 'completed', 'cancelled', 'canceled') THEN
        RAISE EXCEPTION 'This order can no longer be changed.';
    END IF;
    IF NOT EXISTS (
        SELECT 1
        FROM public.merchant_applications
        WHERE id = p_application_id AND status = 'approved'
    ) THEN
        RAISE EXCEPTION 'The merchant must be approved to apply a substitution.';
    END IF;

    SELECT coalesce(sum(greatest(trace.quantity - coalesce(returned.quantity, 0), 0)), 0)::INTEGER
    INTO total_active_quantity
    FROM public.merchant_order_item_trace trace
    JOIN public.merchant_product_batches batch ON batch.id = trace.batch_id
    LEFT JOIN LATERAL (
        SELECT coalesce(sum(movement.quantity_delta), 0)::INTEGER AS quantity
        FROM public.merchant_inventory_movements movement
        WHERE movement.batch_id = trace.batch_id
          AND movement.order_item_id = trace.order_item_id
          AND movement.movement_type = 'returned'
          AND movement.note = 'Returned for offline merchant redistribution'
    ) returned ON true
    WHERE trace.order_item_id = proposal.order_item_id
      AND batch.application_id = p_application_id;

    IF total_active_quantity <> proposal.quantity OR EXISTS (
        SELECT 1
        FROM public.merchant_order_item_trace trace
        JOIN public.merchant_product_batches batch ON batch.id = trace.batch_id
        WHERE trace.order_item_id = proposal.order_item_id
          AND batch.application_id <> p_application_id
    ) THEN
        RAISE EXCEPTION 'This item is not fully allocated to this merchant and cannot be substituted as one line.';
    END IF;

    FOR trace_row IN
        SELECT trace.batch_id,
               greatest(trace.quantity - coalesce(returned.quantity, 0), 0)::INTEGER AS quantity
        FROM public.merchant_order_item_trace trace
        LEFT JOIN LATERAL (
            SELECT coalesce(sum(movement.quantity_delta), 0)::INTEGER AS quantity
            FROM public.merchant_inventory_movements movement
            WHERE movement.batch_id = trace.batch_id
              AND movement.order_item_id = trace.order_item_id
              AND movement.movement_type = 'returned'
              AND movement.note = 'Returned for offline merchant redistribution'
        ) returned ON true
        WHERE trace.order_item_id = proposal.order_item_id
          AND trace.quantity > coalesce(returned.quantity, 0)
        FOR UPDATE OF trace
    LOOP
        INSERT INTO public.merchant_inventory_movements (
            batch_id, movement_type, quantity_delta, order_id, order_item_id, actor, note
        )
        VALUES (
            trace_row.batch_id, 'returned', trace_row.quantity, proposal.order_id,
            proposal.order_item_id, 'substitution:' || p_actor,
            'Returned for offline merchant redistribution'
        );
    END LOOP;

    SELECT coalesce(cost_price, 0) INTO product_cost
    FROM public.products
    WHERE id = proposal.replacement_product_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Replacement product no longer exists.';
    END IF;

    UPDATE public.order_items
    SET product_id = proposal.replacement_product_id,
        unit_cost = product_cost
    WHERE id = proposal.order_item_id;

    remaining_quantity := proposal.quantity;
    FOR replacement_batch IN
        SELECT batch.id, stock.available_quantity
        FROM public.merchant_product_batches batch
        JOIN public.merchant_applications application
          ON application.id = batch.application_id
        CROSS JOIN LATERAL (
            SELECT greatest(coalesce(sum(movement.quantity_delta), 0), 0)::INTEGER AS available_quantity
            FROM public.merchant_inventory_movements movement
            WHERE movement.batch_id = batch.id
        ) stock
        WHERE batch.application_id = p_application_id
          AND batch.product_id = proposal.replacement_product_id
          AND application.status = 'approved'
          AND application.accepting_orders
          AND public.merchant_is_open(application.operating_hours, now())
          AND (batch.expiry_at IS NULL OR batch.expiry_at >= CURRENT_DATE)
          AND NOT EXISTS (
              SELECT 1 FROM public.merchant_batch_holds hold
              WHERE hold.batch_id = batch.id AND hold.released_at IS NULL
          )
          AND stock.available_quantity > 0
        ORDER BY batch.expiry_at NULLS LAST, batch.received_at, batch.id
        FOR UPDATE OF batch
    LOOP
        EXIT WHEN remaining_quantity = 0;
        allocation_quantity := least(remaining_quantity, replacement_batch.available_quantity);
        INSERT INTO public.merchant_order_item_trace (
            order_item_id, batch_id, quantity, created_by
        )
        VALUES (
            proposal.order_item_id, replacement_batch.id, allocation_quantity,
            'substitution:' || p_actor
        );
        remaining_quantity := remaining_quantity - allocation_quantity;
    END LOOP;

    IF remaining_quantity > 0 THEN
        RAISE EXCEPTION 'The approved replacement no longer has enough available stock.';
    END IF;

    UPDATE public.merchant_substitution_proposals
    SET status = 'applied', applied_at = now()
    WHERE id = proposal.id;

    INSERT INTO public.user_notifications (user_id, title, message, icon, style, action_url)
    VALUES (
        proposal.customer_user_id,
        'Replacement confirmed',
        'The merchant applied the replacement you approved. The order item price was not changed.',
        'CheckCircle',
        'success',
        '/orders/substitution?proposalId=' || proposal.id::TEXT
    );

    RETURN 'applied';
END;
$$;

REVOKE ALL ON FUNCTION public.respond_to_merchant_substitution(UUID, UUID, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.apply_merchant_substitution(UUID, UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.respond_to_merchant_substitution(UUID, UUID, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.apply_merchant_substitution(UUID, UUID, TEXT) TO service_role;
