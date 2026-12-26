-- Consent-gated first-touch attribution and aggregate campaign spend reporting.
-- Run after FINAL_ESTABLISHMENT_SQL.sql and LIVE_CUSTOMER_JOURNEY_MIGRATION.sql.

BEGIN;

DO $$
BEGIN
  IF to_regclass('public.customer_sessions') IS NULL THEN
    RAISE EXCEPTION 'Campaign attribution requires public.customer_sessions.'
      USING HINT = 'Run FINAL_ESTABLISHMENT_SQL.sql and LIVE_CUSTOMER_JOURNEY_MIGRATION.sql first.';
  END IF;
END;
$$;

ALTER TABLE public.customer_sessions
  ADD COLUMN IF NOT EXISTS attribution_medium TEXT;

CREATE INDEX IF NOT EXISTS customer_sessions_campaign_attribution_idx
  ON public.customer_sessions (created_at DESC, source_channel, attribution_medium, campaign_id)
  WHERE analytics_consent = true;

CREATE TABLE IF NOT EXISTS public.customer_campaign_spend (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source TEXT NOT NULL CHECK (char_length(trim(source)) BETWEEN 1 AND 80),
  medium TEXT NOT NULL CHECK (char_length(trim(medium)) BETWEEN 1 AND 60),
  campaign TEXT NOT NULL CHECK (char_length(trim(campaign)) BETWEEN 1 AND 120),
  spend_ksh NUMERIC(12, 2) NOT NULL CHECK (spend_ksh >= 0 AND spend_ksh <= 100000000),
  period_start DATE NOT NULL,
  period_end DATE NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT customer_campaign_spend_period_check CHECK (period_end >= period_start),
  CONSTRAINT customer_campaign_spend_unique
    UNIQUE (source, medium, campaign, period_start, period_end)
);

CREATE INDEX IF NOT EXISTS customer_campaign_spend_period_idx
  ON public.customer_campaign_spend (period_start, period_end, source, medium, campaign);

ALTER TABLE public.customer_campaign_spend ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.customer_campaign_spend FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.customer_campaign_spend TO service_role;

COMMIT;
