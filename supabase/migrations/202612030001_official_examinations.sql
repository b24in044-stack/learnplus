create table public.official_examinations (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses(id) on delete cascade,
  created_by uuid not null references public.profiles(id) on delete restrict,
  title text not null check (length(btrim(title)) between 1 and 200),
  examination_type text not null check (length(btrim(examination_type)) between 1 and 80),
  maximum_marks numeric(8, 2) not null check (maximum_marks > 0),
  question_paper_id uuid references public.examination_papers(id) on delete set null,
  status text not null default 'draft' check (status in ('draft', 'published')),
  request_key uuid not null,
  published_by uuid references public.profiles(id) on delete set null,
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (created_by, request_key),
  check ((status = 'draft' and published_at is null) or (status = 'published' and published_at is not null))
);

create index official_examinations_course_status_idx
  on public.official_examinations(course_id, status, created_at desc);

create table public.official_exam_questions (
  id uuid primary key default gen_random_uuid(),
  examination_id uuid not null references public.official_examinations(id) on delete cascade,
  question_number integer not null check (question_number between 1 and 100),
  question_text text not null check (length(btrim(question_text)) between 1 and 5000),
  maximum_marks numeric(8, 2) not null check (maximum_marks > 0),
  course_unit_id uuid references public.course_units(id) on delete set null,
  course_outcome_id uuid references public.course_outcomes(id) on delete set null,
  mapping_confirmed boolean not null default false,
  mapping_confirmed_by uuid references public.profiles(id) on delete set null,
  mapping_confirmed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (examination_id, question_number),
  check (not mapping_confirmed or (course_unit_id is not null and mapping_confirmed_by is not null and mapping_confirmed_at is not null))
);

create index official_exam_questions_examination_idx
  on public.official_exam_questions(examination_id, question_number);

create table public.official_exam_mark_imports (
  id uuid primary key default gen_random_uuid(),
  examination_id uuid not null references public.official_examinations(id) on delete cascade,
  request_key uuid not null,
  imported_by uuid not null references public.profiles(id) on delete restrict,
  correction_reason text,
  created_at timestamptz not null default now(),
  unique (examination_id, request_key)
);

create table public.official_exam_marks (
  id uuid primary key default gen_random_uuid(),
  examination_id uuid not null references public.official_examinations(id) on delete cascade,
  student_id uuid not null references public.profiles(id) on delete cascade,
  marks numeric(8, 2) not null check (marks >= 0),
  question_marks jsonb not null default '[]'::jsonb check (jsonb_typeof(question_marks) = 'array'),
  updated_by uuid not null references public.profiles(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (examination_id, student_id)
);

create index official_exam_marks_student_idx
  on public.official_exam_marks(student_id, examination_id);

create table public.official_exam_mark_audit (
  id uuid primary key default gen_random_uuid(),
  examination_id uuid not null references public.official_examinations(id) on delete cascade,
  student_id uuid not null references public.profiles(id) on delete cascade,
  actor_id uuid not null references public.profiles(id) on delete restrict,
  previous_marks numeric(8, 2) not null,
  next_marks numeric(8, 2) not null,
  previous_question_marks jsonb not null check (jsonb_typeof(previous_question_marks) = 'array'),
  next_question_marks jsonb not null check (jsonb_typeof(next_question_marks) = 'array'),
  correction_reason text not null check (length(btrim(correction_reason)) between 1 and 1000),
  changed_at timestamptz not null default now()
);

create index official_exam_mark_audit_examination_idx
  on public.official_exam_mark_audit(examination_id, changed_at desc);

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
      course_unit_id uuid, course_outcome_id uuid, mapping_confirmed boolean
    )
  ) <> jsonb_array_length(target_questions) then
    raise exception using errcode = '22023', message = 'Question numbers must be unique.';
  end if;
  if exists (
    select 1
    from jsonb_to_recordset(target_questions) as imported(
      question_number integer, question_text text, maximum_marks numeric,
      course_unit_id uuid, course_outcome_id uuid, mapping_confirmed boolean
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
  ) then
    raise exception using errcode = '22023', message = 'Question data contains invalid text, marks, or course mappings.';
  end if;
  if (
    select coalesce(sum(imported.maximum_marks), 0)
    from jsonb_to_recordset(target_questions) as imported(
      question_number integer, question_text text, maximum_marks numeric,
      course_unit_id uuid, course_outcome_id uuid, mapping_confirmed boolean
    )
  ) > exam_row.maximum_marks then
    raise exception using errcode = '22023', message = 'Question maximum marks exceed the examination maximum.';
  end if;

  delete from public.official_exam_questions where examination_id = exam_row.id;
  for question_row in
    select * from jsonb_to_recordset(target_questions) as imported(
      question_number integer, question_text text, maximum_marks numeric,
      course_unit_id uuid, course_outcome_id uuid, mapping_confirmed boolean
    )
  loop
    insert into public.official_exam_questions(
      examination_id, question_number, question_text, maximum_marks,
      course_unit_id, course_outcome_id, mapping_confirmed, mapping_confirmed_by, mapping_confirmed_at
    ) values (
      exam_row.id, question_row.question_number, btrim(question_row.question_text), question_row.maximum_marks,
      question_row.course_unit_id, question_row.course_outcome_id, coalesce(question_row.mapping_confirmed, false),
      case when question_row.mapping_confirmed then target_actor_id else null end,
      case when question_row.mapping_confirmed then now() else null end
    );
  end loop;
  select coalesce(jsonb_agg(to_jsonb(q) order by q.question_number), '[]'::jsonb) into result_rows
  from public.official_exam_questions q where q.examination_id = exam_row.id;
  return result_rows;
end;
$$;

alter table public.official_examinations enable row level security;
alter table public.official_exam_questions enable row level security;
alter table public.official_exam_mark_imports enable row level security;
alter table public.official_exam_marks enable row level security;
alter table public.official_exam_mark_audit enable row level security;

revoke all on public.official_examinations, public.official_exam_questions,
  public.official_exam_mark_imports, public.official_exam_marks,
  public.official_exam_mark_audit from public, anon, authenticated;
grant all on public.official_examinations, public.official_exam_questions,
  public.official_exam_mark_imports, public.official_exam_marks,
  public.official_exam_mark_audit to service_role;

create or replace function public.save_official_exam_marks(
  target_examination_id uuid,
  target_actor_id uuid,
  target_request_key uuid,
  target_correction_reason text,
  target_marks jsonb
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  exam_row public.official_examinations%rowtype;
  roster_count integer;
  question_count integer;
  import_id uuid;
  item record;
  previous_row public.official_exam_marks%rowtype;
  written_count integer := 0;
begin
  select * into exam_row
  from public.official_examinations
  where id = target_examination_id
  for update;
  if not found then raise exception using errcode = 'P0002', message = 'Examination not found.'; end if;
  if not exists (
    select 1 from public.profiles p
    join public.courses c on c.instructor_id = p.id
    where p.id = target_actor_id and p.role = 'faculty' and c.id = exam_row.course_id
  ) then
    raise exception using errcode = '42501', message = 'The faculty member is not assigned to this course.';
  end if;
  if jsonb_typeof(target_marks) <> 'array' or jsonb_array_length(target_marks) < 1
    or jsonb_array_length(target_marks) > 100 then
    raise exception using errcode = '22023', message = 'Marks must contain between 1 and 100 students.';
  end if;
  if target_request_key is null then
    raise exception using errcode = '22023', message = 'An idempotency key is required.';
  end if;

  select count(*) into roster_count
  from public.enrollments e
  where e.course_id = exam_row.course_id and lower(e.status) in ('active', 'enrolled');
  if roster_count < 1 or roster_count > 100 or jsonb_array_length(target_marks) <> roster_count then
    raise exception using errcode = '22023', message = 'Import every active enrolled student exactly once.';
  end if;
  if (
    select count(distinct imported.student_id)
    from jsonb_to_recordset(target_marks) as imported(student_id uuid, marks numeric, question_marks jsonb)
  ) <> jsonb_array_length(target_marks) then
    raise exception using errcode = '22023', message = 'Duplicate or invalid student identifiers are not allowed.';
  end if;
  if exists (
    select 1
    from jsonb_to_recordset(target_marks) as imported(student_id uuid, marks numeric, question_marks jsonb)
    left join public.enrollments e
      on e.student_id = imported.student_id
      and e.course_id = exam_row.course_id
      and lower(e.status) in ('active', 'enrolled')
    where e.student_id is null
      or imported.marks is null
      or imported.marks < 0
      or imported.marks > exam_row.maximum_marks
      or coalesce(jsonb_typeof(imported.question_marks), 'array') <> 'array'
  ) then
    raise exception using errcode = '22023', message = 'Marks include an un-enrolled student or an invalid score.';
  end if;

  select count(*) into question_count
  from public.official_exam_questions q
  where q.examination_id = exam_row.id;
  for item in
    select * from jsonb_to_recordset(target_marks)
      as imported(student_id uuid, marks numeric, question_marks jsonb)
  loop
    if jsonb_array_length(coalesce(item.question_marks, '[]'::jsonb)) > 0 then
      if question_count = 0
        or jsonb_array_length(item.question_marks) <> question_count
        or exists (
          select 1
          from jsonb_to_recordset(item.question_marks) as question_mark(question_id uuid, marks numeric)
          left join public.official_exam_questions q
            on q.id = question_mark.question_id and q.examination_id = exam_row.id
          where q.id is null
            or q.mapping_confirmed is not true
            or question_mark.marks is null
            or question_mark.marks < 0
            or question_mark.marks > q.maximum_marks
        )
        or (
          select count(distinct question_mark.question_id)
          from jsonb_to_recordset(item.question_marks) as question_mark(question_id uuid, marks numeric)
        ) <> question_count
        or abs((
          select coalesce(sum(question_mark.marks), 0)
          from jsonb_to_recordset(item.question_marks) as question_mark(question_id uuid, marks numeric)
        ) - item.marks) > 0.01 then
        raise exception using errcode = '22023', message = 'Question-wise marks require complete confirmed mappings and must equal the total.';
      end if;
    end if;
  end loop;

  insert into public.official_exam_mark_imports(
    examination_id, request_key, imported_by, correction_reason
  ) values (
    exam_row.id, target_request_key, target_actor_id, nullif(btrim(target_correction_reason), '')
  )
  on conflict (examination_id, request_key) do nothing
  returning id into import_id;
  if import_id is null then
    return jsonb_build_object('duplicate', true, 'savedCount', 0);
  end if;

  for item in
    select * from jsonb_to_recordset(target_marks)
      as imported(student_id uuid, marks numeric, question_marks jsonb)
  loop
    select * into previous_row
    from public.official_exam_marks m
    where m.examination_id = exam_row.id and m.student_id = item.student_id
    for update;
    if found and (
      previous_row.marks is distinct from item.marks
      or previous_row.question_marks is distinct from coalesce(item.question_marks, '[]'::jsonb)
    ) then
      if nullif(btrim(target_correction_reason), '') is null then
        raise exception using errcode = '22023', message = 'A correction reason is required when changing existing marks.';
      end if;
      insert into public.official_exam_mark_audit(
        examination_id, student_id, actor_id, previous_marks, next_marks,
        previous_question_marks, next_question_marks, correction_reason
      ) values (
        exam_row.id, item.student_id, target_actor_id, previous_row.marks, item.marks,
        previous_row.question_marks, coalesce(item.question_marks, '[]'::jsonb),
        btrim(target_correction_reason)
      );
    end if;
    insert into public.official_exam_marks(
      examination_id, student_id, marks, question_marks, updated_by
    ) values (
      exam_row.id, item.student_id, item.marks, coalesce(item.question_marks, '[]'::jsonb), target_actor_id
    )
    on conflict (examination_id, student_id) do update
      set marks = excluded.marks,
          question_marks = excluded.question_marks,
          updated_by = excluded.updated_by,
          updated_at = now()
      where public.official_exam_marks.marks is distinct from excluded.marks
        or public.official_exam_marks.question_marks is distinct from excluded.question_marks;
    written_count := written_count + 1;
  end loop;
  return jsonb_build_object('duplicate', false, 'savedCount', written_count);
end;
$$;

create or replace function public.publish_official_exam(
  target_examination_id uuid,
  target_actor_id uuid
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  exam_row public.official_examinations%rowtype;
  roster_count integer;
  marked_count integer;
begin
  select * into exam_row
  from public.official_examinations
  where id = target_examination_id
  for update;
  if not found then raise exception using errcode = 'P0002', message = 'Examination not found.'; end if;
  if not exists (
    select 1 from public.profiles p
    join public.courses c on c.instructor_id = p.id
    where p.id = target_actor_id and p.role = 'faculty' and c.id = exam_row.course_id
  ) then
    raise exception using errcode = '42501', message = 'The faculty member is not assigned to this course.';
  end if;
  select count(*) into roster_count
  from public.enrollments e
  where e.course_id = exam_row.course_id and lower(e.status) in ('active', 'enrolled');
  select count(*) into marked_count
  from public.official_exam_marks m
  join public.enrollments e on e.student_id = m.student_id
  where m.examination_id = exam_row.id
    and e.course_id = exam_row.course_id
    and lower(e.status) in ('active', 'enrolled');
  if roster_count < 1 or marked_count <> roster_count then
    raise exception using errcode = '22023', message = 'Publish only after marks are confirmed for the complete enrolled roster.';
  end if;
  if exists (
    select 1
    from public.official_exam_marks m
    cross join lateral jsonb_to_recordset(m.question_marks)
      as question_mark(question_id uuid, marks numeric)
    join public.official_exam_questions q
      on q.id = question_mark.question_id and q.examination_id = exam_row.id
    where m.examination_id = exam_row.id and q.mapping_confirmed is not true
  ) then
    raise exception using errcode = '22023', message = 'Every question-wise mark must have a confirmed syllabus mapping.';
  end if;
  update public.official_examinations
  set status = 'published',
      published_by = target_actor_id,
      published_at = coalesce(published_at, now()),
      updated_at = now()
  where id = exam_row.id;
  return jsonb_build_object('id', exam_row.id, 'status', 'published', 'studentCount', roster_count);
end;
$$;

revoke all on function public.save_official_exam_marks(uuid, uuid, uuid, text, jsonb) from public, anon, authenticated;
revoke all on function public.save_official_exam_questions(uuid, uuid, jsonb) from public, anon, authenticated;
revoke all on function public.publish_official_exam(uuid, uuid) from public, anon, authenticated;
grant execute on function public.save_official_exam_marks(uuid, uuid, uuid, text, jsonb) to service_role;
grant execute on function public.save_official_exam_questions(uuid, uuid, jsonb) to service_role;
grant execute on function public.publish_official_exam(uuid, uuid) to service_role;
