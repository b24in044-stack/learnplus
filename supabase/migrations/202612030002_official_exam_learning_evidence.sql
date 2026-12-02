create table public.official_exam_learning_evidence (
  examination_id uuid not null references public.official_examinations(id) on delete cascade,
  student_id uuid not null references public.profiles(id) on delete cascade,
  course_id uuid not null references public.courses(id) on delete cascade,
  examination_title text not null,
  marks numeric not null,
  maximum_marks numeric not null,
  topic_evidence jsonb not null,
  source_updated_at timestamptz not null,
  primary key (examination_id, student_id)
);

create index official_exam_learning_evidence_student_idx
  on public.official_exam_learning_evidence(student_id, course_id);
alter table public.official_exam_learning_evidence enable row level security;
revoke all on public.official_exam_learning_evidence from public, anon, authenticated;
grant select on public.official_exam_learning_evidence to authenticated;
grant select on public.official_exam_learning_evidence to service_role;
create policy official_exam_evidence_owner_read
  on public.official_exam_learning_evidence for select to authenticated
  using (student_id = (select auth.uid()) and (select private.current_app_role()) = 'student');

create unique index official_exam_review_task_key
  on public.tasks(owner_id, legacy_id) where legacy_collection = 'official_exam_review';

create function private.refresh_official_exam_evidence(exam_id uuid, learner_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  examination public.official_examinations%rowtype;
  result public.official_exam_marks%rowtype;
  evidence jsonb;
begin
  select * into examination from public.official_examinations
  where id = exam_id and status = 'published';
  if not found then return; end if;
  select * into result from public.official_exam_marks
  where examination_id = exam_id and student_id = learner_id;
  if not found then return; end if;

  select coalesce(jsonb_agg(to_jsonb(unit_score) order by unit_score.unit_id), '[]'::jsonb)
  into evidence
  from (
    select u.id as unit_id, u.title as topic,
      sum(x.marks) as marks, sum(q.maximum_marks) as maximum_marks,
      array_agg(distinct q.course_outcome_id) filter (where o.id is not null) as outcome_ids,
      array_agg(q.question_number order by q.question_number) as question_numbers
    from jsonb_to_recordset(result.question_marks) as x(question_id uuid, marks numeric)
    join public.official_exam_questions q on q.id = x.question_id and q.examination_id = exam_id
    join public.course_units u on u.id = q.course_unit_id and u.course_id = examination.course_id
    left join public.course_outcomes o on o.id = q.course_outcome_id and o.course_id = examination.course_id
    where q.mapping_confirmed and x.marks between 0 and q.maximum_marks
    group by u.id, u.title
  ) unit_score;

  insert into public.official_exam_learning_evidence(
    examination_id, student_id, course_id, examination_title, marks, maximum_marks,
    topic_evidence, source_updated_at
  ) values (
    examination.id, learner_id, examination.course_id, examination.title, result.marks, examination.maximum_marks,
    evidence, greatest(examination.published_at, result.updated_at)
  )
  on conflict (examination_id, student_id) do update set
    examination_title = excluded.examination_title, marks = excluded.marks,
    maximum_marks = excluded.maximum_marks, topic_evidence = excluded.topic_evidence,
    source_updated_at = excluded.source_updated_at;

  insert into public.tasks(
    legacy_collection, legacy_id, owner_id, course_id, title, task_type, priority, due_at, notes, metadata
  )
  select 'official_exam_review', examination.id::text || ':' || x.unit_id::text,
    learner_id, examination.course_id, 'Review ' || x.topic, 'review',
    case when x.marks * 2 < x.maximum_marks then 'high' else 'medium' end,
    now() + interval '7 days', 'Review recommended from confirmed official examination questions.',
    jsonb_build_object('examinationId', examination.id, 'courseUnitId', x.unit_id,
      'earnedMarks', x.marks, 'maximumMarks', x.maximum_marks, 'active', true)
  from jsonb_to_recordset(evidence) as x(unit_id uuid, topic text, marks numeric, maximum_marks numeric)
  where x.marks < x.maximum_marks
  on conflict (owner_id, legacy_id) where legacy_collection = 'official_exam_review'
  do update set title = excluded.title, priority = excluded.priority, metadata = excluded.metadata;

  update public.tasks t
  set metadata = t.metadata || '{"active":false}'::jsonb
  where t.owner_id = learner_id and t.legacy_collection = 'official_exam_review'
    and t.metadata->>'examinationId' = examination.id::text
    and t.metadata->>'active' = 'true'
    and not exists (
      select 1 from jsonb_to_recordset(evidence) as x(unit_id uuid, marks numeric, maximum_marks numeric)
      where x.unit_id::text = t.metadata->>'courseUnitId' and x.marks < x.maximum_marks
    );
end;
$$;

create function private.refresh_exam_on_publication()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform private.refresh_official_exam_evidence(new.id, m.student_id)
    from public.official_exam_marks m where m.examination_id = new.id;
  return new;
end;
$$;

create function private.refresh_exam_on_mark_change()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform private.refresh_official_exam_evidence(new.examination_id, new.student_id);
  return new;
end;
$$;

revoke all on function private.refresh_official_exam_evidence(uuid, uuid) from public, anon, authenticated;
revoke all on function private.refresh_exam_on_publication() from public, anon, authenticated;
revoke all on function private.refresh_exam_on_mark_change() from public, anon, authenticated;

create trigger official_exam_publication_learning_evidence
after update of status on public.official_examinations
for each row when (old.status is distinct from new.status and new.status = 'published')
execute function private.refresh_exam_on_publication();

create trigger official_exam_marks_learning_evidence
after insert or update of marks, question_marks on public.official_exam_marks
for each row execute function private.refresh_exam_on_mark_change();

select private.refresh_official_exam_evidence(m.examination_id, m.student_id)
from public.official_exam_marks m
join public.official_examinations e on e.id = m.examination_id and e.status = 'published';

create or replace function public.set_task_completion(
  target_task_id uuid,
  source_collection text,
  next_completed boolean
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  task_row public.tasks%rowtype;
begin
  if source_collection not in ('tasks', 'study_tasks', 'official_exam_review') then
    raise exception 'Unsupported task collection' using errcode = '22023';
  end if;
  select * into task_row
  from public.tasks t
  where t.id = target_task_id
    and t.legacy_collection = source_collection
    and t.owner_id = (select auth.uid())
    and (source_collection <> 'official_exam_review' or t.metadata->>'active' = 'true')
    and (t.course_id is null or private.has_course_access(t.course_id))
  for update;
  if not found then
    raise exception 'Task was not found or is not accessible' using errcode = 'P0002';
  end if;

  update public.tasks set completed = next_completed where id = target_task_id;
  if next_completed then
    insert into public.learning_activity (
      student_id, course_id, activity_type, created_at
    ) values (
      task_row.owner_id, task_row.course_id, 'task_completed', now()
    );
  end if;
end;
$$;
