-- Persistent merchant media catalog, reel projects, review queue, and brand settings.
-- Apply after MERCHANT_OPERATIONS_MIGRATION.sql and
-- MERCHANT_APPLICATION_ACCOUNT_LINK_MIGRATION.sql.

DO $$
BEGIN
  IF to_regclass('public.merchant_applications') IS NULL
    OR NOT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'merchant_applications'
        AND column_name = 'account_user_id'
    ) THEN
    RAISE EXCEPTION 'Reelhouse requires merchant applications and account linking.'
      USING HINT = 'Apply MERCHANT_OPERATIONS_MIGRATION.sql and MERCHANT_APPLICATION_ACCOUNT_LINK_MIGRATION.sql first.';
  END IF;
END;
$$;

BEGIN;

INSERT INTO storage.buckets AS existing_bucket (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'merchant-reel-media',
  'merchant-reel-media',
  false,
  104857600,
  ARRAY[
    'image/jpeg', 'image/png', 'image/webp',
    'video/mp4', 'video/webm', 'video/quicktime',
    'audio/mpeg', 'audio/mp4', 'audio/ogg', 'audio/wav', 'audio/webm'
  ]
)
ON CONFLICT (id) DO UPDATE
SET public = false,
    file_size_limit = GREATEST(existing_bucket.file_size_limit, EXCLUDED.file_size_limit),
    allowed_mime_types = ARRAY(
      SELECT DISTINCT mime_type
      FROM unnest(
        coalesce(existing_bucket.allowed_mime_types, ARRAY[]::TEXT[])
        || EXCLUDED.allowed_mime_types
      ) AS allowed_types(mime_type)
      ORDER BY mime_type
    );

CREATE TABLE IF NOT EXISTS public.merchant_reel_assets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id UUID NOT NULL REFERENCES public.merchant_applications(id) ON DELETE RESTRICT,
  asset_type TEXT NOT NULL CHECK (asset_type IN ('image', 'video', 'audio')),
  storage_path TEXT NOT NULL UNIQUE,
  file_name TEXT NOT NULL CHECK (char_length(file_name) BETWEEN 1 AND 180),
  mime_type TEXT NOT NULL CHECK (char_length(mime_type) BETWEEN 3 AND 100),
  size_bytes BIGINT NOT NULL CHECK (size_bytes BETWEEN 1 AND 104857600),
  duration_seconds NUMERIC(10, 3) CHECK (duration_seconds IS NULL OR duration_seconds BETWEEN 0 AND 3600),
  width INTEGER CHECK (width IS NULL OR width BETWEEN 1 AND 20000),
  height INTEGER CHECK (height IS NULL OR height BETWEEN 1 AND 20000),
  uploaded_by TEXT NOT NULL CHECK (char_length(trim(uploaded_by)) BETWEEN 1 AND 254),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS merchant_reel_assets_application_idx
  ON public.merchant_reel_assets (application_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.merchant_reel_projects (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id UUID NOT NULL REFERENCES public.merchant_applications(id) ON DELETE RESTRICT,
  name TEXT NOT NULL CHECK (char_length(trim(name)) BETWEEN 1 AND 160),
  project_data JSONB NOT NULL CHECK (jsonb_typeof(project_data) = 'object'),
  created_by TEXT NOT NULL CHECK (char_length(trim(created_by)) BETWEEN 1 AND 254),
  updated_by TEXT NOT NULL CHECK (char_length(trim(updated_by)) BETWEEN 1 AND 254),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS merchant_reel_projects_application_idx
  ON public.merchant_reel_projects (application_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS public.merchant_reel_posts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id UUID NOT NULL REFERENCES public.merchant_applications(id) ON DELETE RESTRICT,
  project_id UUID NOT NULL REFERENCES public.merchant_reel_projects(id) ON DELETE RESTRICT,
  title TEXT NOT NULL CHECK (char_length(trim(title)) BETWEEN 2 AND 160),
  caption TEXT NOT NULL DEFAULT '' CHECK (char_length(caption) <= 2200),
  hashtags TEXT NOT NULL DEFAULT '' CHECK (char_length(hashtags) <= 500),
  platforms TEXT[] NOT NULL CHECK (
    cardinality(platforms) BETWEEN 1 AND 3
    AND platforms <@ ARRAY['instagram', 'youtube', 'facebook']::TEXT[]
  ),
  scheduled_at TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'pending_review', 'approved', 'scheduled', 'rejected', 'cancelled')),
  created_by TEXT NOT NULL CHECK (char_length(trim(created_by)) BETWEEN 1 AND 254),
  submitted_at TIMESTAMPTZ,
  reviewed_by TEXT,
  reviewed_at TIMESTAMPTZ,
  review_note TEXT CHECK (review_note IS NULL OR char_length(review_note) <= 1000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (
    (status IN ('draft', 'pending_review', 'cancelled') AND reviewed_at IS NULL AND reviewed_by IS NULL)
    OR (status IN ('approved', 'scheduled', 'rejected') AND reviewed_at IS NOT NULL AND reviewed_by IS NOT NULL)
  ),
  CHECK (
    (status = 'pending_review' AND submitted_at IS NOT NULL)
    OR status <> 'pending_review'
  ),
  UNIQUE (application_id, id)
);

CREATE INDEX IF NOT EXISTS merchant_reel_posts_queue_idx
  ON public.merchant_reel_posts (status, scheduled_at, created_at DESC);
CREATE INDEX IF NOT EXISTS merchant_reel_posts_application_idx
  ON public.merchant_reel_posts (application_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.merchant_reel_brand_settings (
  application_id UUID PRIMARY KEY REFERENCES public.merchant_applications(id) ON DELETE RESTRICT,
  brand_name TEXT NOT NULL DEFAULT '' CHECK (char_length(brand_name) <= 120),
  accent_color TEXT NOT NULL DEFAULT '#FFD23F' CHECK (accent_color ~ '^#[0-9A-Fa-f]{6}$'),
  watermark_position TEXT NOT NULL DEFAULT 'top-right'
    CHECK (watermark_position IN ('top-left', 'top-right', 'bottom-left', 'bottom-right', 'off')),
  logo_asset_id UUID REFERENCES public.merchant_reel_assets(id) ON DELETE SET NULL,
  end_card TEXT NOT NULL DEFAULT '' CHECK (char_length(end_card) <= 180),
  default_hashtags TEXT NOT NULL DEFAULT '' CHECK (char_length(default_hashtags) <= 500),
  shop_url TEXT NOT NULL DEFAULT '' CHECK (char_length(shop_url) <= 1000),
  updated_by TEXT NOT NULL CHECK (char_length(trim(updated_by)) BETWEEN 1 AND 254),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.merchant_reel_events (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  application_id UUID NOT NULL REFERENCES public.merchant_applications(id) ON DELETE RESTRICT,
  post_id UUID REFERENCES public.merchant_reel_posts(id) ON DELETE RESTRICT,
  actor TEXT NOT NULL CHECK (char_length(trim(actor)) BETWEEN 1 AND 254),
  event_type TEXT NOT NULL CHECK (event_type IN (
    'asset_uploaded', 'asset_deleted', 'project_saved', 'post_created',
    'post_submitted', 'post_approved', 'post_rejected', 'post_cancelled'
  )),
  details JSONB NOT NULL DEFAULT '{}'::JSONB CHECK (jsonb_typeof(details) = 'object'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS merchant_reel_events_application_idx
  ON public.merchant_reel_events (application_id, created_at DESC);
CREATE INDEX IF NOT EXISTS merchant_reel_events_post_idx
  ON public.merchant_reel_events (post_id, created_at DESC);

CREATE OR REPLACE FUNCTION public.reject_merchant_reel_event_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'Reelhouse activity history is append-only.';
END;
$$;

DROP TRIGGER IF EXISTS merchant_reel_events_append_only ON public.merchant_reel_events;
CREATE TRIGGER merchant_reel_events_append_only
  BEFORE UPDATE OR DELETE ON public.merchant_reel_events
  FOR EACH ROW EXECUTE FUNCTION public.reject_merchant_reel_event_mutation();

ALTER TABLE public.merchant_reel_assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.merchant_reel_projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.merchant_reel_posts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.merchant_reel_brand_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.merchant_reel_events ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.merchant_reel_assets,
  public.merchant_reel_projects,
  public.merchant_reel_posts,
  public.merchant_reel_brand_settings,
  public.merchant_reel_events
  FROM PUBLIC, anon, authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.merchant_reel_assets TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.merchant_reel_projects TO service_role;
GRANT SELECT, INSERT, UPDATE ON TABLE public.merchant_reel_posts TO service_role;
GRANT SELECT, INSERT, UPDATE ON TABLE public.merchant_reel_brand_settings TO service_role;
GRANT SELECT, INSERT ON TABLE public.merchant_reel_events TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.merchant_reel_events_id_seq TO service_role;

COMMIT;
