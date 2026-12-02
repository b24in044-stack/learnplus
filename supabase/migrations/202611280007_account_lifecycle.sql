alter table public.profiles
  add column if not exists is_active boolean not null default true,
  add column if not exists roll_number text,
  add column if not exists employee_id text;

create unique index if not exists profiles_institution_roll_number_unique
  on public.profiles(institution_id, lower(trim(roll_number)))
  where institution_id is not null and roll_number is not null;

create unique index if not exists profiles_institution_employee_id_unique
  on public.profiles(institution_id, lower(trim(employee_id)))
  where institution_id is not null and employee_id is not null;

grant select (is_active, roll_number, employee_id) on public.profiles to authenticated;
grant update (is_active, roll_number, employee_id) on public.profiles to service_role;
