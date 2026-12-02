begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;
select plan(17);

insert into auth.users(id,email) values
 ('400b0000-0000-4000-a000-000000000001','model-owner@example.test'),
 ('400b0000-0000-4000-a000-000000000002','model-other@example.test');
update profiles set is_approved=true where id in
 ('400b0000-0000-4000-a000-000000000001','400b0000-0000-4000-a000-000000000002');
insert into subjects(id,title) values ('400b0000-0000-4000-a000-000000000010','Model fixture');
insert into courses(id,subject_id,code,title) values
 ('400b0000-0000-4000-a000-000000000020','400b0000-0000-4000-a000-000000000010','MD4B','Model fixture');
insert into enrollments(student_id,course_id,status) values
 ('400b0000-0000-4000-a000-000000000001','400b0000-0000-4000-a000-000000000020','active'),
 ('400b0000-0000-4000-a000-000000000002','400b0000-0000-4000-a000-000000000020','active');
insert into student_agent_records(owner_id,record_type,legacy_id,payload)
 values ('400b0000-0000-4000-a000-000000000001','learning_profiles','current',
   '{"learningPreferences":["Examples"],"legacyMarker":true}');

create function pg_temp.model(op text, revision text default null, body jsonb default null)
returns jsonb language sql as $$
  select public.student_assignment_model('400b0000-0000-4000-a000-000000000001',op,'fixture-v1',revision,body)
$$;
create function pg_temp.attempt(op text, body jsonb default '{}')
returns jsonb language sql as $$
  select public.secure_assignment('400b0000-0000-4000-a000-000000000001',op,
    '400b0000-0000-4000-a000-000000000030','400b0000-0000-4000-a000-000000000020',body)
$$;
create function pg_temp.evidence(op text, token uuid default null)
returns jsonb language sql as $$
  select public.assignment_learning_evidence('400b0000-0000-4000-a000-000000000001',op,
    '400b0000-0000-4000-a000-000000000030',token)
$$;

select is(jsonb_array_length(pg_temp.model('snapshot')->'evidence'),0,'No grading evidence yet');
select is(pg_temp.model('snapshot')->'preferences','["Examples"]'::jsonb,'Reads only recorded preferences');
create temporary table model_test_versions(label text primary key, revision text, token uuid);
insert into model_test_versions values ('initial',pg_temp.model('snapshot')->>'revision',null);

do $$
begin
  perform pg_temp.attempt('create','{
    "subjectId":"400b0000-0000-4000-a000-000000000010","subject":"Model fixture","difficulty":"Easy",
    "topics":[{"id":"loops","title":"Loops"}],"generation":{},
    "questions":[{"id":"400b0000-0000-4000-a000-000000000040","topicId":"loops","difficulty":"Easy",
      "question":"Which option?","options":[{"id":"A","text":"One"}],"correctOptionId":"A",
      "explanation":"One","maximumMarks":1}]
  }');
  perform pg_temp.attempt('submit','{"revision":0,"responses":{"400b0000-0000-4000-a000-000000000040":"A"}}');
  perform pg_temp.attempt('publish');
end; $$;
select is(jsonb_array_length(pg_temp.model('snapshot')->'evidence'),0,'Published but unacknowledged results excluded');
do $$ begin perform pg_temp.attempt('ack'); end $$;
select is(jsonb_array_length(pg_temp.model('snapshot')->'evidence'),0,'Acknowledged but not materialized results excluded');
insert into model_test_versions values ('claimed',null,(pg_temp.evidence('claim') #>> '{}')::uuid);
do $$ begin
  perform pg_temp.evidence('complete',(select token from model_test_versions where label='claimed'));
end $$;
insert into model_test_versions values ('current',pg_temp.model('snapshot')->>'revision',null);

select is(jsonb_array_length(pg_temp.model('snapshot')->'evidence'),1,'Committed materialized evidence visible');
select is(pg_temp.model('save',(select revision from model_test_versions where label='initial'),
  '{"studentId":"400b0000-0000-4000-a000-000000000001"}')->>'status','STALE','Stale worker cannot save');
select is(pg_temp.model('fail',(select revision from model_test_versions where label='current'))->>'status',
  'FAILED','Profile failure tracked independently');
select is(pg_temp.attempt('get')->'result'->>'accuracy','100.00','Profile failure preserves published grades');
select is(pg_temp.evidence('status'),'"COMPLETED"'::jsonb,'Profile failure preserves evidence status');
select is(pg_temp.model('save',(select revision from model_test_versions where label='current'),
  '{"studentId":"400b0000-0000-4000-a000-000000000001","fixtureCount":1}')->>'status',
  'COMPLETED','Valid profile retry publishes');
select is(pg_temp.model('save',(select revision from model_test_versions where label='current'),
  '{"studentId":"400b0000-0000-4000-a000-000000000001","fixtureCount":99}')->'profile'->>'fixtureCount',
  '1','A second publication for the same revision preserves the first result');
select is(pg_temp.model('fail',(select revision from model_test_versions where label='current'))->>'status',
  'COMPLETED','Late failure preserves the completed profile');
select is(jsonb_array_length(public.student_assignment_model('400b0000-0000-4000-a000-000000000002',
  'snapshot','fixture-v1')->'evidence'),0,'Another enrolled student cannot see the owner evidence');
select ok(not has_function_privilege('authenticated','public.student_assignment_model(uuid,text,text,text,jsonb)','execute'),
  'Database clients cannot invoke trusted profile writes');
select ok(not has_column_privilege('authenticated','public.student_agent_records','payload','update'),
  'Database clients cannot change the stored profile');
update enrollments set status='withdrawn' where student_id='400b0000-0000-4000-a000-000000000001';
select is(pg_temp.model('snapshot')->'profile','null'::jsonb,'Withdrawal invalidates the cached profile');
select is(jsonb_array_length(pg_temp.model('snapshot')->'evidence'),0,'Withdrawn course evidence no longer disclosed');
select * from finish();
rollback;
