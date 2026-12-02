-- Native PostgreSQL fixture for Phase 3. Run against an empty, disposable cluster only.
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role; end if;
end $$;
create schema private;
create schema auth;
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
$$;
create table public.profiles(id uuid primary key, role text, is_approved boolean, institution_id uuid);
create table public.subjects(id uuid primary key, title text);
create table public.courses(id uuid primary key, subject_id uuid references subjects, title text,
  description text, topics jsonb default '[]', institution_id uuid);
create table public.enrollments(student_id uuid references profiles, course_id uuid references courses, status text);
create table public.course_units(id uuid primary key, course_id uuid references courses, unit_number int,
  title text, description text, display_order int);
create table public.student_agent_records (
  id uuid primary key default gen_random_uuid(),
  legacy_id text not null, owner_id uuid not null references profiles on delete cascade,
  course_id uuid references courses on delete set null,
  record_type text not null check (record_type in ('learning_profiles','concept_mastery','practice_assessments','practice_submissions')),
  payload jsonb not null default '{}' check (jsonb_typeof(payload) = 'object'),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique (owner_id, record_type, legacy_id)
);
create table public.student_progress(student_id uuid, course_id uuid, topic_id text, topic_title text,
  mastery_score numeric, total_attempts integer, is_completed boolean, last_studied_at timestamptz, metadata jsonb);
create table public.recommendations(student_id uuid, course_id uuid, payload jsonb);
create table public.learning_path_nodes(student_id uuid, course_id uuid, title text, sequence_number integer,
  status text, mastery_score numeric, prerequisites jsonb, estimated_minutes integer, related_resources jsonb, metadata jsonb);
alter table public.student_agent_records enable row level security;
create policy student_agent_records_owner_access on public.student_agent_records
  for all to authenticated using (owner_id = auth.uid()) with check (owner_id = auth.uid());
grant select (id,legacy_id,owner_id,course_id,record_type,payload,created_at,updated_at),
  insert (legacy_id,owner_id,course_id,record_type,payload), update (course_id,payload),
  delete on public.student_agent_records to authenticated;
grant update (mastery_score) on public.student_progress, public.learning_path_nodes to authenticated;
create function public.record_concept_mastery_evidence(uuid,text,text,boolean,text) returns jsonb
  language sql as $$ select '{}'::jsonb $$;
create function public.record_ai_learning_activity(uuid,text,text) returns uuid
  language sql as $$ select null::uuid $$;
grant execute on function public.record_concept_mastery_evidence(uuid,text,text,boolean,text),
  public.record_ai_learning_activity(uuid,text,text) to authenticated;

insert into profiles values
 ('00000000-0000-0000-0000-000000000001','student',true,'00000000-0000-0000-0000-000000000010'),
 ('00000000-0000-0000-0000-000000000002','student',true,'00000000-0000-0000-0000-000000000011'),
 ('00000000-0000-0000-0000-000000000003','faculty',true,'00000000-0000-0000-0000-000000000010');
insert into subjects values ('00000000-0000-0000-0000-000000000020','Computing');
insert into courses(id,subject_id,title,description,institution_id) values
 ('00000000-0000-0000-0000-000000000030','00000000-0000-0000-0000-000000000020',
  'Computer Science','Loops','00000000-0000-0000-0000-000000000010');
insert into enrollments values
 ('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000030','active'),
 ('00000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000030','active');
insert into student_agent_records(legacy_id,owner_id,course_id,record_type,payload)
  values ('old-key','00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000030',
    'practice_assessments','{"questions":[{"answer_index":1}]}'),
    ('old-mastery','00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000030',
    'concept_mastery','{"conceptId":"loops","conceptTitle":"Loops","masteryScore":50,"evidenceCount":2}');
