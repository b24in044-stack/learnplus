drop index if exists public.notifications_event_dedupe_idx;

create unique index notifications_event_dedupe_idx
  on public.notifications(recipient_id, type, entity_type, entity_id);
