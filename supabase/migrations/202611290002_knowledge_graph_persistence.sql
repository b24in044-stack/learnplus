begin;

create table if not exists private.knowledge_graph_nodes (
  course_id uuid not null references public.courses(id) on delete cascade,
  concept_id text not null,
  title text not null,
  source text not null,
  metadata jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (course_id, concept_id)
);

create table if not exists private.knowledge_graph_edges (
  course_id uuid not null references public.courses(id) on delete cascade,
  from_concept_id text not null,
  to_concept_id text not null,
  relation text not null,
  source text not null,
  metadata jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (course_id, from_concept_id, to_concept_id, relation)
);

create index if not exists knowledge_graph_edges_course_idx
  on private.knowledge_graph_edges(course_id, relation);

create or replace function public.sync_knowledge_graph(
  target_course_id uuid,
  concepts jsonb,
  relationships jsonb
) returns jsonb
language plpgsql
security definer
set search_path=''
as $$
declare
  actor uuid := auth.uid();
  node jsonb;
  edge jsonb;
  node_count integer := 0;
  edge_count integer := 0;
begin
  if actor is null or not private.has_course_access(target_course_id) then
    raise exception 'Course graph access is not authorized' using errcode='42501';
  end if;
  if jsonb_typeof(concepts) <> 'array' or jsonb_typeof(relationships) <> 'array' then
    raise exception 'Invalid knowledge graph payload' using errcode='22023';
  end if;

  delete from private.knowledge_graph_edges where course_id=target_course_id;
  delete from private.knowledge_graph_nodes where course_id=target_course_id;

  for node in select * from jsonb_array_elements(concepts)
  loop
    if node->>'id' is null or length(trim(node->>'title')) < 1 then
      raise exception 'Invalid knowledge graph node' using errcode='22023';
    end if;
    insert into private.knowledge_graph_nodes(course_id,concept_id,title,source,metadata)
    values (
      target_course_id,
      left(trim(node->>'id'),160),
      left(trim(node->>'title'),160),
      left(coalesce(node->>'source','enrolled course record'),400),
      case when jsonb_typeof(node)='object' then node else '{}'::jsonb end
    )
    on conflict(course_id,concept_id) do update
      set title=excluded.title, source=excluded.source, metadata=excluded.metadata, updated_at=now();
    node_count := node_count + 1;
  end loop;

  for edge in select * from jsonb_array_elements(relationships)
  loop
    if edge->>'from' is null or edge->>'to' is null or edge->>'relation' is null then
      raise exception 'Invalid knowledge graph edge' using errcode='22023';
    end if;
    insert into private.knowledge_graph_edges(course_id,from_concept_id,to_concept_id,relation,source,metadata)
    values (
      target_course_id,
      left(trim(edge->>'from'),160),
      left(trim(edge->>'to'),160),
      left(trim(edge->>'relation'),80),
      left(coalesce(edge->>'source','explicit prerequisite field'),400),
      case when jsonb_typeof(edge)='object' then edge else '{}'::jsonb end
    )
    on conflict(course_id,from_concept_id,to_concept_id,relation) do update
      set source=excluded.source, metadata=excluded.metadata, updated_at=now();
    edge_count := edge_count + 1;
  end loop;

  return jsonb_build_object('nodeCount',node_count,'edgeCount',edge_count);
end;
$$;

revoke all on function public.sync_knowledge_graph(uuid,jsonb,jsonb) from public, anon;
grant execute on function public.sync_knowledge_graph(uuid,jsonb,jsonb) to authenticated;

commit;
