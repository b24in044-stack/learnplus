begin;

create function public.create_pilot_subject(target_institution uuid, actor uuid, target_branch uuid,
  subject_code text, subject_title text, subject_description text)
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
  if (select count(*) from public.courses c where c.institution_id = target_institution
    and c.branch_id = target_branch and c.status = 'active') >= 6 then
    raise exception 'The pilot class already has six active subjects' using errcode = '55000';
  end if;
  insert into public.subjects(department_id,code,title)
  values(scope.department_id,subject_code,subject_title) returning id into new_subject;
  insert into public.courses(institution_id,department_id,branch_id,subject_id,code,title,description)
  values(target_institution,scope.department_id,target_branch,new_subject,subject_code,subject_title,subject_description)
  returning id into new_course;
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
