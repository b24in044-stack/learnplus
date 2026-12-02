begin;
create index secure_assignment_history_cursor on public.student_agent_records
  (owner_id, ((payload->>'number')::bigint) desc)
  where record_type = 'secure_assignments';

create function public.secure_assignment_history(
  actor uuid, before_number bigint, page_size integer, subject_id uuid, evidence_status text
) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.profiles p where p.id=actor and p.role='student' and p.is_approved) then
    raise exception 'Access denied' using errcode='42501';
  end if;
  if page_size is null or page_size not between 1 and 100 or before_number <= 0 or
    (evidence_status is not null and evidence_status not in ('NOT_ELIGIBLE','PENDING','PROCESSING','COMPLETED','FAILED')) then
    raise exception 'Invalid history filter' using errcode='22023';
  end if;
  return coalesce((
    select jsonb_agg(private.assignment_summary(a) order by (a.payload->>'number')::bigint desc)
    from (
      select r.* from public.student_agent_records r
      where r.record_type='secure_assignments' and r.owner_id=actor
        and private.assignment_course_access(actor,r.course_id)
        and r.payload->>'status'='RESULTS_PUBLISHED'
        and (before_number is null or (r.payload->>'number')::bigint < before_number)
        and (subject_id is null or r.payload->>'subjectId'=subject_id::text)
        and (evidence_status is null or r.payload->>'analysisStatus'=evidence_status)
      order by (r.payload->>'number')::bigint desc limit page_size + 1
    ) a
  ), '[]');
end;
$$;
revoke all on function public.secure_assignment_history(uuid,bigint,integer,uuid,text) from public, anon, authenticated;
grant execute on function public.secure_assignment_history(uuid,bigint,integer,uuid,text) to service_role;
commit;
