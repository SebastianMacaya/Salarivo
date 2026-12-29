-- A revision belongs to one owner. Concurrent edits must start from the same
-- revision the client read. Retries keep a receipt, never a copy of the request.
CREATE TABLE finance_books (
    user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    revision integer NOT NULL DEFAULT 0 CHECK (revision >= 0)
);

CREATE TABLE finance_changes (
    user_id uuid NOT NULL REFERENCES finance_books(user_id) ON DELETE CASCADE,
    request_id uuid NOT NULL,
    revision integer NOT NULL CHECK (revision > 0),
    fingerprint text NOT NULL CHECK (fingerprint ~ '^[a-f0-9]{64}$'),
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, revision),
    UNIQUE (user_id, request_id)
);

-- Persist only the records changed by an operation. A superseded version
-- remains available to its owner, including for reversals and corrections.
CREATE TABLE finance_records (
    user_id uuid NOT NULL,
    id uuid NOT NULL,
    revision integer NOT NULL,
    collection text NOT NULL CHECK (collection IN (
        'accounts','balances','movements','payments','transfers','cards','categories',
        'loans','budgets','settings','rates','rules','scenarios'
    )),
    payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object'
        AND NOT (payload ?| ARRAY['documentId','id','userId'])
        AND octet_length(payload::text) <= 32768),
    document_id uuid,
    created_at timestamptz NOT NULL,
    updated_at timestamptz NOT NULL,
    current_version boolean NOT NULL DEFAULT true,
    PRIMARY KEY (user_id, id, revision),
    FOREIGN KEY (user_id, revision) REFERENCES finance_changes(user_id, revision) ON DELETE CASCADE,
    FOREIGN KEY (user_id, document_id) REFERENCES documents(user_id, id) ON DELETE SET NULL (document_id),
    CHECK (document_id IS NULL OR (collection = 'movements' AND payload->>'kind' = 'income')),
    CHECK (NOT payload ? 'amount' OR payload->'amount' = 'null'::jsonb OR
        (jsonb_typeof(payload->'amount') = 'string' AND payload->>'amount' ~ '^-?[0-9]{1,16}([.][0-9]{1,2})?$'))
);
CREATE UNIQUE INDEX finance_current_record ON finance_records(user_id, id) WHERE current_version;
CREATE UNIQUE INDEX finance_current_receipt ON finance_records(user_id, document_id)
    WHERE current_version AND document_id IS NOT NULL AND NOT (payload @> '{"cancelled": true}');
CREATE INDEX finance_record_history ON finance_records(user_id, revision DESC, id);
CREATE INDEX finance_document_versions ON finance_records(user_id, document_id) WHERE document_id IS NOT NULL;
