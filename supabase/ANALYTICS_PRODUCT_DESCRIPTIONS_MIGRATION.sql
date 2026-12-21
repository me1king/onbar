-- Ensure product descriptions used by storefront listings and analytics exist.
ALTER TABLE public.products
    ADD COLUMN IF NOT EXISTS description TEXT,
    ADD COLUMN IF NOT EXISTS short_description TEXT;

NOTIFY pgrst, 'reload schema';
