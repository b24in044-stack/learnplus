begin;

create table private.assignment_evidence_claims (
  assignment_record_id uuid primary key references public.student_agent_records(id) on delete cascade,
  token uuid,
  leased_until timestamptz,
  attempts integer not null default 0 check (attempts >= 0),
  check ((token is null) = (leased_until is null))
);

create table private.assignment_learning_evidence (
  assignment_record_id uuid not null references public.student_agent_records(id) on delete cascade,
  question_id uuid not null,
  student_id uuid not null,
  assignment_id uuid not null,
  assignment_number bigint not null check (assignment_number > 0),
  course_id uuid not null,
  subject_id uuid not null,
  topic_id text,
  difficulty text not null check (difficulty in ('Easy','Medium','Hard')),
  student_response text check (student_response in ('A','B','C','D')),
  correct boolean not null,
  obtained_marks integer not null,
  maximum_marks integer not null check (maximum_marks > 0),
  completed_at timestamptz not null,
  source text not null default 'ai_generated_practice' check (source = 'ai_generated_practice'),
  provenance text not null default 'server_graded_ai_practice_v1' check (provenance = 'server_graded_ai_practice_v1'),
  primary key (assignment_record_id, question_id),
  check (obtained_marks = case when correct then maximum_marks else 0 end),
  check (not correct or student_response is not null)
);

create index assignment_evidence_topic_idx on private.assignment_learning_evidence
  (student_id, subject_id, topic_id, assignment_number);
alter table private.assignment_evidence_claims enable row level security;
alter table private.assignment_learning_evidence enable row level security;
revoke all on private.assignment_evidence_claims, private.assignment_learning_evidence
  from public, anon, authenticated, service_role;

create function private.assignment_evidence_eligible(p jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(
    p->>'status' = 'RESULTS_PUBLISHED'
    and (p->>'submittedAt')::timestamptz <= (p->>'gradedAt')::timestamptz
    and (p->>'gradedAt')::timestamptz <= (p->>'publishedAt')::timestamptz
    and (p->>'publishedAt')::timestamptz <= (p->>'displayedAt')::timestamptz
    and jsonb_typeof(p->'result'->'questions') = 'array', false
  );
$$;
revoke all on function private.assignment_evidence_eligible(jsonb) from public, anon, authenticated, service_role;

-- Keep Phase 3 routes and their response shapes. Analysis transitions now require a lease.
alter function public.secure_assignment(uuid,text,uuid,uuid,jsonb) set schema private;
revoke all on function private.secure_assignment(uuid,text,uuid,uuid,jsonb)
  from public, anon, authenticated, service_role;
create function public.secure_assignment(
  actor uuid, action text, assignment uuid default null, target_course uuid default null,
  content jsonb default '{}'::jsonb
) returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if action = 'analysis' then
    raise exception 'Evidence processing requires a trusted claim' using errcode = '42501';
  end if;
  return private.secure_assignment(actor, action, assignment, target_course, content);
end;
$$;
revoke all on function public.secure_assignment(uuid,text,uuid,uuid,jsonb) from public, anon, authenticated;
grant execute on function public.secure_assignment(uuid,text,uuid,uuid,jsonb) to service_role;

create function public.assignment_learning_evidence(
  actor uuid, action text, assignment uuid default null, claim_token uuid default null,
  subject uuid default null, topic text default null, after_number bigint default 0
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  r public.student_agent_records;
  job private.assignment_evidence_claims;
  state text;
  token_value uuid;
  inserted integer;
begin
  if not exists (select 1 from public.profiles p where p.id = actor and p.role = 'student' and p.is_approved) then
    raise exception 'Access denied' using errcode = '42501';
  end if;

  if action = 'eligible' then
    return coalesce((select jsonb_agg(entry order by n) from (
      select (a.payload->>'number')::bigint as n, jsonb_build_object(
        'assignment_id', a.legacy_id, 'assignment_number', (a.payload->>'number')::bigint,
        'course_id', a.course_id, 'subject_id', a.payload->>'subjectId',
        'analysis_status', a.payload->>'analysisStatus',
        'retryable', a.payload->>'analysisStatus' in ('PENDING','FAILED')
          or (a.payload->>'analysisStatus' = 'PROCESSING' and coalesce(c.leased_until <= clock_timestamp(),true))
      ) as entry
      from public.student_agent_records a
      left join private.assignment_evidence_claims c on c.assignment_record_id = a.id
      where a.owner_id = actor and a.record_type = 'secure_assignments'
        and (a.payload->>'number')::bigint > after_number
        and private.assignment_course_access(actor, a.course_id)
        and private.assignment_evidence_eligible(a.payload)
      order by n limit 100
    ) page), '[]'::jsonb);
  end if;

  if action = 'by_topic' then
    if subject is null or nullif(btrim(topic),'') is null then
      raise exception 'Subject and topic are required' using errcode = '22023';
    end if;
    return coalesce((select jsonb_agg(to_jsonb(e) - 'assignment_record_id' order by e.assignment_number,e.question_id)
      from private.assignment_learning_evidence e
      join (
        select distinct x.assignment_record_id, x.assignment_number
        from private.assignment_learning_evidence x
        join public.student_agent_records a on a.id = x.assignment_record_id
        where x.student_id = actor and x.subject_id = subject and x.topic_id = topic
          and x.assignment_number > after_number and private.assignment_course_access(actor,x.course_id)
          and a.payload->>'analysisStatus' = 'COMPLETED' and private.assignment_evidence_eligible(a.payload)
        order by x.assignment_number limit 100
      ) page on page.assignment_record_id = e.assignment_record_id
      where e.student_id = actor and e.subject_id = subject and e.topic_id = topic), '[]'::jsonb);
  end if;

  select * into r from public.student_agent_records a
    where a.owner_id = actor and a.record_type = 'secure_assignments' and a.legacy_id = assignment::text
    for update;
  if r.id is null or not private.assignment_course_access(actor,r.course_id) then
    raise exception 'Assignment unavailable' using errcode = '42501';
  end if;
  state := r.payload->>'analysisStatus';
  if action = 'status' then return to_jsonb(state); end if;
  if not private.assignment_evidence_eligible(r.payload) then
    raise exception 'Assignment is not eligible' using errcode = 'P0001';
  end if;

  if action = 'read' then
    if state <> 'COMPLETED' then raise exception 'Evidence is not ready' using errcode = 'P0001'; end if;
    return (select coalesce(jsonb_agg(to_jsonb(e) - 'assignment_record_id' order by e.question_id),'[]'::jsonb)
      from private.assignment_learning_evidence e where e.assignment_record_id = r.id);
  end if;

  select * into job from private.assignment_evidence_claims c where c.assignment_record_id = r.id;
  if action = 'claim' then
    if state = 'COMPLETED' or (state = 'PROCESSING' and job.leased_until > clock_timestamp()) then
      return null;
    end if;
    if state not in ('PENDING','FAILED','PROCESSING') then
      raise exception 'Assignment is not claimable' using errcode = 'P0001';
    end if;
    token_value := gen_random_uuid();
    insert into private.assignment_evidence_claims as c (assignment_record_id,token,leased_until,attempts)
      values (r.id,token_value,clock_timestamp() + interval '2 minutes',1)
      on conflict (assignment_record_id) do update
      set token = excluded.token, leased_until = excluded.leased_until, attempts = c.attempts + 1;
    update public.student_agent_records set payload = jsonb_set(payload,'{analysisStatus}','"PROCESSING"')
      where id = r.id;
    return to_jsonb(token_value);
  end if;

  if action not in ('complete','fail') then raise exception 'Unknown evidence action' using errcode = '22023'; end if;
  if state <> 'PROCESSING' or claim_token is null or job.token is distinct from claim_token
     or job.leased_until <= clock_timestamp() then
    raise exception 'Evidence claim is no longer active' using errcode = 'P0001';
  end if;

  if action = 'complete' then
    insert into private.assignment_learning_evidence (
      assignment_record_id,question_id,student_id,assignment_id,assignment_number,course_id,subject_id,
      topic_id,difficulty,student_response,correct,obtained_marks,maximum_marks,completed_at
    )
    select r.id,(q->>'id')::uuid,actor,assignment,(r.payload->>'number')::bigint,r.course_id,
      (r.payload->>'subjectId')::uuid,q->>'topicId',q->>'difficulty',q->>'selectedOptionId',
      (q->>'correct')::boolean,(q->>'obtainedMarks')::integer,(q->>'maximumMarks')::integer,
      (r.payload->>'publishedAt')::timestamptz
    from jsonb_array_elements(r.payload->'result'->'questions') q
    where (q->>'selectedOptionId') is not distinct from (r.payload->'responses'->>(q->>'id'))
      and ((q->>'topicId' is null and jsonb_array_length(r.payload->'topics') = 0)
        or exists (select 1 from jsonb_array_elements(r.payload->'topics') t where t->>'id' = q->>'topicId'));
    get diagnostics inserted = row_count;
    if inserted < 1 or inserted <> (r.payload->>'questionCount')::integer then
      raise exception 'Persisted grading evidence is inconsistent' using errcode = 'P0001';
    end if;
    state := 'COMPLETED';
  else
    state := 'FAILED';
  end if;
  update private.assignment_evidence_claims set token = null, leased_until = null where assignment_record_id = r.id;
  update public.student_agent_records set payload = jsonb_set(payload,'{analysisStatus}',to_jsonb(state))
    where id = r.id;
  return to_jsonb(state);
end;
$$;
revoke all on function public.assignment_learning_evidence(uuid,text,uuid,uuid,uuid,text,bigint)
  from public, anon, authenticated;
grant execute on function public.assignment_learning_evidence(uuid,text,uuid,uuid,uuid,text,bigint) to service_role;

commit;
