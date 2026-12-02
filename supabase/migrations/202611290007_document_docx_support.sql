begin;

alter table public.documents
  drop constraint if exists documents_file_type_check,
  add constraint documents_file_type_check
    check (file_type in ('pdf', 'docx', 'text', 'markdown'));

commit;
