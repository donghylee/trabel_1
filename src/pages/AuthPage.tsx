import { useEffect, useRef, useState, type FormEvent } from 'react'
import googleIcon from '../assets/social-google.png'
import kakaoIcon from '../assets/social-kakao.png'
import naverIcon from '../assets/social-naver.png'
import { t } from '../i18n'
import NotifySettingsPanel from '../components/NotifySettingsPanel'
import { UserIcon } from '../components/UserIcon'
import {
  DEFAULT_ICON,
  ICON_COLORS,
  agreeTerms,
  chooseNickname,
  deleteAccount,
  isNicknameTaken,
  isStrongPassword,
  logIn,
  requestPasswordReset,
  resetPassword,
  signUp,
  socialLogIn,
  updateBio,
  updateIcon,
  MAX_BIO_LENGTH,
  updateNickname,
  type SessionUser,
  type SocialProvider,
} from '../lib/auth'
import { askConfirm } from '../lib/confirm'
import { serverEnabled } from '../services/supabase'
import { chooseTheme, themeChoice, type ThemeChoice } from '../lib/theme'
import { unblock, useBlocked } from '../lib/moderation'
import { findProfile } from '../lib/follows'

type Props = {
  user: SessionUser | null
  onLogin: (user: SessionUser) => void
  onUserChange: (user: SessionUser) => void
  /** 회원 탈퇴가 끝난 뒤 — 로그아웃과 같이 화면 정리 */
  onAccountDeleted: () => void
}

export default function AuthPage({ user, onLogin, onUserChange, onAccountDeleted }: Props) {
  const [mode, setMode] = useState<'login' | 'signup' | 'forgot'>('login')
  // 가입·비밀번호 변경 직후 로그인 화면에 E-mail을 채우고 안내를 보여 줌
  const [email, setEmail] = useState('')
  const [notice, setNotice] = useState<string | null>(null)

  if (user)
    return (
      <AccountInfo
        user={user}
        onUserChange={onUserChange}
        onDeleted={() => {
          setEmail('')
          setNotice(t('회원 탈퇴가 완료되었습니다. 그동안 이용해 주셔서 감사합니다.'))
          onAccountDeleted()
        }}
      />
    )

  if (mode === 'signup') {
    return (
      <SignupForm
        onCancel={() => setMode('login')}
        onDone={(email) => {
          setEmail(email)
          setNotice(t('회원가입이 완료되었습니다. 로그인해 주세요.'))
          setMode('login')
        }}
      />
    )
  }

  if (mode === 'forgot') {
    return (
      <ForgotForm
        initialEmail={email}
        onCancel={() => setMode('login')}
        onDone={(email) => {
          setEmail(email)
          setNotice(t('비밀번호가 변경되었습니다. 새 PW로 로그인해 주세요.'))
          setMode('login')
        }}
      />
    )
  }

  return (
    <LoginForm
      initialEmail={email}
      notice={notice}
      onLogin={onLogin}
      onSignup={() => setMode('signup')}
      onForgot={(email) => {
        setEmail(email)
        setNotice(null)
        setMode('forgot')
      }}
    />
  )
}

function LoginForm({
  initialEmail,
  notice,
  onLogin,
  onSignup,
  onForgot,
}: {
  initialEmail: string
  notice: string | null
  onLogin: (user: SessionUser) => void
  onSignup: () => void
  onForgot: (email: string) => void
}) {
  const [email, setEmail] = useState(initialEmail)
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  // 서버에 확인하는 동안 버튼을 막아 두 번 눌리지 않게
  const [busy, setBusy] = useState(false)
  const emailRef = useRef<HTMLInputElement>(null)
  const pwRef = useRef<HTMLInputElement>(null)

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!email.trim()) {
      setError(t('E-mail을 입력해 주세요.'))
      emailRef.current?.focus()
      return
    }
    if (!password) {
      setError(t('PW를 입력해 주세요.'))
      pwRef.current?.focus()
      return
    }
    setBusy(true)
    const user = await logIn(email, password)
    setBusy(false)
    if (!user) {
      setError(t('E-mail 또는 PW가 올바르지 않습니다.'))
      return
    }
    onLogin(user)
  }

  return (
    <section className="wizard auth-card">
      <h2 className="wizard-title">{t('로그인')}</h2>
      {notice && !error && <p className="notice success">{notice}</p>}
      <form className="login-row" onSubmit={submit} noValidate>
        <div className="login-inputs">
          <input
            ref={emailRef}
            className="auth-input"
            type="email"
            placeholder="E-mail"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            aria-label="E-mail"
          />
          <input
            ref={pwRef}
            className="auth-input"
            type="password"
            placeholder="PW"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            aria-label="PW"
          />
        </div>
        <button type="submit" className="btn primary login-btn" disabled={busy}>
          Login
        </button>
      </form>
      {error && <p className="field-error">{error}</p>}
      <div className="auth-links">
        <button type="button" className="link-btn signup-link" onClick={onSignup}>
          {t('회원가입')}
        </button>
        {/* 메일을 보낼 서버가 있을 때만 */}
        {serverEnabled && (
          <button type="button" className="link-btn signup-link" onClick={() => onForgot(email)}>
            {t('비밀번호 찾기')}
          </button>
        )}
      </div>
      {/* 소셜 로그인은 서버(Supabase Auth)가 있을 때만 */}
      {serverEnabled && <SocialLogin />}
    </section>
  )
}

/** 구글·카카오·네이버로 계속하기 — 처음이면 그대로 가입되고, 닉네임은 돌아온 뒤 NicknameSetup에서 정함 */
function SocialLogin() {
  const [busy, setBusy] = useState<SocialProvider | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function go(provider: SocialProvider) {
    setBusy(provider)
    setError(null)
    const failure = await socialLogIn(provider)
    // 성공하면 로그인 화면으로 떠나므로 실패했을 때만 되돌림
    if (failure) {
      setBusy(null)
      setError(failure)
    }
  }

  return (
    <div className="social-login">
      <p className="social-divider">{t('또는')}</p>
      {/* 로고는 글자와 같은 뜻이라 화면 읽기 프로그램에는 읽히지 않게 (alt="") */}
      <button type="button" className="btn social-btn google" disabled={busy !== null} onClick={() => void go('google')}>
        <span className="social-label">
          <img className="social-icon" src={googleIcon} alt="" />
          {t('Google로 계속하기')}
        </span>
      </button>
      <button type="button" className="btn social-btn kakao" disabled={busy !== null} onClick={() => void go('kakao')}>
        <span className="social-label">
          <img className="social-icon" src={kakaoIcon} alt="" />
          {t('카카오로 계속하기')}
        </span>
      </button>
      <button type="button" className="btn social-btn naver" disabled={busy !== null} onClick={() => void go('naver')}>
        <span className="social-label">
          <img className="social-icon" src={naverIcon} alt="" />
          {t('네이버로 계속하기')}
        </span>
      </button>
      {error && <p className="field-error">{error}</p>}
      {/* 동의는 가입 첫 단계(SocialSignup ConsentStep)에서 직접 받음 — 여기는 링크만 */}
      <p className="hint legal-links">
        <a href="/terms.html" target="_blank" rel="noopener">
          {t('이용약관')}
        </a>{' '}
        ·{' '}
        <a href="/privacy.html" target="_blank" rel="noopener">
          {t('개인정보처리방침')}
        </a>
      </p>
    </div>
  )
}

type SignupStep = 'consent' | 'profile' | 'notify'

const SIGNUP_STEP_LABELS: Record<SignupStep, string> = { consent: '약관 동의', profile: '프로필', notify: '알림' }

/**
 * 소셜 가입 3단계 — ① 약관 동의(필수) → ② 닉네임·아이콘(닉네임 필수) → ③ 알림(건너뛰기 가능).
 * 이미 닉네임을 정한 소셜 회원이 약관에만 동의하지 않았으면 ①만. 단계마다 서버에 바로 저장하고, 끝나면 onDone.
 */
export function SocialSignup({ user, onDone }: { user: SessionUser; onDone: (user: SessionUser) => void }) {
  // 처음 열 때 정한 단계 — 진행하면서 needs… 값이 바뀌어도 그대로
  const [steps] = useState<SignupStep[]>(() => [
    ...(user.needsConsent ? (['consent'] as const) : []),
    ...(user.needsNickname ? (['profile', 'notify'] as const) : []),
  ])
  const [index, setIndex] = useState(0)
  // 단계마다 저장한 최신 로그인 정보 — 헤더는 다 끝난 뒤 한 번에 바꿈
  const [current, setCurrent] = useState(user)
  const step = steps[index]

  function advance(next: SessionUser) {
    if (index + 1 < steps.length) {
      setCurrent(next)
      setIndex(index + 1)
    } else onDone(next)
  }

  return (
    <section className="wizard auth-card">
      {steps.length > 1 && (
        <ol className="stepper">
          {steps.map((s, i) => (
            <li key={s} className={i === index ? 'active' : i < index ? 'done' : ''}>
              {t(SIGNUP_STEP_LABELS[s])}
            </li>
          ))}
        </ol>
      )}
      {step === 'consent' && <ConsentStep user={current} onNext={advance} />}
      {step === 'profile' && <ProfileStep user={current} onNext={advance} />}
      {step === 'notify' && <NotifyStep user={current} onNext={advance} />}
    </section>
  )
}

const CONSENTS = [
  { key: 'age', label: '만 14세 이상입니다.' },
  { key: 'terms', label: '이용약관에 동의합니다.', href: '/terms.html' },
  { key: 'privacy', label: '개인정보 수집·이용에 동의합니다.', href: '/privacy.html' },
] as const

/** ① 약관 동의 — 셋 다 필수, [모두 동의]로 한 번에 */
function ConsentStep({ user, onNext }: { user: SessionUser; onNext: (user: SessionUser) => void }) {
  const [checked, setChecked] = useState<Record<string, boolean>>({})
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const all = CONSENTS.every((c) => checked[c.key])

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!all) return setError(t('필수 항목에 모두 동의해야 가입할 수 있어요.'))
    setBusy(true)
    const next = await agreeTerms(user)
    setBusy(false)
    if (!next) return setError(t(SAVE_FAILED))
    onNext(next)
  }

  return (
    <form className="signup-form" onSubmit={submit} noValidate>
      <h2 className="wizard-title">{t('약관 동의')}</h2>
      <p className="notice">{t('PLAN:J를 쓰려면 아래 항목에 동의해 주세요.')}</p>
      <div className={`signup-agree ${error ? 'invalid' : ''}`}>
        <label className="consent-all">
          <input
            type="checkbox"
            checked={all}
            onChange={(e) => {
              setChecked(Object.fromEntries(CONSENTS.map((c) => [c.key, e.target.checked])))
              setError(null)
            }}
          />
          {t('모두 동의합니다.')}
        </label>
        {CONSENTS.map((c) => (
          <label key={c.key}>
            <input
              type="checkbox"
              checked={!!checked[c.key]}
              onChange={(e) => {
                setChecked({ ...checked, [c.key]: e.target.checked })
                setError(null)
              }}
            />
            {t('(필수)')} {t(c.label)}
            {'href' in c && (
              // 새 탭으로 — 진행 중인 가입 화면이 사라지지 않게
              <a className="consent-link" href={c.href} target="_blank" rel="noopener">
                {t('보기')}
              </a>
            )}
          </label>
        ))}
        {error && <p className="field-error">{error}</p>}
      </div>
      <div className="wizard-nav">
        <button type="submit" className="btn primary" disabled={busy}>
          {t('다음')}
        </button>
      </div>
    </form>
  )
}

/** ② 닉네임(필수)과 프로필 아이콘 — 임시 닉네임(여행자…) 대신 쓸 이름 */
function ProfileStep({ user, onNext }: { user: SessionUser; onNext: (user: SessionUser) => void }) {
  const [nickname, setNickname] = useState('')
  const [icon, setIcon] = useState(user.icon || DEFAULT_ICON)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    const value = nickname.trim()
    if (!value) return setError(t('닉네임을 입력해 주세요.'))
    if (value.length > 30) return setError(t('닉네임은 30자 이내로 입력해 주세요.'))
    setBusy(true)
    if (await isNicknameTaken(value, user.id)) {
      setBusy(false)
      return setError(t('이미 사용 중인 닉네임입니다.'))
    }
    const named = await chooseNickname(user, value)
    // 확인한 사이 같은 닉네임이 생기면 서버의 고유 규칙이 막음
    if (!named) {
      setBusy(false)
      return setError(t('저장하지 못했습니다. 다른 닉네임으로 다시 시도해 주세요.'))
    }
    // 아이콘은 못 저장해도 가입은 이어 감 — 계정 설정에서 다시 바꿀 수 있음
    const next = icon !== (user.icon || DEFAULT_ICON) ? ((await updateIcon(named, icon)) ?? named) : named
    setBusy(false)
    onNext(next)
  }

  return (
    <form className="signup-form" onSubmit={submit} noValidate>
      <h2 className="wizard-title">{t('프로필 만들기')}</h2>
      <p className="notice">{t('PLAN:J에서 쓸 닉네임을 정해 주세요. 글과 메시지에 이 이름이 보여요.')}</p>
      <div className="signup-field">
        <label htmlFor="setup-nickname">{t('닉네임')}</label>
        <input
          id="setup-nickname"
          className={`auth-input ${error ? 'invalid' : ''}`}
          autoComplete="nickname"
          maxLength={30}
          placeholder={t('닉네임')}
          value={nickname}
          onChange={(e) => {
            setNickname(e.target.value)
            setError(null)
          }}
          aria-invalid={!!error}
          autoFocus
        />
        {error ? <p className="field-error">{error}</p> : <p className="hint">{t('나중에 계정 설정에서 바꿀 수 있어요.')}</p>}
      </div>
      <div className="signup-field">
        {/* 안내 문구도 같은 제목 글씨(.signup-field > label)로 */}
        <label>
          {t('프로필 아이콘')} {t('(가입 후 마이페이지에서 이미지로 변경이 가능합니다.)')}
        </label>
        <div className="icon-grid" role="radiogroup" aria-label={t('프로필 아이콘')}>
          {ICON_COLORS.map((choice, i) => (
            <button
              key={choice}
              type="button"
              role="radio"
              aria-checked={icon === choice}
              aria-label={t('색 {n}', { n: i + 1 })}
              className={`icon-choice ${icon === choice ? 'selected' : ''}`}
              style={{ background: choice }}
              onClick={() => setIcon(choice)}
            >
              {[...nickname.trim()][0]?.toUpperCase()}
            </button>
          ))}
        </div>
      </div>
      <div className="wizard-nav">
        <button type="submit" className="btn primary" disabled={busy}>
          {t('다음')}
        </button>
      </div>
    </form>
  )
}

/** ③ 알림 — 계정 설정과 같은 알림 설정, 건너뛸 수 있음 */
function NotifyStep({ user, onNext }: { user: SessionUser; onNext: (user: SessionUser) => void }) {
  return (
    <div className="signup-form">
      {/* 제목 '알림 설정'은 NotifySettingsPanel이 보여 줌 — 여기서는 단계 제목만 */}
      <h2 className="wizard-title">{t('알림 받기')}</h2>
      <p className="notice">{t('여행 일정·좋아요·메시지 알림을 받을지 정해 주세요. 나중에 계정 설정에서 바꿀 수 있어요.')}</p>
      <NotifySettingsPanel user={user} />
      <div className="wizard-nav">
        <button type="button" className="btn" onClick={() => onNext(user)}>
          {t('건너뛰기')}
        </button>
        <button type="button" className="btn primary" onClick={() => onNext(user)}>
          {t('시작하기')}
        </button>
      </div>
    </div>
  )
}

/** 인증번호를 다시 받을 수 있을 때까지 (서버 제한과 같게) */
const RESEND_SECONDS = 60

/** 비밀번호 찾기 — E-mail로 인증번호를 받아 새 비밀번호로 바꿈 */
function ForgotForm({
  initialEmail,
  onCancel,
  onDone,
}: {
  initialEmail: string
  onCancel: () => void
  onDone: (email: string) => void
}) {
  const [step, setStep] = useState<'email' | 'code'>('email')
  const [email, setEmail] = useState(initialEmail)
  const [code, setCode] = useState('')
  const [password, setPassword] = useState('')
  const [passwordConfirm, setPasswordConfirm] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [wait, setWait] = useState(0)

  useEffect(() => {
    if (wait === 0) return
    const timer = setTimeout(() => setWait(wait - 1), 1000)
    return () => clearTimeout(timer)
  }, [wait])

  const emailValid = () => {
    const ok = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())
    setError(ok ? null : t('올바른 E-mail 주소를 입력해 주세요.'))
    return ok
  }

  async function send() {
    if (!emailValid()) return
    setBusy(true)
    const failure = await requestPasswordReset(email)
    setBusy(false)
    setError(failure)
    if (failure) return
    setNotice(t('가입된 E-mail이면 인증번호를 보냈습니다. 메일이 없으면 스팸함도 확인해 주세요.'))
    setCode('')
    setWait(RESEND_SECONDS)
    setStep('code')
  }

  async function change() {
    if (!code) return setError(t('인증번호를 입력해 주세요.'))
    if (!isStrongPassword(password)) return setError(t('PW는 영문·숫자·특수문자를 섞어 10자 이상으로 입력해 주세요.'))
    if (password !== passwordConfirm) return setError(t('PW가 일치하지 않습니다.'))
    setBusy(true)
    const failure = await resetPassword(email, code, password)
    setBusy(false)
    if (failure) {
      setNotice(null)
      setError(failure)
      return
    }
    onDone(email.trim())
  }

  return (
    <section className="wizard auth-card">
      <h2 className="wizard-title">{t('비밀번호 찾기')}</h2>
      {error ? (
        <p className="notice error-notice" role="alert">
          {error}
        </p>
      ) : (
        notice && (
          <p className="notice success" role="status">
            {notice}
          </p>
        )
      )}
      <form
        className="signup-form"
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          void (step === 'email' ? send() : change())
        }}
      >
        <div className="signup-field">
          <label htmlFor="forgot-email">E-mail</label>
          <input
            id="forgot-email"
            className="auth-input"
            type="email"
            autoComplete="email"
            placeholder="example@email.com"
            value={email}
            readOnly={step === 'code'}
            onChange={(e) => setEmail(e.target.value)}
          />
          {step === 'email' && <p className="hint">{t('가입할 때 쓴 E-mail로 인증번호를 보내 드립니다.')}</p>}
        </div>

        {step === 'code' && (
          <>
            <div className="signup-field">
              <label htmlFor="forgot-code">{t('인증번호')}</label>
              <div className="with-button">
                <input
                  id="forgot-code"
                  className="auth-input"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={10}
                  placeholder={t('메일로 받은 숫자')}
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                  autoFocus
                />
                <button type="button" className="btn small" disabled={busy || wait > 0} onClick={() => void send()}>
                  {wait > 0 ? t('다시 받기 ({n}초)', { n: wait }) : t('다시 받기')}
                </button>
              </div>
            </div>
            <div className="signup-field">
              <label htmlFor="forgot-password">{t('새 PW')}</label>
              <input
                id="forgot-password"
                className="auth-input"
                type="password"
                autoComplete="new-password"
                placeholder={t('PW (영문·숫자·특수문자 10자 이상)')}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>
            <div className="signup-field">
              <label htmlFor="forgot-passwordConfirm">{t('PW 확인')}</label>
              <input
                id="forgot-passwordConfirm"
                className="auth-input"
                type="password"
                autoComplete="new-password"
                placeholder={t('PW 다시 입력')}
                value={passwordConfirm}
                onChange={(e) => setPasswordConfirm(e.target.value)}
              />
            </div>
          </>
        )}

        {/* 메일을 보고 오는 사이 앱이 새로 열려도 받은 번호로 이어서 할 수 있게 */}
        {step === 'email' && (
          <button type="button" className="link-btn signup-link" onClick={() => emailValid() && setStep('code')}>
            {t('이미 인증번호를 받았어요')}
          </button>
        )}

        <div className="wizard-nav">
          <button
            type="button"
            className="btn"
            onClick={() => {
              if (step === 'email') return onCancel()
              setError(null)
              setNotice(null)
              setStep('email')
            }}
          >
            {step === 'email' ? t('로그인으로 돌아가기') : t('이전')}
          </button>
          <button type="submit" className="btn primary" disabled={busy || (step === 'email' && wait > 0)}>
            {step === 'code' ? t('비밀번호 변경') : wait > 0 ? t('다시 받기 ({n}초)', { n: wait }) : t('인증번호 받기')}
          </button>
        </div>
      </form>
    </section>
  )
}

type Field = 'email' | 'nickname' | 'password' | 'passwordConfirm'

const FIELD_LABELS: Record<Field, string> = {
  email: 'E-mail',
  nickname: '닉네임',
  password: 'PW',
  passwordConfirm: 'PW 확인',
}
const FIELD_ORDER: Field[] = ['email', 'nickname', 'password', 'passwordConfirm']

/** 중복 확인 결과 — 확인한 값과 함께 기억해서, 값을 고치면 다시 확인하게 함 */
type Check = { value: string; ok: boolean } | null

function SignupForm({ onCancel, onDone }: { onCancel: () => void; onDone: (email: string) => void }) {
  const [values, setValues] = useState<Record<Field, string>>({
    email: '',
    nickname: '',
    password: '',
    passwordConfirm: '',
  })
  const [agreed, setAgreed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [nicknameCheck, setNicknameCheck] = useState<Check>(null)
  const [errors, setErrors] = useState<Partial<Record<Field | 'agree', string>>>({})
  const [summary, setSummary] = useState<string | null>(null)
  const refs = useRef<Partial<Record<Field | 'agree', HTMLInputElement | null>>>({})

  function change(field: Field, value: string) {
    setValues((v) => ({ ...v, [field]: value }))
    setErrors((e) => ({ ...e, [field]: undefined }))
  }

  const nicknameChecked = nicknameCheck?.ok && nicknameCheck.value === values.nickname.trim()

  async function checkNickname() {
    const value = values.nickname.trim()
    if (!value) {
      setErrors((e) => ({ ...e, nickname: t('닉네임을 입력한 뒤 중복 확인을 눌러 주세요.') }))
      refs.current.nickname?.focus()
      return
    }
    setNicknameCheck({ value, ok: !(await isNicknameTaken(value)) })
    setErrors((e) => ({ ...e, nickname: undefined }))
  }

  async function submit(e: FormEvent) {
    e.preventDefault()
    const next: typeof errors = {}

    // 1) 빈 칸부터 안내
    const empty = FIELD_ORDER.filter((f) => !values[f].trim())
    for (const f of empty) next[f] = t('{field} 칸이 비어 있습니다. 입력해 주세요.', { field: t(FIELD_LABELS[f]) })
    if (empty.length > 0) {
      setErrors(next)
      setSummary(t('비어 있는 칸이 있습니다: {fields}', { fields: empty.map((f) => t(FIELD_LABELS[f])).join(', ') }))
      refs.current[empty[0]]?.focus()
      return
    }

    // 2) 내용 확인
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email.trim())) next.email = t('올바른 E-mail 주소를 입력해 주세요.')
    if (!nicknameChecked)
      next.nickname =
        nicknameCheck?.value === values.nickname.trim() ? t('이미 사용 중인 닉네임입니다.') : t('닉네임 중복 확인을 해 주세요.')
    if (!isStrongPassword(values.password)) next.password = t('PW는 영문·숫자·특수문자를 섞어 10자 이상으로 입력해 주세요.')
    if (values.password !== values.passwordConfirm) next.passwordConfirm = t('PW가 일치하지 않습니다.')
    if (!agreed) next.agree = t('약관에 동의(체크)해야 회원가입이 가능합니다.')

    const first = ([...FIELD_ORDER, 'agree'] as const).find((f) => next[f])
    if (first) {
      setErrors(next)
      setSummary(t('입력한 내용을 확인해 주세요.'))
      refs.current[first]?.focus()
      return
    }

    setBusy(true)
    const failure = await signUp({ email: values.email, nickname: values.nickname, password: values.password })
    setBusy(false)
    if (failure) {
      setSummary(failure)
      return
    }
    onDone(values.email.trim())
  }

  function input(field: Field, props: { type?: string; autoComplete?: string; placeholder?: string }) {
    return (
      <input
        ref={(el) => {
          refs.current[field] = el
        }}
        id={`signup-${field}`}
        className={`auth-input ${errors[field] ? 'invalid' : ''}`}
        value={values[field]}
        onChange={(e) => change(field, e.target.value)}
        aria-invalid={!!errors[field]}
        {...props}
      />
    )
  }

  function feedback(field: 'nickname', checked: boolean | undefined, check: Check, value: string) {
    if (errors[field]) return <p className="field-error">{errors[field]}</p>
    if (check && check.value === value.trim())
      return checked ? (
        <p className="field-ok">{t('사용할 수 있는 {field}입니다.', { field: t(FIELD_LABELS[field]) })}</p>
      ) : (
        <p className="field-error">{t('이미 사용 중인 {field}입니다.', { field: t(FIELD_LABELS[field]) })}</p>
      )
    return null
  }

  return (
    <section className="wizard auth-card">
      <h2 className="wizard-title">{t('회원가입')}</h2>
      {summary && <p className="notice error-notice">{summary}</p>}
      <form className="signup-form" onSubmit={submit} noValidate>
        <div className="signup-field">
          <label htmlFor="signup-email">E-mail</label>
          {input('email', { type: 'email', autoComplete: 'email', placeholder: 'example@email.com' })}
          {errors.email ? (
            <p className="field-error">{errors.email}</p>
          ) : (
            <p className="hint">{t('로그인할 때 이 E-mail을 씁니다.')}</p>
          )}
        </div>

        <div className="signup-field">
          <label htmlFor="signup-nickname">{t('닉네임')}</label>
          <div className="with-button">
            {input('nickname', { autoComplete: 'nickname', placeholder: t('닉네임') })}
            <button type="button" className="btn small" onClick={checkNickname}>
              {t('중복 확인')}
            </button>
          </div>
          {feedback('nickname', nicknameChecked, nicknameCheck, values.nickname)}
        </div>

        <div className="signup-field">
          <label htmlFor="signup-password">PW</label>
          {input('password', { type: 'password', autoComplete: 'new-password', placeholder: t('PW (영문·숫자·특수문자 10자 이상)') })}
          {errors.password ? (
            <p className="field-error">{errors.password}</p>
          ) : (
            <p className="hint">{t('예: trip2026!go (영문·숫자·특수문자를 섞어 10자 이상)')}</p>
          )}
        </div>

        <div className="signup-field">
          <label htmlFor="signup-passwordConfirm">{t('PW 확인')}</label>
          {input('passwordConfirm', { type: 'password', autoComplete: 'new-password', placeholder: t('PW 다시 입력') })}
          {errors.passwordConfirm && <p className="field-error">{errors.passwordConfirm}</p>}
        </div>

        <div className={`signup-agree ${errors.agree ? 'invalid' : ''}`}>
          <label>
            <input
              ref={(el) => {
                refs.current.agree = el
              }}
              type="checkbox"
              checked={agreed}
              onChange={(e) => {
                setAgreed(e.target.checked)
                setErrors((er) => ({ ...er, agree: undefined }))
              }}
            />
            {t('만 14세 이상이며, 이용약관 및 개인정보 수집·이용에 동의합니다. (필수)')}
          </label>
          {/* 새 탭으로 — 입력하던 가입 양식이 사라지지 않게 */}
          <p className="legal-links">
            <a href="/terms.html" target="_blank" rel="noopener">
              {t('이용약관')}
            </a>{' '}
            ·{' '}
            <a href="/privacy.html" target="_blank" rel="noopener">
              {t('개인정보처리방침')}
            </a>
          </p>
          <p className={errors.agree ? 'field-error' : 'hint'}>
            {errors.agree ?? t('체크박스에 체크해야 회원가입이 가능합니다.')}
          </p>
        </div>

        <div className="wizard-nav">
          <button type="button" className="btn" onClick={onCancel}>
            {t('로그인으로 돌아가기')}
          </button>
          <button type="submit" className="btn primary" disabled={busy}>
            {t('회원가입')}
          </button>
        </div>
      </form>
    </section>
  )
}

/** 올린 사진을 가운데 기준 정사각형 96px로 줄여 data URL로 (localStorage에 넣을 수 있게) */
function shrinkImage(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      const size = 96
      const side = Math.min(img.width, img.height)
      const canvas = document.createElement('canvas')
      canvas.width = size
      canvas.height = size
      canvas.getContext('2d')?.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, size, size)
      URL.revokeObjectURL(url)
      resolve(canvas.toDataURL('image/jpeg', 0.85))
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error(t('이미지를 읽지 못했습니다.')))
    }
    img.src = url
  })
}

type Message = { ok: boolean; text: string } | null

const SAVE_FAILED = '저장하지 못했습니다. 잠시 후 다시 시도해 주세요.'

/** 로그아웃은 헤더의 닉네임 메뉴에서 */
function AccountInfo({
  user,
  onUserChange,
  onDeleted,
}: {
  user: SessionUser
  onUserChange: (user: SessionUser) => void
  onDeleted: () => void
}) {
  // 골랐지만 아직 [확인]을 누르지 않은 아이콘 — 위쪽 프로필 아이콘 자리에 바로 보여 줌
  const [pendingIcon, setPendingIcon] = useState<string | null>(null)
  return (
    <section className="wizard auth-card">
      <h2 className="wizard-title">{t('계정 설정')}</h2>
      <NicknameEditor user={user} shownIcon={pendingIcon ?? user.icon} onUserChange={onUserChange} />
      <IconEditor user={user} pending={pendingIcon} onPendingChange={setPendingIcon} onUserChange={onUserChange} />
      {/* 소개 글은 서버 프로필에만 (017_profile_page.sql) */}
      {serverEnabled && <BioEditor user={user} />}
      {/* 알림은 서버 함수가 보내므로 서버가 있을 때만 */}
      {serverEnabled && <NotifySettingsPanel user={user} />}
      <ThemeSettings />
      {serverEnabled && <BlockedUsers user={user} />}
      <DeleteAccount user={user} onDeleted={onDeleted} />
    </section>
  )
}

/** 개인 페이지에 보이는 소개 글 (150자까지) */
function BioEditor({ user }: { user: SessionUser }) {
  // null: 불러오는 중
  const [saved, setSaved] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const [message, setMessage] = useState<Message>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let cancelled = false
    findProfile(user.nickname).then((p) => {
      if (cancelled) return
      setSaved(p?.bio ?? '')
      setDraft(p?.bio ?? '')
    })
    return () => {
      cancelled = true
    }
  }, [user.nickname])

  async function save() {
    setBusy(true)
    const next = await updateBio(user, draft)
    setBusy(false)
    if (!next) return setMessage({ ok: false, text: t(SAVE_FAILED) })
    const value = draft.trim().slice(0, MAX_BIO_LENGTH)
    setSaved(value)
    setDraft(value)
    setMessage({ ok: true, text: t('소개를 저장했습니다.') })
  }

  return (
    <div className="notify-settings bio-settings">
      <h3 className="notify-title">
        <label htmlFor="bio-input">{t('소개')}</label>
      </h3>
      <textarea
        id="bio-input"
        className="text-input"
        rows={3}
        maxLength={MAX_BIO_LENGTH}
        value={draft}
        disabled={saved === null}
        placeholder={saved === null ? t('불러오는 중…') : t('나를 소개해 보세요. (150자까지)')}
        onChange={(e) => {
          setDraft(e.target.value)
          setMessage(null)
        }}
      />
      <div className="bio-actions">
        <span className="hint">
          {draft.length}/{MAX_BIO_LENGTH} · {t('개인 페이지에 보여요.')}
        </span>
        <button type="button" className="btn small primary" disabled={busy || saved === null || draft.trim() === saved} onClick={save}>
          {t('저장')}
        </button>
      </div>
      {message && <p className={message.ok ? 'field-ok' : 'field-error'}>{message.text}</p>}
    </div>
  )
}

/** 차단한 사용자 — 목록과 [차단 해제] */
function BlockedUsers({ user }: { user: SessionUser }) {
  const blocked = useBlocked(user.id)
  const [failed, setFailed] = useState(false)
  return (
    <div className="notify-settings blocked-settings">
      <h3 className="notify-title">{t('차단한 사용자')}</h3>
      {blocked.length === 0 ? (
        <p className="hint">{t('차단한 사용자가 없어요.')}</p>
      ) : (
        <ul className="companion-list">
          {blocked.map((u) => (
            <li key={u.id}>
              <UserIcon icon={u.icon} name={u.nickname} /> <span>{u.nickname}</span>
              <button
                type="button"
                className="link-btn companion-remove"
                onClick={async () => {
                  if (await askConfirm(t('{name}님의 차단을 해제할까요?', { name: u.nickname }), t('차단 해제')))
                    setFailed(!(await unblock(user.id, u.id)))
                }}
              >
                {t('차단 해제')}
              </button>
            </li>
          ))}
        </ul>
      )}
      {failed && <p className="notice error-notice">{t('잠시 후 다시 시도해 주세요.')}</p>}
    </div>
  )
}

/** 화면 모드 — 이 기기에만 기억 (lib/theme) */
function ThemeSettings() {
  const [choice, setChoice] = useState<ThemeChoice>(themeChoice)
  const options: [ThemeChoice, string][] = [
    ['system', t('기기 설정 따르기')],
    ['light', t('밝게')],
    ['dark', t('어둡게')],
  ]
  return (
    <div className="notify-settings theme-settings">
      <h3 className="notify-title">{t('화면 모드')}</h3>
      <div className="chips" role="group" aria-label={t('화면 모드')}>
        {options.map(([value, label]) => (
          <button
            key={value}
            type="button"
            className={`chip ${choice === value ? 'active' : ''}`}
            aria-pressed={choice === value}
            onClick={() => {
              chooseTheme(value)
              setChoice(value)
            }}
          >
            {label}
          </button>
        ))}
      </div>
      <p className="hint">{t('이 기기에서만 바뀌어요. 지도는 밝은 그대로 보여요.')}</p>
    </div>
  )
}

/** [회원 탈퇴] → 안내 + PW(소셜 계정은 '탈퇴') 다시 입력 → 확인 창 → 계정과 모든 데이터 삭제 */
function DeleteAccount({ user, onDeleted }: { user: SessionUser; onDeleted: () => void }) {
  const [open, setOpen] = useState(false)
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const pwRef = useRef<HTMLInputElement>(null)
  // 소셜 계정은 비밀번호가 없어 이 낱말을 직접 입력해 확인
  const confirmWord = t('탈퇴')

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (user.social ? password.trim() !== confirmWord : !password) {
      setError(user.social ? t("확인을 위해 '{word}'를 입력해 주세요.", { word: confirmWord }) : t('PW를 입력해 주세요.'))
      pwRef.current?.focus()
      return
    }
    if (!(await askConfirm(t('정말 탈퇴할까요? 지운 계정과 데이터는 되돌릴 수 없어요.'), t('탈퇴하기')))) return
    setBusy(true)
    const failed = await deleteAccount(user, password)
    setBusy(false)
    if (failed) {
      setError(failed)
      pwRef.current?.focus()
      return
    }
    onDeleted()
  }

  if (!open)
    return (
      <div className="delete-account">
        <button type="button" className="link-btn delete-account-link" onClick={() => setOpen(true)}>
          {t('회원 탈퇴')}
        </button>
      </div>
    )

  return (
    <form className="delete-account" onSubmit={submit}>
      <h3 className="notify-title">{t('회원 탈퇴')}</h3>
      <p className="notice">
        {t('탈퇴하면 저장한 여행, 올린 글·사진, 댓글, 좋아요, 북마크, 메시지가 모두 지워지고 되돌릴 수 없어요.')}
      </p>
      <input
        ref={pwRef}
        className={`auth-input ${error ? 'invalid' : ''}`}
        type={user.social ? 'text' : 'password'}
        placeholder={
          user.social ? t("탈퇴하려면 '{word}'를 입력해 주세요", { word: confirmWord }) : t('PW를 다시 입력해 주세요')
        }
        autoComplete={user.social ? 'off' : 'current-password'}
        value={password}
        onChange={(e) => {
          setPassword(e.target.value)
          setError(null)
        }}
        aria-label={user.social ? t('탈퇴 확인') : 'PW'}
        autoFocus
      />
      {error && <p className="field-error">{error}</p>}
      <div className="confirm-row">
        <button type="submit" className="btn small danger" disabled={busy}>
          {busy ? t('탈퇴하는 중…') : t('탈퇴하기')}
        </button>
        <button
          type="button"
          className="btn small"
          disabled={busy}
          onClick={() => {
            setOpen(false)
            setPassword('')
            setError(null)
          }}
        >
          {t('취소')}
        </button>
      </div>
    </form>
  )
}

/** 닉네임 옆 [수정] → 입력·중복 확인 → [확인]으로 저장, [취소]로 되돌림 */
function NicknameEditor({
  user,
  shownIcon,
  onUserChange,
}: {
  user: SessionUser
  shownIcon?: string
  onUserChange: (user: SessionUser) => void
}) {
  const [draft, setDraft] = useState<string | null>(null)
  const [check, setCheck] = useState<Check>(null)
  const [message, setMessage] = useState<Message>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  const value = draft?.trim() ?? ''
  const unchanged = value === user.nickname
  const checked = check?.ok && check.value === value

  async function checkDuplicate() {
    if (!value) {
      setMessage({ ok: false, text: t('닉네임을 입력해 주세요.') })
      inputRef.current?.focus()
      return
    }
    if (unchanged) {
      setMessage({ ok: false, text: t('지금 쓰고 있는 닉네임과 같습니다.') })
      return
    }
    const ok = !(await isNicknameTaken(value, user.id))
    setCheck({ value, ok })
    setMessage(ok ? { ok: true, text: t('사용할 수 있는 닉네임입니다.') } : { ok: false, text: t('이미 사용 중인 닉네임입니다.') })
  }

  async function confirm() {
    if (!value) {
      setMessage({ ok: false, text: t('닉네임을 입력해 주세요.') })
      inputRef.current?.focus()
      return
    }
    if (unchanged) {
      setDraft(null)
      setMessage(null)
      return
    }
    if (!checked) {
      setMessage({
        ok: false,
        text: check?.value === value ? t('이미 사용 중인 닉네임입니다.') : t('닉네임 중복 확인을 해 주세요.'),
      })
      return
    }
    const next = await updateNickname(user, value)
    if (!next) {
      setMessage({ ok: false, text: t(SAVE_FAILED) })
      return
    }
    onUserChange(next)
    setDraft(null)
    setCheck(null)
    setMessage({ ok: true, text: t('닉네임을 바꿨습니다.') })
  }

  function cancel() {
    setDraft(null)
    setCheck(null)
    setMessage(null)
  }

  return (
    <div className="account-profile">
      <UserIcon icon={shownIcon} name={user.nickname} size="large" />
      <div className="account-main">
        {draft === null ? (
          <div className="account-nickname-row">
            <span className="account-nickname">{user.nickname}</span>
            <button
              type="button"
              className="btn small"
              onClick={() => {
                setDraft(user.nickname)
                setMessage(null)
              }}
            >
              {t('수정')}
            </button>
          </div>
        ) : (
          <div className="with-button">
            <input
              ref={inputRef}
              className={`auth-input ${message && !message.ok ? 'invalid' : ''}`}
              value={draft}
              onChange={(e) => {
                setDraft(e.target.value)
                setMessage(null)
              }}
              aria-label={t('새 닉네임')}
              autoFocus
            />
            <button type="button" className="btn small" onClick={checkDuplicate}>
              {t('중복 확인')}
            </button>
          </div>
        )}
        {/* 카카오는 E-mail을 주지 않을 수 있음 */}
        {user.email && <div className="hint">E-mail: {user.email}</div>}
        {message && <p className={message.ok ? 'field-ok' : 'field-error'}>{message.text}</p>}
        {draft !== null && (
          <div className="confirm-row">
            <button type="button" className="btn small primary" onClick={confirm}>
              {t('확인')}
            </button>
            <button type="button" className="btn small" onClick={cancel}>
              {t('취소')}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

/** 아이콘을 고르면 위쪽 아이콘 자리가 먼저 바뀌고, [확인]을 눌러야 저장. [취소]면 되돌림 */
function IconEditor({
  user,
  pending,
  onPendingChange: setPending,
  onUserChange,
}: {
  user: SessionUser
  pending: string | null
  onPendingChange: (icon: string | null) => void
  onUserChange: (user: SessionUser) => void
}) {
  const current = user.icon || DEFAULT_ICON
  const [message, setMessage] = useState<Message>(null)
  // 아이콘 목록은 [▼]를 눌렀을 때만 (기본은 접힘)
  const [open, setOpen] = useState(false)
  const shown = pending ?? current

  async function upload(file: File | undefined) {
    if (!file) return
    if (!file.type.startsWith('image/')) {
      setMessage({ ok: false, text: t('이미지 파일만 올릴 수 있습니다.') })
      return
    }
    try {
      setPending(await shrinkImage(file))
      setMessage(null)
    } catch {
      setMessage({ ok: false, text: t('이미지를 읽지 못했습니다. 다른 파일로 시도해 주세요.') })
    }
  }

  async function confirm() {
    if (!pending) return
    const next = await updateIcon(user, pending)
    if (!next) {
      setMessage({ ok: false, text: t(SAVE_FAILED) })
      return
    }
    onUserChange(next)
    setPending(null)
    setMessage({ ok: true, text: t('아이콘을 바꿨습니다.') })
  }

  return (
    <div className="signup-field">
      <div className="icon-editor-head">
        <span>{t('프로필 아이콘')}</span>
        <button
          type="button"
          className="icon-toggle"
          aria-expanded={open}
          aria-controls="icon-choices"
          aria-label={open ? t('프로필 아이콘 목록 접기') : t('프로필 아이콘 목록 펼치기')}
          onClick={() => setOpen(!open)}
        >
          {open ? '▲' : '▼'}
        </button>
      </div>
      {open && (
        <div id="icon-choices" className="icon-choices">
          <div className="icon-grid" role="radiogroup" aria-label={t('프로필 아이콘')}>
            {ICON_COLORS.map((icon, i) => (
              <button
                key={icon}
                type="button"
                role="radio"
                aria-checked={shown === icon}
                aria-label={t('색 {n}', { n: i + 1 })}
                className={`icon-choice ${shown === icon ? 'selected' : ''}`}
                style={{ background: icon }}
                onClick={() => {
                  setPending(icon === current ? null : icon)
                  setMessage(null)
                }}
              >
                {[...user.nickname.trim()][0]?.toUpperCase()}
              </button>
            ))}
          </div>
          <label className="btn small icon-upload">
            {t('사진 올리기')}
            <input
              type="file"
              accept="image/*"
              onChange={(e) => {
                upload(e.target.files?.[0])
                // 같은 파일을 다시 골라도 반영되게
                e.target.value = ''
              }}
              hidden
            />
          </label>
        </div>
      )}
      {/* 고른 아이콘의 [확인]·[취소]와 안내는 목록을 접어도 보임 */}
      {message && <p className={message.ok ? 'field-ok' : 'field-error'}>{message.text}</p>}
      {pending && (
        <div className="confirm-row">
          <button type="button" className="btn small primary" onClick={confirm}>
            {t('확인')}
          </button>
          <button
            type="button"
            className="btn small"
            onClick={() => {
              setPending(null)
              setMessage(null)
            }}
          >
            {t('취소')}
          </button>
        </div>
      )}
    </div>
  )
}
