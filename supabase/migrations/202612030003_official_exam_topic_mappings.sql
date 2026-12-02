alter table public.official_exam_questions
  add column topic_id text,
  add column topic_title text,
  add constraint official_exam_questions_topic_pair_check
    check (
      (topic_id is null and topic_title is null)
      or (
        topic_id is not null and length(btrim(topic_id)) between 1 and 200
        and topic_title is not null and length(btrim(topic_title)) between 1 and 200
      )
    );

create or replace function public.save_official_exam_questions(
  target_examination_id uuid,
  target_actor_id uuid,
  target_questions jsonb
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  exam_row public.official_examinations%rowtype;
  question_row record;
  result_rows jsonb;
begin
  select * into exam_row
  from public.official_examinations
  where id = target_examination_id
  for update;
  if not found then raise exception using errcode = 'P0002', message = 'Examination not found.'; end if;
  if exam_row.status <> 'draft' then
    raise exception using errcode = '22023', message = 'Question mappings cannot be changed after publication.';
  end if;
  if not exists (
    select 1 from public.profiles p
    join public.courses c on c.instructor_id = p.id
    where p.id = target_actor_id and p.role = 'faculty' and c.id = exam_row.course_id
  ) then
    raise exception using errcode = '42501', message = 'The faculty member is not assigned to this course.';
  end if;
  if exists (select 1 from public.official_exam_marks m where m.examination_id = exam_row.id) then
    raise exception using errcode = '22023', message = 'Question mappings cannot change after marks have been imported.';
  end if;
  if jsonb_typeof(target_questions) <> 'array'
    or jsonb_array_length(target_questions) < 1
    or jsonb_array_length(target_questions) > 100 then
    raise exception using errcode = '22023', message = 'Provide between 1 and 100 examination questions.';
  end if;
  if (
    select count(distinct imported.question_number)
    from jsonb_to_recordset(target_questions) as imported(
      question_number integer, question_text text, maximum_marks numeric,
      course_unit_id uuid, course_outcome_id uuid, topic_id text, topic_title text,
      mapping_confirmed boolean
    )
  ) <> jsonb_array_length(target_questions) then
    raise exception using errcode = '22023', message = 'Question numbers must be unique.';
  end if;
  if exists (
    select 1
    from jsonb_to_recordset(target_questions) as imported(
      question_number integer, question_text text, maximum_marks numeric,
      course_unit_id uuid, course_outcome_id uuid, topic_id text, topic_title text,
      mapping_confirmed boolean
    )
    left join public.course_units u
      on u.id = imported.course_unit_id and u.course_id = exam_row.course_id
    left join public.course_outcomes o
      on o.id = imported.course_outcome_id and o.course_id = exam_row.course_id
    where imported.question_number is null
      or imported.question_number < 1
      or imported.question_number > 100
      or imported.question_text is null
      or length(btrim(imported.question_text)) not between 1 and 5000
      or imported.maximum_marks is null
      or imported.maximum_marks <= 0
      or (imported.course_unit_id is not null and u.id is null)
      or (imported.course_outcome_id is not null and o.id is null)
      or (coalesce(imported.mapping_confirmed, false) and imported.course_unit_id is null)
      or ((imported.topic_id is null) <> (imported.topic_title is null))
      or (
        imported.topic_id is not null
        and not exists (
          select 1
          from public.courses c
          cross join lateral jsonb_array_elements(
            case when jsonb_typeof(c.topics) = 'array' then c.topics else '[]'::jsonb end
          ) topic
          where c.id = exam_row.course_id
            and topic->>'id' = imported.topic_id
            and coalesce(nullif(topic->>'title', ''), topic->>'name') = imported.topic_title
          and (
            coalesce(nullif(topic->>'unitId', ''), topic->>'unit_id') is null
            or imported.course_unit_id is null
            or coalesce(nullif(topic->>'unitId', ''), topic->>'unit_id') = imported.course_unit_id::text
          )
        )
      )
  ) then
    raise exception using errcode = '22023', message = 'Question data contains invalid text, marks, or course mappings.';
  end if;
  if (
    select coalesce(sum(imported.maximum_marks), 0)
    from jsonb_to_recordset(target_questions) as imported(
      question_number integer, question_text text, maximum_marks numeric,
      course_unit_id uuid, course_outcome_id uuid, topic_id text, topic_title text,
      mapping_confirmed boolean
    )
  ) > exam_row.maximum_marks then
    raise exception using errcode = '22023', message = 'Question maximum marks exceed the examination maximum.';
  end if;

  delete from public.official_exam_questions where examination_id = exam_row.id;
  for question_row in
    select * from jsonb_to_recordset(target_questions) as imported(
      question_number integer, question_text text, maximum_marks numeric,
      course_unit_id uuid, course_outcome_id uuid, topic_id text, topic_title text,
      mapping_confirmed boolean
    )
  loop
    insert into public.official_exam_questions(
      examination_id, question_number, question_text, maximum_marks,
      course_unit_id, course_outcome_id, topic_id, topic_title,
      mapping_confirmed, mapping_confirmed_by, mapping_confirmed_at
    ) values (
      exam_row.id, question_row.question_number, btrim(question_row.question_text), question_row.maximum_marks,
      question_row.course_unit_id, question_row.course_outcome_id, question_row.topic_id,
      nullif(btrim(question_row.topic_title), ''), coalesce(question_row.mapping_confirmed, false),
      case when question_row.mapping_confirmed then target_actor_id else null end,
      case when question_row.mapping_confirmed then now() else null end
    );
  end loop;
  select coalesce(jsonb_agg(to_jsonb(q) order by q.question_number), '[]'::jsonb) into result_rows
  from public.official_exam_questions q where q.examination_id = exam_row.id;
  return result_rows;
end;
$$;

create function private.official_exam_topic_metrics(learner_id uuid, course_id uuid)
returns table(
  topic_id text, topic_title text, course_unit_id uuid, earned_marks numeric,
  maximum_marks numeric, examination_count bigint, question_count bigint, examination_ids uuid[]
)
language sql stable security definer set search_path = '' as $$
  select x.topic_id, x.topic_title, x.course_unit_id,
    sum(x.marks), sum(x.maximum_marks), count(distinct evidence.examination_id),
    sum(jsonb_array_length(x.question_numbers)), array_agg(distinct evidence.examination_id)
  from public.official_exam_learning_evidence evidence
  cross join lateral jsonb_to_recordset(evidence.topic_evidence) as x(
    topic_id text, topic_title text, course_unit_id uuid, unit_title text,
    marks numeric, maximum_marks numeric, outcome_ids uuid[], question_numbers jsonb
  )
  where evidence.student_id = learner_id and evidence.course_id = course_id
  group by x.topic_id, x.topic_title, x.course_unit_id;
$$;

revoke all on function private.official_exam_topic_metrics(uuid, uuid) from public, anon, authenticated, service_role;

create or replace function private.refresh_official_exam_evidence(exam_id uuid, learner_id uuid)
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

  select coalesce(jsonb_agg(to_jsonb(topic_score) order by topic_score.topic_id), '[]'::jsonb)
  into evidence
  from (
    select q.topic_id, q.topic_title, q.course_unit_id, u.title as unit_title,
      sum(x.marks) as marks, sum(q.maximum_marks) as maximum_marks,
      array_agg(distinct q.course_outcome_id) filter (where o.id is not null) as outcome_ids,
      array_agg(q.question_number order by q.question_number) as question_numbers
    from jsonb_to_recordset(result.question_marks) as x(question_id uuid, marks numeric)
    join public.official_exam_questions q on q.id = x.question_id and q.examination_id = exam_id
    join public.course_units u on u.id = q.course_unit_id and u.course_id = examination.course_id
    left join public.course_outcomes o on o.id = q.course_outcome_id and o.course_id = examination.course_id
    where q.mapping_confirmed and q.topic_id is not null
      and x.marks between 0 and q.maximum_marks
    group by q.topic_id, q.topic_title, q.course_unit_id, u.title
  ) topic_score;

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
  select 'official_exam_review', examination.course_id::text || ':' || x.topic_id,
    learner_id, examination.course_id, 'Review ' || x.topic_title, 'review',
    case when x.earned_marks * 2 < x.maximum_marks then 'high' else 'medium' end,
    now() + interval '7 days',
    'Review recommended from at least three confirmed questions across two official examinations.',
    jsonb_build_object(
      'courseId', examination.course_id,
      'courseUnitId', x.course_unit_id,
      'topicId', x.topic_id,
      'earnedMarks', x.earned_marks,
      'maximumMarks', x.maximum_marks,
      'examinationCount', x.examination_count,
      'questionCount', x.question_count,
      'evidenceExaminationIds', x.examination_ids,
      'classification', case when x.earned_marks * 2 < x.maximum_marks then 'WEAK' else 'DEVELOPING' end,
      'active', true
    )
  from private.official_exam_topic_metrics(learner_id, examination.course_id) x
  where x.examination_count >= 2 and x.question_count >= 3
    and x.earned_marks * 100 < x.maximum_marks * 80
  on conflict (owner_id, legacy_id) where legacy_collection = 'official_exam_review'
  do update set title = excluded.title, priority = excluded.priority, due_at = excluded.due_at,
    notes = excluded.notes, metadata = excluded.metadata, completed = false, updated_at = now();

  update public.tasks t
  set metadata = t.metadata || '{"active":false}'::jsonb, updated_at = now()
  where t.owner_id = learner_id and t.legacy_collection = 'official_exam_review'
    and t.metadata->>'courseId' = examination.course_id::text
    and t.metadata->>'active' = 'true'
    and not exists (
      select 1 from private.official_exam_topic_metrics(learner_id, examination.course_id) x
      where x.topic_id = t.metadata->>'topicId'
        and x.examination_count >= 2 and x.question_count >= 3
        and x.earned_marks * 100 < x.maximum_marks * 80
    );
end;
$$;

select private.refresh_official_exam_evidence(m.examination_id, m.student_id)
from public.official_exam_marks m
join public.official_examinations e on e.id = m.examination_id and e.status = 'published';
