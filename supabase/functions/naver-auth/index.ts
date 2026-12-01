// PLAN:J 네이버 로그인 (Supabase Edge Function, Deno)
// Supabase Auth는 네이버를 지원하지 않아 이 함수가 네이버 로그인을 대신 처리하고, 끝나면 Supabase 로그인용 일회용 토큰을 앱에 넘긴다.
//
// 흐름
//   1) 앱 → GET naver-auth?redirect_to=앱주소          → 네이버 로그인 화면으로 보냄 (state에 앱 주소를 서명해 담음)
//   2) 네이버 → GET naver-auth?code=…&state=…          → 네이버 회원 번호로 Supabase 계정을 찾거나 만듦
//   3) 앱주소/#naver_token=…                             → 앱이 verifyOtp로 로그인 (src/lib/auth.ts)
// 계정은 이메일이 아니라 네이버 회원 번호로 구분한다 (naver-<번호 해시>@naver.invalid) — 같은 이메일의 다른 계정에 들어가지 않게.
// 첫 가입이면 profiles.nickname_set = false로 두어 앱이 닉네임부터 정하게 한다 (migrations/010_social_login.sql).
//
// 배포: Supabase 대시보드 → Edge Functions → Deploy a new function → Via Editor → 이름 naver-auth → 이 파일 내용 붙여 넣기 → Deploy.
//       함수 화면 → Details → Verify JWT(Enforce JWT Verification)를 **끄기** (브라우저가 바로 여는 주소라 로그인 토큰이 없음)
// 비밀 값 (Edge Functions → Secrets):
//   NAVER_CLIENT_ID      네이버 개발자센터 애플리케이션의 Client ID
//   NAVER_CLIENT_SECRET  같은 곳의 Client Secret (state 서명에도 씀)
//   ALLOWED_ORIGINS      돌아갈 수 있는 앱 주소 (route-proxy와 같은 값, 예: https://trabel-1.vercel.app,http://localhost:5173)
// 네이버 개발자센터의 Callback URL: https://<프로젝트>.supabase.co/functions/v1/naver-auth

import { createClient } from 'npm:@supabase/supabase-js@2'

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? ''
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
const CLIENT_ID = Deno.env.get('NAVER_CLIENT_ID') ?? ''
const CLIENT_SECRET = Deno.env.get('NAVER_CLIENT_SECRET') ?? ''
const ALLOWED_ORIGINS = (Deno.env.get('ALLOWED_ORIGINS') ?? '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean)
const CALLBACK_URL = `${SUPABASE_URL}/functions/v1/naver-auth`
const COOKIE = 'naver_auth_nonce'
const STATE_MINUTES = 10

const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } })
const encoder = new TextEncoder()

const base64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

async function hmac(text: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', encoder.encode(CLIENT_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return base64url(new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(text))))
}

async function sha256Hex(text: string): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(text)))
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

const text = (body: string, status: number) =>
  new Response(body, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8' } })

/** cookie: 함께 보낼 Set-Cookie (없으면 생략) */
const redirect = (location: string, cookie?: string) =>
  new Response(null, { status: 302, headers: { Location: location, ...(cookie && { 'Set-Cookie': cookie }) } })

const nonceCookie = (value: string, maxAge: number) =>
  `${COOKIE}=${value}; Path=/functions/v1/naver-auth; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`

/** state = nonce.만료시각.앱주소(base64url).서명 — 앱 주소를 바꿔치기하거나 오래된 state를 다시 쓰지 못하게 */
async function makeState(nonce: string, origin: string): Promise<string> {
  const payload = `${nonce}.${Date.now() + STATE_MINUTES * 60_000}.${base64url(encoder.encode(origin))}`
  return `${payload}.${await hmac(payload)}`
}

/** 맞으면 { nonce, origin }, 아니면 null */
async function readState(state: string): Promise<{ nonce: string; origin: string } | null> {
  const parts = state.split('.')
  if (parts.length !== 4) return null
  const [nonce, expires, origin64, signature] = parts
  if (signature !== (await hmac(`${nonce}.${expires}.${origin64}`)) || Date.now() > Number(expires)) return null
  try {
    const origin = new TextDecoder().decode(Uint8Array.from(atob(origin64.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)))
    return ALLOWED_ORIGINS.includes(origin) ? { nonce, origin } : null
  } catch {
    return null
  }
}

type NaverProfile = { id: string; email?: string; nickname?: string }

async function naverProfile(code: string, state: string): Promise<NaverProfile | null> {
  const tokenRes = await fetch('https://nid.naver.com/oauth2.0/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'authorization_code', client_id: CLIENT_ID, client_secret: CLIENT_SECRET, code, state }),
  })
  const token = (await tokenRes.json().catch(() => null)) as { access_token?: string } | null
  if (!token?.access_token) return null
  const meRes = await fetch('https://openapi.naver.com/v1/nid/me', { headers: { Authorization: `Bearer ${token.access_token}` } })
  const me = (await meRes.json().catch(() => null)) as { resultcode?: string; response?: NaverProfile } | null
  return me?.resultcode === '00' && me.response?.id ? me.response : null
}

/** 네이버 회원의 Supabase 계정을 찾거나 만들고, 로그인용 일회용 토큰(hashed_token)을 돌려줌. 실패하면 null */
async function loginToken(profile: NaverProfile): Promise<string | null> {
  const tag = (await sha256Hex(profile.id)).slice(0, 32)
  const email = `naver-${tag}@naver.invalid`
  const { data: created, error: createError } = await admin.auth.admin.createUser({
    email,
    email_confirm: true,
    app_metadata: { provider: 'naver', providers: ['naver'] },
    // nickname: 가입 트리거가 provider를 'email'로 보더라도 profiles 줄을 만들 수 있게 넣는 임시 값 (아래에서 nickname_set=false로 바꿈)
    user_metadata: { nickname: `여행자${tag.slice(0, 12)}`, email: profile.email ?? null },
  })
  const exists = createError && (createError.code === 'email_exists' || /already been registered/i.test(createError.message))
  if (createError && !exists) {
    console.error('naver-auth createUser', createError.message)
    return null
  }
  // 가입하자마자 닉네임부터 정하게. (Supabase는 로그인할 때 app_metadata.provider를 'email'로 되돌리므로,
  // 앱은 네이버 계정을 로그인 주소 @naver.invalid로 알아봄 — src/lib/auth.ts NAVER_EMAIL_DOMAIN)
  if (created?.user) {
    const { error } = await admin.from('profiles').update({ nickname_set: false }).eq('id', created.user.id)
    if (error) console.error('naver-auth nickname_set', error.message)
  }
  const { data, error } = await admin.auth.admin.generateLink({ type: 'magiclink', email })
  if (error || !data.properties?.hashed_token) {
    console.error('naver-auth generateLink', error?.message)
    return null
  }
  return data.properties.hashed_token
}

Deno.serve(async (req) => {
  if (!CLIENT_ID || !CLIENT_SECRET || !SERVICE_KEY) return text('네이버 로그인 설정(비밀 값)이 비어 있습니다.', 503)
  const url = new URL(req.url)
  const code = url.searchParams.get('code')
  const state = url.searchParams.get('state')

  // 1) 앱에서 시작
  if (!state) {
    const origin = url.searchParams.get('redirect_to') ?? ''
    if (!ALLOWED_ORIGINS.includes(origin)) return text('허용되지 않은 주소입니다. (ALLOWED_ORIGINS)', 400)
    const nonce = base64url(crypto.getRandomValues(new Uint8Array(16)))
    const authorize = new URL('https://nid.naver.com/oauth2.0/authorize')
    authorize.search = new URLSearchParams({
      response_type: 'code',
      client_id: CLIENT_ID,
      redirect_uri: CALLBACK_URL,
      state: await makeState(nonce, origin),
    }).toString()
    return redirect(authorize.toString(), nonceCookie(nonce, STATE_MINUTES * 60))
  }

  // 2) 네이버에서 돌아옴 — 이 브라우저에서 시작한 로그인인지(쿠키) 확인해, 남이 만든 링크로 남의 계정에 로그인되지 않게
  const checked = await readState(state)
  const cookieNonce = req.headers.get('cookie')?.match(new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`))?.[1]
  if (!checked || cookieNonce !== checked.nonce) return text('로그인 요청이 만료되었거나 올바르지 않습니다. 앱에서 다시 시도해 주세요.', 400)
  const clear = nonceCookie('', 0)
  const back = (hash: string) => redirect(`${checked.origin}/#${hash}`, clear)

  // 사용자가 동의를 취소한 경우 등
  if (!code) return back(`naver_error=${encodeURIComponent(url.searchParams.get('error') ?? 'unknown')}`)
  const profile = await naverProfile(code, state)
  if (!profile) return back('naver_error=profile')
  const token = await loginToken(profile)
  return token ? back(`naver_token=${encodeURIComponent(token)}`) : back('naver_error=account')
})
