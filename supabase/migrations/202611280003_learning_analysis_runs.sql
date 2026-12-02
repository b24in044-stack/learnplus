begin;
create table private.learning_analysis_runs (
  student_id uuid not null references public.profiles(id) on delete cascade,
  revision text not null,
  status text not null check (status in ('PROCESSING','FAILED','COMPLETED')),
  token uuid,
  expires_at timestamptz,
  stages jsonb not null default '{}',
  updated_at timestamptz not null default clock_timestamp(),
  primary key(student_id,revision)
);
alter table private.learning_analysis_runs enable row level security;
revoke all on private.learning_analysis_runs from public, anon, authenticated, service_role;

create function public.learning_analysis_run(
  actor uuid, operation text, calculation_key text, revision_id text,
  claim_token uuid default null, stage_name text default null, stage_output jsonb default null
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  snapshot jsonb;
  run private.learning_analysis_runs;
  token_value uuid;
  required text[] := array['assignment_evidence','student_modeling','knowledge_tracing','learning_analytics','recommendation','explainability'];
begin
  snapshot := public.student_assignment_model(actor,'snapshot',calculation_key);
  if snapshot->>'revision' is distinct from revision_id then return jsonb_build_object('status','STALE'); end if;
  if jsonb_array_length(snapshot->'evidence') = 0 then return jsonb_build_object('status','NOT_ELIGIBLE'); end if;
  select * into run from private.learning_analysis_runs r where r.student_id=actor and r.revision=revision_id;
  if operation='read' then
    if run.student_id is null then
      return jsonb_build_object('status','PENDING');
    end if;
    return to_jsonb(run) - 'token' - 'student_id';
  end if;
  if operation='claim' then
    if run.status='COMPLETED' or (run.status='PROCESSING' and run.expires_at > clock_timestamp()) then
      return jsonb_build_object('status',run.status);
    end if;
    token_value := gen_random_uuid();
    insert into private.learning_analysis_runs(student_id,revision,status,token,expires_at)
      values(actor,revision_id,'PROCESSING',token_value,clock_timestamp()+interval '5 minutes')
      on conflict(student_id,revision) do update set status=excluded.status, token=excluded.token,
        expires_at=excluded.expires_at, updated_at=clock_timestamp();
    return jsonb_build_object('status','PROCESSING','token',token_value,'stages',coalesce(run.stages,'{}'));
  end if;
  if run.status is distinct from 'PROCESSING' or claim_token is null or run.token is distinct from claim_token
     or run.expires_at <= clock_timestamp() then
    return jsonb_build_object('status','STALE');
  end if;
  if operation='stage' and stage_name=any(required) and jsonb_typeof(stage_output)='object' then
    update private.learning_analysis_runs set stages=jsonb_set(stages,array[stage_name],
      jsonb_build_object('status','COMPLETED','output',stage_output)),updated_at=clock_timestamp(),
      expires_at=clock_timestamp()+interval '5 minutes'
      where student_id=actor and revision=revision_id;
  elsif operation='fail' and stage_name=any(required) then
    update private.learning_analysis_runs set status='FAILED',token=null,expires_at=null,
      stages=jsonb_set(stages,array[stage_name],jsonb_build_object('status','FAILED')),updated_at=clock_timestamp()
      where student_id=actor and revision=revision_id;
    return jsonb_build_object('status','FAILED');
  elsif operation='finish' and not exists (
    select 1 from unnest(required) s where run.stages->s->>'status' is distinct from 'COMPLETED'
  ) then
    update private.learning_analysis_runs set status='COMPLETED',token=null,expires_at=null,updated_at=clock_timestamp()
      where student_id=actor and revision=revision_id;
    return jsonb_build_object('status','COMPLETED');
  else
    raise exception 'Invalid learning analysis transition' using errcode='22023';
  end if;
  return jsonb_build_object('status','PROCESSING');
end;
$$;
revoke all on function public.learning_analysis_run(uuid,text,text,text,uuid,text,jsonb) from public, anon, authenticated;
grant execute on function public.learning_analysis_run(uuid,text,text,text,uuid,text,jsonb) to service_role;
commit;
