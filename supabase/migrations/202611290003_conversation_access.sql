begin;

revoke all on public.conversations, public.messages from anon;
grant select, insert, update, delete on public.conversations to authenticated;
grant select, insert on public.messages to authenticated;

drop policy if exists conversations_owner_access on public.conversations;
create policy conversations_owner_access on public.conversations
  for all to authenticated
  using (
    owner_id=(select auth.uid())
    and (course_id is null or private.has_course_access(course_id))
  )
  with check (
    owner_id=(select auth.uid())
    and (course_id is null or private.has_course_access(course_id))
  );

drop policy if exists messages_owner_read on public.messages;
create policy messages_owner_read on public.messages
  for select to authenticated
  using (
    exists (
      select 1 from public.conversations c
      where c.id=messages.conversation_id
        and c.owner_id=(select auth.uid())
    )
  );

drop policy if exists messages_owner_user_insert on public.messages;
create policy messages_owner_user_insert on public.messages
  for insert to authenticated
  with check (
    role='user'
    and exists (
      select 1 from public.conversations c
      where c.id=messages.conversation_id
        and c.owner_id=(select auth.uid())
    )
  );

commit;
