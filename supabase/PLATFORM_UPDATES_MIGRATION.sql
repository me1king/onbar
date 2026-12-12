-- Audience-specific product updates and in-app offers.
-- Apply after CUSTOMER_MESSAGING_MIGRATION.sql.

BEGIN;

DO $$
BEGIN
    IF to_regclass('public.customer_announcements') IS NULL THEN
        RAISE EXCEPTION 'Platform updates require customer announcement storage.'
            USING HINT = 'Run supabase/CUSTOMER_MESSAGING_MIGRATION.sql first.';
    END IF;
END;
$$;

ALTER TABLE public.customer_announcements
    ADD COLUMN IF NOT EXISTS target_audience TEXT NOT NULL DEFAULT 'customer',
    ADD COLUMN IF NOT EXISTS content_type TEXT NOT NULL DEFAULT 'update',
    ADD COLUMN IF NOT EXISTS action_url TEXT,
    ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    ADD COLUMN IF NOT EXISTS updated_by TEXT;

ALTER TABLE public.customer_announcements
    DROP CONSTRAINT IF EXISTS customer_announcements_target_audience_check;
ALTER TABLE public.customer_announcements
    ADD CONSTRAINT customer_announcements_target_audience_check
    CHECK (target_audience IN ('all', 'customer', 'merchant', 'rider'));

ALTER TABLE public.customer_announcements
    DROP CONSTRAINT IF EXISTS customer_announcements_content_type_check;
ALTER TABLE public.customer_announcements
    ADD CONSTRAINT customer_announcements_content_type_check
    CHECK (content_type IN ('update', 'offer', 'feature'));

ALTER TABLE public.customer_announcements
    DROP CONSTRAINT IF EXISTS customer_announcements_action_url_check;
ALTER TABLE public.customer_announcements
    ADD CONSTRAINT customer_announcements_action_url_check
    CHECK (action_url IS NULL OR (action_url ~ '^/' AND action_url !~ '^//'));

DROP POLICY IF EXISTS customer_announcements_read_active ON public.customer_announcements;
CREATE POLICY customer_announcements_read_active
    ON public.customer_announcements
    FOR SELECT
    TO anon, authenticated
    USING (
        is_active = true
        AND starts_at <= now()
        AND (ends_at IS NULL OR ends_at > now())
        AND target_audience IN ('all', 'customer')
    );

CREATE INDEX IF NOT EXISTS customer_announcements_audience_active_idx
    ON public.customer_announcements (target_audience, is_active, starts_at DESC);

COMMIT;
NOTIFY pgrst, 'reload schema';
