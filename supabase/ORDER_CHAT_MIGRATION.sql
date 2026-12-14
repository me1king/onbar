CREATE TABLE IF NOT EXISTS public.order_chat_messages (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    order_id BIGINT NOT NULL REFERENCES public.orders(id) ON DELETE RESTRICT,
    application_id UUID NOT NULL REFERENCES public.merchant_applications(id) ON DELETE RESTRICT,
    customer_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
    author_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
    author_role TEXT NOT NULL CHECK (author_role IN ('customer', 'merchant')),
    body TEXT NOT NULL CHECK (char_length(body) BETWEEN 1 AND 1000),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS order_chat_messages_thread_idx
    ON public.order_chat_messages (order_id, application_id, id DESC);

ALTER TABLE public.order_chat_messages ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.order_chat_messages FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.order_chat_messages FROM service_role;
GRANT SELECT, INSERT ON public.order_chat_messages TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.order_chat_messages_id_seq TO service_role;

CREATE OR REPLACE FUNCTION public.validate_order_chat_message()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
DECLARE
    customer_id UUID;
BEGIN
    SELECT customer.user_id INTO customer_id
    FROM public.orders AS customer
    WHERE customer.id = NEW.order_id;

    IF customer_id IS NULL OR customer_id <> NEW.customer_user_id THEN
        RAISE EXCEPTION 'Order chat customer does not own this order.';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.order_items AS item
        JOIN public.merchant_order_item_trace AS trace ON trace.order_item_id = item.id
        JOIN public.merchant_product_batches AS batch ON batch.id = trace.batch_id
        WHERE item.order_id = NEW.order_id
          AND batch.application_id = NEW.application_id
    ) THEN
        RAISE EXCEPTION 'Order chat merchant is not traced to this order.';
    END IF;

    IF NEW.author_role = 'customer' THEN
        IF NEW.author_user_id <> NEW.customer_user_id THEN
            RAISE EXCEPTION 'Order chat customer identity is invalid.';
        END IF;
    ELSIF NEW.author_role = 'merchant' THEN
        IF NOT EXISTS (
            SELECT 1
            FROM public.merchant_applications AS application
            LEFT JOIN auth.users AS account ON account.id = NEW.author_user_id
            WHERE application.id = NEW.application_id
              AND (
                  application.account_user_id = NEW.author_user_id
                  OR (
                      account.id IS NOT NULL
                      AND account.email_confirmed_at IS NOT NULL
                      AND lower(trim(application.email)) = lower(trim(account.email))
                  )
                  OR EXISTS (
                      SELECT 1
                      FROM public.merchant_staff_memberships AS membership
                      WHERE membership.application_id = application.id
                        AND membership.user_id = NEW.author_user_id
                        AND membership.status = 'active'
                  )
              )
        ) THEN
            RAISE EXCEPTION 'Order chat merchant identity is invalid.';
        END IF;
    ELSE
        RAISE EXCEPTION 'Order chat author role is invalid.';
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS order_chat_messages_validate ON public.order_chat_messages;
CREATE TRIGGER order_chat_messages_validate
    BEFORE INSERT ON public.order_chat_messages
    FOR EACH ROW EXECUTE FUNCTION public.validate_order_chat_message();

CREATE OR REPLACE FUNCTION public.reject_order_chat_message_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    RAISE EXCEPTION 'Order chat messages are append-only.';
END;
$$;

DROP TRIGGER IF EXISTS order_chat_messages_immutable ON public.order_chat_messages;
CREATE TRIGGER order_chat_messages_immutable
    BEFORE UPDATE OR DELETE ON public.order_chat_messages
    FOR EACH ROW EXECUTE FUNCTION public.reject_order_chat_message_mutation();

CREATE OR REPLACE FUNCTION public.notify_order_chat_message()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    action_path TEXT;
BEGIN
    IF to_regclass('public.user_notifications') IS NULL THEN
        RETURN NEW;
    END IF;

    action_path := '/orders/chat?orderId=' || NEW.order_id::TEXT
        || '&applicationId=' || NEW.application_id::TEXT;

    IF NEW.author_role = 'customer' THEN
        INSERT INTO public.user_notifications (user_id, title, message, icon, style, action_url)
        SELECT recipient.user_id,
                'New message about an order',
                'A customer sent a message about an order linked to your business.',
                'MessageSquare',
                'primary',
                action_path
        FROM (
            SELECT application.account_user_id AS user_id
            FROM public.merchant_applications AS application
            WHERE application.id = NEW.application_id
            UNION
            SELECT membership.user_id
            FROM public.merchant_staff_memberships AS membership
            WHERE membership.application_id = NEW.application_id
              AND membership.status = 'active'
              AND membership.user_id IS NOT NULL
        ) AS recipient
        WHERE recipient.user_id IS NOT NULL
          AND recipient.user_id <> NEW.author_user_id;
    ELSE
        INSERT INTO public.user_notifications (user_id, title, message, icon, style, action_url)
        VALUES (
            NEW.customer_user_id,
            'New message from a merchant',
            'A merchant sent a message about your order.',
            'MessageSquare',
            'primary',
            action_path
        );
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS order_chat_messages_notify ON public.order_chat_messages;
CREATE TRIGGER order_chat_messages_notify
    AFTER INSERT ON public.order_chat_messages
    FOR EACH ROW EXECUTE FUNCTION public.notify_order_chat_message();
