begin;

-- Existing hosted profiles may already have this flag. The canonical fresh schema
-- lacks it even though the trusted authentication and approval flows require it.
alter table public.profiles add column if not exists is_approved boolean not null default false;
grant select (is_approved), update (is_approved) on public.profiles to service_role;

-- Preserve every existing row while removing direct access to private payloads.
revoke all on public.student_agent_records from public, anon, authenticated;
revoke select (id, legacy_id, owner_id, course_id, record_type, payload, created_at, updated_at),
  insert (legacy_id, owner_id, course_id, record_type, payload), update (course_id, payload)
  on public.student_agent_records from public, anon, authenticated;
drop policy if exists student_agent_records_owner_access on public.student_agent_records;
alter table public.student_agent_records drop constraint student_agent_records_record_type_check;
alter table public.student_agent_records add constraint student_agent_records_record_type_check
  check (record_type in ('learning_profiles','concept_mastery','practice_assessments','practice_submissions','secure_assignments'));

revoke insert, update, delete on public.student_progress, public.recommendations, public.learning_path_nodes
  from public, anon, authenticated;
revoke insert (student_id, course_id, topic_id, topic_title, mastery_score, total_attempts, is_completed, last_studied_at, metadata),
  update (topic_id, topic_title, mastery_score, total_attempts, is_completed, last_studied_at, metadata)
  on public.student_progress from public, anon, authenticated;
revoke insert (student_id, course_id, payload), update (payload, course_id)
  on public.recommendations from public, anon, authenticated;
revoke insert (student_id, course_id, title, sequence_number, status, mastery_score, prerequisites, estimated_minutes, related_resources, metadata),
  update (title, sequence_number, status, mastery_score, prerequisites, estimated_minutes, related_resources, metadata)
  on public.learning_path_nodes from public, anon, authenticated;
revoke execute on function public.record_concept_mastery_evidence(uuid,text,text,boolean,text)
  from public, anon, authenticated;
revoke execute on function public.record_ai_learning_activity(uuid,text,text)
  from public, anon, authenticated;

create unique index secure_assignment_owner_number_idx
  on public.student_agent_records(owner_id, ((payload->>'number')::bigint))
  where record_type = 'secure_assignments';

create function private.assignment_course_access(actor uuid, target uuid) returns boolean
language sql stable set search_path = '' as $$
  select exists (
    select 1 from public.profiles p
    join public.enrollments e on e.student_id = p.id
    join public.courses c on c.id = e.course_id
    where p.id = actor and p.role = 'student' and p.is_approved
      and e.course_id = target and lower(e.status) in ('active','enrolled','completed')
      and (c.institution_id is null or c.institution_id = p.institution_id)
  );
$$;

-- Legacy learner summaries remain readable through a projection. Raw practice questions,
-- answer keys and student responses never leave the protected table through this routine.
create function public.read_legacy_agent_records(kind text, max_rows integer default 500) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'legacy_id', r.legacy_id, 'owner_id', r.owner_id, 'course_id', r.course_id,
    'updated_at', r.updated_at, 'payload', case kind when 'practice_submissions' then
      jsonb_build_object('percentage', case when jsonb_typeof(r.payload->'percentage') = 'number'
        then r.payload->'percentage' else null end)
    when 'concept_mastery' then jsonb_build_object(
      'conceptId',r.payload->'conceptId','conceptTitle',r.payload->'conceptTitle',
      'masteryScore',r.payload->'masteryScore','evidenceCount',r.payload->'evidenceCount')
    else r.payload end
  ) order by r.updated_at desc), '[]'::jsonb)
  from (
    select * from public.student_agent_records a
    where a.owner_id = auth.uid() and a.record_type = kind
      and kind in ('concept_mastery','practice_submissions')
      and private.assignment_course_access(auth.uid(), a.course_id)
    order by a.updated_at desc limit greatest(0, least(max_rows, 500))
  ) r;
$$;

create function private.assignment_summary(r public.student_agent_records) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('id', r.legacy_id, 'courseId', r.course_id, 'createdAt', r.created_at)
    || (r.payload - 'questions' - 'responses' - 'result' - 'generation')
    || case when r.payload->>'status' = 'RESULTS_PUBLISHED' then jsonb_build_object(
      'obtainedMarks',r.payload->'result'->'obtainedMarks','maximumMarks',r.payload->'result'->'maximumMarks',
      'accuracy',r.payload->'result'->'accuracy') else '{}'::jsonb end;
$$;

create function private.assignment_view(r public.student_agent_records) returns jsonb
language sql stable set search_path = '' as $$
  select private.assignment_summary(r) || jsonb_build_object(
    'questions', (select jsonb_agg(q - 'correctOptionId' - 'explanation' order by n)
      from jsonb_array_elements(r.payload->'questions') with ordinality as items(q,n)),
    'responses', r.payload->'responses',
    'result', case when r.payload->>'status' = 'RESULTS_PUBLISHED' then r.payload->'result' end
  );
$$;

create function public.secure_assignment(
  actor uuid, action text, assignment uuid default null, target_course uuid default null,
  content jsonb default '{}'::jsonb
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  r public.student_agent_records;
  assignment_number bigint;
  now_at timestamptz := clock_timestamp();
  answers jsonb;
  grading jsonb;
  state text;
begin
  if not exists (select 1 from public.profiles p where p.id = actor and p.role = 'student' and p.is_approved) then
    raise exception 'Access denied' using errcode = '42501';
  end if;
  if action = 'catalog' then
    return coalesce((select jsonb_agg(jsonb_build_object(
      'courseId', c.id, 'subjectId', s.id, 'subject', s.title, 'courseTitle', c.title,
      'description', left(c.description, 1200), 'topics', coalesce((
        select jsonb_agg(jsonb_build_object('id', u.id, 'title', u.title, 'description', left(u.description, 400))
          order by u.display_order,u.unit_number)
        from public.course_units u where u.course_id = c.id
      ), '[]'::jsonb), 'courseTopics', c.topics
    ) order by s.title, c.id)
    from public.courses c join public.subjects s on s.id = c.subject_id
    where private.assignment_course_access(actor, c.id)), '[]'::jsonb);
  end if;
  if action = 'list' then
    return coalesce((select jsonb_agg(private.assignment_summary(a) order by (a.payload->>'number')::bigint desc)
      from (select * from public.student_agent_records
        where owner_id = actor and record_type = 'secure_assignments'
          and private.assignment_course_access(actor, course_id)
        order by (payload->>'number')::bigint desc limit 100) a), '[]'::jsonb);
  end if;
  if assignment is null then raise exception 'Assignment required' using errcode = '22023'; end if;
  if action in ('create','lookup') then
    if not private.assignment_course_access(actor, target_course) then
      raise exception 'Course unavailable' using errcode = '42501';
    end if;
    if action = 'create' then
      perform pg_advisory_xact_lock(hashtextextended('secure-assignment:' || actor::text, 0));
    end if;
  end if;
  select * into r from public.student_agent_records a
    where a.owner_id = actor and a.record_type = 'secure_assignments' and a.legacy_id = assignment::text for update;
  if action in ('create','lookup') then
    if r.id is not null then
      if r.course_id is distinct from target_course or r.payload->'generation' is distinct from content->'generation' then
        raise exception 'Generation request conflict' using errcode = 'P0001';
      end if;
      return private.assignment_view(r);
    end if;
    if action = 'lookup' then return null; end if;
    if not exists (select 1 from public.courses c where c.id = target_course and c.subject_id::text = content->>'subjectId')
      or jsonb_typeof(content->'questions') is distinct from 'array'
      or jsonb_array_length(content->'questions') not between 1 and 10 then
      raise exception 'Invalid assignment configuration' using errcode = '22023';
    end if;
    select coalesce(max((a.payload->>'number')::bigint),0) + 1 into assignment_number
      from public.student_agent_records a where a.owner_id = actor and a.record_type = 'secure_assignments';
    insert into public.student_agent_records (legacy_id,owner_id,course_id,record_type,payload)
      values (assignment::text,actor,target_course,'secure_assignments',
        jsonb_build_object('number',assignment_number,'status','GENERATED','analysisStatus','NOT_ELIGIBLE',
          'subjectId',content->'subjectId','subject',content->'subject','topics',content->'topics',
          'difficulty',content->'difficulty','questionCount',jsonb_array_length(content->'questions'),
          'questions',content->'questions','generation',content->'generation','responses','{}'::jsonb,
          'revision',0)) returning * into r;
    return private.assignment_view(r);
  end if;

  if r.id is null or not private.assignment_course_access(actor, r.course_id) then
    raise exception 'Assignment unavailable' using errcode = '42501';
  end if;
  state := r.payload->>'status';
  if action = 'get' then return private.assignment_view(r); end if;

  if action in ('draft','submit') then
    answers := content->'responses';
    if jsonb_typeof(answers) is distinct from 'object' then
      raise exception 'Invalid responses' using errcode = '22023';
    end if;
    if exists (
      select 1 from jsonb_each_text(answers) a
      where not exists (
        select 1 from jsonb_array_elements(r.payload->'questions') q
        cross join lateral jsonb_array_elements(q->'options') o
        where q->>'id' = a.key and o->>'id' = a.value
      )
    ) then raise exception 'Unknown question or option' using errcode = '22023'; end if;
    if state not in ('GENERATED','IN_PROGRESS') then
      if action = 'submit' and answers = r.payload->'responses' then return private.assignment_view(r); end if;
      raise exception 'Assignment responses are locked' using errcode = 'P0001';
    end if;
    if content->'revision' is distinct from r.payload->'revision' then
      raise exception 'Assignment changed since it was loaded' using errcode = 'P0001';
    end if;
    r.payload := r.payload || jsonb_build_object('responses',answers,
      'revision',(r.payload->>'revision')::integer+1,'status','IN_PROGRESS');
    if action = 'submit' then
      r.payload := r.payload || jsonb_build_object('status','SUBMITTED','submittedAt',now_at);
    end if;
  elsif action = 'publish' then
    if state = 'RESULTS_PUBLISHED' then return private.assignment_view(r); end if;
    if state <> 'SUBMITTED' then raise exception 'Assignment must be submitted' using errcode = 'P0001'; end if;
    with scored as (
      select q, n, r.payload->'responses'->>(q->>'id') as selected,
        r.payload->'responses'->>(q->>'id') = q->>'correctOptionId' as correct,
        (q->>'maximumMarks')::integer as maximum
      from jsonb_array_elements(r.payload->'questions') with ordinality items(q,n)
    ), topics as (
      select q->>'topicId' as id, count(*) as questions, count(*) filter (where correct) as correct,
        sum(case when correct then maximum else 0 end) as obtained, sum(maximum) as maximum
      from scored group by q->>'topicId'
    )
    select jsonb_build_object(
      'correct',count(*) filter (where correct),'incorrect',count(*) filter (where not correct),
      'unanswered',count(*) filter (where selected is null),
      'obtainedMarks',sum(case when correct then maximum else 0 end),'maximumMarks',sum(maximum),
      'accuracy',round(100.0 * count(*) filter (where correct) / count(*), 2),
      'questions',jsonb_agg(q || jsonb_build_object('selectedOptionId',selected,'correct',coalesce(correct,false),
        'obtainedMarks',case when correct then maximum else 0 end) order by n),
      'topics',(select jsonb_agg(to_jsonb(topics) order by id) from topics)
    ) into grading from scored;
    update public.student_agent_records
      set payload = r.payload || jsonb_build_object('status','GRADED','gradedAt',now_at,'result',grading)
      where id = r.id returning * into r;
    r.payload := r.payload || jsonb_build_object('status','RESULTS_PUBLISHED','publishedAt',clock_timestamp());
  elsif action = 'ack' then
    if state <> 'RESULTS_PUBLISHED' then raise exception 'Result unavailable' using errcode = 'P0001'; end if;
    if r.payload ? 'displayedAt' then return private.assignment_view(r); end if;
    r.payload := r.payload || jsonb_build_object('displayedAt',now_at,'analysisStatus','PENDING');
  elsif action = 'evidence' then
    if state <> 'RESULTS_PUBLISHED' or not (r.payload ? 'displayedAt') then
      raise exception 'Result has not been acknowledged' using errcode = 'P0001';
    end if;
    return private.assignment_summary(r) || jsonb_build_object('studentId', actor,
      'provenance','server_graded_ai_practice_v1','responses',r.payload->'responses',
      'result',((r.payload->'result') - 'questions') || jsonb_build_object('questions',(
        select jsonb_agg(q - 'correctOptionId' - 'explanation' - 'question' - 'options')
        from jsonb_array_elements(r.payload->'result'->'questions') q
      )));
  elsif action = 'analysis' then
    if state <> 'RESULTS_PUBLISHED' or not (r.payload ? 'displayedAt') or not coalesce(
      (r.payload->>'analysisStatus' in ('PENDING','FAILED') and content->>'status' = 'PROCESSING')
      or (r.payload->>'analysisStatus' = 'PROCESSING' and content->>'status' in ('COMPLETED','FAILED')), false
    ) then raise exception 'Invalid analysis transition' using errcode = 'P0001'; end if;
    r.payload := r.payload || jsonb_build_object('analysisStatus',content->>'status');
  else
    raise exception 'Unknown assignment action' using errcode = '22023';
  end if;
  update public.student_agent_records set payload = r.payload, updated_at = clock_timestamp()
    where id = r.id returning * into r;
  return private.assignment_view(r);
end;
$$;

revoke all on function private.assignment_course_access(uuid,uuid),
  private.assignment_summary(public.student_agent_records), private.assignment_view(public.student_agent_records)
  from public, anon, authenticated;
revoke all on function public.read_legacy_agent_records(text,integer) from public, anon, authenticated;
grant execute on function public.read_legacy_agent_records(text,integer) to authenticated;
revoke all on function public.secure_assignment(uuid,text,uuid,uuid,jsonb) from public, anon, authenticated;
grant execute on function public.secure_assignment(uuid,text,uuid,uuid,jsonb) to service_role;
commit;
