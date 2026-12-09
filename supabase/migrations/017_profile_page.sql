-- 2026-12-09: 개인 페이지 — 소개 글과 [함께한 여행] (schema.sql에도 반영됨)
-- Supabase 대시보드 → SQL Editor 에 붙여 넣고 Run. 여러 번 실행해도 안전.

-- 소개 글 (150자까지). 읽기는 누구나, 고치기는 본인만 (기존 "profiles update own" 정책)
alter table public.profiles add column if not exists bio text not null default '';
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'profiles_bio_length') then
    alter table public.profiles add constraint profiles_bio_length check (char_length(bio) <= 150);
  end if;
end $$;

-- [함께한 여행]: 이 사람이 주인이거나 동행인 여행을 "다른 사람이" 전체 공개로 올린 글의 id.
-- 동행 목록(trip_members)은 여행 당사자만 읽을 수 있어서 definer로 id만 돌려줌 — 글 내용은 앱이 post_feed로 다시 읽음(공개 범위·차단 규칙 그대로)
create or replace function public.together_post_ids(person uuid)
returns setof uuid
language sql stable security definer set search_path = ''
as $$
  select p.id
  from public.posts p
  join public.trips t
    on t.id = case
      when p.trip_snapshot ->> 'id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then (p.trip_snapshot ->> 'id')::uuid
    end
  where p.author_id <> person
    and p.visibility = 'public'
    and (t.owner_id = person or exists (select 1 from public.trip_members m where m.trip_id = t.id and m.user_id = person))
$$;
revoke all on function public.together_post_ids(uuid) from public;
grant execute on function public.together_post_ids(uuid) to anon, authenticated;
