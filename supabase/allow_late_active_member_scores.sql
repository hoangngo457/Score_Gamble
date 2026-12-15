-- Allow currently active members to be entered on an existing round.
-- Existing score rows are updated; missing round/member rows are inserted.
create or replace function public.save_round_scores(
  p_room_id uuid, p_round_id text, p_scores jsonb,
  p_auto_member_id text default null
)
returns table(is_zero_sum boolean)
language plpgsql security definer set search_path = '' as $$
declare v_item record; v_sum numeric; v_is_zero boolean;
begin
  if auth.uid() is null or not exists (
    select 1 from public.room_members rm
    where rm.room_id = p_room_id and rm.user_id = auth.uid()
  ) then raise exception 'Room access denied'; end if;
  perform 1 from public.score_rounds r
    where r.room_id = p_room_id and r.id = p_round_id for update;
  if not found then raise exception 'Round not found'; end if;

  for v_item in select key, value from jsonb_each(p_scores) loop
    if not exists (select 1 from public.score_members m
      where m.room_id = p_room_id and m.id = v_item.key) then
      raise exception 'Member not found in room';
    end if;
    insert into public.round_scores(room_id, round_id, member_id, score, entered)
      values (
        p_room_id, p_round_id, v_item.key,
        coalesce(nullif(v_item.value->>'score', '')::numeric, 0),
        coalesce((v_item.value->>'entered')::boolean, false)
      )
    on conflict (room_id, round_id, member_id) do update set
      score = excluded.score, entered = excluded.entered;
  end loop;

  select coalesce(sum(s.score), 0) into v_sum
    from public.round_scores s
    where s.room_id = p_room_id and s.round_id = p_round_id;
  v_is_zero := (v_sum = 0);
  update public.score_rounds set is_zero_sum = v_is_zero,
    auto_member_id = p_auto_member_id, finalized = false, updated_at = now()
    where room_id = p_room_id and id = p_round_id;
  return query select v_is_zero;
end;
$$;

notify pgrst, 'reload schema';
