begin;
select plan(10);

insert into auth.users(id, email)
select ('72000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid,
       'synthetic-exam-' || n || '@example.test'
from generate_series(1, 66) as n;

update public.profiles set is_approved = true,
  role = case when id = '72000000-0000-4000-8000-000000000065' then 'faculty' else 'student' end
where id::text like '72000000-0000-4000-8000-%';

insert into public.courses(id, code, title, instructor_id, topics)
values ('72000000-0000-4000-8000-000000000100', 'SYN-EXAM', 'Synthetic class',
        '72000000-0000-4000-8000-000000000065', '[{"id":"routing","title":"Routing"}]');
insert into public.course_units(id, course_id, unit_number, title)
values ('72000000-0000-4000-8000-000000000101', '72000000-0000-4000-8000-000000000100', 1, 'Networks');
insert into public.enrollments(student_id, course_id, status)
select ('72000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid,
       '72000000-0000-4000-8000-000000000100', 'active'
from generate_series(1, 64) as n;
insert into public.official_examinations(id, course_id, created_by, title, examination_type, maximum_marks, request_key)
values ('72000000-0000-4000-8000-000000000102', '72000000-0000-4000-8000-000000000100',
        '72000000-0000-4000-8000-000000000065', 'Synthetic midterm', 'Internal', 10, gen_random_uuid());
insert into public.official_exam_questions(
  id, examination_id, question_number, question_text, maximum_marks, course_unit_id,
  topic_id, topic_title, mapping_confirmed, mapping_confirmed_by, mapping_confirmed_at
)
values (
  '72000000-0000-4000-8000-000000000103', '72000000-0000-4000-8000-000000000102',
  1, 'Explain routing.', 10, '72000000-0000-4000-8000-000000000101',
  'routing', 'Routing', true, '72000000-0000-4000-8000-000000000065', now()
);

create function pg_temp.exam_marks(include_topics boolean) returns jsonb language sql as $$
  select jsonb_agg(jsonb_build_object(
    'student_id', '72000000-0000-4000-8000-' || lpad(n::text, 12, '0'),
    'marks', case when n = 1 and not include_topics then 8 else 4 end,
    'question_marks', case when include_topics and n <> 2 then
      '[{"question_id":"72000000-0000-4000-8000-000000000103","marks":4}]'::jsonb else '[]'::jsonb end
  )) from generate_series(1, 64) as n;
$$;

select is((public.save_official_exam_marks('72000000-0000-4000-8000-000000000102',
  '72000000-0000-4000-8000-000000000065', '72000000-0000-4000-8000-000000000104', null,
  pg_temp.exam_marks(true))->>'savedCount')::integer, 64, 'imports a full synthetic class');
select is((select count(*)::int from public.official_exam_learning_evidence
  where examination_id = '72000000-0000-4000-8000-000000000102'), 0, 'drafts have no learning evidence');
select is((public.publish_official_exam('72000000-0000-4000-8000-000000000102',
  '72000000-0000-4000-8000-000000000065')->>'studentCount')::integer, 64, 'publishes the full class');
select is((select count(*)::int from public.official_exam_learning_evidence
  where examination_id = '72000000-0000-4000-8000-000000000102' and topic_evidence = '[]'),
  1, 'total-only marks have no topic evidence');
select is((select count(*)::int from public.tasks
  where legacy_collection = 'official_exam_review' and course_id = '72000000-0000-4000-8000-000000000100'),
  0, 'one examination never creates a topic recommendation');
insert into public.official_examinations(id, course_id, created_by, title, examination_type, maximum_marks, request_key)
values ('72000000-0000-4000-8000-000000000106', '72000000-0000-4000-8000-000000000100',
        '72000000-0000-4000-8000-000000000065', 'Synthetic second midterm', 'Internal', 10, gen_random_uuid());
insert into public.official_exam_questions(
  id, examination_id, question_number, question_text, maximum_marks, course_unit_id,
  topic_id, topic_title, mapping_confirmed, mapping_confirmed_by, mapping_confirmed_at
)
select ('72000000-0000-4000-8000-' || lpad((106+n)::text,12,'0'))::uuid,
  '72000000-0000-4000-8000-000000000106', n, 'Explain routing ' || n, 5,
  '72000000-0000-4000-8000-000000000101', 'routing', 'Routing', true,
  '72000000-0000-4000-8000-000000000065', now()
from generate_series(1,2) n;
select public.save_official_exam_marks('72000000-0000-4000-8000-000000000106',
  '72000000-0000-4000-8000-000000000065', '72000000-0000-4000-8000-000000000109', null,
  (select jsonb_agg(r || jsonb_build_object('question_marks',
    '[{"question_id":"72000000-0000-4000-8000-000000000107","marks":2},
      {"question_id":"72000000-0000-4000-8000-000000000108","marks":2}]'::jsonb))
   from jsonb_array_elements(pg_temp.exam_marks(true)) r));
select public.publish_official_exam('72000000-0000-4000-8000-000000000106',
  '72000000-0000-4000-8000-000000000065');
select is((select count(*)::int from public.tasks
  where legacy_collection = 'official_exam_review'
    and course_id = '72000000-0000-4000-8000-000000000100'
    and metadata->>'active' = 'true'), 63, 'creates tasks only for repeated confirmed topic evidence');
select is((public.save_official_exam_marks('72000000-0000-4000-8000-000000000102',
  '72000000-0000-4000-8000-000000000065', '72000000-0000-4000-8000-000000000104', null,
  pg_temp.exam_marks(true))->>'duplicate')::boolean, true, 'repeated import is idempotent');
select is((public.save_official_exam_marks('72000000-0000-4000-8000-000000000102',
  '72000000-0000-4000-8000-000000000065', '72000000-0000-4000-8000-000000000105', 'Synthetic correction',
  pg_temp.exam_marks(false))->>'savedCount')::integer, 64, 'corrects published results in one batch');
select is((select count(*)::int from public.tasks where legacy_collection = 'official_exam_review'
  and course_id = '72000000-0000-4000-8000-000000000100'
  and metadata->>'active' = 'true'), 0, 'corrections retire unsupported topic tasks');

set local role authenticated;
select set_config('request.jwt.claim.sub', '72000000-0000-4000-8000-000000000001', true);
select is((select count(*)::int from public.official_exam_learning_evidence
  where examination_id = '72000000-0000-4000-8000-000000000102'), 1, 'a student sees only their own evidence');
select * from finish();
rollback;
