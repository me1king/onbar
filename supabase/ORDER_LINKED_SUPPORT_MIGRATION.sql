BEGIN;

DO $$
BEGIN
    IF to_regclass('public.support_tickets') IS NULL THEN
        RAISE EXCEPTION 'Apply the support-ticket schema before ORDER_LINKED_SUPPORT_MIGRATION.sql.';
    END IF;
    IF to_regclass('public.orders') IS NULL THEN
        RAISE EXCEPTION 'Apply the orders schema before ORDER_LINKED_SUPPORT_MIGRATION.sql.';
    END IF;
END
$$;

ALTER TABLE public.support_tickets
    ADD COLUMN IF NOT EXISTS order_id BIGINT;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'support_tickets_order_id_fkey'
          AND conrelid = 'public.support_tickets'::regclass
    ) THEN
        ALTER TABLE public.support_tickets
            ADD CONSTRAINT support_tickets_order_id_fkey
            FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE SET NULL;
    END IF;
END
$$;

CREATE INDEX IF NOT EXISTS support_tickets_order_id_idx
    ON public.support_tickets(order_id)
    WHERE order_id IS NOT NULL;

COMMIT;
