-- Reconciliation decisions share the owner's revision and history. No existing row changes.
ALTER TABLE finance_records
    DROP CONSTRAINT finance_records_collection_check,
    ADD CONSTRAINT finance_records_collection_check CHECK (collection IN (
        'accounts','balances','movements','payments','transfers','cards','categories',
        'loans','budgets','settings','rates','rules','scenarios','habits','habitEvents','leases','relations'
    ));
