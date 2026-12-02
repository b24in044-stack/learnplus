begin;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('course-materials','course-materials',false,10485760,array[
    'application/pdf','text/plain','text/markdown',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ])
on conflict (id) do update set
  public=false,
  file_size_limit=10485760,
  allowed_mime_types=array[
    'application/pdf','text/plain','text/markdown',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ];

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('student-documents','student-documents',false,10485760,array[
    'application/pdf','text/plain','text/markdown',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ])
on conflict (id) do update set
  public=false,
  file_size_limit=10485760,
  allowed_mime_types=array[
    'application/pdf','text/plain','text/markdown',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ];

commit;
