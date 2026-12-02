begin;

grant select (processing_generation) on public.documents to authenticated;

commit;
