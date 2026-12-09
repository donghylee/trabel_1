import { useEffect, useRef, useState, type FormEvent } from 'react'
import { findCountry, tripTitle } from '../data/catalog'
import type { useInbox } from '../hooks/useInbox'
import { t } from '../i18n'
import type { SessionUser } from '../lib/auth'
import { askConfirm } from '../lib/confirm'
import { resizeImage } from '../lib/image'
import { MAX_VIDEO_MB } from '../lib/photos'
import {
  deleteMessage,
  fetchConversation,
  hideConversation,
  markRead,
  MAX_DM_LENGTH,
  isDmVideo,
  MAX_DM_PHOTOS,
  photoUrls,
  previewOf,
  sendMessage,
  watchMessages,
} from '../lib/messages'
import { timeAgo } from '../lib/time'
import type { DmMessage, DmUser, SavedTrip } from '../types'
import { TabIcons } from '../components/TabIcons'
import { UserIcon } from '../components/UserIcon'
import { serverEnabled } from '../services/supabase'
import { askReport, confirmBlock, unblock, useBlocked } from '../lib/moderation'
import { MoreMenu } from './CommunityPage'

type Props = {
  user: SessionUser | null
  inbox: ReturnType<typeof useInbox>
  /** 메시지로 보낼 수 있는 내 여행 */
  trips: SavedTrip[]
  /** 열어 둔 대화 (없으면 목록) */
  openId: string | null
  onOpen: (conversationId: string | null) => void
  onLogin: () => void
  onOpenCommunity: () => void
  /** 상대 아이콘·닉네임을 누르면 그 사람의 개인 페이지로 */
  onOpenProfile: (nickname: string) => void
  /** 메시지로 받은(보낸) 일정을 지도 화면으로 */
  onViewTrip: (trip: SavedTrip, from: DmUser) => void
}

/** 메시지함 — 대화 목록, 또는 열어 둔 대화 */
export default function MessagesPage({ user, inbox, trips, openId, onOpen, onLogin, onOpenCommunity, onOpenProfile, onViewTrip }: Props) {
  if (!user) {
    return (
      <div className="wizard dm-page">
        <h2 className="wizard-title">{t('메시지')}</h2>
        <p className="hint">
          {t('로그인하면 다른 사람과 메시지를 주고받을 수 있습니다.')}{' '}
          <button type="button" className="link-btn" onClick={onLogin}>
            {t('로그인하기')}
          </button>
        </p>
      </div>
    )
  }
  if (openId) {
    return (
      <Conversation
        key={openId}
        user={user}
        conversationId={openId}
        trips={trips}
        onBack={() => onOpen(null)}
        onRead={inbox.refresh}
        onViewTrip={onViewTrip}
        onOpenProfile={onOpenProfile}
      />
    )
  }
  return (
    <div className="wizard dm-page">
      <h2 className="wizard-title">{t('메시지')}</h2>
      {inbox.loading ? (
        <p className="hint">{t('메시지를 불러오는 중…')}</p>
      ) : inbox.failed && inbox.threads.length === 0 ? (
        <p className="notice error-notice">{t('메시지를 불러오지 못했습니다. 새로고침해 주세요.')}</p>
      ) : inbox.threads.length === 0 ? (
        <p className="hint">
          {t('아직 주고받은 메시지가 없습니다. 커뮤니티 게시글의 메시지 버튼으로 대화를 시작해 보세요.')}{' '}
          <button type="button" className="link-btn" onClick={onOpenCommunity}>
            {t('커뮤니티 둘러보기')}
          </button>
        </p>
      ) : (
        <ul className="dm-threads">
          {inbox.threads.map((thread) => (
            <li key={thread.id}>
              <button type="button" className="dm-thread" onClick={() => onOpen(thread.id)}>
                <UserIcon icon={thread.other.icon} name={thread.other.nickname} size="medium" />
                <span className="dm-thread-text">
                  <strong>{thread.other.nickname}</strong>
                  <span className={`dm-thread-preview ${thread.unread ? 'unread' : ''}`}>
                    {thread.last.senderId === user.id && !thread.last.deleted && `${t('나')}: `}
                    {previewOf(thread.last)}
                  </span>
                </span>
                <span className="dm-thread-side">
                  <span className="hint">{timeAgo(thread.last.at)}</span>
                  {thread.unread > 0 && <span className="count unread">{thread.unread > 99 ? '99+' : thread.unread}</span>}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** 이 기기로 메시지 알림 받기 켜기·끄기 */
/** 오늘이면 시:분, 아니면 월/일 시:분 */
function messageTime(iso: string): string {
  const d = new Date(iso)
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  return d.toDateString() === new Date().toDateString() ? hm : `${d.getMonth() + 1}/${d.getDate()} ${hm}`
}

function Conversation({
  user,
  conversationId,
  trips,
  onBack,
  onRead,
  onViewTrip,
  onOpenProfile,
}: {
  user: SessionUser
  conversationId: string
  trips: SavedTrip[]
  onBack: () => void
  /** 읽음 표시 뒤 메시지함 숫자를 다시 셈 */
  onRead: () => void
  onViewTrip: (trip: SavedTrip, from: DmUser) => void
  onOpenProfile: (nickname: string) => void
}) {
  const [data, setData] = useState<{ other: DmUser; messages: DmMessage[] } | null>(null)
  const [failed, setFailed] = useState(false)
  const [urls, setUrls] = useState<Record<string, string>>({})
  const [draft, setDraft] = useState('')
  const [photos, setPhotos] = useState<string[]>([])
  // 보낼 영상 1개 (서버를 쓸 때만) — url은 미리보기용 주소, 바뀌거나 화면을 닫으면 풀어 줌
  const [video, setVideo] = useState<{ file: File; url: string } | null>(null)
  useEffect(() => {
    if (!video) return
    const url = video.url
    return () => URL.revokeObjectURL(url)
  }, [video])
  const [trip, setTrip] = useState<SavedTrip | null>(null)
  const [attachOpen, setAttachOpen] = useState(false)
  const [pickingTrip, setPickingTrip] = useState(false)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  // 입력칸에 커서가 있는지(휴대폰은 키패드가 올라온 상태) — 보낸 뒤 그대로 이어 쓰게
  const [typing, setTyping] = useState(false)
  const chatRef = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLDivElement>(null)

  // 대화 불러오기 + 새 메시지가 오면 다시 (열어 둔 동안은 읽음으로)
  useEffect(() => {
    let cancelled = false
    async function load() {
      const loaded = await fetchConversation(user, conversationId)
      if (cancelled) return
      if (!loaded) {
        setFailed(true)
        return
      }
      setFailed(false)
      setData(loaded)
      await markRead(user, conversationId)
      if (!cancelled) onRead()
    }
    void load()
    const stop = watchMessages(user, (changed) => {
      if (changed === null || changed === conversationId) void load()
    })
    return () => {
      cancelled = true
      stop()
    }
  }, [user, conversationId, onRead])

  // 사진을 보여 줄 주소 (서버: 잠깐 쓰는 서명 주소)
  const messages = data?.messages
  useEffect(() => {
    const missing = (messages ?? []).flatMap((m) => m.photos).filter((p) => !(p in urls))
    if (!missing.length) return
    let cancelled = false
    photoUrls(missing).then((found) => {
      // 못 바꾼 사진도 빈 주소로 기억해 두어 계속 다시 묻지 않게
      if (!cancelled) setUrls((prev) => ({ ...prev, ...Object.fromEntries(missing.map((p) => [p, found[p] ?? ''])) }))
    })
    return () => {
      cancelled = true
    }
  }, [messages, urls])

  // 새 메시지가 보이게 맨 아래로 — 대화 칸 안에서만 (scrollIntoView는 화면 전체를 끌어올려 입력창이 키패드 뒤로 숨음)
  const count = messages?.length ?? 0
  const scrollToEnd = () => {
    const list = listRef.current
    if (list) list.scrollTop = list.scrollHeight
  }
  useEffect(scrollToEnd, [count])

  // 키패드가 올라오면 채팅창을 키패드 위 남은 화면(visualViewport)에 맞춤.
  // 아이폰·안드로이드 크롬 모두 키패드가 화면을 덮기만 하고 페이지 높이는 그대로라 직접 맞춰야 함
  useEffect(() => {
    const vv = window.visualViewport
    const chat = chatRef.current
    if (!vv || !chat) return
    const fit = () => {
      const covered = window.innerHeight - vv.height
      if (covered < 120) {
        chat.style.height = ''
        return
      }
      window.scrollTo(0, 0)
      chat.style.height = `${vv.offsetTop + vv.height - chat.getBoundingClientRect().top}px`
      scrollToEnd()
    }
    vv.addEventListener('resize', fit)
    vv.addEventListener('scroll', fit)
    fit()
    return () => {
      vv.removeEventListener('resize', fit)
      vv.removeEventListener('scroll', fit)
      chat.style.height = ''
    }
  }, [])

  async function addPhotos(files: FileList | null) {
    if (!files) return
    const list = Array.from(files)
    const videos = serverEnabled ? list.filter((f) => f.type.startsWith('video/')) : []
    let withVideo = !!video
    if (videos.length) {
      if (video || videos.length > 1) setError(t('영상은 한 번에 1개까지 보낼 수 있어요.'))
      else if (videos[0].size > MAX_VIDEO_MB * 1024 * 1024)
        setError(t('영상은 {n}MB까지 올릴 수 있어요. 길이를 줄이거나 화질을 낮춰 주세요.', { n: MAX_VIDEO_MB }))
      else if (photos.length >= MAX_DM_PHOTOS) setError(t('사진과 영상은 합쳐서 {n}개까지 보낼 수 있습니다.', { n: MAX_DM_PHOTOS }))
      else {
        setVideo({ file: videos[0], url: URL.createObjectURL(videos[0]) })
        withVideo = true
      }
    }
    const images = list.filter((f) => f.type.startsWith('image/'))
    const room = MAX_DM_PHOTOS - photos.length - (withVideo ? 1 : 0)
    if (images.length > room)
      setError(
        withVideo
          ? t('사진과 영상은 합쳐서 {n}개까지 보낼 수 있습니다.', { n: MAX_DM_PHOTOS })
          : t('사진은 한 번에 {n}장까지 보낼 수 있습니다.', { n: MAX_DM_PHOTOS }),
      )
    const added: string[] = []
    for (const file of images.slice(0, Math.max(room, 0))) {
      try {
        added.push(await resizeImage(file))
      } catch {
        setError(t('읽지 못한 사진이 있습니다. 다른 파일로 시도해 주세요.'))
      }
    }
    setPhotos((prev) => [...prev, ...added])
  }

  async function send(e: FormEvent) {
    e.preventDefault()
    if (sending || (!draft.trim() && !photos.length && !video && !trip)) return
    setSending(true)
    setError(null)
    const saved = await sendMessage(user, conversationId, { body: draft, photos, video: video?.file, trip: trip ?? undefined })
    setSending(false)
    if (!saved) {
      setError(t('메시지를 보내지 못했습니다. 인터넷 연결을 확인한 뒤 다시 시도해 주세요.'))
      return
    }
    setDraft('')
    setPhotos([])
    setVideo(null)
    setTrip(null)
    // 이어서 쓸 수 있게 입력칸(키패드)을 그대로 — 입력 중에 보냈을 때만
    if (typing) inputRef.current?.focus()
    setData((prev) => (prev && !prev.messages.some((m) => m.id === saved.id) ? { ...prev, messages: [...prev.messages, saved] } : prev))
  }

  async function remove(message: DmMessage) {
    if (!(await askConfirm(t('이 메시지를 삭제할까요? 상대방 화면에서도 지워집니다.')))) return
    if (!(await deleteMessage(user, message))) {
      setError(t('메시지를 삭제하지 못했습니다. 잠시 후 다시 시도해 주세요.'))
      return
    }
    setData((prev) =>
      prev && {
        ...prev,
        messages: prev.messages.map((m) => (m.id === message.id ? { ...m, deleted: true, body: '', photos: [], trip: undefined } : m)),
      },
    )
  }

  async function removeConversation() {
    if (!(await askConfirm(t('대화를 삭제할까요? 나에게서만 지워지고, 상대방의 대화는 그대로 남습니다.')))) return
    if (await hideConversation(user, conversationId)) {
      onRead()
      onBack()
    } else setError(t('대화를 삭제하지 못했습니다. 잠시 후 다시 시도해 주세요.'))
  }

  const other = data?.other
  const shareable = trips.filter((item) => item.days.length > 0)
  const blocked = useBlocked(user.id)
  const isBlocked = !!other && blocked.some((b) => b.id === other.id)

  return (
    <div ref={chatRef} className="wizard dm-page dm-chat">
      <header className="dm-chat-head">
        <button type="button" className="icon-btn dm-round-btn" onClick={onBack} aria-label={t('메시지 목록으로')}>
          {TabIcons.back}
        </button>
        {other ? (
          <button type="button" className="dm-chat-person" onClick={() => onOpenProfile(other.nickname)}>
            <UserIcon icon={other.icon} name={other.nickname} size="medium" />
            <span className="dm-chat-name">
              <strong>{other.nickname}</strong>
              <span className="hint">{t('프로필 보기')}</span>
            </span>
          </button>
        ) : (
          <span className="dm-chat-name" />
        )}
        {other && (
          <MoreMenu
            label={t('{name}님 더보기', { name: other.nickname })}
            items={[
              { label: t('대화 삭제'), danger: true, onSelect: () => void removeConversation() },
              ...(serverEnabled
                ? [
                    {
                      label: t('신고'),
                      onSelect: () =>
                        askReport({ type: 'user', id: other.id, userId: other.id, label: t('{name}님과의 대화', { name: other.nickname }) }),
                    },
                    isBlocked
                      ? { label: t('차단 해제'), onSelect: () => void unblock(user.id, other.id) }
                      : { label: t('차단'), danger: true, onSelect: () => void confirmBlock(user.id, other) },
                  ]
                : []),
            ]}
          />
        )}
      </header>

      <div ref={listRef} className="dm-messages">
        {failed && !data && <p className="notice error-notice">{t('대화를 불러오지 못했습니다. 새로고침해 주세요.')}</p>}
        {data && data.messages.length === 0 && (
          <p className="hint dm-empty">{t('{name}님에게 첫 메시지를 보내 보세요.', { name: other?.nickname ?? '' })}</p>
        )}
        <ul>
          {data?.messages.map((m) => {
            const mine = m.senderId === user.id
            const images = m.photos.filter((p) => !isDmVideo(p))
            const videos = m.photos.filter(isDmVideo)
            return (
              <li key={m.id} className={`dm-msg ${mine ? 'mine' : ''}`}>
                {!mine && other && (
                  <button type="button" className="dm-msg-icon" onClick={() => onOpenProfile(other.nickname)} aria-label={t('{name}님 개인 페이지', { name: other.nickname })}>
                    <UserIcon icon={other.icon} name={other.nickname} size="small" />
                  </button>
                )}
                {m.deleted ? (
                  <p className="dm-bubble deleted">{t('삭제된 메시지입니다.')}</p>
                ) : (
                  <>
                    {images.length > 0 && (
                      <div className={`dm-photos n${Math.min(images.length, 4)}`}>
                        {images.map((p, i) =>
                          urls[p] ? (
                            <a key={i} href={urls[p]} target="_blank" rel="noreferrer">
                              <img src={urls[p]} alt={t('보낸 사진')} />
                            </a>
                          ) : (
                            <span key={i} className="dm-photo-loading" />
                          ),
                        )}
                      </div>
                    )}
                    {videos.map((p) =>
                      urls[p] ? (
                        <video key={p} className="dm-video" src={urls[p]} controls playsInline preload="metadata" />
                      ) : (
                        <span key={p} className="dm-video dm-photo-loading" />
                      ),
                    )}
                    {m.trip && (
                      <TripCard
                        trip={m.trip}
                        onView={() =>
                          m.trip &&
                          onViewTrip(m.trip, mine ? { id: user.id, nickname: user.nickname, icon: user.icon ?? '' } : other!)
                        }
                      />
                    )}
                    {m.body && <p className="dm-bubble">{m.body}</p>}
                  </>
                )}
                <span className="dm-meta">
                  {messageTime(m.createdAt)}
                  {mine && !m.deleted && (
                    <button type="button" className="link-btn dm-delete" onClick={() => remove(m)}>
                      {t('삭제')}
                    </button>
                  )}
                </span>
              </li>
            )
          })}
        </ul>
      </div>

      {error && <p className="notice error-notice">{error}</p>}

      {(photos.length > 0 || video || trip) && (
        <div className="dm-attachments">
          {photos.map((p, i) => (
            <span key={i} className="dm-attachment photo">
              <img src={p} alt="" />
              <button type="button" aria-label={t('사진 빼기')} onClick={() => setPhotos((prev) => prev.filter((_, j) => j !== i))}>
                ×
              </button>
            </span>
          ))}
          {video && (
            <span className="dm-attachment photo">
              <video src={video.url} muted playsInline preload="metadata" />
              <button type="button" aria-label={t('영상 빼기')} onClick={() => setVideo(null)}>
                ×
              </button>
            </span>
          )}
          {trip && (
            <span className="dm-attachment trip">
              {tripTitle(trip)}
              <button type="button" aria-label={t('일정 빼기')} onClick={() => setTrip(null)}>
                ×
              </button>
            </span>
          )}
        </div>
      )}

      {isBlocked && <p className="notice error-notice">{t('차단한 사용자에게는 메시지를 보낼 수 없어요. [⋯]에서 차단을 해제할 수 있어요.')}</p>}
      <form className="dm-compose" onSubmit={send}>
        <div className="dm-attach">
          <button
            type="button"
            className="icon-btn dm-round-btn dm-attach-btn"
            aria-label={t('사진·일정 보내기')}
            aria-expanded={attachOpen}
            onClick={() => setAttachOpen(!attachOpen)}
          >
            {TabIcons.plus}
          </button>
          {attachOpen && (
            <ul className="tab-menu-list" role="menu">
              <li>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setAttachOpen(false)
                    fileRef.current?.click()
                  }}
                >
                  {t(serverEnabled ? '사진·영상' : '사진')}
                </button>
              </li>
              <li>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setAttachOpen(false)
                    setPickingTrip(true)
                  }}
                >
                  {t('내 여행 일정')}
                </button>
              </li>
            </ul>
          )}
          <input
            ref={fileRef}
            type="file"
            accept={serverEnabled ? 'image/*,video/*' : 'image/*'}
            multiple
            hidden
            onChange={(e) => {
              void addPhotos(e.target.files)
              e.target.value = ''
            }}
          />
        </div>
        <input
          ref={inputRef}
          className="text-input"
          value={draft}
          maxLength={MAX_DM_LENGTH}
          placeholder={t('메시지 입력…')}
          enterKeyHint="send"
          onChange={(e) => setDraft(e.target.value)}
          onFocus={() => setTyping(true)}
          onBlur={() => setTyping(false)}
        />
        <button
          type="submit"
          className="btn primary"
          // 보내기를 눌러도 입력칸에서 커서가 빠지지 않게 — 키패드가 내려갔다 다시 올라오지 않음
          onPointerDown={(e) => e.preventDefault()}
          disabled={sending || !data || (!draft.trim() && !photos.length && !video && !trip)}>
          {sending ? t('보내는 중…') : t('보내기')}
        </button>
      </form>

      {pickingTrip && (
        <div className="dialog-backdrop" onClick={() => setPickingTrip(false)}>
          <div className="dialog" role="dialog" aria-modal="true" aria-labelledby="dm-trip-title" onClick={(e) => e.stopPropagation()}>
            <h2 id="dm-trip-title" className="wizard-title">
              {t('어떤 일정을 보낼까요?')}
            </h2>
            {shareable.length === 0 ? (
              <p className="hint">{t('보낼 수 있는 여행이 없습니다. [일정 만들기]에서 일정을 만들어 저장해 주세요.')}</p>
            ) : (
              <div className="write-trips">
                {shareable.map((item) => {
                  const c = findCountry(item.countryCode)
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className="write-trip"
                      onClick={() => {
                        setTrip(structuredClone(item))
                        setPickingTrip(false)
                      }}
                    >
                      <span>
                        <strong>
                          {c?.flag} {tripTitle(item)}
                        </strong>
                        <span className="hint">
                          {' '}
                          · {c?.name ?? item.countryCode} {t('{n}일', { n: item.days.length })}
                        </span>
                      </span>
                    </button>
                  )
                })}
              </div>
            )}
            <div className="wizard-nav">
              <button type="button" className="btn" onClick={() => setPickingTrip(false)}>
                {t('닫기')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

/** 메시지 안의 여행 일정 카드 */
function TripCard({ trip, onView }: { trip: SavedTrip; onView: () => void }) {
  const country = findCountry(trip.countryCode)
  return (
    <div className="dm-trip">
      <strong>
        {country?.flag} {tripTitle(trip)}
      </strong>
      <span className="hint">
        {country?.name ?? trip.countryCode} · {t('{n}일 일정', { n: trip.days.length })}
      </span>
      <button type="button" className="btn small" onClick={onView}>
        {t('일정 보기')}
      </button>
    </div>
  )
}
