begin;

create table if not exists public.coding_problems (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  course_id uuid references public.courses(id) on delete set null,
  title text not null,
  topic_tag text not null,
  difficulty text not null check (difficulty in ('Easy','Medium','Hard')),
  description text not null,
  constraints jsonb not null default '[]'::jsonb,
  examples jsonb not null default '[]'::jsonb,
  starter_code jsonb not null default '{}'::jsonb,
  solution_templates jsonb not null default '{}'::jsonb,
  hints jsonb not null default '[]'::jsonb,
  status text not null default 'published' check (status in ('draft','published','archived')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.coding_test_cases (
  id uuid primary key default gen_random_uuid(),
  problem_id uuid not null references public.coding_problems(id) on delete cascade,
  input text not null,
  expected text not null,
  is_hidden boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.coding_submissions (
  id uuid primary key default gen_random_uuid(),
  problem_id uuid not null references public.coding_problems(id) on delete cascade,
  student_id uuid not null references public.profiles(id) on delete cascade,
  language text not null check (language in ('python','javascript','java','cpp','c')),
  source_code text not null,
  status text not null default 'unavailable' check (status in ('unavailable','queued','running','passed','failed','error')),
  result jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists coding_problems_status_difficulty_idx
  on public.coding_problems(status,difficulty);
create index if not exists coding_submissions_student_created_idx
  on public.coding_submissions(student_id,created_at desc);

alter table public.coding_problems enable row level security;
alter table public.coding_test_cases enable row level security;
alter table public.coding_submissions enable row level security;

drop policy if exists coding_problems_read on public.coding_problems;
create policy coding_problems_read on public.coding_problems
  for select to authenticated
  using (
    status='published'
    and (course_id is null or private.has_course_access(course_id))
  );

drop policy if exists coding_test_cases_read on public.coding_test_cases;
create policy coding_test_cases_read on public.coding_test_cases
  for select to authenticated
  using (
    exists (
      select 1 from public.coding_problems p
      where p.id=coding_test_cases.problem_id
        and p.status='published'
        and (p.course_id is null or private.has_course_access(p.course_id))
    )
  );

drop policy if exists coding_submissions_owner on public.coding_submissions;
create policy coding_submissions_owner on public.coding_submissions
  for all to authenticated
  using (student_id=(select auth.uid()))
  with check (student_id=(select auth.uid()));

revoke all on public.coding_problems, public.coding_test_cases, public.coding_submissions from anon, authenticated;
grant select on public.coding_problems, public.coding_test_cases to authenticated;
grant select, insert on public.coding_submissions to authenticated;

commit;
