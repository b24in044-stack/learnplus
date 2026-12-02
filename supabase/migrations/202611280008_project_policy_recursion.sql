begin;

-- A policy on project_members already reads projects. Resolve the reverse
-- membership lookup in a narrowly scoped function to avoid expanding both policies.
create function private.is_current_project_member(project uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1
    from public.project_members m
    join public.projects p on p.id=m.project_id
    where m.project_id=project
      and m.student_id=(select auth.uid())
      and p.institution_id=private.current_institution_id()
  );
$$;
revoke all on function private.is_current_project_member(uuid) from public, anon;
grant execute on function private.is_current_project_member(uuid) to authenticated;

alter policy projects_access on public.projects using (
  institution_id = (select institution_id from public.profiles where id=(select auth.uid()))
  and (
    created_by=(select auth.uid())
    or guide_id=(select auth.uid())
    or private.is_current_project_member(projects.id)
    or (select role from public.profiles where id=(select auth.uid()))='admin'
  )
);
commit;
