-- Run once in the Supabase SQL editor. Enable Anonymous Sign-Ins in
-- Authentication > Sign In / Providers before connecting the app.
create table if not exists public.rooms (
  id uuid primary key default gen_random_uuid(),
  room_code text not null unique,
  state jsonb not null,
  created_at timestamptz not null default now()
);

create table if not exists public.room_members (
  room_id uuid not null references public.rooms(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (room_id, user_id)
);

alter table public.rooms enable row level security;
alter table public.room_members enable row level security;
drop policy if exists "Room members can read room state" on public.rooms;
create policy "Room members can read room state" on public.rooms
  for select to authenticated using (
    exists (select 1 from public.room_members rm where rm.room_id = rooms.id and rm.user_id = auth.uid())
  );
drop policy if exists "Users can read their room memberships" on public.room_members;
create policy "Users can read their room memberships" on public.room_members
  for select to authenticated using (user_id = auth.uid());
grant select on public.rooms, public.room_members to authenticated;
revoke insert, update, delete on public.rooms, public.room_members from anon, authenticated;

create or replace function public.create_room(p_state jsonb)
returns table(room_id uuid, room_code text)
language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_code text;
begin
  if auth.uid() is null then raise exception 'Anonymous session required'; end if;
  v_code := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10));
  insert into public.rooms(room_code, state) values (v_code, p_state) returning id into v_id;
  insert into public.room_members(room_id, user_id) values (v_id, auth.uid());
  return query select v_id, v_code;
end;
$$;

create or replace function public.join_room(p_code text)
returns table(room_id uuid)
language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if auth.uid() is null then raise exception 'Anonymous session required'; end if;
  select r.id into v_id from public.rooms r where r.room_code = upper(trim(p_code));
  if v_id is null then raise exception 'Room not found'; end if;
  insert into public.room_members(room_id, user_id) values (v_id, auth.uid()) on conflict do nothing;
  return query select v_id;
end;
$$;

create or replace function public.save_room_state(p_code text, p_state jsonb)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Anonymous session required'; end if;
  update public.rooms r set state = p_state
    where r.room_code = upper(trim(p_code))
    and exists (select 1 from public.room_members rm where rm.room_id = r.id and rm.user_id = auth.uid());
  if not found then raise exception 'Room access denied'; end if;
end;
$$;

revoke all on function public.create_room(jsonb) from public;
revoke all on function public.join_room(text) from public;
revoke all on function public.save_room_state(text, jsonb) from public;
grant execute on function public.create_room(jsonb), public.join_room(text), public.save_room_state(text, jsonb) to authenticated;

do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'rooms') then
    alter publication supabase_realtime add table public.rooms;
  end if;
end $$;
