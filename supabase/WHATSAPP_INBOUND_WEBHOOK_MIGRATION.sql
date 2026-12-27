BEGIN;

CREATE TABLE IF NOT EXISTS public.whatsapp_inbound_messages (
    message_id TEXT PRIMARY KEY CHECK (length(message_id) BETWEEN 1 AND 200),
    sender_phone TEXT NOT NULL CHECK (sender_phone ~ '^[0-9]{5,40}$'),
    message_type TEXT NOT NULL CHECK (length(message_type) BETWEEN 1 AND 40),
    message_text TEXT CHECK (message_text IS NULL OR length(message_text) <= 4096),
    provider_sent_at TIMESTAMPTZ,
    received_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS whatsapp_inbound_messages_received_at_idx
    ON public.whatsapp_inbound_messages (received_at DESC);

ALTER TABLE public.whatsapp_inbound_messages ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.whatsapp_inbound_messages FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.whatsapp_inbound_messages TO service_role;

COMMIT;
