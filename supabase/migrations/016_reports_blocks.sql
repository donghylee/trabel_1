-- 2026-12-01: 신고·차단 (schema.sql에도 반영됨)
-- Supabase 대시보드 → SQL Editor 에 붙여 넣고 Run. 여러 번 실행해도 안전. 013·014·015 다음에 실행.
-- 신고: 글·댓글·사람·메시지를 신고하면 reports 에 쌓임 (운영자가 대시보드 Table Editor 에서 확인).
-- 차단: 차단한 사람의 글·댓글이 안 보이고, 서로 메시지·팔로우·동행 초대를 할 수 없다.

create table if not exists public.reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  target_type text not null check (target_type in ('post', 'comment', 'user', 'message')),
  target_id text not null,
  -- 신고 당한 사람 (글쓴이·댓글 쓴 사람·메시지 보낸 사람) — 운영자가 모아 보기 쉽게
  target_user uuid references public.profiles (id) on delete set null,
  reason text not null check (reason in ('spam', 'abuse', 'sexual', 'privacy', 'copyright', 'other')),
  detail text not null default '' check (char_length(detail) <= 500),
  status text not null default 'open' check (status in ('open', 'done')),
  created_at timestamptz not null default now(),
  unique (reporter_id, target_type, target_id)
);
create index if not exists reports_open_idx on public.reports (status, created_at desc);

create table if not exists public.blocks (
  blocker_id uuid not null references public.profiles (id) on delete cascade,
  blocked_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  check (blocker_id <> blocked_id)
);
create index if not exists blocks_blocked_idx on public.blocks (blocked_id);

alter table public.reports enable row level security;
alter table public.blocks enable row level security;

-- 신고는 쓰기만 (내가 한 신고는 다시 볼 수 있음). 처리 상태는 운영자만 바꿈
drop policy if exists "reports insert own" on public.reports;
create policy "reports insert own" on public.reports for insert
  with check (auth.uid() = reporter_id and status = 'open');
drop policy if exists "reports read own" on public.reports;
create policy "reports read own" on public.reports for select using (auth.uid() = reporter_id);

drop policy if exists "blocks own" on public.blocks;
create policy "blocks own" on public.blocks for all
  using (auth.uid() = blocker_id) with check (auth.uid() = blocker_id);

-- 두 사람 사이에 차단이 있는지 (어느 쪽이든). 정책 안에서 쓰려고 definer — blocks는 본인 것만 보여서
create or replace function public.is_blocked_between(a uuid, b uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.blocks
    where (blocker_id = a and blocked_id = b) or (blocker_id = b and blocked_id = a)
  )
$$;
revoke all on function public.is_blocked_between(uuid, uuid) from public, anon;
grant execute on function public.is_blocked_between(uuid, uuid) to authenticated;

-- 내가 차단한 사람의 글·댓글은 안 보임 (내 글은 늘 보임)
drop policy if exists "posts read" on public.posts;
create policy "posts read" on public.posts for select
  using (
    (visibility = 'public' or author_id = auth.uid())
    and not exists (select 1 from public.blocks b where b.blocker_id = auth.uid() and b.blocked_id = author_id)
  );
drop policy if exists "comments read" on public.comments;
create policy "comments read" on public.comments for select
  using (
    exists (select 1 from public.posts p where p.id = post_id)
    and not exists (select 1 from public.blocks b where b.blocker_id = auth.uid() and b.blocked_id = author_id)
  );

-- 차단 사이에서는 팔로우·동행 초대 안 됨, 차단하면 서로의 팔로우를 끊음
drop policy if exists "follows write own" on public.follows;
create policy "follows write own" on public.follows for insert
  with check (auth.uid() = follower_id and not public.is_blocked_between(follower_id, following_id));
drop policy if exists "trip members invite" on public.trip_members;
create policy "trip members invite" on public.trip_members for insert
  with check (
    public.trip_role(trip_id) = 'owner' and user_id <> auth.uid() and invited_by = auth.uid()
    and not public.is_blocked_between(auth.uid(), user_id)
  );

create or replace function public.after_block()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  delete from public.follows
  where (follower_id = new.blocker_id and following_id = new.blocked_id)
     or (follower_id = new.blocked_id and following_id = new.blocker_id);
  return new;
end;
$$;
drop trigger if exists blocks_after_insert on public.blocks;
create trigger blocks_after_insert after insert on public.blocks
  for each row execute function public.after_block();

-- 메시지: 차단 사이에서는 대화를 새로 열거나 보낼 수 없음
create or replace function public.dm_open(other uuid)
returns uuid
language plpgsql security definer set search_path = public
as $$
declare
  me uuid := auth.uid();
  conv uuid;
begin
  if me is null then raise exception 'login required'; end if;
  if other = me then raise exception 'cannot message yourself'; end if;
  if not exists (select 1 from public.profiles where id = other) then raise exception 'no such user'; end if;
  if public.is_blocked_between(me, other) then raise exception 'blocked'; end if;
  select a.conversation_id into conv
    from public.dm_members a
    join public.dm_members b on b.conversation_id = a.conversation_id and b.user_id = other
    where a.user_id = me
    limit 1;
  if conv is null then
    insert into public.dm_conversations default values returning id into conv;
    insert into public.dm_members (conversation_id, user_id) values (conv, me), (conv, other);
  end if;
  return conv;
end;
$$;

-- 이 대화의 상대와 차단 사이인지
create or replace function public.dm_blocked(conversation uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.dm_members o
    where o.conversation_id = conversation and o.user_id <> auth.uid()
      and public.is_blocked_between(auth.uid(), o.user_id)
  )
$$;
revoke all on function public.dm_blocked(uuid) from public, anon;
grant execute on function public.dm_blocked(uuid) to authenticated;

drop policy if exists "dm messages send" on public.dm_messages;
create policy "dm messages send" on public.dm_messages for insert
  with check (
    auth.uid() = sender_id and public.is_dm_member(conversation_id::text) and not deleted
    and not public.dm_blocked(conversation_id)
  );
