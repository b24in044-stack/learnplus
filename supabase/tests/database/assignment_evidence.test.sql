begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;
select plan(40);

insert into auth.users(id,email) values
 ('400a0000-0000-4000-a000-000000000001','evidence-owner@example.test'),
 ('400a0000-0000-4000-a000-000000000002','evidence-other@example.test');
update profiles set is_approved = true where id in
 ('400a0000-0000-4000-a000-000000000001','400a0000-0000-4000-a000-000000000002');
insert into subjects(id,title) values ('400a0000-0000-4000-a000-000000000010','Evidence fixture');
insert into courses(id,subject_id,code,title) values
 ('400a0000-0000-4000-a000-000000000020','400a0000-0000-4000-a000-000000000010','EV4A','Evidence fixture');
insert into enrollments(student_id,course_id,status) values
 ('400a0000-0000-4000-a000-000000000001','400a0000-0000-4000-a000-000000000020','active'),
 ('400a0000-0000-4000-a000-000000000002','400a0000-0000-4000-a000-000000000020','active');

create function pg_temp.lifecycle(operation text, content jsonb default '{}') returns jsonb
language sql as $$
  select public.secure_assignment('400a0000-0000-4000-a000-000000000001',operation,
    '400a0000-0000-4000-a000-000000000030','400a0000-0000-4000-a000-000000000020',content)
$$;
create function pg_temp.evidence(operation text, token uuid default null) returns jsonb
language sql as $$
  select public.assignment_learning_evidence('400a0000-0000-4000-a000-000000000001',operation,
    '400a0000-0000-4000-a000-000000000030',token)
$$;

select is(pg_temp.lifecycle('create','{
  "subjectId":"400a0000-0000-4000-a000-000000000010","subject":"Evidence fixture","difficulty":"Easy",
  "topics":[{"id":"loops","title":"Loops"}],"generation":{},
  "questions":[{"id":"400a0000-0000-4000-a000-000000000040","topicId":"loops","difficulty":"Easy",
    "question":"Which option?","options":[{"id":"A","text":"One"}],"correctOptionId":"A",
    "explanation":"One","maximumMarks":1}]
}') ->> 'status', 'GENERATED', 'Creates a generated attempt');
select throws_ok($$select pg_temp.evidence('claim')$$,'P0001','Assignment is not eligible','Generated work excluded');
select is(pg_temp.lifecycle('submit','{"revision":0,"responses":{"400a0000-0000-4000-a000-000000000040":"A"}}')->>'status',
  'SUBMITTED','Submits the attempt');
select throws_ok($$select pg_temp.evidence('claim')$$,'P0001','Assignment is not eligible','Unpublished completion excluded');
select is(pg_temp.lifecycle('publish')->>'analysisStatus','NOT_ELIGIBLE','Publication alone remains ineligible');
select throws_ok($$select pg_temp.evidence('claim')$$,'P0001','Assignment is not eligible','Unacknowledged result excluded');
select is(pg_temp.lifecycle('ack')->>'analysisStatus','PENDING','Acknowledgement queues eligible work');
select is(jsonb_array_length(pg_temp.evidence('eligible')),1,'Eligible listing returns the acknowledged assignment');
select throws_ok($$select pg_temp.evidence('read')$$,'P0001','Evidence is not ready','Evidence is unavailable before materialization');

create temporary table evidence_test_claims(kind text primary key, token uuid);
insert into evidence_test_claims values ('first',(pg_temp.evidence('claim') #>> '{}')::uuid);
select is(pg_temp.evidence('status'),'"PROCESSING"'::jsonb,'Claim sets PROCESSING');
select is(pg_temp.evidence('claim'),null::jsonb,'Second worker cannot acquire an active lease');
select is(pg_temp.evidence('fail',(select token from evidence_test_claims where kind='first')),
  '"FAILED"'::jsonb,'Claim owner records failure');
select is(pg_temp.lifecycle('get')->'result'->>'accuracy','100.00','Failure preserves published result');
insert into evidence_test_claims values ('second',(pg_temp.evidence('claim') #>> '{}')::uuid);
update private.assignment_evidence_claims c set leased_until = clock_timestamp() - interval '1 second'
  from public.student_agent_records a
  where a.id=c.assignment_record_id and a.legacy_id='400a0000-0000-4000-a000-000000000030';
insert into evidence_test_claims values ('third',(pg_temp.evidence('claim') #>> '{}')::uuid);
select throws_ok($$select pg_temp.evidence('complete',(select token from evidence_test_claims where kind='second'))$$,
  'P0001','Evidence claim is no longer active','Expired worker is fenced out');
select is(pg_temp.evidence('complete',(select token from evidence_test_claims where kind='third')),
  '"COMPLETED"'::jsonb,'Recovered processing completes');
select is(jsonb_array_length(pg_temp.evidence('read')),1,'Exactly one question row is materialized');
select is(pg_temp.evidence('read')->0->>'source','ai_generated_practice','Practice provenance stays separate');
select is(pg_temp.evidence('claim'),null::jsonb,'Completed processing cannot run twice');
select is(jsonb_array_length(public.assignment_learning_evidence('400a0000-0000-4000-a000-000000000001','by_topic',
  subject=>'400a0000-0000-4000-a000-000000000010',topic=>'loops')),1,'Subject-topic read returns trusted evidence');
select throws_ok($$select public.assignment_learning_evidence('400a0000-0000-4000-a000-000000000002','read',
  '400a0000-0000-4000-a000-000000000030')$$,'42501','Assignment unavailable','Other enrolled student cannot read evidence');
select throws_ok($$select pg_temp.lifecycle('analysis','{"status":"FAILED"}')$$,'42501',
  'Evidence processing requires a trusted claim','Legacy RPC cannot bypass claim status');
select ok(not has_function_privilege('authenticated','public.assignment_learning_evidence(uuid,text,uuid,uuid,uuid,text,bigint)','execute'),
  'Student role cannot call evidence RPC');
select ok(not has_table_privilege('authenticated','private.assignment_learning_evidence','insert'),
  'Student role cannot write evidence');
select ok(not has_table_privilege('authenticated','private.assignment_evidence_claims','update'),
  'Student role cannot change claims');
create function pg_temp.analysis(operation text, token uuid default null, stage text default null)
returns jsonb language sql as $$
  select public.learning_analysis_run(actor, operation, 'fixture', 
    public.student_assignment_model(actor,'snapshot','fixture')->>'revision', token,stage,'{}')
  from (select '400a0000-0000-4000-a000-000000000001'::uuid actor) fixture
$$;
select ok(not has_function_privilege('authenticated','public.learning_analysis_run(uuid,text,text,text,uuid,text,jsonb)','execute'),
  'Student role cannot call learning analysis RPC');
select ok(not has_table_privilege('authenticated','private.learning_analysis_runs','update'),
  'Student role cannot change analysis stages');
select is(pg_temp.analysis('read')->>'status','PENDING','New evidence revision is pending');
insert into evidence_test_claims values ('analysis-first',(pg_temp.analysis('claim')->>'token')::uuid);
select ok(not pg_temp.analysis('claim') ? 'token','Second analysis worker cannot acquire the active lease');
select is(pg_temp.analysis('fail',(select token from evidence_test_claims where kind='analysis-first'),'student_modeling')->>'status',
  'FAILED','Analysis stage failure persists');
select is(pg_temp.lifecycle('get')->'result'->>'accuracy','100.00','Analysis failure preserves publish grade');
insert into evidence_test_claims values ('analysis-second',(pg_temp.analysis('claim')->>'token')::uuid);
select is(pg_temp.analysis('stage',(select token from evidence_test_claims where kind='analysis-first'),'student_modeling')->>'status',
  'STALE','A failed worker cannot write after a new claim');
select throws_ok($$select pg_temp.analysis('finish',(select token from evidence_test_claims where kind='analysis-second'))$$,
  '22023','Invalid learning analysis transition','Partial analysis cannot be completed');
select is(pg_temp.analysis('stage',(select token from evidence_test_claims where kind='analysis-second'),'student_modeling')->>'status',
  'PROCESSING','New worker resumes the stage');
select ok(not pg_temp.analysis('read') ? 'token','Analysis reads exclude the lease token');
select ok(not has_function_privilege('authenticated','public.secure_assignment_history(uuid,bigint,integer,uuid,text)','execute'),
  'Browser roles cannot invoke the trusted history function');
select is(jsonb_array_length(public.secure_assignment_history('400a0000-0000-4000-a000-000000000002',
  null,25,null,null)),0,'Another enrolled student cannot see the assignment');

create function pg_temp.check_history(target integer) returns boolean language plpgsql as $$
declare
  actor constant uuid := '400a0000-0000-4000-a000-000000000001';
  assignment constant text := '400a0000-0000-4000-a000-000000000030';
  before_number bigint;
  page jsonb;
  received bigint[] := '{}';
  started timestamptz;
begin
  insert into public.student_agent_records (legacy_id,owner_id,course_id,record_type,payload)
  select gen_random_uuid()::text,actor,r.course_id,r.record_type,
    jsonb_set(r.payload,'{number}',to_jsonb(n))
  from public.student_agent_records r cross join generate_series(2,target) n
  where r.owner_id=actor and r.legacy_id=assignment
  on conflict do nothing;
  started := clock_timestamp();
  loop
    page := public.secure_assignment_history(actor,before_number,25,'400a0000-0000-4000-a000-000000000010','COMPLETED');
    received := received || array(select (value->>'number')::bigint from jsonb_array_elements(page) limit 25);
    exit when jsonb_array_length(page) <= 25;
    before_number := (page->24->>'number')::bigint;
  end loop;
  raise notice 'History % assignments, 25 per page: % ms', target,
    round(extract(epoch from clock_timestamp()-started)*1000,2);
  return received = array(select n::bigint from generate_series(target,1,-1) n)
    and not (page->0 ? 'questions' or page->0 ? 'result');
end;
$$;
select ok(pg_temp.check_history(100),'All 100 published assignments page in stable order');
select ok(pg_temp.check_history(500),'All 500 published assignments page in stable order');
select ok(pg_temp.check_history(1000),'All 1000 published assignments page in stable order');
update public.enrollments set status='withdrawn' where student_id='400a0000-0000-4000-a000-000000000001';
select is(jsonb_array_length(public.secure_assignment_history('400a0000-0000-4000-a000-000000000001',
  null,25,null,null)),0,'Course withdrawal immediately removes history access');
select * from finish();
rollback;
