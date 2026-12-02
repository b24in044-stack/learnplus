\set ON_ERROR_STOP on
do $$
begin
  if (select count(*) from public.student_agent_records) <> 2 then raise exception 'Legacy rows changed'; end if;
  if has_column_privilege('authenticated','public.student_agent_records','payload','select')
     or has_column_privilege('authenticated','public.student_agent_records','payload','update')
     or has_column_privilege('authenticated','public.student_progress','mastery_score','update')
     or has_column_privilege('authenticated','public.learning_path_nodes','mastery_score','update')
     or has_function_privilege('authenticated','public.secure_assignment(uuid,text,uuid,uuid,jsonb)','execute')
     or has_function_privilege('authenticated','public.record_concept_mastery_evidence(uuid,text,text,boolean,text)','execute')
  then raise exception 'Legacy or new grant remains exposed'; end if;
end $$;

set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
do $$
begin
  begin execute 'select payload from public.student_agent_records'; raise exception 'Raw payload allowed';
  exception when insufficient_privilege then null; end;
  begin execute 'update public.student_agent_records set payload = ''{}'''; raise exception 'Evidence update allowed';
  exception when insufficient_privilege then null; end;
  if public.read_legacy_agent_records('practice_assessments', 10) <> '[]'
     or jsonb_array_length(public.read_legacy_agent_records('concept_mastery',10)) <> 1
  then raise exception 'Legacy projection failed'; end if;
end $$;
reset role;
set role service_role;
do $$
declare
  owner_id constant uuid := '00000000-0000-0000-0000-000000000001';
  other_id constant uuid := '00000000-0000-0000-0000-000000000002';
  course constant uuid := '00000000-0000-0000-0000-000000000030';
  attempt constant uuid := '00000000-0000-0000-0000-000000000040';
  other_attempt constant uuid := '00000000-0000-0000-0000-000000000041';
  generation constant jsonb := '{"subjectId":"00000000-0000-0000-0000-000000000020","subject":"Computing","topics":[],"difficulty":"Easy","generation":{"difficulty":"Easy","questionCount":2,"topicIds":[]},"questions":[{"id":"00000000-0000-0000-0000-000000000050","question":"Which option?","options":[{"id":"A","text":"First"},{"id":"B","text":"Second"},{"id":"C","text":"Third"},{"id":"D","text":"Fourth"}],"correctOptionId":"B","maximumMarks":1,"explanation":"Second","topicId":null},{"id":"00000000-0000-0000-0000-000000000051","question":"Choose one.","options":[{"id":"A","text":"First"},{"id":"B","text":"Second"},{"id":"C","text":"Third"},{"id":"D","text":"Fourth"}],"correctOptionId":"C","maximumMarks":1,"explanation":"Third","topicId":null}]}';
  submission constant jsonb := '{"revision":1,"responses":{"00000000-0000-0000-0000-000000000050":"B"}}';
  v jsonb;
  published jsonb;
  acknowledged jsonb;
begin
  if jsonb_array_length(public.secure_assignment(other_id,'catalog')) <> 0 then
    raise exception 'Cross-tenant enrollment allowed';
  end if;
  v := public.secure_assignment(owner_id,'create',attempt,course,generation);
  if v->>'status' <> 'GENERATED' or (v->'questions'->0) ? 'correctOptionId'
     or (v->'questions'->0) ? 'explanation' or v->'result' <> 'null' then raise exception 'Key leakage'; end if;
  if v <> public.secure_assignment(owner_id,'lookup',attempt,course,generation) then raise exception 'Lookup changed'; end if;
  if public.secure_assignment(owner_id,'create',other_attempt,course,generation)->>'number' <> '2' then
    raise exception 'Numbering failed';
  end if;
  begin perform public.secure_assignment(other_id,'get',attempt); raise exception 'Other student read allowed';
  exception when insufficient_privilege then null; end;
  begin perform public.secure_assignment(owner_id,'ack',attempt); raise exception 'Unpublished acknowledgement accepted';
  exception when raise_exception then
    if sqlerrm <> 'Result unavailable' then raise; end if;
  end;
  v := public.secure_assignment(owner_id,'draft',attempt,null,'{"revision":0,"responses":{}}');
  if v->>'status' <> 'IN_PROGRESS' then raise exception 'Draft state invalid'; end if;
  begin perform public.secure_assignment(owner_id,'submit',attempt,null,
    '{"revision":1,"responses":{"00000000-0000-0000-0000-000000000050":"Z"}}');
    raise exception 'Invalid option accepted';
  exception when invalid_parameter_value then null; end;
  v := public.secure_assignment(owner_id,'submit',attempt,null,submission);
  if v->>'status' <> 'SUBMITTED' or v->'result' <> 'null' then raise exception 'Early result'; end if;
  begin perform public.secure_assignment(owner_id,'draft',attempt,null,submission); raise exception 'Post-submit edit allowed';
  exception when raise_exception then
    if sqlerrm <> 'Assignment responses are locked' then raise; end if;
  end;
  published := public.secure_assignment(owner_id,'publish',attempt);
  if published->>'status' <> 'RESULTS_PUBLISHED' or published->>'analysisStatus' <> 'NOT_ELIGIBLE'
     or published->'result'->>'correct' <> '1' or published->'result'->>'incorrect' <> '0'
     or published->'result'->>'unanswered' <> '1' or (published->>'accuracy')::numeric <> 50
     or published->'result'->'questions'->0->>'correctOptionId' <> 'B'
  then raise exception 'Incorrect result %', published; end if;
  if published <> public.secure_assignment(owner_id,'submit',attempt,null,submission)
     or published <> public.secure_assignment(owner_id,'publish',attempt) then raise exception 'Replay changed result'; end if;
  begin perform public.secure_assignment(owner_id,'evidence',attempt); raise exception 'Evidence available before acknowledgement';
  exception when raise_exception then
    if sqlerrm <> 'Result has not been acknowledged' then raise; end if;
  end;
  acknowledged := public.secure_assignment(owner_id,'ack',attempt);
  if acknowledged->>'analysisStatus' <> 'PENDING' or acknowledged <> public.secure_assignment(owner_id,'ack',attempt)
     or public.secure_assignment(owner_id,'evidence',attempt)->>'provenance' <> 'server_graded_ai_practice_v1'
  then raise exception 'Acknowledgement or evidence violated boundary'; end if;
  perform public.secure_assignment(owner_id,'analysis',attempt,null,'{"status":"PROCESSING"}');
  v := public.secure_assignment(owner_id,'analysis',attempt,null,'{"status":"FAILED"}');
  if v->'result' <> published->'result' or v->>'analysisStatus' <> 'FAILED' then raise exception 'Analysis modified result'; end if;
end $$;
reset role;
