-- Allow the Admin-managed Christmas music upload in the public assets bucket.
-- Preserve existing MIME restrictions and raise finite upload limits to 20 MiB.
INSERT INTO storage.buckets AS current_bucket (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
    'onlinebar-assets',
    'onlinebar-assets',
    true,
    20971520,
    ARRAY[
        'image/jpeg',
        'image/png',
        'image/webp',
        'image/avif',
        'audio/mpeg',
        'audio/mp4',
        'audio/ogg',
        'audio/wav'
    ]
)
ON CONFLICT (id) DO UPDATE
SET file_size_limit = CASE
        WHEN current_bucket.file_size_limit IS NULL THEN NULL
        ELSE GREATEST(current_bucket.file_size_limit, EXCLUDED.file_size_limit)
    END,
    allowed_mime_types = CASE
        WHEN current_bucket.allowed_mime_types IS NULL THEN NULL
        ELSE ARRAY(
            SELECT DISTINCT mime_type
            FROM unnest(
                current_bucket.allowed_mime_types
                || ARRAY['audio/mpeg', 'audio/mp4', 'audio/ogg', 'audio/wav']::TEXT[]
            ) AS allowed_types(mime_type)
            ORDER BY mime_type
        )
    END;
