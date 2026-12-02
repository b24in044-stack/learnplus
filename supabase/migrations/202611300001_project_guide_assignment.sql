create or replace function private.enforce_project_guide()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  previous_guide uuid;
begin
  if tg_op = 'UPDATE' then
    previous_guide := old.guide_id;
    if new.guide_id is not distinct from old.guide_id
       and new.course_id is not distinct from old.course_id
       and new.institution_id is not distinct from old.institution_id
       and new.created_by is not distinct from old.created_by then
      return new;
    end if;
  end if;
  if actor is null or (new.guide_id is null and previous_guide is null) then
    return new;
  end if;
  if not exists (
    select 1 from public.profiles p where p.id = actor
      and p.institution_id = new.institution_id and p.is_active and p.is_approved
      and (p.role = 'admin' or (p.role = 'student' and p.id = new.created_by))
  ) or (tg_op = 'UPDATE' and (
    new.institution_id is distinct from old.institution_id
    or new.created_by is distinct from old.created_by
    or new.course_id is distinct from old.course_id
  )) or not exists (
    select 1 from public.courses c
    join public.profiles f on f.id = c.instructor_id
    join public.enrollments e on e.course_id = c.id and e.student_id = new.created_by
    where c.id = new.course_id and c.institution_id = new.institution_id
      and c.status = 'active' and e.status in ('active', 'enrolled')
      and f.id = new.guide_id and f.institution_id = new.institution_id
      and f.role = 'faculty' and f.is_active and f.is_approved
  ) then
    raise exception 'The selected guide is not eligible for this project' using errcode = '42501';
  end if;

  insert into public.audit_logs(institution_id,actor_id,action,entity_type,entity_id,details)
  values (new.institution_id,actor,'project.guide_assigned','project',new.id,
    jsonb_build_object('previous_guide_id',previous_guide,'guide_id',new.guide_id));

  insert into public.notifications(recipient_id,institution_id,type,title,body,entity_type,entity_id)
  select recipient,new.institution_id,'system','Project guide updated',
    'The guide assignment for ' || left(new.title,200) || ' was updated.', 'project',new.id
  from (select distinct unnest(array[new.guide_id,new.created_by,previous_guide]) as recipient) recipients
  where recipient is not null and recipient <> actor
  on conflict do nothing;
  return new;
end;
$$;

create trigger enforce_project_guide
before insert or update of guide_id, course_id, institution_id, created_by on public.projects
for each row execute function private.enforce_project_guide();

create or replace function public.assign_project_guide(target_project uuid, target_guide uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.projects p set guide_id = target_guide, updated_at = now()
  where p.id = target_project and target_guide is not null
    and exists (
      select 1 from public.profiles a where a.id = auth.uid()
        and a.institution_id = p.institution_id and a.is_active and a.is_approved
        and (a.role = 'admin' or (a.role = 'student' and a.id = p.created_by))
    );
  if not found then
    raise exception 'Project guide assignment is not authorized' using errcode = '42501';
  end if;
end;
$$;
revoke all on function public.assign_project_guide(uuid,uuid) from public, anon;
grant execute on function public.assign_project_guide(uuid,uuid) to authenticated;
