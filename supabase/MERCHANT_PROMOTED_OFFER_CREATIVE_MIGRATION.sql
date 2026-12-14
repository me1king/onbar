-- Editable channel copy and image previews for merchant-promoted offer drafts.
-- This does not send email or WhatsApp messages; publishing remains in-app only.
-- Apply after MERCHANT_PROMOTED_OFFERS_MIGRATION.sql.

BEGIN;

DO $$
BEGIN
  IF to_regclass('public.merchant_promoted_offers') IS NULL THEN
    RAISE EXCEPTION 'Merchant promoted offers are not installed.'
      USING HINT = 'Apply MERCHANT_PROMOTED_OFFERS_MIGRATION.sql first.';
  END IF;
END;
$$;

ALTER TABLE public.merchant_promoted_offers
  ADD COLUMN IF NOT EXISTS email_subject TEXT,
  ADD COLUMN IF NOT EXISTS email_message TEXT,
  ADD COLUMN IF NOT EXISTS whatsapp_message TEXT,
  ADD COLUMN IF NOT EXISTS creative_image_url TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'merchant_promoted_offer_creative_lengths'
       AND conrelid = 'public.merchant_promoted_offers'::regclass
  ) THEN
    ALTER TABLE public.merchant_promoted_offers
      ADD CONSTRAINT merchant_promoted_offer_creative_lengths CHECK (
        (email_subject IS NULL OR char_length(email_subject) <= 120)
        AND (email_message IS NULL OR char_length(email_message) <= 5000)
        AND (whatsapp_message IS NULL OR char_length(whatsapp_message) <= 1024)
        AND (creative_image_url IS NULL OR (
          char_length(creative_image_url) <= 2048
          AND creative_image_url ~ '^https://[^[:space:]]+$'
        ))
      );
  END IF;
END;
$$;

COMMIT;
