begin;

alter table public.pilot_roster
  alter column institutional_id drop not null;

alter table public.pilot_roster
  add constraint pilot_roster_role_identifier_check
  check (account_role <> 'student' or institutional_id is not null);

create table public.pilot_class_courses (
  institution_id uuid not null references public.pilot_classes(institution_id) on delete cascade,
  course_id uuid not null references public.courses(id) on delete cascade,
  created_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now(),
  primary key (institution_id, course_id),
  unique (course_id)
);

alter table public.pilot_class_courses enable row level security;
revoke all on public.pilot_class_courses from public, anon, authenticated;
grant select, insert, update, delete on public.pilot_class_courses to service_role;

create or replace function private.update_pilot_class()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if (new.department_id, new.branch_id, new.academic_year, new.semester, new.section)
      is distinct from (old.department_id, old.branch_id, old.academic_year, old.semester, old.section) then
    if exists (select 1 from public.pilot_roster where institution_id = old.institution_id)
       or exists (select 1 from public.pilot_class_courses where institution_id = old.institution_id) then
      raise exception 'The class has a staged roster or associated courses' using errcode = '55000';
    end if;
    new.updated_at := now();
  end if;
  return new;
end;
$$;

do $$
begin
  if exists (
    select 1
    from public.pilot_roster p
    cross join lateral unnest(p.course_ids) as allocated(course_id)
    left join public.pilot_classes pc on pc.institution_id = p.institution_id
    left join public.courses c on c.id = allocated.course_id
    where pc.institution_id is null or c.id is null
      or c.institution_id is distinct from p.institution_id
      or c.branch_id is distinct from pc.branch_id
  ) then
    raise exception 'Reconcile existing pilot faculty allocations before applying course scoping';
  end if;
end;
$$;

insert into public.pilot_class_courses(institution_id, course_id, created_by)
select distinct p.institution_id, allocated.course_id, p.staged_by
from public.pilot_roster p
cross join lateral unnest(p.course_ids) as allocated(course_id)
on conflict (institution_id, course_id) do nothing;

create or replace function public.stage_pilot_roster(
  target_institution uuid,
  actor uuid,
  expected_scope timestamptz,
  roster jsonb
)
returns void language plpgsql set search_path = ''
as $$
declare
  scope public.pilot_classes%rowtype;
  entry record;
begin
  if not private.is_pilot_admin(target_institution, actor) then
    raise exception 'Institution administration required' using errcode = '42501';
  end if;
  select * into scope from public.pilot_classes where institution_id = target_institution for update;
  if not found or scope.updated_at is distinct from expected_scope then
    raise exception 'Class scope changed' using errcode = '55000';
  end if;
  if jsonb_typeof(roster) is distinct from 'array' or jsonb_array_length(roster) not between 1 and 100 then
    raise exception 'Invalid roster size' using errcode = '22023';
  end if;
  for entry in select * from jsonb_to_recordset(roster) as r(
    email text, full_name text, institutional_id text, account_role text, course_ids uuid[]
  ) loop
    if exists (
      select 1
      from unnest(entry.course_ids) as allocated(course_id)
      where not exists (
        select 1
        from public.pilot_class_courses pcc
        join public.courses c on c.id = pcc.course_id
        where pcc.institution_id = target_institution and pcc.course_id = allocated.course_id
          and c.institution_id = target_institution and c.branch_id = scope.branch_id and c.status = 'active'
      )
      or exists (
        select 1 from public.pilot_roster p
        where p.institution_id = target_institution and allocated.course_id = any(p.course_ids)
      )
    ) then
      raise exception 'Course allocation is unavailable' using errcode = '55000';
    end if;
    insert into public.pilot_roster(institution_id,email,full_name,account_role,institutional_id,course_ids,staged_by)
    values(target_institution,entry.email,entry.full_name,entry.account_role,entry.institutional_id,entry.course_ids,actor);
  end loop;
  insert into public.audit_logs(institution_id,actor_id,action,entity_type,entity_id,details)
  values(target_institution,actor,'pilot.roster_staged','institution',target_institution,
         jsonb_build_object('count',jsonb_array_length(roster)));
end;
$$;
revoke all on function public.stage_pilot_roster(uuid,uuid,timestamptz,jsonb) from public, anon, authenticated;
grant execute on function public.stage_pilot_roster(uuid,uuid,timestamptz,jsonb) to service_role;

create or replace function public.admit_pilot_user(target_institution uuid, roster_id uuid, actor uuid)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  scope public.pilot_classes%rowtype;
  entry public.pilot_roster%rowtype;
  account_id uuid;
begin
  if not private.is_pilot_admin(target_institution, actor) then
    raise exception 'Institution administration required' using errcode = '42501';
  end if;
  select * into scope from public.pilot_classes where institution_id = target_institution for update;
  select * into entry from public.pilot_roster
    where id = roster_id and institution_id = target_institution for update;
  if not found then raise exception 'Roster entry unavailable' using errcode = 'P0002'; end if;
  if entry.auth_user_id is not null then return; end if;
  select u.id into account_id from auth.users u
    where lower(trim(u.email)) = entry.email and u.email_confirmed_at is not null
      and u.invited_at is not null and u.deleted_at is null;
  if not found then raise exception 'Accept the individual Auth invitation first' using errcode = '55000'; end if;

  update public.profiles p set
    institution_id = target_institution, branch_id = scope.branch_id, department_id = scope.department_id,
    role = entry.account_role, full_name = entry.full_name, is_active = true, is_approved = true,
    roll_number = case when entry.account_role = 'student' then entry.institutional_id else p.roll_number end
  where p.id = account_id and p.role <> 'admin'
    and (p.institution_id is null or p.institution_id = target_institution)
    and lower(trim(p.email)) = entry.email;
  if not found then raise exception 'Profile is unavailable for admission' using errcode = '55000'; end if;

  if entry.account_role = 'student' then
    insert into public.enrollments(student_id,course_id,status)
    select account_id,c.id,'active'
    from public.pilot_class_courses pcc
    join public.courses c on c.id = pcc.course_id
    where pcc.institution_id = target_institution and c.institution_id = target_institution
      and c.branch_id = scope.branch_id and c.status = 'active'
      and not exists(select 1 from public.enrollments e where e.student_id = account_id and e.course_id = c.id)
    on conflict do nothing;
  else
    if exists(
      select 1 from unnest(entry.course_ids) as allocated(course_id)
      where not exists(
        select 1 from public.pilot_class_courses pcc
        join public.courses c on c.id = pcc.course_id
        where pcc.institution_id = target_institution and pcc.course_id = allocated.course_id
          and c.institution_id = target_institution and c.branch_id = scope.branch_id and c.status = 'active'
          and (c.instructor_id is null or c.instructor_id = account_id)
      )
    ) then
      raise exception 'Course allocation requires reconciliation' using errcode = '55000';
    end if;
    update public.courses c set instructor_id = account_id
    from public.pilot_class_courses pcc
    where pcc.institution_id = target_institution and pcc.course_id = c.id
      and c.id = any(entry.course_ids) and c.institution_id = target_institution
      and c.branch_id = scope.branch_id and c.status = 'active'
      and (c.instructor_id is null or c.instructor_id = account_id);
    if (
      select count(*) from public.courses c
      join public.pilot_class_courses pcc on pcc.course_id = c.id
      where pcc.institution_id = target_institution and c.id = any(entry.course_ids)
        and c.instructor_id = account_id
    ) <> cardinality(entry.course_ids) then
      raise exception 'Course allocation changed' using errcode = '55000';
    end if;
  end if;
  update public.pilot_roster set auth_user_id = account_id where id = entry.id;
  insert into public.audit_logs(institution_id,actor_id,action,entity_type,entity_id)
  values(target_institution,actor,'pilot.account_admitted','profile',account_id);
end;
$$;
revoke all on function public.admit_pilot_user(uuid,uuid,uuid) from public, anon, authenticated;
grant execute on function public.admit_pilot_user(uuid,uuid,uuid) to service_role;

create function public.set_pilot_faculty_employee_id(
  target_institution uuid,
  roster_id uuid,
  actor uuid,
  verified_employee_id text
)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  entry public.pilot_roster%rowtype;
  profile public.profiles%rowtype;
  normalized_employee_id text := trim(verified_employee_id);
begin
  if not private.is_pilot_admin(target_institution, actor) then
    raise exception 'Institution administration required' using errcode = '42501';
  end if;
  if normalized_employee_id is null or length(normalized_employee_id) not between 1 and 64
     or normalized_employee_id ~ '[[:cntrl:]]' then
    raise exception 'A verified employee identifier of 1 to 64 characters is required' using errcode = '22023';
  end if;
  select * into entry from public.pilot_roster
    where id = roster_id and institution_id = target_institution and account_role = 'faculty'
    for update;
  if not found or entry.auth_user_id is null then
    raise exception 'Admitted faculty roster entry unavailable' using errcode = 'P0002';
  end if;
  select * into profile from public.profiles
    where id = entry.auth_user_id and institution_id = target_institution and role = 'faculty'
    for update;
  if not found then raise exception 'Faculty profile unavailable' using errcode = 'P0002'; end if;
  if profile.employee_id is not null then
    raise exception 'An employee identifier is already assigned and cannot be overwritten' using errcode = '55000';
  end if;
  update public.profiles set employee_id = normalized_employee_id
    where id = entry.auth_user_id and employee_id is null;
  if not found then raise exception 'Faculty profile changed; reload and retry' using errcode = '55000'; end if;
  insert into public.audit_logs(institution_id,actor_id,action,entity_type,entity_id,details)
  values(target_institution,actor,'pilot.faculty_employee_id_verified','profile',entry.auth_user_id,
         jsonb_build_object('employee_id_set',true));
end;
$$;
revoke all on function public.set_pilot_faculty_employee_id(uuid,uuid,uuid,text) from public, anon, authenticated;
grant execute on function public.set_pilot_faculty_employee_id(uuid,uuid,uuid,text) to service_role;

create or replace function public.create_pilot_subject(
  target_institution uuid,
  actor uuid,
  target_branch uuid,
  subject_code text,
  subject_title text,
  subject_description text
)
returns integer language plpgsql set search_path = ''
as $$
declare
  scope public.pilot_classes%rowtype;
  new_subject uuid;
  new_course uuid;
  enrolled integer;
begin
  if not private.is_pilot_admin(target_institution, actor) then
    raise exception 'Institution administration required' using errcode = '42501';
  end if;
  select * into scope from public.pilot_classes where institution_id = target_institution for update;
  if not found or scope.branch_id is distinct from target_branch then
    raise exception 'Create the pilot class and choose its branch first' using errcode = '55000';
  end if;
  if exists(select 1 from public.courses c where c.institution_id = target_institution
    and c.branch_id = target_branch and lower(trim(c.code)) = lower(trim(subject_code))) then
    raise exception 'Subject code is already in use for this branch' using errcode = '23505';
  end if;
  if (
    select count(*)
    from public.pilot_class_courses pcc
    join public.courses c on c.id = pcc.course_id
    where pcc.institution_id = target_institution and c.branch_id = target_branch and c.status = 'active'
  ) >= 6 then
    raise exception 'The pilot class already has six active subjects' using errcode = '55000';
  end if;
  insert into public.subjects(department_id,code,title)
  values(scope.department_id,subject_code,subject_title) returning id into new_subject;
  insert into public.courses(institution_id,department_id,branch_id,subject_id,code,title,description)
  values(target_institution,scope.department_id,target_branch,new_subject,subject_code,subject_title,subject_description)
  returning id into new_course;
  insert into public.pilot_class_courses(institution_id,course_id,created_by)
  values(target_institution,new_course,actor);
  insert into public.enrollments(student_id,course_id,status)
  select p.auth_user_id,new_course,'active' from public.pilot_roster p
  join public.profiles account on account.id = p.auth_user_id
  where p.institution_id = target_institution and p.account_role = 'student'
    and account.is_active and account.is_approved;
  get diagnostics enrolled = row_count;
  insert into public.audit_logs(institution_id,actor_id,action,entity_type,entity_id,details)
  values(target_institution,actor,'pilot.subject_created','course',new_course,jsonb_build_object('enrolled',enrolled));
  return enrolled;
end;
$$;
revoke all on function public.create_pilot_subject(uuid,uuid,uuid,text,text,text) from public, anon, authenticated;
grant execute on function public.create_pilot_subject(uuid,uuid,uuid,text,text,text) to service_role;

commit;
