-- Optional Supabase-specific retry protection.
-- Checkout can run without this migration, but ambiguous retries may create duplicate orders.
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

CREATE OR REPLACE FUNCTION public.checkout_idempotency_is_ready()
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
  SELECT
    EXISTS (
      SELECT 1
      FROM pg_attribute
      WHERE attrelid = 'public.orders'::regclass
        AND attname = 'idempotency_key'
        AND NOT attisdropped
    )
    AND EXISTS (
      SELECT 1
      FROM pg_attribute
      WHERE attrelid = 'public.orders'::regclass
        AND attname = 'idempotency_fingerprint'
        AND NOT attisdropped
    )
    AND EXISTS (
      SELECT 1
      FROM pg_index AS indexes
      JOIN pg_class AS index_relation ON index_relation.oid = indexes.indexrelid
      JOIN pg_namespace AS index_schema ON index_schema.oid = index_relation.relnamespace
      JOIN pg_attribute AS idempotency_column
        ON idempotency_column.attrelid = indexes.indrelid
        AND idempotency_column.attname = 'idempotency_key'
        AND NOT idempotency_column.attisdropped
      WHERE indexes.indrelid = 'public.orders'::regclass
        AND index_schema.nspname = 'public'
        AND index_relation.relname = 'orders_idempotency_key_unique'
        AND indexes.indisunique
        AND indexes.indisvalid
        AND indexes.indnkeyatts = 1
        AND indexes.indkey[0] = idempotency_column.attnum
    );
$function$;
REVOKE ALL ON FUNCTION public.checkout_idempotency_is_ready() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.checkout_idempotency_is_ready() TO service_role;

COMMIT;
NOTIFY pgrst, 'reload schema';
