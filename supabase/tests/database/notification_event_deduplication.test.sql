begin;

select plan(1);

select ok(
  (
    select indexdef not ilike '% where %'
    from pg_indexes
    where schemaname = 'public'
      and indexname = 'notifications_event_dedupe_idx'
  ),
  'notification upserts can infer their ON CONFLICT target without a partial-index predicate'
);

select * from finish();
