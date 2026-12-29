-- Keep the same owner, revision, retention and history as every other record.
ALTER TABLE finance_records
    DROP CONSTRAINT finance_records_collection_check,
    ADD CONSTRAINT finance_records_collection_check CHECK (collection IN (
        'accounts','balances','movements','payments','transfers','cards','categories',
        'loans','budgets','settings','rates','rules','scenarios','habits','habitEvents'
    ));

CREATE UNIQUE INDEX finance_habit_source ON finance_records(user_id, (payload->>'sourceKey'))
    WHERE current_version AND collection = 'habitEvents' AND payload ? 'sourceKey';
