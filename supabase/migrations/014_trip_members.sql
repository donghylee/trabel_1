-- 2026-12-01: 동행 초대 — 여행을 함께 보고 고치기 (schema.sql에도 반영됨)
-- Supabase 대시보드 → SQL Editor 에 붙여 넣고 Run. 여러 번 실행해도 안전.
-- 여행 주인이 닉네임으로 동행을 초대하면, 동행도 그 여행과 일차를 보고 고칠 수 있다.
-- 여행 삭제·동행 초대·내보내기는 주인만. 동행은 [나가기]로 스스로 빠질 수 있다.

create table if not exists public.trip_members (
  trip_id uuid not null references public.trips (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  invited_by uuid default auth.uid() references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (trip_id, user_id)
);
create index if not exists trip_members_user_idx on public.trip_members (user_id);

-- 이 여행에서 내 역할: 'owner' / 'member' / null (정책 안에서 trips·trip_members를 다시 읽어도 RLS가 꼬이지 않게 definer)
create or replace function public.trip_role(trip uuid)
returns text
language sql stable security definer set search_path = ''
as $$
  select case
    when exists (select 1 from public.trips t where t.id = trip and t.owner_id = auth.uid()) then 'owner'
    when exists (select 1 from public.trip_members m where m.trip_id = trip and m.user_id = auth.uid()) then 'member'
  end
$$;
revoke all on function public.trip_role(uuid) from public;
-- 로그인 안 한 사람(anon)도 trips 권한 검사에서 이 함수를 부름 (늘 null)
grant execute on function public.trip_role(uuid) to anon, authenticated;

alter table public.trip_members enable row level security;

-- trips: 주인과 동행이 보고 고침. 만들기·지우기는 주인만
drop policy if exists "trips own" on public.trips;
drop policy if exists "trips read" on public.trips;
-- 주인 확인을 먼저 (새로 만드는 여행은 아직 DB에 없어 trip_role 이 null — upsert·insert가 막히지 않게)
create policy "trips read" on public.trips for select using (auth.uid() = owner_id or public.trip_role(id) is not null);
drop policy if exists "trips insert own" on public.trips;
create policy "trips insert own" on public.trips for insert with check (auth.uid() = owner_id);
drop policy if exists "trips update shared" on public.trips;
create policy "trips update shared" on public.trips for update
  using (public.trip_role(id) is not null) with check (public.trip_role(id) is not null);
drop policy if exists "trips delete own" on public.trips;
create policy "trips delete own" on public.trips for delete using (auth.uid() = owner_id);

-- 동행이 여행 주인을 자기로 바꾸지 못하게
create or replace function public.guard_trip_owner()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if auth.uid() is not null and new.owner_id is distinct from old.owner_id then
    raise exception 'cannot change trip owner';
  end if;
  return new;
end;
$$;
drop trigger if exists trips_guard_owner on public.trips;
create trigger trips_guard_owner before update on public.trips
  for each row execute function public.guard_trip_owner();

-- trip_days: 주인과 동행 모두 보고 고침 (일차 추가·삭제 포함)
drop policy if exists "trip_days own" on public.trip_days;
drop policy if exists "trip_days shared" on public.trip_days;
create policy "trip_days shared" on public.trip_days for all
  using (public.trip_role(trip_id) is not null) with check (public.trip_role(trip_id) is not null);

-- trip_members: 함께하는 사람끼리 목록을 봄. 초대는 주인만, 빼기는 주인 또는 본인(나가기)
drop policy if exists "trip members read" on public.trip_members;
create policy "trip members read" on public.trip_members for select using (public.trip_role(trip_id) is not null);
drop policy if exists "trip members invite" on public.trip_members;
create policy "trip members invite" on public.trip_members for insert
  with check (public.trip_role(trip_id) = 'owner' and user_id <> auth.uid() and invited_by = auth.uid());
drop policy if exists "trip members remove" on public.trip_members;
create policy "trip members remove" on public.trip_members for delete
  using (public.trip_role(trip_id) = 'owner' or user_id = auth.uid());
