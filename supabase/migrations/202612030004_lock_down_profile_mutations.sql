begin;

revoke insert, update, delete, truncate, references, trigger
on table public.profiles
from public, anon, authenticated;

do $$
declare
  profile_columns text;
  safe_profile_columns text;
begin
  select string_agg(format('%I', column_name), ', ' order by ordinal_position)
  into profile_columns
  from information_schema.columns
  where table_schema = 'public'
    and table_name = 'profiles';

  if profile_columns is not null then
    execute format(
      'revoke insert (%1$s), update (%1$s) on table public.profiles from public, anon, authenticated',
      profile_columns
    );
  end if;

  select string_agg(
    format('%I', column_name),
    ', ' order by case column_name when 'full_name' then 1 else 2 end
  )
  into safe_profile_columns
  from information_schema.columns
  where table_schema = 'public'
    and table_name = 'profiles'
    and column_name in ('full_name', 'avatar_url');

  if safe_profile_columns is not null then
    execute format(
      'grant update (%s) on table public.profiles to authenticated',
      safe_profile_columns
    );
  end if;
end;
$$;

commit;
