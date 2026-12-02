begin;

select plan(4);

select ok(
  has_function_privilege('authenticated', 'private.course_id_from_storage_path(text)', 'execute'),
  'authenticated storage requests can evaluate the scoped course upload policy'
);
select ok(
  not has_function_privilege('anon', 'private.course_id_from_storage_path(text)', 'execute'),
  'anonymous callers cannot evaluate the course storage helper'
);
select ok(
  has_function_privilege('service_role', 'private.course_id_from_storage_path(text)', 'execute'),
  'trusted storage operations retain helper access'
);
select ok(
  has_column_privilege('authenticated', 'public.documents', 'processing_generation', 'select'),
  'authenticated chunk inserts can verify the active document generation'
);

select * from finish();
