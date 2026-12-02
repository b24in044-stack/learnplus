begin;

create or replace function public.match_document_chunks(
  query_embedding extensions.vector(384),
  result_limit integer default 8,
  target_course_id uuid default null,
  target_embedding_model text default 'sentence-transformers/all-MiniLM-L6-v2'
)
returns table (
  chunk_id uuid,
  document_id uuid,
  chunk_index integer,
  page_number integer,
  content text,
  metadata jsonb,
  similarity double precision
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if result_limit < 1 or result_limit > 50 then
    raise exception 'Result limit must be between 1 and 50' using errcode = '22023';
  end if;
  if target_embedding_model is null or length(trim(target_embedding_model)) = 0 then
    raise exception 'Embedding model is required' using errcode = '22023';
  end if;
  if target_course_id is not null and not private.has_course_access(target_course_id) then
    raise exception 'Course access is not authorized' using errcode = '42501';
  end if;

  return query
  select dc.id, dc.document_id, dc.chunk_index, dc.page_number, dc.content, dc.metadata,
    (1 - (dc.embedding OPERATOR(extensions.<=>) query_embedding))::double precision
  from public.document_chunks dc
  join public.documents d on d.id = dc.document_id
  where dc.embedding_model = target_embedding_model
    and d.active_generation = dc.generation_id
    and (
      (
        target_course_id is null
        and d.owner_id = (select auth.uid())
      )
      or (
        target_course_id is not null
        and dc.course_id = target_course_id
        and d.course_id = target_course_id
        and (
          d.owner_id = (select auth.uid())
          or (
            d.visibility = 'course'
            and d.published
            and exists (
              select 1 from public.course_materials m
              where m.document_id = d.id
                and m.course_id = target_course_id
                and m.published
                and m.publication_status = 'published'
            )
          )
        )
      )
    )
  order by dc.embedding OPERATOR(extensions.<=>) query_embedding
  limit result_limit;
end;
$$;

commit;
