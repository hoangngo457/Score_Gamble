-- Run once after schema_normalized.sql.
-- Reset archives the active session under p_name and creates a fresh session.
create or replace function public.create_score_session(
  p_room_id uuid, p_session_id text, p_name text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not exists (
    select 1 from public.room_members rm
    where rm.room_id = p_room_id and rm.user_id = auth.uid()
  ) then
    raise exception 'Room access denied';
  end if;

  update public.score_sessions
  set ended_at = now(), name = p_name
  where room_id = p_room_id and ended_at is null;

  if not found then
    raise exception 'Active session not found';
  end if;

  insert into public.score_sessions(room_id, id, name)
  values (p_room_id, p_session_id, 'Phiên hiện tại');
end;
$$;

notify pgrst, 'reload schema';