-- Financial evidence has no document, payroll run or filename. One PDF
-- can support several current entries belonging to the same book.
CREATE TABLE finance_attachments (
    id uuid PRIMARY KEY,
    user_id uuid NOT NULL REFERENCES finance_books(user_id) ON DELETE CASCADE,
    movement_ids uuid[] NOT NULL,
    payment_ids uuid[] NOT NULL,
    lease_ids uuid[] NOT NULL DEFAULT '{}',
    read_text boolean NOT NULL DEFAULT false,
    kind text NOT NULL CHECK (kind IN (
        'receipt','invoice','contract','renewal','addendum','statement','guarantee','deposit','other'
    )),
    size_bytes bigint NOT NULL CHECK (size_bytes > 0),
    incoming_key text NOT NULL UNIQUE,
    object_key text NOT NULL UNIQUE,
    marker_etag text,
    expires_at timestamptz NOT NULL,
    status text NOT NULL DEFAULT 'OPEN'
        CHECK (status IN ('OPEN','PENDING','READY','REJECTED','DELETED')),
    created_at timestamptz NOT NULL DEFAULT now(),
    available_at timestamptz NOT NULL DEFAULT now(),
    attempt integer NOT NULL DEFAULT 0 CHECK (attempt >= 0),
    execution_owner uuid,
    execution_until timestamptz,
    CHECK (cardinality(movement_ids) + cardinality(payment_ids) + cardinality(lease_ids) > 0),
    CHECK (incoming_key LIKE 'incoming/%' AND object_key LIKE 'documents/%'),
    CHECK ((execution_owner IS NULL) = (execution_until IS NULL))
);

CREATE INDEX finance_attachment_owner ON finance_attachments (user_id, created_at);
CREATE INDEX finance_attachment_pending ON finance_attachments (available_at) WHERE status = 'PENDING';
CREATE INDEX finance_attachment_expiry ON finance_attachments (expires_at) WHERE status = 'OPEN';
CREATE UNIQUE INDEX finance_attachment_scanner ON finance_attachments (user_id) WHERE execution_owner IS NOT NULL;

-- Opt-in local reading. Only candidate lines for economic fields, not the raw
-- text, original or page images. The cache can disappear on a database restart.
CREATE UNLOGGED TABLE finance_attachment_suggestions (
    attachment_id uuid PRIMARY KEY REFERENCES finance_attachments(id) ON DELETE CASCADE,
    sha256 text NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
    pages text[] NOT NULL,
    partial boolean NOT NULL,
    expires_at timestamptz NOT NULL DEFAULT now() + interval '15 minutes'
);
CREATE INDEX finance_suggestion_expiry ON finance_attachment_suggestions (expires_at);

-- A tombstone must still reserve the real size even when metadata is gone.
ALTER TABLE storage_deletion_tombstones ADD COLUMN finance_size_bytes bigint CHECK (finance_size_bytes > 0);

-- Release incoming on confirmation even if a signed POST is replayed. On an
-- abandoned session a failed copy may have left both objects. Canonical keys
-- are immutable, never signed for PUT, and deleted independently of entries.
CREATE FUNCTION schedule_finance_object_cleanup() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.status = 'DELETED' THEN
        DELETE FROM finance_attachment_suggestions WHERE attachment_id = OLD.id;
    END IF;
    IF OLD.status = 'OPEN' OR
       (OLD.status IN ('PENDING','READY') AND NEW.status IN ('REJECTED','DELETED')) THEN
        INSERT INTO storage_deletion_tombstones (
            id, user_id, canonical_object_key, incoming_object_key, upload_expires_at, finance_size_bytes
        ) VALUES (
            gen_random_uuid(), OLD.user_id,
            CASE WHEN NEW.status = 'PENDING' THEN OLD.incoming_key ELSE OLD.object_key END,
            CASE WHEN OLD.status = 'OPEN' THEN OLD.incoming_key ELSE OLD.object_key END,
            CASE WHEN OLD.status = 'OPEN' THEN OLD.expires_at ELSE now() END,
            OLD.size_bytes
        );
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER finance_attachment_cleanup AFTER UPDATE OF status ON finance_attachments
    FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status)
    EXECUTE FUNCTION schedule_finance_object_cleanup();
