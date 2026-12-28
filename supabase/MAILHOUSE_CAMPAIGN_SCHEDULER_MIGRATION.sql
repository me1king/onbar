-- Run after MAILHOUSE_CAMPAIGN_STUDIO_MIGRATION.sql.
BEGIN;

DO $$
BEGIN
    IF to_regclass('public.message_campaigns') IS NULL THEN
        RAISE EXCEPTION 'Mailhouse campaign table is missing.'
            USING HINT = 'Run CRM_CONSENT_MESSAGING_MIGRATION.sql and MAILHOUSE_CAMPAIGN_STUDIO_MIGRATION.sql first.';
    END IF;
END;
$$;

ALTER TABLE public.message_campaigns
    ADD COLUMN IF NOT EXISTS scheduled_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS schedule_claimed_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS error_message TEXT,
    ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();

CREATE INDEX IF NOT EXISTS message_campaigns_email_due_schedule_idx
    ON public.message_campaigns (scheduled_at, created_at)
    WHERE channel = 'email'
      AND scheduled_at IS NOT NULL
      AND status IN ('Scheduled', 'Sending');

CREATE OR REPLACE FUNCTION public.mailhouse_claim_due_campaigns(p_limit INTEGER DEFAULT 1)
RETURNS TABLE(id UUID)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    RETURN QUERY
    WITH candidates AS (
        SELECT campaign.id
        FROM public.message_campaigns AS campaign
        WHERE campaign.channel = 'email'
          AND campaign.scheduled_at <= now()
          AND (
              campaign.status = 'Scheduled'
              OR (
                  campaign.status = 'Sending'
                  AND campaign.schedule_claimed_at < now() - INTERVAL '30 minutes'
              )
          )
        ORDER BY campaign.scheduled_at ASC, campaign.created_at ASC
        LIMIT LEAST(GREATEST(COALESCE(p_limit, 1), 1), 5)
        FOR UPDATE SKIP LOCKED
    )
    UPDATE public.message_campaigns AS campaign
    SET status = 'Sending',
        schedule_claimed_at = now(),
        updated_at = now()
    FROM candidates
    WHERE campaign.id = candidates.id
    RETURNING campaign.id;
END;
$$;

REVOKE ALL ON FUNCTION public.mailhouse_claim_due_campaigns(INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mailhouse_claim_due_campaigns(INTEGER) TO service_role;

COMMIT;

NOTIFY pgrst, 'reload schema';
