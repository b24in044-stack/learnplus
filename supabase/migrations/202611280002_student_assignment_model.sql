begin;

-- Synchronize materialization and snapshot publication per learner.
create function private.lock_student_assignment_model() returns trigger
language plpgsql set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('student-assignment-model:' || new.student_id::text,0));
  return new;
end;
$$;
revoke all on function private.lock_student_assignment_model() from public, anon, authenticated, service_role;
create trigger serialize_assignment_model_evidence
before insert on private.assignment_learning_evidence
for each row execute function private.lock_student_assignment_model();

create function public.student_assignment_model(
  actor uuid, operation text, calculation_key text,
  expected_revision text default null, calculated_profile jsonb default null
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  scopes jsonb;
  observations jsonb;
  preferences jsonb;
  revision text;
  existing jsonb;
  model_status text;
  written_at timestamptz;
begin
  if not exists (select 1 from public.profiles p where p.id=actor and p.role='student' and p.is_approved) then
    raise exception 'Student model unavailable' using errcode='42501';
  end if;
  if operation is null or operation not in ('snapshot','save','fail') or calculation_key is null then
    raise exception 'Invalid profile operation' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('student-assignment-model:' || actor::text,0));

  select coalesce(jsonb_agg(jsonb_build_object('courseId',c.id,'subjectId',c.subject_id) order by c.id),'[]')
    into scopes from public.courses c where private.assignment_course_access(actor,c.id);
  select coalesce(jsonb_agg(to_jsonb(e) - 'assignment_record_id' order by e.assignment_number,e.question_id),'[]')
    into observations
    from private.assignment_learning_evidence e join public.student_agent_records a on a.id=e.assignment_record_id
    where e.student_id=actor and a.owner_id=actor and a.record_type='secure_assignments'
      and a.payload->>'analysisStatus'='COMPLETED' and private.assignment_evidence_eligible(a.payload)
      and private.assignment_course_access(actor,e.course_id);
  select case
      when jsonb_typeof(p.metadata->'learningPreferences')='array' then p.metadata->'learningPreferences'
      when jsonb_typeof(old.payload->'learningPreferences')='array' then old.payload->'learningPreferences'
      else '[]'::jsonb end into preferences
    from public.profiles p left join public.student_agent_records old
      on old.owner_id=p.id and old.record_type='learning_profiles' and old.legacy_id='current'
    where p.id=actor;
  revision := encode(sha256(convert_to(jsonb_build_array(scopes, observations, preferences, calculation_key)::text,'UTF8')),'hex');

  select r.payload into existing from public.student_agent_records r
    where r.owner_id=actor and r.record_type='learning_profiles' and r.legacy_id='trusted_assignment_model';
  model_status := case when existing->>'revision'=revision then existing->>'status' else 'PENDING' end;
  if operation='snapshot' then
    return jsonb_build_object('revision',revision,'status',model_status,'scopes',scopes,'evidence',observations,
      'preferences',preferences,'profile',case when model_status='COMPLETED' then existing->'profile' end);
  end if;
  if expected_revision is distinct from revision then return jsonb_build_object('status','STALE'); end if;
  if model_status='COMPLETED' then
    return jsonb_build_object('status','COMPLETED','profile',existing->'profile');
  end if;

  written_at := clock_timestamp();
  if operation='save' then
    if jsonb_typeof(calculated_profile) is distinct from 'object'
      or calculated_profile->>'studentId' is distinct from actor::text then
      raise exception 'Invalid calculated profile' using errcode='22023';
    end if;
    calculated_profile := calculated_profile || jsonb_build_object('lastUpdatedAt',written_at);
    model_status := 'COMPLETED';
  else
    calculated_profile := existing->'profile';
    model_status := 'FAILED';
  end if;
  insert into public.student_agent_records(owner_id,record_type,legacy_id,payload)
    values(actor,'learning_profiles','trusted_assignment_model',
      jsonb_build_object('revision',revision,'status',model_status,'profile',calculated_profile,'updatedAt',written_at))
    on conflict (owner_id,record_type,legacy_id) do update
      set payload=excluded.payload, updated_at=written_at;
  return jsonb_build_object('status',model_status,'profile',case when model_status='COMPLETED' then calculated_profile end);
end;
$$;
revoke all on function public.student_assignment_model(uuid,text,text,text,jsonb) from public, anon, authenticated;
grant execute on function public.student_assignment_model(uuid,text,text,text,jsonb) to service_role;

commit;
