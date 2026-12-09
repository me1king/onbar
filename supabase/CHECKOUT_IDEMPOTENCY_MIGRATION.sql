BEGIN;

DO $$
BEGIN
  IF to_regclass('public.orders') IS NULL THEN
    RAISE EXCEPTION 'Checkout idempotency requires the orders table.';
  END IF;
END;
$$;

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS idempotency_key UUID,
  ADD COLUMN IF NOT EXISTS idempotency_fingerprint TEXT;

ALTER TABLE public.orders
  DROP CONSTRAINT IF EXISTS orders_idempotency_pair_check;
ALTER TABLE public.orders
  ADD CONSTRAINT orders_idempotency_pair_check
  CHECK (
    (idempotency_key IS NULL AND idempotency_fingerprint IS NULL)
    OR (
      idempotency_key IS NOT NULL
      AND idempotency_fingerprint ~ '^[0-9a-f]{64}$'
    )
  );

CREATE UNIQUE INDEX IF NOT EXISTS orders_idempotency_key_unique
  ON public.orders (idempotency_key)
  WHERE idempotency_key IS NOT NULL;

COMMIT;
NOTIFY pgrst, 'reload schema';
