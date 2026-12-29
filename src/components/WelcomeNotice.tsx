import { useState } from 'react'
import { t } from '../i18n'

// "다시 보지 않기"는 탭(창)을 닫기 전까지만 유지 — sessionStorage에 기억
const HIDE_KEY = 'trip-route-planner:welcome-hidden'

function isHidden(): boolean {
  try {
    return sessionStorage.getItem(HIDE_KEY) === '1'
  } catch {
    return false
  }
}

/** 처음 들어왔을 때 보여 주는 안내 */
export default function WelcomeNotice() {
  const [open, setOpen] = useState(() => !isHidden())
  const [hide, setHide] = useState(false)
  if (!open) return null

  function close() {
    if (hide) {
      try {
        sessionStorage.setItem(HIDE_KEY, '1')
      } catch {
        // 저장 못 하면 다음 새로고침 때 다시 보임
      }
    }
    setOpen(false)
  }

  return (
    <div className="dialog-backdrop" onClick={close}>
      <div
        className="dialog welcome-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="welcome-title"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="welcome-title" className="wizard-title">
          {t('PLAN:J에 오신 것을 환영합니다')}
        </h2>
        <p className="welcome-text">
          {t('가고 싶은 곳을 고르면 동선과 시간표를 짜 드립니다.')}
          <br />
          {t('로그인하지 않아도 일정을 만들어 볼 수 있습니다.')}
          <br />
          <br />
          {t('기능을 계속 더하고 있습니다. 필요한 기능이 있으면 카카오톡으로 알려 주세요.')}
          <br />
          <br />
          {t('구글로 로그인할 때 앱 이름 대신 다른 이름이 보일 수 있습니다.')}
        </p>
        <label className="welcome-hide">
          <input type="checkbox" checked={hide} onChange={(e) => setHide(e.target.checked)} />
          {t('창을 닫기 전까지 다시 보지 않기')}
        </label>
        <div className="welcome-actions">
          <button type="button" className="btn primary" onClick={close} autoFocus>
            {t('확인')}
          </button>
        </div>
      </div>
    </div>
  )
}
