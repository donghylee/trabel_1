-- 2026-12-01: 약관 동의 시각을 사용자가 직접 바꾸지 못하게 막음 (schema.sql에도 반영됨)
-- Supabase 대시보드 → SQL Editor 에 붙여 넣고 Run. 여러 번 실행해도 안전.
-- "profiles update own" 정책 때문에 로그인한 사용자는 자기 줄의 terms_agreed_at 을 아무 값으로나 고치거나 지울 수 있었다.
-- 이제 앱(로그인한 사용자)이 바꾸려 하면: 한 번 기록된 값은 그대로 두고, 비어 있을 때만 서버 시각(now())으로 채운다.
-- SQL Editor·service role 처럼 auth.uid() 가 없는 관리자 작업은 막지 않는다.

create or replace function public.guard_terms_agreed_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if auth.uid() is not null and new.terms_agreed_at is distinct from old.terms_agreed_at then
    new.terms_agreed_at := coalesce(old.terms_agreed_at, now());
  end if;
  return new;
end;
$$;

drop trigger if exists profiles_guard_terms on public.profiles;
create trigger profiles_guard_terms
  before update on public.profiles
  for each row execute function public.guard_terms_agreed_at();
