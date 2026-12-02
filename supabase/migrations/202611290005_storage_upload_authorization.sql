begin;

grant execute on function private.course_id_from_storage_path(text) to authenticated;

commit;
