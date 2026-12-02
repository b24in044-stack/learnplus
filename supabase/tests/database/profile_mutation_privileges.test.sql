begin;

create extension if not exists pgtap with schema extensions;
select plan(10);

select ok(not has_table_privilege('anon', 'public.profiles', 'insert'),
  'Anonymous clients cannot insert profiles');
select ok(not has_table_privilege('authenticated', 'public.profiles', 'insert'),
  'Authenticated clients cannot insert profiles');
select ok(not has_table_privilege('anon', 'public.profiles', 'update'),
  'Anonymous clients cannot update profiles');
select ok(not has_table_privilege('authenticated', 'public.profiles', 'update'),
  'Authenticated clients have no unrestricted profile update');
select ok(not has_column_privilege('authenticated', 'public.profiles', 'role', 'update'),
  'Authenticated clients cannot change profile roles');
select ok(not has_column_privilege('authenticated', 'public.profiles', 'is_approved', 'update'),
  'Authenticated clients cannot change profile approval');
select ok(has_column_privilege('authenticated', 'public.profiles', 'email', 'select'),
  'Authenticated clients retain profile reads');
select ok(coalesce((
  select has_column_privilege('authenticated', 'public.profiles', column_name, 'update')
  from information_schema.columns
  where table_schema = 'public'
    and table_name = 'profiles'
    and column_name = 'full_name'
), true), 'Authenticated clients retain safe name updates when available');
select ok(coalesce((
  select has_column_privilege('authenticated', 'public.profiles', column_name, 'update')
  from information_schema.columns
  where table_schema = 'public'
    and table_name = 'profiles'
    and column_name = 'avatar_url'
), true), 'Authenticated clients retain safe avatar updates when available');
select ok(has_table_privilege('service_role', 'public.profiles', 'update'),
  'Trusted backend retains profile update access');

select * from finish();
rollback;
