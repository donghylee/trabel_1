// 회원·로그인. 이메일 + 비밀번호로 로그인한다.
// - 서버(Supabase) 키가 있으면 Supabase Auth — 비밀번호는 서버만 알고, 닉네임·아이콘은 profiles 테이블
// - 키가 없으면 지금처럼 이 브라우저(localStorage)에만 보관 (비밀번호는 SHA-256 해시로만 저장)
// 화면은 이 파일의 함수만 부르므로 어느 쪽이든 똑같이 동작한다.

import type { User } from '@supabase/supabase-js'
import { config } from '../config'
import { t } from '../i18n'
import { createRecoveryClient, supabase } from '../services/supabase'
import type { DmUser } from '../types'
import { deletePhotos, uploadPhoto } from './photos'
import { disablePush } from './push'

const USERS_KEY = 'trip-route-planner:users:v1'
const SESSION_KEY = 'trip-route-planner:session:v1'

// 프로필 아이콘: 이모지 한 글자, 또는 올린 사진(작게 줄인 data URL). 없으면 기본 아이콘
type LocalUser = { id: string; nickname: string; email: string; passwordHash: string; createdAt: string; icon?: string }
/**
 * id는 계정 고유 번호 (서버: Supabase 사용자 uuid, 브라우저 저장: 가입할 때 만든 값) — 여행 주인·글쓴이 표시에 씀.
 * social: 구글·카카오·네이버로 가입한 계정 (비밀번호가 없음). needsNickname: 소셜 가입 직후라 닉네임을 아직 정하지 않음.
 * needsConsent: 소셜 가입자가 약관(만 14세·이용약관·개인정보)에 아직 동의하지 않음
 */
export type SessionUser = {
  id: string
  nickname: string
  email: string
  icon?: string
  social?: boolean
  needsNickname?: boolean
  needsConsent?: boolean
}

/** 프로필 색 — 이름 첫 글자를 이 색 원 위에 (흰 글자와 대비 확보한 진한 색만) */
export const ICON_COLORS = ['#f86a07', '#e11d48', '#7c3aed', '#2563eb', '#0e7490', '#047857', '#b45309', '#475569']
export const DEFAULT_ICON = ICON_COLORS[0]

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

// ── 브라우저 저장 (서버가 없을 때) ──────────────────────────────

function loadUsers(): LocalUser[] {
  try {
    const raw = localStorage.getItem(USERS_KEY)
    const parsed: unknown = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed) ? (parsed as LocalUser[]) : []
  } catch {
    return []
  }
}

function saveUsers(users: LocalUser[]): boolean {
  try {
    localStorage.setItem(USERS_KEY, JSON.stringify(users))
    return true
  } catch {
    return false
  }
}

async function hash(password: string): Promise<string> {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(password))
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('')
}

/** 로그인 상태를 기억해 두는 곳 — 서버를 쓸 때도 새로고침 직후 바로 닉네임을 보여 주려고 함께 씀 */
function saveSession(session: SessionUser | null) {
  try {
    if (session) localStorage.setItem(SESSION_KEY, JSON.stringify(session))
    else localStorage.removeItem(SESSION_KEY)
  } catch {
    // 저장 못 해도 이번 방문 동안은 로그인 상태 유지
  }
}

// ── 서버(Supabase) ──────────────────────────────────────────────

type Profile = { id: string; nickname: string; icon: string | null; nickname_set?: boolean; terms_agreed_at?: string | null }

/** provider: 가입한 방법 (Supabase app_metadata.provider — 'email', 'google', 'kakao') */
async function loadProfile(userId: string, email: string, provider = 'email'): Promise<SessionUser | null> {
  if (!supabase) return null
  // '*': nickname_set·terms_agreed_at 열(migrations/010·011)을 아직 만들지 않은 서버에서도 오류 없이 읽히게
  const { data } = await supabase.from('profiles').select('*').eq('id', userId).maybeSingle<Profile>()
  if (!data) return null
  const social = provider !== 'email'
  return {
    id: data.id,
    nickname: data.nickname,
    email,
    icon: data.icon ?? undefined,
    ...(social && { social }),
    ...(data.nickname_set === false && { needsNickname: true }),
    // 열이 없으면(011 실행 전) undefined라 묻지 않음
    ...(data.terms_agreed_at === null && { needsConsent: true }),
  }
}

/** LIKE 검색의 특수 문자(% _ \)를 글자 그대로 찾게 */
const escapeLike = (text: string) => text.replace(/[\\%_]/g, (c) => `\\${c}`)

// ── 화면에서 쓰는 함수 ──────────────────────────────────────────

/** exceptId: 닉네임을 바꿀 때 내 계정은 빼고 확인 */
export async function isNicknameTaken(nickname: string, exceptId?: string): Promise<boolean> {
  const value = nickname.trim()
  if (supabase) {
    let query = supabase.from('profiles').select('id', { count: 'exact', head: true }).ilike('nickname', escapeLike(value))
    if (exceptId) query = query.neq('id', exceptId)
    const { count, error } = await query
    // 확인을 못 하면 가입 단계에서 서버가 다시 막으므로 일단 사용 가능으로
    return !error && (count ?? 0) > 0
  }
  return loadUsers().some((u) => same(u.nickname, value) && u.id !== exceptId)
}

/** 한 번 확인한 닉네임(소문자) → 가입한 회원인지. 같은 이름은 다시 묻지 않음 */
const memberCache = new Map<string, Promise<boolean>>()

/** 이 닉네임들 중 가입한 회원인 것 (소문자, 대소문자 무시). 실패하면 null */
async function lookupMembers(names: string[]): Promise<Set<string> | null> {
  if (!supabase) return new Set(loadUsers().map((u) => u.nickname.trim().toLowerCase()).filter((n) => names.includes(n)))
  // 와일드카드 없는 ILIKE 여러 개 — 배열 값은 따옴표로 감싸 쉼표·괄호가 든 닉네임도 그대로
  const patterns = names.map((n) => `"${escapeLike(n).replace(/["\\]/g, (c) => `\\${c}`)}"`)
  const { data, error } = await supabase.from('profiles').select('nickname').ilikeAnyOf('nickname', patterns)
  return error || !data ? null : new Set(data.map((p: { nickname: string }) => p.nickname.trim().toLowerCase()))
}

/** 글 속 @닉네임 중 가입한 회원 (소문자). 확인하지 못한 이름은 회원이 아닌 것으로 (다음에 다시 확인) */
export async function findMembers(nicknames: string[]): Promise<Set<string>> {
  const names = [...new Set(nicknames.map((n) => n.trim().toLowerCase()).filter(Boolean))]
  const missing = names.filter((n) => !memberCache.has(n))
  if (missing.length) {
    const found = lookupMembers(missing)
    for (const n of missing)
      memberCache.set(
        n,
        found.then((set) => {
          if (!set) memberCache.delete(n)
          return !!set?.has(n)
        }),
      )
  }
  const checked = await Promise.all(names.map(async (n) => [n, await memberCache.get(n)] as const))
  return new Set(checked.filter(([, ok]) => ok).map(([n]) => n))
}

/** 메시지 받을 사람 찾기 — 닉네임에 글자가 들어간 사람 (나는 빼고, 최대 10명). 못 찾거나 실패하면 빈 목록 */
export async function searchUsers(text: string, exceptId: string): Promise<DmUser[]> {
  const value = text.trim()
  if (!value) return []
  if (supabase) {
    const { data, error } = await supabase
      .from('profiles')
      .select('id, nickname, icon')
      .ilike('nickname', `%${escapeLike(value)}%`)
      .neq('id', exceptId)
      .limit(10)
    return error || !data ? [] : (data as Profile[]).map((p) => ({ id: p.id, nickname: p.nickname, icon: p.icon ?? '' }))
  }
  const lower = value.toLowerCase()
  return loadUsers()
    .filter((u) => u.id !== exceptId && u.nickname.toLowerCase().includes(lower))
    .slice(0, 10)
    .map((u) => ({ id: u.id, nickname: u.nickname, icon: u.icon ?? '' }))
}

/** 새 비밀번호 규칙: 10자 이상, 영문·숫자·특수문자(키보드 기호)를 모두 포함 — 서버(Supabase)는 10자·영문·숫자까지 검사 */
export const isStrongPassword = (password: string) =>
  password.length >= 10 && /[A-Za-z]/.test(password) && /\d/.test(password) && /[!-/:-@[-`{-~]/.test(password)

/** 가입에 성공하면 null, 실패하면 이유 */
export async function signUp(input: { email: string; nickname: string; password: string }): Promise<string | null> {
  const email = input.email.trim()
  const nickname = input.nickname.trim()
  if (supabase) {
    // profiles.username(고유)은 로그인에 쓰지 않으므로 겹치지 않는 값을 만들어 넣음
    const username = `u_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`
    const { error } = await supabase.auth.signUp({
      email,
      password: input.password,
      options: { data: { nickname, username } },
    })
    // 가입하면 바로 로그인 상태가 되지만, 화면 흐름(가입 → 로그인)을 지금처럼 맞추려고 로그아웃
    if (!error) await supabase.auth.signOut()
    return error ? signUpErrorText(error.code, error.message) : null
  }
  if (loadUsers().some((u) => same(u.email, email))) return t('이미 가입된 E-mail입니다.')
  if (await isNicknameTaken(nickname)) return t('이미 사용 중인 닉네임입니다.')
  const user: LocalUser = {
    id: `u-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    nickname,
    email,
    passwordHash: await hash(input.password),
    createdAt: new Date().toISOString(),
  }
  return saveUsers([...loadUsers(), user])
    ? null
    : t('이 브라우저에 저장하지 못했습니다. 저장 공간이나 사생활 보호 설정을 확인해 주세요.')
}

function signUpErrorText(code: string | undefined, message: string): string {
  if (code === 'user_already_exists' || /already registered/i.test(message)) return t('이미 가입된 E-mail입니다.')
  if (code === 'weak_password' || /password/i.test(message)) return t('PW는 영문·숫자·특수문자를 섞어 10자 이상으로 입력해 주세요.')
  if (code === 'email_address_invalid' || /email/i.test(message)) return t('올바른 E-mail 주소를 입력해 주세요.')
  // 닉네임이 겹치면 profiles를 만드는 단계에서 막힘
  if (/database error/i.test(message)) return t('이미 사용 중인 닉네임입니다.')
  if (code === 'over_email_send_rate_limit' || /rate limit/i.test(message))
    return t('잠시 후 다시 시도해 주세요. (가입 요청이 너무 많습니다)')
  return t('회원가입에 실패했습니다. 잠시 후 다시 시도해 주세요.')
}

/** E-mail·비밀번호가 맞으면 로그인한 사용자, 아니면 null */
export async function logIn(email: string, password: string): Promise<SessionUser | null> {
  if (supabase) {
    const { data, error } = await supabase.auth.signInWithPassword({ email: email.trim(), password })
    if (error || !data.user) return null
    const session = await loadProfile(data.user.id, data.user.email ?? email.trim())
    saveSession(session)
    return session
  }
  const user = loadUsers().find((u) => same(u.email, email))
  if (!user || user.passwordHash !== (await hash(password))) return null
  const session: SessionUser = { id: user.id, nickname: user.nickname, email: user.email, icon: user.icon }
  saveSession(session)
  return session
}

export type SocialProvider = 'google' | 'kakao' | 'naver'

/** naver-auth가 만드는 네이버 계정의 로그인 주소 끝 (supabase/functions/naver-auth) */
const NAVER_EMAIL_DOMAIN = '@naver.invalid'

/**
 * 네이버 로그인(supabase/functions/naver-auth)에서 돌아온 주소의 #naver_token= / #naver_error=.
 * App이 첫 화면에서 주소를 정리하기 전에, 이 파일을 불러오는 순간 읽고 주소창에서 지움 (구글·카카오의 #access_token은 Supabase 몫이라 그대로)
 */
const naverReturn = (() => {
  const params = new URLSearchParams(window.location.hash.slice(1))
  const token = params.get('naver_token')
  const error = params.get('naver_error')
  if (token === null && error === null) return null
  window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search)
  return { token, error }
})()

/**
 * 구글·카카오·네이버 로그인 화면으로 이동 (처음이면 그대로 가입). 성공하면 페이지를 떠나므로 돌아오지 않고,
 * 이동하지 못하면 이유. 돌아오면 구글·카카오는 Supabase가 주소의 #access_token을, 네이버는 watchSession이 #naver_token을 읽어 로그인함
 */
export async function socialLogIn(provider: SocialProvider): Promise<string | null> {
  if (!supabase) return t('로그인 화면을 열지 못했습니다. 잠시 후 다시 시도해 주세요.')
  if (provider === 'naver') {
    window.location.assign(
      `${config.supabaseUrl}/functions/v1/naver-auth?redirect_to=${encodeURIComponent(window.location.origin)}`,
    )
    return null
  }
  // 카카오는 브라우저에 카카오 로그인이 남아 있고 이미 연결한 적이 있으면 아무것도 묻지 않고 바로 돌아옴 → 구글처럼 계정 고르는 화면을 띄움
  const queryParams: Record<string, string> | undefined = provider === 'kakao' ? { prompt: 'select_account' } : undefined
  const { error } = await supabase.auth.signInWithOAuth({ provider, options: { redirectTo: window.location.origin, queryParams } })
  return error ? t('로그인 화면을 열지 못했습니다. 잠시 후 다시 시도해 주세요.') : null
}

/** 소셜 가입자의 약관 동의를 서버에 남김 (agree_terms, migrations/011). 실패하면 null */
export async function agreeTerms(session: SessionUser): Promise<SessionUser | null> {
  if (!supabase) return null
  const { error } = await supabase.rpc('agree_terms')
  if (error) return null
  const next = { ...session, needsConsent: false }
  saveSession(next)
  return next
}

/** 소셜 가입 뒤 처음 닉네임 정하기. 저장에 실패하면(같은 닉네임이 먼저 생긴 경우 포함) null */
export async function chooseNickname(session: SessionUser, nickname: string): Promise<SessionUser | null> {
  if (!supabase) return null
  const value = nickname.trim()
  const { error } = await supabase.from('profiles').update({ nickname: value, nickname_set: true }).eq('id', session.id)
  if (error) return null
  const next = { ...session, nickname: value, needsNickname: false }
  saveSession(next)
  return next
}

// ── 비밀번호 찾기 (서버가 있을 때만) — 메일로 받은 인증번호를 앱에 입력 ──

let recovery: ReturnType<typeof createRecoveryClient> = null

/** 인증번호 메일을 요청. 성공하면 null, 실패하면 이유 (가입하지 않은 E-mail이어도 서버는 성공으로 답함) */
export async function requestPasswordReset(email: string): Promise<string | null> {
  recovery = createRecoveryClient()
  if (!recovery) return resetErrorText({})
  const { error } = await recovery.auth.resetPasswordForEmail(email.trim())
  return error ? resetErrorText(error, true) : null
}

/** 인증번호를 확인하고 새 비밀번호로 바꿈. 성공하면 null, 실패하면 이유 */
export async function resetPassword(email: string, code: string, password: string): Promise<string | null> {
  recovery ??= createRecoveryClient()
  if (!recovery) return resetErrorText({})
  const address = email.trim().toLowerCase()
  // 인증번호는 한 번만 쓸 수 있어, 확인은 됐는데 비밀번호가 거절된 경우 다시 확인하지 않음 (같은 E-mail일 때만)
  const { data } = await recovery.auth.getSession()
  if (data.session?.user.email?.toLowerCase() !== address) {
    const { error } = await recovery.auth.verifyOtp({ email: address, token: code, type: 'recovery' })
    if (error) return resetErrorText(error)
  }
  const { error } = await recovery.auth.updateUser({ password })
  if (error) return resetErrorText(error)
  // 다른 기기에 남은 로그인도 모두 끊음
  await recovery.auth.signOut()
  recovery = null
  return null
}

/** sending: 인증번호 메일을 요청하다 난 오류 */
function resetErrorText({ code, status }: { code?: string; status?: number }, sending = false): string {
  // 서버에 닿지 못함
  if (status === 0) return t('인터넷 연결을 확인한 뒤 다시 시도해 주세요.')
  switch (code) {
    case 'otp_expired':
      return t('인증번호가 맞지 않거나 시간이 지났습니다. 다시 확인하거나 새로 받아 주세요.')
    case 'same_password':
      return t('지금까지 쓰던 PW와 다른 PW를 입력해 주세요.')
    case 'weak_password':
      return t('PW는 영문·숫자·특수문자를 섞어 10자 이상으로 입력해 주세요.')
    case 'email_address_invalid':
    case 'validation_failed':
      return t('올바른 E-mail 주소를 입력해 주세요.')
    case 'over_email_send_rate_limit':
    case 'over_request_rate_limit':
      return t('요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.')
    case 'email_address_not_authorized':
      return t('메일을 보내지 못했습니다. 서버에 메일 발송(SMTP) 설정이 필요합니다.')
    default: {
      // 원인을 찾을 수 있게 오류 코드를 함께 (SMTP 오류는 500 또는 504)
      const reason = code ?? status ?? '-'
      return sending
        ? t('메일을 보내지 못했습니다. 잠시 후 다시 시도해 주세요. (오류: {reason})', { reason })
        : t('처리하지 못했습니다. 잠시 후 다시 시도해 주세요. (오류: {reason})', { reason })
    }
  }
}

/** 내 계정 정보 일부(아이콘·닉네임)를 바꾸고 바뀐 로그인 정보를 돌려줌. 저장에 실패하면 null */
async function updateProfile(
  session: SessionUser,
  change: { icon: string } | { nickname: string } | { bio: string },
): Promise<SessionUser | null> {
  if (supabase) {
    const { error } = await supabase.from('profiles').update(change).eq('id', session.id)
    if (error) return null
  } else if (!saveUsers(loadUsers().map((u) => (u.id === session.id ? { ...u, ...change } : u)))) {
    return null
  }
  const next = { ...session, ...change }
  saveSession(next)
  return next
}

export async function updateIcon(session: SessionUser, icon: string): Promise<SessionUser | null> {
  // 서버를 쓰면 올린 사진은 저장소(avatars)에 올리고 주소만 저장, 예전 사진은 지움
  const stored = await uploadPhoto('avatars', session.id, icon)
  if (!stored) return null
  const next = await updateProfile(session, { icon: stored })
  if (next && session.icon && session.icon !== stored) void deletePhotos('avatars', [session.icon])
  return next
}

/** 개인 페이지 소개 글 (150자까지) */
export function updateBio(session: SessionUser, bio: string): Promise<SessionUser | null> {
  return updateProfile(session, { bio: bio.trim().slice(0, MAX_BIO_LENGTH) })
}
export const MAX_BIO_LENGTH = 150

export function updateNickname(session: SessionUser, nickname: string): Promise<SessionUser | null> {
  return updateProfile(session, { nickname: nickname.trim() })
}

export async function logOut() {
  saveSession(null)
  await supabase?.auth.signOut()
}

/** 저장소의 {폴더}/ 안 파일 경로들 (이 사람이 올린 글 사진·프로필 사진) */
async function folderFiles(bucket: string, folder: string): Promise<string[]> {
  if (!supabase) return []
  // shortcut: 한 번에 1000개까지만 지움, 사진이 더 많은 계정이 생기면 반복해서 지우기
  const { data } = await supabase.storage.from(bucket).list(folder, { limit: 1000 })
  return (data ?? []).map((f) => `${folder}/${f.name}`)
}

/**
 * 회원 탈퇴 — 비밀번호를 다시 확인한 뒤 계정과 모든 데이터를 지움. 성공하면 null, 실패하면 이유.
 * 소셜 계정은 비밀번호가 없어 확인하지 않음 (화면에서 '탈퇴'를 직접 입력받음).
 * 서버: 사진(저장소)을 먼저 지우고 delete_my_account(supabase/migrations/007_delete_account.sql)로 계정을 지우면
 * 여행·글·댓글·메시지 등은 DB가 함께 지움.
 */
export async function deleteAccount(session: SessionUser, password: string): Promise<string | null> {
  if (supabase) {
    if (!session.social) {
      const { error: wrong } = await supabase.auth.signInWithPassword({ email: session.email, password })
      if (wrong) return t('PW가 올바르지 않습니다.')
    }
    // 이 기기로 오던 알림 끊기
    await disablePush().catch(() => {})
    const { data: sent } = await supabase.from('dm_messages').select('photos').eq('sender_id', session.id)
    const dmPhotos = (sent ?? []).flatMap((m: { photos: string[] | null }) => m.photos ?? [])
    const [postPhotos, avatars] = await Promise.all([folderFiles('post-photos', session.id), folderFiles('avatars', session.id)])
    await Promise.all([
      postPhotos.length && supabase.storage.from('post-photos').remove(postPhotos),
      avatars.length && supabase.storage.from('avatars').remove(avatars),
      dmPhotos.length && supabase.storage.from('dm-photos').remove(dmPhotos),
    ])
    const { error } = await supabase.rpc('delete_my_account')
    if (error) return t('탈퇴하지 못했습니다. 잠시 후 다시 시도해 주세요.')
    saveSession(null)
    // 계정이 이미 없어 서버 로그아웃은 실패할 수 있음 — 이 기기의 로그인만 지우면 됨
    await supabase.auth.signOut({ scope: 'local' }).catch(() => {})
    return null
  }
  const users = loadUsers()
  const me = users.find((u) => u.id === session.id)
  if (!me || me.passwordHash !== (await hash(password))) return t('PW가 올바르지 않습니다.')
  if (!saveUsers(users.filter((u) => u.id !== session.id))) return t('탈퇴하지 못했습니다. 잠시 후 다시 시도해 주세요.')
  saveSession(null)
  return null
}

/** 새로고침 직후 바로 쓰는 마지막 로그인 정보 (서버를 쓰면 watchSession이 곧 확인해서 바로잡음) */
export function loadSession(): SessionUser | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY)
    const parsed = raw ? (JSON.parse(raw) as Partial<SessionUser>) : null
    // 예전 형식(email 없음)이거나 서버 계정이 아닌 기억은 버림
    if (!parsed?.id || !parsed.nickname || typeof parsed.email !== 'string') return null
    return parsed as SessionUser
  } catch {
    return null
  }
}

/**
 * 서버를 쓸 때: 저장된 로그인이 아직 유효한지 확인하고, 다른 탭에서 로그아웃하거나 만료되면 알려 줌.
 * 돌려준 함수를 부르면 그만 지켜봄. 서버가 없으면 아무것도 하지 않음.
 */
export function watchSession(onChange: (user: SessionUser | null) => void): () => void {
  if (!supabase) return () => {}
  const client = supabase
  const sync = async (user: User | undefined) => {
    // 네이버 계정은 naver-auth가 만든 가짜 로그인 주소로 알아봄 — Supabase가 로그인할 때 app_metadata.provider를 'email'로 되돌려서.
    // 화면에는 네이버가 알려 준 이메일을 보여 줌
    const naver = user?.email?.endsWith(NAVER_EMAIL_DOMAIN) ?? false
    const provider = naver ? 'naver' : user?.app_metadata.provider
    const email = naver ? (user?.user_metadata.email ?? '') : (user?.email ?? '')
    const session = user ? await loadProfile(user.id, email, provider) : null
    saveSession(session)
    onChange(session)
  }
  // 네이버에서 돌아왔으면 받은 일회용 토큰으로 먼저 로그인
  const naverLogin = async () => {
    if (!naverReturn) return
    const { token, error } = naverReturn
    const failed = token ? (await client.auth.verifyOtp({ token_hash: token, type: 'magiclink' })).error : error !== 'access_denied'
    // 사용자가 직접 취소한 경우(access_denied)는 알리지 않음
    if (failed) window.alert(t('네이버 로그인에 실패했습니다. 잠시 후 다시 시도해 주세요.'))
  }
  // 소셜 로그인에서 돌아온 직후도 여기서 반영 (getSession은 주소의 로그인 정보를 읽을 때까지 기다림)
  naverLogin()
    .then(() => client.auth.getSession())
    .then(({ data }) => sync(data.session?.user))
  const { data } = client.auth.onAuthStateChange((event, session) => {
    // 로그인 직후는 logIn이 이미 처리 — 로그아웃·만료·다른 탭에서 바뀐 경우만.
    // 이 콜백 안에서 바로 서버를 부르면 멈출 수 있어(Supabase 안내) 한 박자 뒤에
    if (event === 'SIGNED_OUT') setTimeout(() => sync(undefined))
    else if (event === 'USER_UPDATED') setTimeout(() => sync(session?.user))
  })
  return () => data.subscription.unsubscribe()
}
