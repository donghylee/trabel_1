-- 2026-12-01: 소셜 가입 약관 동의 기록 (schema.sql에도 반영됨)
-- Supabase 대시보드 → SQL Editor 에 붙여 넣고 Run. 여러 번 실행해도 안전.
-- profiles.terms_agreed_at: 만 14세 이상·이용약관·개인정보 수집·이용(필수)에 동의한 시각. null이면 아직 동의 전 → 앱이 동의 화면부터 보여 줌.
-- 이메일 가입은 가입 양식의 체크박스로 동의하므로 가입 시각으로, 구글·카카오·네이버 가입은 첫 로그인 때 앱에서 동의받는다.
-- 실행하기 전에도 앱은 그대로 동작한다 (동의 화면만 나오지 않음).

alter table public.profiles add column if not exists terms_agreed_at timestamptz;

-- 이미 가입한 이메일 회원: 가입할 때 동의했으므로 가입 시각으로 채움 (소셜 회원은 다음 로그인 때 한 번 동의)
update public.profiles p
set terms_agreed_at = p.created_at
from auth.users u
where u.id = p.id
  and p.terms_agreed_at is null
  and coalesce(u.raw_app_meta_data ->> 'provider', 'email') = 'email'
  and u.email not like '%@naver.invalid';

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer set search_path = public
as $$
declare
  tag text := left(replace(new.id::text, '-', ''), 12);
  -- 소셜 제공자가 넘기는 이름은 겹칠 수 있어 쓰지 않음 — 이메일 가입만 앱이 확인한 닉네임을 씀.
  -- 네이버 계정(functions/naver-auth)은 provider가 'email'로 들어올 수 있어 로그인 주소로 가려냄
  by_email boolean := coalesce(new.raw_app_meta_data ->> 'provider', 'email') = 'email'
    and coalesce(new.email, '') not like '%@naver.invalid';
begin
  insert into public.profiles (id, username, nickname, icon, nickname_set, terms_agreed_at)
  values (
    new.id,
    coalesce(new.raw_user_meta_data ->> 'username', 'u_' || tag),
    case when by_email then new.raw_user_meta_data ->> 'nickname' else '여행자' || tag end,
    new.raw_user_meta_data ->> 'icon',
    by_email,
    case when by_email then now() end
  );
  return new;
end;
$$;

-- 동의 시각은 서버 시계로 남김 (앱이 부름, 내 줄만 — profiles update own 정책)
create or replace function public.agree_terms()
returns timestamptz
language sql
security invoker
set search_path = ''
as $$
  update public.profiles set terms_agreed_at = now() where id = auth.uid() returning terms_agreed_at;
$$;

revoke all on function public.agree_terms() from public, anon;
grant execute on function public.agree_terms() to authenticated;
