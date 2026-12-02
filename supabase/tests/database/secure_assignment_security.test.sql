begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;
select plan(12);

select ok(not has_column_privilege('authenticated','public.student_agent_records','payload','select'), 'Students cannot read raw practice payloads');
select ok(not has_column_privilege('authenticated','public.student_agent_records','payload','update'), 'Students cannot update derived evidence');
select ok(not has_column_privilege('authenticated','public.student_agent_records','payload','insert'), 'Students cannot insert derived evidence');
select ok(not has_table_privilege('authenticated','public.student_agent_records','delete'), 'Students cannot delete derived evidence');
select ok(not has_column_privilege('authenticated','public.student_progress','mastery_score','update'), 'Students cannot update derived progress');
select ok(not has_column_privilege('authenticated','public.learning_path_nodes','mastery_score','update'), 'Students cannot update learning-path mastery');
select ok(not has_function_privilege('authenticated','public.record_concept_mastery_evidence(uuid,text,text,boolean,text)','execute'), 'Legacy mastery writer is disabled');
select ok(not has_function_privilege('authenticated','public.record_ai_learning_activity(uuid,text,text)','execute'), 'Legacy activity writer is disabled');
select ok(not has_function_privilege('anon','public.secure_assignment(uuid,text,uuid,uuid,jsonb)','execute'), 'Anonymous assignment RPC calls are denied');
select ok(not has_function_privilege('authenticated','public.secure_assignment(uuid,text,uuid,uuid,jsonb)','execute'), 'Direct assignment RPC calls by user JWTs are denied');
select ok(has_function_privilege('service_role','public.secure_assignment(uuid,text,uuid,uuid,jsonb)','execute'), 'Trusted backend can call assignment RPC');
select ok(has_function_privilege('authenticated','public.read_legacy_agent_records(text,integer)','execute'), 'Authorized legacy summaries use a scoped projection');

select * from finish();
rollback;
