-- Existing text and photo connections keep their current privacy choice.
ALTER TABLE finance_telegram
    ADD COLUMN ticket_ai boolean NOT NULL DEFAULT false,
    ADD CONSTRAINT telegram_ai_needs_photos CHECK (NOT ticket_ai OR photo_token IS NOT NULL);

-- Single-use encrypted request and response. No private key or Telegram identifier.
-- A restart may discard pending jobs. Every successful read still requires a human confirmation.
CREATE UNLOGGED TABLE telegram_ticket_ocr (
    id uuid PRIMARY KEY,
    user_id uuid UNIQUE NOT NULL REFERENCES finance_telegram(user_id) ON DELETE CASCADE,
    binding bytea NOT NULL CHECK (octet_length(binding) = 32),
    status text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting','offered','ready','processing','done','failed')),
    public_key bytea CHECK (octet_length(public_key) <= 512),
    wrapped_key bytea CHECK (octet_length(wrapped_key) = 256),
    payload bytea CHECK (octet_length(payload) <= 65564),
    created_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL DEFAULT now() + interval '50 seconds'
);

-- Document runs retain both composite ownership constraints. Ticket calls have
-- no salary document, and only their accounting metadata survives queue cleanup.
ALTER TABLE ocr_provider_usage
    ALTER COLUMN document_id DROP NOT NULL,
    ALTER COLUMN extraction_run_id DROP NOT NULL,
    ALTER COLUMN processing_job_id DROP NOT NULL,
    ADD COLUMN ticket_id uuid,
    ADD CONSTRAINT ocr_provider_usage_owner_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    ADD CONSTRAINT ocr_provider_usage_origin CHECK (
        (trigger_reason = 'TELEGRAM_TICKET' AND ticket_id IS NOT NULL AND status <> 'CACHE_HIT'
            AND document_id IS NULL AND extraction_run_id IS NULL AND processing_job_id IS NULL)
        OR
        (trigger_reason <> 'TELEGRAM_TICKET' AND ticket_id IS NULL
            AND document_id IS NOT NULL AND extraction_run_id IS NOT NULL AND processing_job_id IS NOT NULL)
    );

CREATE UNIQUE INDEX ocr_provider_usage_one_operation_per_ticket
    ON ocr_provider_usage(ticket_id) WHERE ticket_id IS NOT NULL;
