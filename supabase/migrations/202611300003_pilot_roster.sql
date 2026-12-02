begin;

create table public.pilot_classes (
  institution_id uuid primary key references public.institutions(id),
  department_id uuid not null references public.departments(id),
  branch_id uuid not null references public.branches(id),
  academic_year text not null check (length(trim(academic_year)) between 1 and 40),
  semester text not null check (length(trim(semester)) between 1 and 40),
  section text not null check (length(trim(section)) between 1 and 40),
  updated_at timestamptz not null default now()
);

create table public.pilot_roster (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references public.pilot_classes(institution_id),
  email text not null check (email = lower(trim(email))),
  full_name text not null check (length(trim(full_name)) between 1 and 120),
  account_role text not null check (account_role in ('student','faculty')),
  institutional_id text not null check (length(trim(institutional_id)) between 1 and 64),
  course_ids uuid[] not null default '{}',
  auth_user_id uuid unique references auth.users(id),
  staged_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now(),
  unique (institution_id, email),
  check ((account_role = 'student' and cardinality(course_ids) = 0)
      or (account_role = 'faculty' and cardinality(course_ids) between 1 and 6))
);

create unique index pilot_roster_institutional_id_unique
  on public.pilot_roster(institution_id, account_role, lower(trim(institutional_id)));

alter table public.pilot_classes enable row level security;
alter table public.pilot_roster enable row level security;
revoke all on public.pilot_classes, public.pilot_roster from public, anon, authenticated;
grant select, insert, update on public.pilot_classes to service_role;
grant select, insert, update on public.pilot_roster to service_role;

create function private.update_pilot_class()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if (new.department_id, new.branch_id, new.academic_year, new.semester, new.section)
      is distinct from (old.department_id, old.branch_id, old.academic_year, old.semester, old.section) then
    if exists (select 1 from public.pilot_roster where institution_id = old.institution_id) then
      raise exception 'The class has a staged roster' using errcode = '55000';
    end if;
    new.updated_at := now();
  end if;
  return new;
end;
$$;
create trigger update_pilot_class before update on public.pilot_classes
for each row execute function private.update_pilot_class();

create function private.is_pilot_admin(target_institution uuid, actor uuid)
returns boolean language sql stable set search_path = ''
as $$
  select exists (
    select 1 from public.profiles p join public.institutions i on i.id = target_institution
    where p.id = actor and p.role = 'admin' and p.is_approved and p.is_active
      and (i.created_by = p.id or exists (
        select 1 from public.institution_admins m where m.institution_id = i.id and m.profile_id = p.id
      ))
  );
$$;

create function public.stage_pilot_roster(target_institution uuid, actor uuid, expected_scope timestamptz, roster jsonb)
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
    if exists(select 1 from unnest(entry.course_ids) as allocated(course_id)
      where not exists(select 1 from public.courses c where c.id = allocated.course_id
        and c.institution_id = target_institution and c.branch_id = scope.branch_id and c.status = 'active')
      or exists(select 1 from public.pilot_roster p where p.institution_id = target_institution
        and allocated.course_id = any(p.course_ids))) then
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

create function public.admit_pilot_user(target_institution uuid, roster_id uuid, actor uuid)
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
    roll_number = case when entry.account_role = 'student' then entry.institutional_id else p.roll_number end,
    employee_id = case when entry.account_role = 'faculty' then entry.institutional_id else p.employee_id end
  where p.id = account_id and p.role <> 'admin'
    and (p.institution_id is null or p.institution_id = target_institution)
    and lower(trim(p.email)) = entry.email;
  if not found then raise exception 'Profile is unavailable for admission' using errcode = '55000'; end if;

  if entry.account_role = 'student' then
    insert into public.enrollments(student_id,course_id,status)
    select account_id,c.id,'active' from public.courses c
    where c.institution_id = target_institution and c.branch_id = scope.branch_id and c.status = 'active'
      and not exists(select 1 from public.enrollments e where e.student_id = account_id and e.course_id = c.id)
    on conflict do nothing;
  else
    if exists(select 1 from unnest(entry.course_ids) as allocated(course_id) where not exists(
      select 1 from public.courses c where c.id = allocated.course_id and c.institution_id = target_institution
        and c.branch_id = scope.branch_id and c.status = 'active'
        and (c.instructor_id is null or c.instructor_id = account_id)
    )) then raise exception 'Course allocation requires reconciliation' using errcode = '55000'; end if;
    update public.courses set instructor_id = account_id where id = any(entry.course_ids)
      and institution_id = target_institution and branch_id = scope.branch_id and status = 'active'
      and (instructor_id is null or instructor_id = account_id);
    if (select count(*) from public.courses where id = any(entry.course_ids) and instructor_id = account_id)
      <> cardinality(entry.course_ids) then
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

commit;
