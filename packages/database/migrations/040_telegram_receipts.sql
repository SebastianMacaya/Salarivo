-- The bot's existing, high-entropy webhook secret never enters this table.
ALTER TABLE finance_telegram
    ADD COLUMN phone_required boolean NOT NULL DEFAULT false,
    ADD COLUMN verify_until timestamptz,
    ADD COLUMN phone_hash bytea CHECK (octet_length(phone_hash) = 32),
    ADD COLUMN phone_verified_at timestamptz,
    ADD COLUMN photo_token bytea CHECK (octet_length(photo_token) BETWEEN 64 AND 128),
    ADD CONSTRAINT telegram_contact_state CHECK (
        (NOT phone_required AND phone_hash IS NULL AND verify_until IS NULL AND phone_verified_at IS NULL)
        OR (phone_required AND chat_hash IS NOT NULL AND (phone_verified_at IS NULL OR phone_hash IS NOT NULL))
    ),
    ADD CONSTRAINT telegram_photo_state CHECK (photo_token IS NULL OR phone_hash IS NOT NULL);
