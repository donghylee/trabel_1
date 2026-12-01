-- 2026-12-01: 구글·카카오 소셜 가입 (schema.sql에도 반영됨)
-- Supabase 대시보드 → SQL Editor 에 붙여 넣고 Run. 여러 번 실행해도 안전.
-- 소셜 가입은 앱이 닉네임을 넘기지 못하므로 임시 닉네임(여행자 + 계정 번호 앞 12자리)을 만들고,
-- nickname_set = false로 표시해 첫 로그인 때 닉네임을 정하게 한다.
-- 이것을 실행하기 전에 Supabase에서 구글·카카오를 켜면 profiles 줄을 만들지 못해 소셜 가입이 실패한다.

alter table public.profiles add column if not exists nickname_set boolean not null default true;

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer set search_path = public
as $$
declare
  tag text := left(replace(new.id::text, '-', ''), 12);
  -- 소셜 제공자가 넘기는 이름은 겹칠 수 있어 쓰지 않음 — 이메일 가입만 앱이 확인한 닉네임을 씀
  by_email boolean := coalesce(new.raw_app_meta_data ->> 'provider', 'email') = 'email';
begin
  insert into public.profiles (id, username, nickname, icon, nickname_set)
  values (
    new.id,
    coalesce(new.raw_user_meta_data ->> 'username', 'u_' || tag),
    case when by_email then new.raw_user_meta_data ->> 'nickname' else '여행자' || tag end,
    new.raw_user_meta_data ->> 'icon',
    by_email
  );
  return new;
end;
$$;
