-- Run after the original schema.sql. This keeps rooms.state as a backup while
-- moving live score data into per-member, per-session, per-round records.

create table if not exists public.score_members (
  room_id uuid not null references public.rooms(id) on delete cascade,
  id text not null,
  name text not null,
  color text not null default '#587c68',
  active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (room_id, id)
);

create table if not exists public.score_sessions (
  room_id uuid not null references public.rooms(id) on delete cascade,
  id text not null,
  name text not null default 'Phiên hiện tại',
  created_at timestamptz not null default now(),
  ended_at timestamptz,
  primary key (room_id, id)
);
create unique index if not exists score_sessions_one_open_per_room
  on public.score_sessions(room_id) where ended_at is null;

create table if not exists public.score_rounds (
  room_id uuid not null,
  session_id text not null,
  id text not null,
  round_no integer not null,
  is_zero_sum boolean not null default true,
  finalized boolean not null default false,
  auto_member_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (room_id, id),
  unique (room_id, session_id, round_no),
  foreign key (room_id, session_id)
    references public.score_sessions(room_id, id) on delete cascade
);

-- A score row also records participation in that round. A member activated
-- later has no score row in earlier rounds; clients display the missing score as 0.
create table if not exists public.round_scores (
  room_id uuid not null,
  round_id text not null,
  member_id text not null,
  score numeric not null default 0,
  entered boolean not null default false,
  primary key (room_id, round_id, member_id),
  foreign key (room_id, round_id)
    references public.score_rounds(room_id, id) on delete cascade,
  foreign key (room_id, member_id)
    references public.score_members(room_id, id) on delete restrict
);

alter table public.score_members enable row level security;
alter table public.score_sessions enable row level security;
alter table public.score_rounds enable row level security;
alter table public.round_scores enable row level security;

drop policy if exists "Room members read score members" on public.score_members;
create policy "Room members read score members" on public.score_members
  for select to authenticated using (
    exists (select 1 from public.room_members rm
      where rm.room_id = score_members.room_id and rm.user_id = auth.uid())
  );
drop policy if exists "Room members read score sessions" on public.score_sessions;
create policy "Room members read score sessions" on public.score_sessions
  for select to authenticated using (
    exists (select 1 from public.room_members rm
      where rm.room_id = score_sessions.room_id and rm.user_id = auth.uid())
  );
drop policy if exists "Room members read score rounds" on public.score_rounds;
create policy "Room members read score rounds" on public.score_rounds
  for select to authenticated using (
    exists (select 1 from public.room_members rm
      where rm.room_id = score_rounds.room_id and rm.user_id = auth.uid())
  );
drop policy if exists "Room members read round scores" on public.round_scores;
create policy "Room members read round scores" on public.round_scores
  for select to authenticated using (
    exists (select 1 from public.room_members rm
      where rm.room_id = round_scores.room_id and rm.user_id = auth.uid())
  );

revoke insert, update, delete on public.score_members, public.score_sessions,
  public.score_rounds, public.round_scores from anon, authenticated;
grant select on public.score_members, public.score_sessions,
  public.score_rounds, public.round_scores to authenticated;

create or replace function public.create_score_room(p_session_id text)
returns table(room_id uuid, room_code text)
language plpgsql security definer set search_path = '' as $$
declare v_room_id uuid; v_code text;
begin
  if auth.uid() is null then raise exception 'Anonymous session required'; end if;
  v_code := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10));
  insert into public.rooms(room_code, state)
    values (v_code, '{}'::jsonb) returning id into v_room_id;
  insert into public.room_members(room_id, user_id)
    values (v_room_id, auth.uid());
  insert into public.score_sessions(room_id, id, name)
    values (v_room_id, p_session_id, 'Phiên hiện tại');
  return query select v_room_id, v_code;
end;
$$;

create or replace function public.save_score_member(
  p_room_id uuid, p_member_id text, p_name text, p_color text,
  p_active boolean, p_sort_order integer
)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not exists (
    select 1 from public.room_members rm
    where rm.room_id = p_room_id and rm.user_id = auth.uid()
  ) then raise exception 'Room access denied'; end if;
  insert into public.score_members(room_id, id, name, color, active, sort_order)
    values (p_room_id, p_member_id, p_name, p_color, p_active, p_sort_order)
  on conflict (room_id, id) do update set
    name = excluded.name, color = excluded.color,
    active = excluded.active, sort_order = excluded.sort_order,
    updated_at = now();
end;
$$;

create or replace function public.create_score_round(
  p_room_id uuid, p_session_id text, p_round_id text, p_round_no integer
)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not exists (
    select 1 from public.room_members rm
    where rm.room_id = p_room_id and rm.user_id = auth.uid()
  ) then raise exception 'Room access denied'; end if;
  if not exists (select 1 from public.score_sessions s
    where s.room_id = p_room_id and s.id = p_session_id and s.ended_at is null)
  then raise exception 'Active session not found'; end if;
  insert into public.score_rounds(room_id, session_id, id, round_no)
    values (p_room_id, p_session_id, p_round_id, p_round_no);
  insert into public.round_scores(room_id, round_id, member_id, score, entered)
    select p_room_id, p_round_id, m.id, 0, false
    from public.score_members m
    where m.room_id = p_room_id and m.active;
end;
$$;

create or replace function public.save_round_score(
  p_room_id uuid, p_round_id text, p_member_id text, p_score numeric,
  p_entered boolean, p_auto_member_id text default null
)
returns table(is_zero_sum boolean)
language plpgsql security definer set search_path = '' as $$
declare v_sum numeric; v_is_zero boolean;
begin
  if auth.uid() is null or not exists (
    select 1 from public.room_members rm
    where rm.room_id = p_room_id and rm.user_id = auth.uid()
  ) then raise exception 'Room access denied'; end if;
  perform 1 from public.score_rounds r
    where r.room_id = p_room_id and r.id = p_round_id for update;
  if not found then raise exception 'Round not found'; end if;
  update public.round_scores
    set score = coalesce(p_score, 0), entered = p_entered
    where room_id = p_room_id and round_id = p_round_id
      and member_id = p_member_id;
  if not found then raise exception 'Member did not participate in this round'; end if;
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

-- Save a score cell and its auto-balanced cell in one transaction.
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

create or replace function public.finalize_score_round(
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
    update public.round_scores set
      score = case
        when jsonb_typeof(v_item.value) = 'object'
          then coalesce(nullif(v_item.value->>'score', '')::numeric, 0)
        when v_item.value = '""'::jsonb or v_item.value = 'null'::jsonb
          then 0
        else (v_item.value #>> '{}')::numeric
      end,
      entered = case
        when jsonb_typeof(v_item.value) = 'object'
          then coalesce((v_item.value->>'entered')::boolean, true)
        else true
      end
    where room_id = p_room_id and round_id = p_round_id
      and member_id = v_item.key;
    if not found then raise exception 'Member did not participate in this round'; end if;
  end loop;
  update public.round_scores set score = 0, entered = true
    where room_id = p_room_id and round_id = p_round_id and not entered
      and member_id is distinct from p_auto_member_id;
  select coalesce(sum(s.score), 0) into v_sum
    from public.round_scores s
    where s.room_id = p_room_id and s.round_id = p_round_id;
  v_is_zero := (v_sum = 0);
  update public.score_rounds set is_zero_sum = v_is_zero,
    finalized = true, auto_member_id = p_auto_member_id, updated_at = now()
    where room_id = p_room_id and id = p_round_id;
  return query select v_is_zero;
end;
$$;

create or replace function public.create_score_session(
  p_room_id uuid, p_session_id text, p_name text
)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not exists (
    select 1 from public.room_members rm
    where rm.room_id = p_room_id and rm.user_id = auth.uid()
  ) then raise exception 'Room access denied'; end if;
  update public.score_sessions set ended_at = now(), name = p_name
    where room_id = p_room_id and ended_at is null;
  if not found then raise exception 'Active session not found'; end if;
  insert into public.score_sessions(room_id, id, name)
    values (p_room_id, p_session_id, 'Phiên hiện tại');
end;
$$;
-- Finalize any open rows and create the next row atomically.
create or replace function public.advance_score_round(
  p_room_id uuid, p_session_id text, p_round_id text, p_round_no integer,
  p_finalize jsonb
)
returns void language plpgsql security definer set search_path = '' as $$
declare v_item record;
begin
  if auth.uid() is null or not exists (
    select 1 from public.room_members rm
    where rm.room_id = p_room_id and rm.user_id = auth.uid()
  ) then raise exception 'Room access denied'; end if;
  if not exists (select 1 from public.score_sessions s
    where s.room_id = p_room_id and s.id = p_session_id and s.ended_at is null)
  then raise exception 'Active session not found'; end if;
  for v_item in select value from jsonb_array_elements(p_finalize) loop
    perform public.finalize_score_round(
      p_room_id, v_item.value->>'id', v_item.value->'scores',
      nullif(v_item.value->>'auto_member_id', '')
    );
  end loop;
  insert into public.score_rounds(room_id, session_id, id, round_no)
    values (p_room_id, p_session_id, p_round_id, p_round_no);
  insert into public.round_scores(room_id, round_id, member_id, score, entered)
    select p_room_id, p_round_id, m.id, 0, false
    from public.score_members m
    where m.room_id = p_room_id and m.active;
end;
$$;

revoke all on function public.create_score_room(text) from public;
revoke all on function public.save_score_member(uuid, text, text, text, boolean, integer) from public;
revoke all on function public.create_score_round(uuid, text, text, integer) from public;
revoke all on function public.save_round_score(uuid, text, text, numeric, boolean, text) from public;
revoke all on function public.save_round_scores(uuid, text, jsonb, text) from public;
revoke all on function public.finalize_score_round(uuid, text, jsonb, text) from public;
revoke all on function public.create_score_session(uuid, text, text) from public;
revoke all on function public.advance_score_round(uuid, text, text, integer, jsonb) from public;
grant execute on function public.create_score_room(text),
  public.save_score_member(uuid, text, text, text, boolean, integer),
  public.create_score_round(uuid, text, text, integer),
  public.save_round_score(uuid, text, text, numeric, boolean, text),
  public.save_round_scores(uuid, text, jsonb, text),
  public.finalize_score_round(uuid, text, jsonb, text),
  public.create_score_session(uuid, text, text),
  public.advance_score_round(uuid, text, text, integer, jsonb) to authenticated;

-- Backfill existing JSONB snapshots once; keep rooms.state unchanged as backup.
do $$
declare
  v_room record;
  v_member jsonb;
  v_session jsonb;
  v_round jsonb;
  v_member_id text;
  v_session_id text;
  v_round_id text;
  v_active_session_id text;
  v_round_no integer;
  v_member_order integer;
  v_score_text text;
  v_score numeric;
  v_entered boolean;
  v_participants text[];
  v_sum numeric;
begin
  for v_room in select id, state from public.rooms
    where jsonb_typeof(state->'sessions') = 'array'
  loop
    for v_member, v_member_order in
      select value, ordinality::integer
      from jsonb_array_elements(coalesce(v_room.state->'members', '[]'::jsonb)) with ordinality
    loop
      insert into public.score_members(room_id, id, name, color, active, sort_order)
      values (
        v_room.id, v_member->>'id', coalesce(v_member->>'name', 'Thành viên'),
        coalesce(v_member->>'color', '#587c68'),
        coalesce((v_member->>'active')::boolean, true), v_member_order - 1
      ) on conflict (room_id, id) do nothing;
    end loop;
    v_active_session_id := v_room.state->>'activeSessionId';
    for v_session, v_round_no in
      select value, ordinality::integer
      from jsonb_array_elements(coalesce(v_room.state->'sessions', '[]'::jsonb)) with ordinality
    loop
      v_session_id := coalesce(v_session->>'id', gen_random_uuid()::text);
      insert into public.score_sessions(room_id, id, name, created_at, ended_at)
      values (
        v_room.id, v_session_id,
        coalesce(v_session->>'name', 'Phiên cũ'),
        coalesce((v_session->>'createdAt')::timestamptz, now()),
        case when v_session_id = v_active_session_id then null
          else coalesce((v_session->>'createdAt')::timestamptz, now()) end
      ) on conflict (room_id, id) do nothing;
      for v_round, v_round_no in
        select value, ordinality::integer
        from jsonb_array_elements(coalesce(v_session->'rows', '[]'::jsonb)) with ordinality
      loop
        v_round_id := coalesce(v_round->>'id', gen_random_uuid()::text);
        v_participants := array[]::text[];
        select coalesce(array_agg(distinct x), array[]::text[]) into v_participants
        from unnest(v_participants || coalesce(array(
          select jsonb_object_keys(coalesce(v_round->'scores', '{}'::jsonb))
        ), array[]::text[]) || coalesce(array(
          select jsonb_array_elements_text(coalesce(v_round->'entered', '[]'::jsonb))
        ), array[]::text[]) || case when nullif(v_round->>'autoId', '') is null
             then array[]::text[] else array[v_round->>'autoId'] end) as x;
        insert into public.score_rounds(
          room_id, session_id, id, round_no, finalized, auto_member_id
        ) values (
          v_room.id, v_session_id, v_round_id, v_round_no,
          coalesce((v_round->>'finalized')::boolean, false),
          nullif(v_round->>'autoId', '')
        ) on conflict (room_id, id) do nothing;
        foreach v_member_id in array v_participants loop
          if exists (select 1 from public.score_members m
            where m.room_id = v_room.id and m.id = v_member_id) then
            v_score_text := v_round->'scores'->>v_member_id;
            v_score := case when coalesce(v_score_text, '') in ('', 'null')
              then 0 else v_score_text::numeric end;
            v_entered := coalesce((v_round->>'finalized')::boolean, false)
              or coalesce(v_round->'entered' ? v_member_id, false)
              or coalesce(v_round->>'autoId' = v_member_id, false)
              or coalesce(v_score_text, '') not in ('', 'null');
            insert into public.round_scores(room_id, round_id, member_id, score, entered)
              values (v_room.id, v_round_id, v_member_id, v_score, v_entered)
              on conflict (room_id, round_id, member_id) do nothing;
          end if;
        end loop;
        select coalesce(sum(s.score), 0) into v_sum
          from public.round_scores s
          where s.room_id = v_room.id and s.round_id = v_round_id;
        update public.score_rounds set is_zero_sum = (v_sum = 0)
          where room_id = v_room.id and id = v_round_id;
      end loop;
    end loop;
  end loop;
end $$;

do $$
declare v_table text;
begin
  foreach v_table in array array['score_members','score_sessions','score_rounds','round_scores'] loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = v_table
    ) then
      execute format('alter publication supabase_realtime add table public.%I', v_table);
    end if;
  end loop;
end $$;
