-- Run after CRM_CONSENT_MESSAGING_MIGRATION.sql and EMAIL_COMMAND_CENTER_MIGRATION.sql.
BEGIN;

DO $$
BEGIN
    IF to_regclass('public.message_campaigns') IS NULL
       OR to_regclass('public.message_campaign_deliveries') IS NULL
       OR to_regclass('public.email_command_center_messages') IS NULL THEN
        RAISE EXCEPTION 'Email campaign tables are missing.'
            USING HINT = 'Run CRM_CONSENT_MESSAGING_MIGRATION.sql and EMAIL_COMMAND_CENTER_MIGRATION.sql first.';
    END IF;
END;
$$;

ALTER TABLE public.message_campaigns
    ADD COLUMN IF NOT EXISTS email_subject TEXT,
    ADD COLUMN IF NOT EXISTS preview_text TEXT,
    ADD COLUMN IF NOT EXISTS html_content TEXT,
    ADD COLUMN IF NOT EXISTS design_config JSONB NOT NULL DEFAULT '{}'::JSONB,
    ADD COLUMN IF NOT EXISTS recipient_count INTEGER NOT NULL DEFAULT 0;

ALTER TABLE public.email_command_center_messages
    DROP CONSTRAINT IF EXISTS email_command_center_messages_category_check;

ALTER TABLE public.email_command_center_messages
    ADD CONSTRAINT email_command_center_messages_category_check
        CHECK (category IN ('operational', 'driver_invite', 'studio_test'));

CREATE INDEX IF NOT EXISTS message_campaigns_email_created_idx
    ON public.message_campaigns (channel, created_at DESC)
    WHERE channel = 'email';

COMMIT;

NOTIFY pgrst, 'reload schema';
