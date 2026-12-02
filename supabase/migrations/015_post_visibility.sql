-- 2026-12-01: 글 공개 범위 [전체 공개 / 나만 보기] (schema.sql에도 반영됨)
-- Supabase 대시보드 → SQL Editor 에 붙여 넣고 Run. 여러 번 실행해도 안전.
-- 'private'(나만 보기) 글과 그 댓글은 쓴 사람만 본다. 쓴 뒤에도 글쓴이가 바꿀 수 있다.

alter table public.posts add column if not exists visibility text not null default 'public';
do $$
begin
  alter table public.posts add constraint posts_visibility_check check (visibility in ('public', 'private'));
exception when duplicate_object then null;
end $$;

drop policy if exists "posts read" on public.posts;
create policy "posts read" on public.posts for select
  using (visibility = 'public' or author_id = auth.uid());

-- 공개 범위 바꾸기 (글쓴이만, 다른 칸도 자기 글이면 고칠 수 있음)
drop policy if exists "posts update own" on public.posts;
create policy "posts update own" on public.posts for update
  using (auth.uid() = author_id) with check (auth.uid() = author_id);

-- 댓글·좋아요도 볼 수 있는 글의 것만 (posts 권한을 그대로 따름)
drop policy if exists "comments read" on public.comments;
create policy "comments read" on public.comments for select
  using (exists (select 1 from public.posts p where p.id = post_id));
drop policy if exists "likes read" on public.likes;
create policy "likes read" on public.likes for select
  using (exists (select 1 from public.posts p where p.id = post_id));

-- 피드 보기(post_feed)는 만들 때의 칸만 들고 있어서, 새 칸(visibility)이 보이게 다시 만듦
drop view if exists public.post_feed;
create view public.post_feed
with (security_invoker = true) as
select
  p.*,
  pr.nickname as author_nickname,
  pr.icon as author_icon,
  (select count(*) from public.likes l where l.post_id = p.id) as like_count,
  (select count(*) from public.comments c where c.post_id = p.id) as comment_count
from public.posts p
join public.profiles pr on pr.id = p.author_id;
