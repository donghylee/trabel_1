import { useEffect, useState, type FormEvent } from 'react'
import { t } from '../i18n'
import { askConfirm } from '../lib/confirm'
import { inviteCompanion, listCompanions, removeCompanion, type Companions } from '../lib/companions'
import type { SavedTrip } from '../types'
import { UserIcon } from './UserIcon'

/** [동행] — 이 여행을 함께 보고 고치는 사람. 주인은 닉네임으로 초대·빼기, 동행은 나가기 */
export default function CompanionsDialog({
  trip,
  me,
  onLeave,
  onClose,
}: {
  trip: SavedTrip
  me: string
  /** 동행이 [이 여행에서 나가기] — 내 여행 목록에서 빼면 서버에서도 빠짐 */
  onLeave: () => void
  onClose: () => void
}) {
  const [data, setData] = useState<Companions | null | 'failed'>(null)
  const [nickname, setNickname] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)
  const isOwner = !trip.ownerId || trip.ownerId === me

  useEffect(() => {
    let cancelled = false
    listCompanions(trip.id).then((found) => !cancelled && setData(found ?? 'failed'))
    return () => {
      cancelled = true
    }
  }, [trip.id])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  async function invite(e: FormEvent) {
    e.preventDefault()
    const name = nickname.trim().replace(/^@/, '')
    if (!name || typeof data !== 'object' || !data) return
    setBusy(true)
    const result = await inviteCompanion(trip.id, name, me)
    setBusy(false)
    if (typeof result === 'string') {
      setMessage({ ok: false, text: result })
      return
    }
    setData({ ...data, members: [...data.members, result] })
    setNickname('')
    setMessage({ ok: true, text: t('{name}님을 동행으로 초대했어요. 그분의 [내 여행]에 이 여행이 나타나요.', { name: result.nickname }) })
  }

  async function remove(userId: string, name: string) {
    if (typeof data !== 'object' || !data) return
    if (!(await askConfirm(t('{name}님을 이 여행에서 뺄까요?', { name }), t('빼기')))) return
    if (await removeCompanion(trip.id, userId)) setData({ ...data, members: data.members.filter((m) => m.id !== userId) })
    else setMessage({ ok: false, text: t('잠시 후 다시 시도해 주세요.') })
  }

  async function leave() {
    if (!(await askConfirm(t('이 여행에서 나갈까요? 내 여행 목록에서 빠지고, 다시 들어오려면 초대를 받아야 해요.'), t('나가기')))) return
    onLeave()
  }

  return (
    <div className="dialog-backdrop" onClick={onClose}>
      <div
        className="dialog companions-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="companions-title"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="companions-title" className="wizard-title">
          {t('동행')}
        </h2>
        <p className="hint">{t('동행은 이 여행의 일정을 함께 보고 고칠 수 있어요.')}</p>
        {data === null ? (
          <p className="hint">{t('불러오는 중…')}</p>
        ) : data === 'failed' ? (
          <p className="notice error-notice">{t('잠시 후 다시 시도해 주세요.')}</p>
        ) : (
          <ul className="companion-list">
            <li>
              <UserIcon icon={data.owner.icon} name={data.owner.nickname} /> <span>{data.owner.nickname}</span>
              <span className="companion-role">{t('주인')}</span>
            </li>
            {data.members.map((m) => (
              <li key={m.id}>
                <UserIcon icon={m.icon} name={m.nickname} /> <span>{m.nickname}</span>
                {isOwner && (
                  <button type="button" className="link-btn companion-remove" onClick={() => remove(m.id, m.nickname)}>
                    {t('빼기')}
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
        {isOwner && typeof data === 'object' && data && (
          <form className="companion-invite" onSubmit={invite}>
            <input
              className="text-input"
              value={nickname}
              onChange={(e) => {
                setNickname(e.target.value)
                setMessage(null)
              }}
              placeholder={t('초대할 사람의 닉네임')}
              aria-label={t('초대할 사람의 닉네임')}
            />
            <button type="submit" className="btn small primary" disabled={busy || !nickname.trim()}>
              {t('초대')}
            </button>
          </form>
        )}
        {message && <p className={`notice ${message.ok ? 'success' : 'error-notice'}`}>{message.text}</p>}
        <div className="wizard-nav">
          {!isOwner && (
            <button type="button" className="btn danger" onClick={leave}>
              {t('이 여행에서 나가기')}
            </button>
          )}
          <button type="button" className="btn" onClick={onClose}>
            {t('닫기')}
          </button>
        </div>
      </div>
    </div>
  )
}
