CREATE TABLE IF NOT EXISTS public.customer_order_issue_cases (
    complaint_id UUID PRIMARY KEY REFERENCES public.customer_order_complaints(id) ON DELETE RESTRICT,
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN (
        'open', 'waiting_customer', 'resolved', 'closed'
    )),
    assigned_to TEXT NOT NULL DEFAULT 'merchant' CHECK (assigned_to IN (
        'merchant', 'customer', 'none'
    )),
    assigned_application_id UUID REFERENCES public.merchant_applications(id) ON DELETE RESTRICT,
    resolution_note TEXT,
    updated_by TEXT NOT NULL DEFAULT 'system',
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    resolved_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS customer_order_issue_cases_status_updated_idx
    ON public.customer_order_issue_cases (status, updated_at DESC);
CREATE INDEX IF NOT EXISTS customer_order_issue_cases_application_idx
    ON public.customer_order_issue_cases (assigned_application_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS public.customer_order_issue_events (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    complaint_id UUID NOT NULL REFERENCES public.customer_order_complaints(id) ON DELETE RESTRICT,
    actor TEXT NOT NULL,
    event_type TEXT NOT NULL CHECK (event_type IN (
        'opened', 'merchant_response', 'customer_followup', 'customer_confirmed', 'reopened'
    )),
    from_status TEXT,
    to_status TEXT NOT NULL,
    message TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS customer_order_issue_events_complaint_idx
    ON public.customer_order_issue_events (complaint_id, created_at);

INSERT INTO public.customer_order_issue_cases (complaint_id, status, assigned_to, updated_by, updated_at)
SELECT complaint.id, 'open', 'merchant', 'migration', complaint.created_at
FROM public.customer_order_complaints complaint
ON CONFLICT (complaint_id) DO NOTHING;

INSERT INTO public.customer_order_issue_events (
    complaint_id, actor, event_type, from_status, to_status, message, created_at
)
SELECT issue_case.complaint_id, 'migration', 'opened', NULL, 'open',
       'Existing customer report added to issue tracking.', issue_case.updated_at
FROM public.customer_order_issue_cases issue_case
WHERE NOT EXISTS (
    SELECT 1
    FROM public.customer_order_issue_events event
    WHERE event.complaint_id = issue_case.complaint_id
);

ALTER TABLE public.customer_order_issue_cases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customer_order_issue_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.customer_order_issue_cases, public.customer_order_issue_events FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.customer_order_issue_cases TO service_role;
GRANT SELECT, INSERT ON public.customer_order_issue_events TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.customer_order_issue_events_id_seq TO service_role;

CREATE OR REPLACE FUNCTION public.create_customer_order_issue_case()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    INSERT INTO public.customer_order_issue_cases (complaint_id, status, assigned_to)
    VALUES (NEW.id, 'open', 'merchant');
    INSERT INTO public.customer_order_issue_events (
        complaint_id, actor, event_type, from_status, to_status, message
    )
    VALUES (NEW.id, 'system', 'opened', NULL, 'open', 'Customer reported an order issue.');
    INSERT INTO public.user_notifications (user_id, title, message, icon, style, action_url)
    SELECT DISTINCT
        application.account_user_id,
        'Customer order issue needs review',
        'A customer reported an issue for order #' || NEW.order_id::TEXT || '. Review the report and respond in your merchant workspace.',
        'MessageSquare',
        'primary',
        '/merchant/substitutions?applicationId=' || application.id::TEXT || '#issues'
    FROM public.merchant_order_item_trace trace
    JOIN public.merchant_product_batches batch ON batch.id = trace.batch_id
    JOIN public.merchant_applications application ON application.id = batch.application_id
    JOIN public.order_items item ON item.id = trace.order_item_id
    WHERE item.order_id = NEW.order_id
      AND (NEW.order_item_id IS NULL OR item.id = NEW.order_item_id)
      AND application.account_user_id IS NOT NULL;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS customer_order_issue_case_created ON public.customer_order_complaints;
CREATE TRIGGER customer_order_issue_case_created
    AFTER INSERT ON public.customer_order_complaints
    FOR EACH ROW EXECUTE FUNCTION public.create_customer_order_issue_case();

CREATE OR REPLACE FUNCTION public.reject_customer_order_issue_event_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    RAISE EXCEPTION 'Customer order issue events are append-only.';
END;
$$;

DROP TRIGGER IF EXISTS customer_order_issue_events_immutable ON public.customer_order_issue_events;
CREATE TRIGGER customer_order_issue_events_immutable
    BEFORE UPDATE OR DELETE ON public.customer_order_issue_events
    FOR EACH ROW EXECUTE FUNCTION public.reject_customer_order_issue_event_mutation();

CREATE OR REPLACE FUNCTION public.merchant_respond_to_customer_order_issue(
    p_complaint_id UUID,
    p_application_id UUID,
    p_actor TEXT,
    p_message TEXT
)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    issue_case public.customer_order_issue_cases%ROWTYPE;
    complaint public.customer_order_complaints%ROWTYPE;
BEGIN
    IF p_message IS NULL OR char_length(btrim(p_message)) NOT BETWEEN 10 AND 2000 THEN
        RAISE EXCEPTION 'Merchant response must be between 10 and 2,000 characters.';
    END IF;

    SELECT * INTO issue_case
    FROM public.customer_order_issue_cases
    WHERE complaint_id = p_complaint_id
    FOR UPDATE;
    IF NOT FOUND OR issue_case.status IN ('resolved', 'closed') THEN
        RAISE EXCEPTION 'This customer issue is no longer open.';
    END IF;

    SELECT * INTO complaint
    FROM public.customer_order_complaints
    WHERE id = p_complaint_id;
    IF NOT FOUND OR NOT EXISTS (
        SELECT 1
        FROM public.merchant_order_item_trace trace
        JOIN public.merchant_product_batches batch ON batch.id = trace.batch_id
        JOIN public.order_items item ON item.id = trace.order_item_id
        WHERE batch.application_id = p_application_id
          AND item.order_id = complaint.order_id
          AND (complaint.order_item_id IS NULL OR item.id = complaint.order_item_id)
    ) THEN
        RAISE EXCEPTION 'This customer issue is not linked to the selected merchant.';
    END IF;

    UPDATE public.customer_order_issue_cases
    SET status = 'waiting_customer',
        assigned_to = 'customer',
        assigned_application_id = p_application_id,
        resolution_note = btrim(p_message),
        updated_by = p_actor,
        updated_at = now()
    WHERE complaint_id = p_complaint_id;

    INSERT INTO public.customer_order_issue_events (
        complaint_id, actor, event_type, from_status, to_status, message
    )
    VALUES (
        p_complaint_id, p_actor, 'merchant_response', issue_case.status,
        'waiting_customer', btrim(p_message)
    );

    INSERT INTO public.user_notifications (user_id, title, message, icon, style, action_url)
    VALUES (
        complaint.customer_user_id,
        'Merchant replied to your order issue',
        'A merchant responded to your report. Review the reply and choose whether the issue is resolved.',
        'MessageSquare',
        'primary',
        '/profile/order-issues'
    );
    RETURN 'waiting_customer';
END;
$$;

CREATE OR REPLACE FUNCTION public.customer_respond_to_order_issue(
    p_complaint_id UUID,
    p_customer_user_id UUID,
    p_action TEXT,
    p_message TEXT DEFAULT NULL
)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    issue_case public.customer_order_issue_cases%ROWTYPE;
    complaint public.customer_order_complaints%ROWTYPE;
    next_status TEXT;
    next_assignee TEXT;
    event_type TEXT;
    notification_user_id UUID;
BEGIN
    IF p_action NOT IN ('confirm_resolved', 'need_more_help') THEN
        RAISE EXCEPTION 'Choose a supported issue response.';
    END IF;
    IF p_action = 'need_more_help'
       AND (p_message IS NULL OR char_length(btrim(p_message)) NOT BETWEEN 10 AND 2000) THEN
        RAISE EXCEPTION 'Describe what still needs attention in 10 to 2,000 characters.';
    END IF;

    SELECT * INTO complaint
    FROM public.customer_order_complaints
    WHERE id = p_complaint_id AND customer_user_id = p_customer_user_id
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Customer issue not found.';
    END IF;
    SELECT * INTO issue_case
    FROM public.customer_order_issue_cases
    WHERE complaint_id = p_complaint_id
    FOR UPDATE;
    IF NOT FOUND OR issue_case.status <> 'waiting_customer' THEN
        RAISE EXCEPTION 'This issue is not awaiting a customer response.';
    END IF;

    IF p_action = 'confirm_resolved' THEN
        next_status := 'resolved';
        next_assignee := 'none';
        event_type := 'customer_confirmed';
    ELSE
        next_status := 'open';
        next_assignee := 'merchant';
        event_type := 'customer_followup';
    END IF;

    UPDATE public.customer_order_issue_cases
    SET status = next_status,
        assigned_to = next_assignee,
        resolution_note = CASE WHEN p_action = 'need_more_help' THEN btrim(p_message) ELSE resolution_note END,
        updated_by = 'customer:' || p_customer_user_id::TEXT,
        updated_at = now(),
        resolved_at = CASE WHEN p_action = 'confirm_resolved' THEN now() ELSE NULL END
    WHERE complaint_id = p_complaint_id;

    INSERT INTO public.customer_order_issue_events (
        complaint_id, actor, event_type, from_status, to_status, message
    )
    VALUES (
        p_complaint_id, 'customer:' || p_customer_user_id::TEXT, event_type,
        issue_case.status, next_status, nullif(btrim(coalesce(p_message, '')), '')
    );

    IF issue_case.assigned_application_id IS NOT NULL THEN
        SELECT account_user_id INTO notification_user_id
        FROM public.merchant_applications
        WHERE id = issue_case.assigned_application_id;
        IF notification_user_id IS NOT NULL THEN
            INSERT INTO public.user_notifications (user_id, title, message, icon, style, action_url)
            VALUES (
                notification_user_id,
                'Customer updated an order issue',
                CASE p_action
                    WHEN 'confirm_resolved' THEN 'The customer confirmed the issue is resolved.'
                    ELSE 'The customer needs more help with the reported issue.'
                END,
                CASE p_action WHEN 'confirm_resolved' THEN 'CheckCircle' ELSE 'AlertTriangle' END,
                CASE p_action WHEN 'confirm_resolved' THEN 'success' ELSE 'error' END,
                '/merchant/substitutions?applicationId=' || issue_case.assigned_application_id::TEXT || '#issues'
            );
        END IF;
    END IF;

    RETURN next_status;
END;
$$;

REVOKE ALL ON FUNCTION public.merchant_respond_to_customer_order_issue(UUID, UUID, TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.customer_respond_to_order_issue(UUID, UUID, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.merchant_respond_to_customer_order_issue(UUID, UUID, TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.customer_respond_to_order_issue(UUID, UUID, TEXT, TEXT) TO service_role;
