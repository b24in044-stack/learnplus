begin;

create index document_chunks_english_search_idx on public.document_chunks
using gin (to_tsvector('pg_catalog.english'::regconfig, content));

create function public.search_document_chunks(
  search_text text, result_limit integer default 5, target_course_id uuid default null
)
returns table (
  chunk_id uuid, document_id uuid, document_title text, chunk_index integer,
  page_number integer, content text, similarity double precision
)
language plpgsql stable security definer set search_path = '' as $$
declare
  query tsquery;
  actor uuid := auth.uid();
begin
  if actor is null or not exists (select 1 from public.profiles p where p.id=actor and p.is_approved) then
    raise exception 'Document search is unavailable to this account' using errcode='42501';
  end if;
  if result_limit is null or result_limit not between 1 and 50 or
     search_text is null or length(trim(search_text)) not between 1 and 2000 then
    raise exception 'Invalid document search parameters' using errcode='22023';
  end if;
  if target_course_id is not null and not private.has_course_access(target_course_id) then
    raise exception 'Course access is not authorized' using errcode='42501';
  end if;

  query := plainto_tsquery('pg_catalog.english'::regconfig, search_text);
  return query
  select c.id, c.document_id, left(d.title,200), c.chunk_index, c.page_number, c.content,
    ts_rank_cd(to_tsvector('pg_catalog.english'::regconfig, c.content),query,32)::double precision
  from public.document_chunks c
  join public.documents d on d.id=c.document_id and d.active_generation=c.generation_id
  where to_tsvector('pg_catalog.english'::regconfig,c.content) @@ query
  and (
    (target_course_id is null and d.owner_id=actor)
    or (d.course_id=target_course_id and c.course_id=target_course_id
        and (d.owner_id=actor or (d.visibility='course' and d.published and exists (
          select 1 from public.course_materials m
          where m.document_id=d.id and m.course_id=target_course_id
            and m.published and m.publication_status='published'
        ))))
  )
  order by 7 desc, c.id
  limit result_limit;
end;
$$;

revoke all on function public.search_document_chunks(text,integer,uuid) from public, anon;
grant execute on function public.search_document_chunks(text,integer,uuid) to authenticated;
commit;
