begin;
alter table public.document_chunks alter column embedding drop not null;
alter table public.document_chunks add constraint document_chunks_embedding_mode
  check ((embedding_model='lexical-only') = (embedding is null));
commit;
