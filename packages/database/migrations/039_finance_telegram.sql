-- One personal bot per owner. No Bot API token, plaintext pairing key, chat ID or messages.
CREATE TABLE finance_telegram (
    user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    bot_id bigint NOT NULL UNIQUE CHECK (bot_id > 0),
    username text NOT NULL CHECK (username ~ '^[a-zA-Z0-9_]{5,32}$'),
    secret_hash bytea UNIQUE NOT NULL CHECK (octet_length(secret_hash) = 32),
    pair_hash bytea CHECK (octet_length(pair_hash) = 32),
    expires_at timestamptz,
    chat_hash bytea CHECK (octet_length(chat_hash) = 32),
    last_message_id bigint NOT NULL DEFAULT 0 CHECK (last_message_id >= 0),
    created_at timestamptz NOT NULL DEFAULT now(),
    linked_at timestamptz,
    CHECK ((chat_hash IS NULL AND linked_at IS NULL AND pair_hash IS NOT NULL AND expires_at IS NOT NULL)
        OR (chat_hash IS NOT NULL AND linked_at IS NOT NULL AND pair_hash IS NULL AND expires_at IS NULL))
);
