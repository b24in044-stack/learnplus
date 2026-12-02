create or replace function public.set_course_material_publication(target_document uuid, next_published boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  material_id uuid;
begin
  select m.id into material_id from public.course_materials m
  join public.documents d on d.id = m.document_id
  join public.courses c on c.id = m.course_id
  join public.profiles p on p.id = auth.uid()
  where m.document_id = target_document and m.owner_id = p.id and d.owner_id = p.id
    and m.bucket_id = 'course-materials' and d.bucket_id = m.bucket_id
    and d.object_path = m.object_path and d.course_id = c.id
    and c.instructor_id = p.id and c.institution_id = p.institution_id
    and p.role = 'faculty' and p.is_active and p.is_approved
  for update of m, d;
  if not found or next_published is null then
    raise exception 'Course material publication is not authorized' using errcode = '42501';
  end if;
  update public.course_materials
  set published = next_published,
      publication_status = case when next_published then 'published' else 'draft' end,
      published_at = case when next_published then coalesce(published_at, now()) else null end,
      updated_at = now()
  where id = material_id;
  update public.documents set published = next_published, updated_at = now()
  where id = target_document;
end;
$$;
revoke all on function public.set_course_material_publication(uuid,boolean) from public, anon;
grant execute on function public.set_course_material_publication(uuid,boolean) to authenticated;
