create table public.attendance_policies (
  institution_id uuid primary key references public.institutions(id) on delete cascade,
  minimum_percentage numeric(5, 2) not null
    check (minimum_percentage > 0 and minimum_percentage <= 100),
  updated_by uuid not null references public.profiles(id) on delete restrict,
  updated_at timestamptz not null default now()
);

alter table public.attendance_policies enable row level security;
revoke all on table public.attendance_policies from anon, authenticated;
grant all on table public.attendance_policies to service_role;

alter table public.notifications drop constraint if exists notifications_type_check;
alter table public.notifications
  add constraint notifications_type_check
  check (type in ('announcement', 'assignment', 'feedback', 'result', 'schedule', 'system', 'attendance'));

create table public.attendance_session_topics (
  session_id uuid not null references public.attendance_sessions(id) on delete cascade,
  course_unit_id uuid not null references public.course_units(id) on delete restrict,
  verified_by uuid not null references public.profiles(id) on delete restrict,
  created_at timestamptz not null default now(),
  primary key (session_id, course_unit_id)
);

alter table public.attendance_session_topics enable row level security;
create policy attendance_session_topics_authorized_read
  on public.attendance_session_topics
  for select to authenticated
  using (
    exists (
      select 1
      from public.attendance_sessions s
      where s.id = session_id
        and (
          private.has_course_access(s.course_id)
          or private.can_manage_course(s.course_id)
        )
    )
  );
revoke all on table public.attendance_session_topics from anon, authenticated;
grant select on public.attendance_session_topics to authenticated;

create table public.attendance_shortage_state (
  student_id uuid not null references public.profiles(id) on delete cascade,
  course_id uuid not null references public.courses(id) on delete cascade,
  notified_at timestamptz not null default now(),
  primary key (student_id, course_id)
);

alter table public.attendance_shortage_state enable row level security;
revoke all on table public.attendance_shortage_state from anon, authenticated;
grant all on table public.attendance_shortage_state to service_role;

create or replace function public.set_attendance_session_topics(
  target_session_id uuid,
  target_course_unit_ids uuid[]
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  session_row public.attendance_sessions%rowtype;
  supplied_count integer;
begin
  select *
  into session_row
  from public.attendance_sessions
  where id = target_session_id
  for update;
  if not found
    or session_row.faculty_id <> (select auth.uid())
    or private.current_app_role() <> 'faculty'
    or not private.can_manage_course(session_row.course_id) then
    raise exception 'Only assigned faculty can map topics to this session'
      using errcode = '42501';
  end if;

  if target_course_unit_ids is null or cardinality(target_course_unit_ids) > 50 then
    raise exception 'Select no more than 50 course units' using errcode = '22023';
  end if;
  select count(distinct unit_id)
  into supplied_count
  from unnest(target_course_unit_ids) as units(unit_id);
  if supplied_count <> cardinality(target_course_unit_ids) then
    raise exception 'Duplicate course units are not allowed' using errcode = '22023';
  end if;
  if exists (
    select 1
    from unnest(target_course_unit_ids) as units(unit_id)
    where not exists (
      select 1
      from public.course_units cu
      where cu.id = units.unit_id
        and cu.course_id = session_row.course_id
    )
  ) then
    raise exception 'Every mapped unit must belong to this session course'
      using errcode = '22023';
  end if;

  delete from public.attendance_session_topics
  where session_id = target_session_id;
  insert into public.attendance_session_topics (session_id, course_unit_id, verified_by)
  select target_session_id, unit_id, (select auth.uid())
  from unnest(target_course_unit_ids) as units(unit_id);

  return jsonb_build_object(
    'sessionId', target_session_id,
    'courseUnitIds', to_jsonb(target_course_unit_ids)
  );
end;
$$;

revoke all on function public.set_attendance_session_topics(uuid, uuid[])
  from public, anon;
grant execute on function public.set_attendance_session_topics(uuid, uuid[])
  to authenticated;

create or replace function public.refresh_attendance_shortage_notifications(
  target_course_id uuid
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  course_row public.courses%rowtype;
  minimum_required numeric(5, 2);
  student_row record;
  total_sessions integer;
  attended_sessions integer;
  attendance_percentage numeric(5, 2);
  new_state_student_id uuid;
  notified_count integer := 0;
begin
  if private.current_app_role() <> 'faculty'
    or not private.can_manage_course(target_course_id) then
    raise exception 'Only assigned faculty can refresh attendance notifications'
      using errcode = '42501';
  end if;

  select *
  into course_row
  from public.courses
  where id = target_course_id;
  if not found then
    raise exception 'Course not found' using errcode = 'P0002';
  end if;
  select minimum_percentage
  into minimum_required
  from public.attendance_policies
  where institution_id = course_row.institution_id;
  if minimum_required is null then
    return 0;
  end if;

  for student_row in
    select e.student_id
    from public.enrollments e
    join public.profiles student on student.id = e.student_id
    where e.course_id = target_course_id
      and lower(e.status) in ('active', 'enrolled')
      and student.role = 'student'
      and private.student_matches_course_institution(e.student_id, target_course_id)
  loop
    select count(*),
      count(*) filter (where r.status in ('present', 'late', 'excused'))
    into total_sessions, attended_sessions
    from public.attendance_records r
    join public.attendance_sessions s on s.id = r.session_id
    where s.course_id = target_course_id
      and r.student_id = student_row.student_id;

    if total_sessions = 0 then
      delete from public.attendance_shortage_state
      where student_id = student_row.student_id and course_id = target_course_id;
      continue;
    end if;

    attendance_percentage := round(100.0 * attended_sessions / total_sessions, 2);
    if attendance_percentage < minimum_required then
      insert into public.attendance_shortage_state (student_id, course_id)
      values (student_row.student_id, target_course_id)
      on conflict do nothing
      returning student_id into new_state_student_id;
      if found then
        insert into public.notifications (
          recipient_id, institution_id, type, title, body, entity_type, entity_id
        )
        values (
          student_row.student_id,
          course_row.institution_id,
          'attendance',
          'Attendance below the required minimum',
          format(
            'Your attendance in %s is %s%%. The institutional minimum is %s%%. Review your attendance and contact your faculty member.',
            coalesce(nullif(course_row.code, ''), course_row.title),
            attendance_percentage,
            minimum_required
          ),
          'attendance_shortage',
          target_course_id
        );
        notified_count := notified_count + 1;
      end if;
    else
      delete from public.attendance_shortage_state
      where student_id = student_row.student_id and course_id = target_course_id;
    end if;
  end loop;

  return notified_count;
end;
$$;

revoke all on function public.refresh_attendance_shortage_notifications(uuid)
  from public, anon;
grant execute on function public.refresh_attendance_shortage_notifications(uuid)
  to authenticated;
