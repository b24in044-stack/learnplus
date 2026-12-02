begin;

select plan(1);

select ok(
  pg_get_functiondef(
    'public.match_document_chunks(extensions.vector,integer,uuid,text)'::regprocedure
  ) like '%OPERATOR(extensions.<=>)%',
  'semantic retrieval resolves the pgvector cosine operator outside the default search path'
);

select * from finish();
