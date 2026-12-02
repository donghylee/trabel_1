import { useEffect, useState } from 'react'
import { t } from '../i18n'
import { REPORT_REASONS, sendReport, setReportHost, type ReportReason, type ReportTarget } from '../lib/moderation'

/** 신고 창 (lib/moderation의 askReport로 띄움) — App 맨 아래에 한 번 둠 */
export default function ReportHost() {
  const [target, setTarget] = useState<ReportTarget | null>(null)
  useEffect(() => {
    setReportHost(setTarget)
    return () => setReportHost(null)
  }, [])
  return target ? <ReportDialog key={`${target.type}-${target.id}`} target={target} onClose={() => setTarget(null)} /> : null
}

function ReportDialog({ target, onClose }: { target: ReportTarget; onClose: () => void }) {
  const [reason, setReason] = useState<ReportReason | null>(null)
  const [detail, setDetail] = useState('')
  const [state, setState] = useState<'idle' | 'sending' | 'done' | 'dup' | 'fail'>('idle')

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  async function submit() {
    if (!reason) return
    setState('sending')
    const result = await sendReport(target, reason, detail)
    setState(result === 'ok' ? 'done' : result)
  }

  const finished = state === 'done' || state === 'dup'
  return (
    <div className="dialog-backdrop confirm-backdrop" onClick={onClose}>
      <div
        className="dialog report-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="report-title"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="report-title" className="wizard-title">
          {t('신고하기')}
        </h2>
        <p className="hint">{target.label}</p>
        {finished ? (
          <p className="notice success">
            {state === 'done'
              ? t('신고를 받았어요. 운영자가 확인한 뒤 조치할게요.')
              : t('이미 신고한 내용이에요. 운영자가 확인하고 있어요.')}
          </p>
        ) : (
          <>
            <fieldset className="dialog-field">
              <legend>{t('신고 사유')}</legend>
              {REPORT_REASONS.map((r) => (
                <label key={r.id} className="radio-row">
                  <input type="radio" name="report-reason" checked={reason === r.id} onChange={() => setReason(r.id)} />
                  {r.label()}
                </label>
              ))}
            </fieldset>
            <label className="dialog-field">
              <span className="dialog-label">{t('자세한 내용 (선택)')}</span>
              <textarea
                className="text-input"
                rows={3}
                maxLength={500}
                value={detail}
                onChange={(e) => setDetail(e.target.value)}
              />
            </label>
            {state === 'fail' && <p className="notice error-notice">{t('신고하지 못했습니다. 잠시 후 다시 시도해 주세요.')}</p>}
          </>
        )}
        <div className="wizard-nav">
          <button type="button" className="btn" onClick={onClose}>
            {finished ? t('닫기') : t('취소')}
          </button>
          {!finished && (
            <button type="button" className="btn primary" disabled={!reason || state === 'sending'} onClick={submit}>
              {state === 'sending' ? t('보내는 중…') : t('신고')}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
