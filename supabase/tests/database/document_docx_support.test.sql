begin;

select plan(1);

select ok(
  pg_get_constraintdef((
    select oid
    from pg_constraint
    where conrelid = 'public.documents'::regclass
      and conname = 'documents_file_type_check'
  )) like '%docx%',
  'document metadata accepts DOCX files for ingestion'
);

select * from finish();
