import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { findCountry, localizePlaceName, placesOf, tripTitle } from '../data/catalog'
import { useFetchRealLegs, useRealLegStore } from '../hooks/useRealLegs'
import { t } from '../i18n'
import { dayColor } from '../lib/dayColors'
import { buildSchedule } from '../lib/schedule'
import { askConfirm } from '../lib/confirm'
import type { SessionUser } from '../lib/auth'
import { usePosts } from '../hooks/usePosts'
import { useSwipe } from '../hooks/useSwipe'
import { routeNote } from '../services/routes'
import type { Bookmark, DmUser, FeedPost, SavedDay, SavedTrip } from '../types'
import { listFollows } from '../lib/follows'
import { UserIcon } from '../components/UserIcon'
import { TabIcons } from '../components/TabIcons'
import { PostCard } from './CommunityPage'
import ScheduleView from '../components/ScheduleView'
import ShareDialog from '../components/ShareDialog'
import CompanionsDialog from '../components/CompanionsDialog'
import { serverEnabled } from '../services/supabase'

/** 내 여행 목록 한 페이지에 보여 줄 여행 수 */
const TRIPS_PER_PAGE = 3

/** bookmark면 tripId 자리에 찜한 게시물 id (다른 사람 일정이라 읽기 전용) */
export type MyPageSelection = { tripId: string; dayNumber: number | null; bookmark?: boolean } | null

type Props = {
  /** all = 내 여행 + 내가 올린 글 (마이페이지), bookmarks = 찜한 여행만 (하단 탭바의 [찜]) */
  section?: 'all' | 'bookmarks'
  trips: SavedTrip[]
  /** 로그인한 사람 — 저장한 여행·찜·올린 글은 로그인한 사람 것만 보임 */
  user: SessionUser | null
  onLogin: () => void
  /** 로그인하지 않았으면 null */
  bookmarks: Bookmark[] | null
  onRemoveBookmark: (postId: string) => void
  isBookmarked: (postId: string) => boolean
  onToggleBookmark: (post: FeedPost) => void
  onOpenCommunity: () => void
  /** [팔로잉] 목록·[내 페이지 보기]에서 누른 사람의 개인 페이지로 */
  onOpenPerson: (nickname: string) => void
  /** 내 여행 [공유] — 커뮤니티 글쓰기로 바로 */
  onPostTrip: (trip: SavedTrip) => void
  selection: MyPageSelection
  onSelect: (selection: MyPageSelection) => void
  onEditDay: (trip: SavedTrip, day: SavedDay) => void
  /** 찜한 다른 사람 일정을 내 새 일정으로 가져와 고치기 (원본은 그대로) */
  onCopyDay: (trip: SavedTrip, day: SavedDay) => void
  onAddDay: (trip: SavedTrip) => void
  onDeleteDay: (trip: SavedTrip, dayNumber: number) => void
  onDeleteTrip: (trip: SavedTrip) => void
  onRenameTrip: (trip: SavedTrip, name: string) => void
  onNewPlan: () => void
  /** 이 글(내가 올린 글)까지 내려 보여 줌 — 좋아요·댓글 알림을 눌러 왔을 때 */
  focusPost?: string | null
  onPostFocused?: () => void
}

function formatDate(iso: string): string {
  const d = new Date(iso)
  return `${d.getFullYear()}.${d.getMonth() + 1}.${d.getDate()}`
}

function DaySummary({ day }: { day: SavedDay }) {
  const { startTime, endTime, placeNames, lodgingName } = day.summary
  return (
    <span className="day-summary">
      <strong>
        <i className="day-dot" style={{ '--dot': dayColor(day.dayNumber) } as CSSProperties} />
        {t('{n}일차', { n: day.dayNumber })}
      </strong>
      <span className="muted">
        {startTime}~{endTime}
      </span>
      <span className="day-route">
        {lodgingName && `${t('숙소')} → `}
        {placeNames.map(localizePlaceName).join(' → ')}
      </span>
    </span>
  )
}

/** 저장한 하루 일정을 다시 계산해서 읽기 전용으로 보여줌 */
function SavedDayView({
  trip,
  day,
  panelTop,
  banner,
  onEdit,
  onDelete,
}: {
  trip: SavedTrip
  day: SavedDay
  panelTop: ReactNode
  /** 제목 아래 안내 */
  banner?: ReactNode
  /** 없으면 버튼 없음 (찜한 일정은 [수정하기]만, [삭제]는 없음) */
  onEdit?: () => void
  onDelete?: () => void
}) {
  const country = findCountry(trip.countryCode)
  const realLegs = useRealLegStore()
  const result = useMemo(() => {
    if (!country) return null
    const places = [...placesOf(country), ...day.input.customPlaces]
    const schedule = buildSchedule(
      day.input,
      places,
      country.currency,
      day.customOrder ?? undefined,
      day.mealChoices,
      day.mealSlots ?? {},
      realLegs.legs,
    )
    return { places, schedule }
  }, [country, day, realLegs.legs])
  const routeFetch = useFetchRealLegs(country, result?.schedule, realLegs.legs, realLegs.add)
  if (!country || !result) return <p className="hint">{t('이 일정을 불러오지 못했습니다.')}</p>

  return (
    <ScheduleView
      key={`${trip.id}-${day.dayNumber}`}
      country={country}
      routeStatus={{ ...routeFetch, note: routeNote(country) }}
      places={result.places}
      schedule={result.schedule}
      adjustments={[]}
      isCustomOrder={day.customOrder !== null}
      mealChoices={day.mealChoices}
      title={`${tripTitle(trip)} · ${t('{n}일차', { n: day.dayNumber })}`}
      dayColor={dayColor(day.dayNumber)}
      panelTop={panelTop}
      banner={banner}
      actions={
        (onEdit || onDelete) && (
          <>
            {onEdit && (
              <button type="button" className="btn small" onClick={onEdit}>
                {t('수정하기')}
              </button>
            )}
            {onDelete && (
              <button type="button" className="btn small danger" onClick={onDelete}>
                {t('삭제')}
              </button>
            )}
          </>
        )
      }
    />
  )
}

/**
 * 다른 사람의 여행 일정 (찜한 여행·메시지로 받은 일정) — 내 여행 열기와 같은 지도 화면.
 * 원본은 고치지 않고, [수정하기]를 누르면 내 새 일정으로 복사해서 고침
 */
export function SharedTripDetail({
  trip,
  author,
  dayNumber,
  onBack,
  backLabel = t('목록'),
  onSelectDay,
  onCopyDay,
  onPost,
}: {
  trip: SavedTrip
  author: { nickname: string; icon: string }
  dayNumber: number | null
  onBack: () => void
  backLabel?: string
  onSelectDay: (dayNumber: number) => void
  onCopyDay: (day: SavedDay) => void
  /** 있으면 [공유]가 커뮤니티 글쓰기로 바로 (찜한 여행), 없으면 공유 창 (메시지로 받은 일정) */
  onPost?: () => void
}) {
  const [sharing, setSharing] = useState(false)
  const day = trip.days.find((d) => d.dayNumber === dayNumber) ?? trip.days[0]
  const country = findCountry(trip.countryCode)
  const tripBar = (
    <div className="trip-bar">
      <button type="button" className="btn small" onClick={onBack}>
        ← {backLabel}
      </button>
      <h2 className="trip-name">
        {country?.flag} {tripTitle(trip)}
        <span className="bookmark-author">
          <UserIcon icon={author.icon} name={author.nickname} />
          {author.nickname}
        </span>
      </h2>
      <button type="button" className="btn small" disabled={trip.days.length === 0} onClick={() => (onPost ? onPost() : setSharing(true))}>
        {t('공유')}
      </button>
      <div className="day-tabs" role="tablist">
        {trip.days.map((d) => (
          <button
            key={d.dayNumber}
            type="button"
            role="tab"
            aria-selected={d.dayNumber === day?.dayNumber}
            className={`tab ${d.dayNumber === day?.dayNumber ? 'active' : ''}`}
            onClick={() => onSelectDay(d.dayNumber)}
          >
            <i className="day-dot" style={{ '--dot': dayColor(d.dayNumber) } as CSSProperties} />
            {t('{n}일차', { n: d.dayNumber })}
          </button>
        ))}
      </div>
    </div>
  )
  return (
    <div className="mypage-detail">
      {day ? (
        <SavedDayView
          trip={trip}
          day={day}
          panelTop={tripBar}
          banner={<p className="notice">{t('숙소 정보가 있을 경우 확인 후 변경 및 추가 해주셔야 합니다.')}</p>}
          onEdit={() => onCopyDay(day)}
        />
      ) : (
        <>
          {tripBar}
          <div className="app-main">
            <p className="hint">{t('이 일정을 불러오지 못했습니다.')}</p>
          </div>
        </>
      )}
      {sharing && <ShareDialog trip={trip} country={country} onClose={() => setSharing(false)} />}
    </div>
  )
}

/** 마이페이지 맨 위 [팔로잉] — 내가 팔로우한 사람 (4줄까지 보이고 나머지는 스크롤) */
function FollowingList({ userId, onOpen }: { userId: string; onOpen: (nickname: string) => void }) {
  const [users, setUsers] = useState<DmUser[] | null>(null)
  // 스크롤 위치 표시: 기본 스크롤바 대신 반투명 원 하나 (0~1, 넘칠 때만)
  const [scroll, setScroll] = useState<number | null>(null)
  const listRef = useRef<HTMLUListElement>(null)
  const measure = () => {
    const el = listRef.current
    const room = el ? el.scrollHeight - el.clientHeight : 0
    setScroll(el && room > 0 ? el.scrollTop / room : null)
  }
  useEffect(() => {
    let cancelled = false
    listFollows(userId, 'following').then((list) => !cancelled && setUsers(list ?? []))
    return () => {
      cancelled = true
    }
  }, [userId])
  useLayoutEffect(measure, [users])
  return (
    <section className="wizard mypage following-box" aria-labelledby="following-title">
      <h2 id="following-title" className="wizard-title">
        {t('팔로잉')} {users && users.length > 0 && <span className="following-count">{users.length}</span>}
      </h2>
      {users === null ? (
        <p className="hint">{t('불러오는 중…')}</p>
      ) : users.length === 0 ? (
        <p className="hint">{t('아직 팔로우한 사람이 없어요.')}</p>
      ) : (
        <div className="following-scroll">
          <ul ref={listRef} className="following-list" onScroll={measure}>
            {users.map((u) => (
              <li key={u.id}>
                <button type="button" className="person-list-item" onClick={() => onOpen(u.nickname)}>
                  <UserIcon icon={u.icon} name={u.nickname} size="small" /> {u.nickname}
                </button>
              </li>
            ))}
          </ul>
          {scroll !== null && (
            <span className="following-dot" aria-hidden="true" style={{ '--pos': scroll } as CSSProperties} />
          )}
        </div>
      )}
    </section>
  )
}

export default function MyPage({
  section = 'all',
  trips,
  user,
  onLogin,
  bookmarks,
  onRemoveBookmark,
  isBookmarked,
  onToggleBookmark,
  onOpenCommunity,
  onOpenPerson,
  onPostTrip,
  selection,
  onSelect,
  onEditDay,
  onCopyDay,
  onAddDay,
  onDeleteDay,
  onDeleteTrip,
  onRenameTrip,
  onNewPlan,
  focusPost,
  onPostFocused,
}: Props) {
  const [renaming, setRenaming] = useState<string | null>(null)
  // [👥 동행] 창을 연 여행
  const [companionsOpen, setCompanionsOpen] = useState(false)
  const [pageWanted, setPage] = useState(0)
  const listRef = useRef<HTMLDivElement>(null)
  // 점을 누르거나 옆으로 밀어서 페이지를 넘기면 목록 맨 위가 보이게
  const goPage = (next: number) => {
    setPage(next)
    if ((listRef.current?.getBoundingClientRect().top ?? 0) < 0) listRef.current?.scrollIntoView({ behavior: 'smooth' })
  }
  const pageCount = Math.ceil(trips.length / TRIPS_PER_PAGE)
  // 마지막 페이지의 여행을 다 지우면 앞 페이지로
  const page = Math.max(0, Math.min(pageWanted, pageCount - 1))
  const swipe = useSwipe(page, pageCount, goPage)
  // 최근에 고친 여행부터, 페이지마다 3개씩
  const sortedTrips = [...trips].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
  const pages = Array.from({ length: pageCount }, (_, i) => sortedTrips.slice(i * TRIPS_PER_PAGE, (i + 1) * TRIPS_PER_PAGE))
  // 페이지마다 높이가 달라서 보이는 창 높이를 지금 페이지에 맞춤
  const trackRef = useRef<HTMLDivElement>(null)
  const [listHeight, setListHeight] = useState<number>()
  useLayoutEffect(() => {
    const el = trackRef.current?.children[page] as HTMLElement | undefined
    if (!el) return
    const observer = new ResizeObserver(() => setListHeight(el.offsetHeight))
    observer.observe(el)
    return () => observer.disconnect()
    // 여행을 열면 목록이 사라졌다가 돌아올 때 새로 그려지므로 그때마다 다시 잼
    // (안 그러면 사라진 목록의 높이 0이 남아 목록이 안 보임)
  }, [page, pageCount, selection?.tripId, selection?.bookmark])
  // 내가 올린 글의 공유 창 (커뮤니티 게시글과 같은 방식)
  const [sharing, setSharing] = useState<SavedTrip | null>(null)
  const loggedIn = !!user
  const myPosts = usePosts(user, true)
  const [postError, setPostError] = useState<string | null>(null)
  // 글 목록을 받아 오면 그 글로 한 번 내려 줌
  const postCount = myPosts.posts.length
  useEffect(() => {
    const el = focusPost ? document.getElementById(`post-${focusPost}`) : null
    if (!el) return
    el.scrollIntoView({ behavior: 'smooth', block: 'start' })
    onPostFocused?.()
  }, [focusPost, postCount, onPostFocused])
  const trip = section === 'all' && !selection?.bookmark ? trips.find((x) => x.id === selection?.tripId) : undefined
  const bookmark = selection?.bookmark ? bookmarks?.find((b) => b.postId === selection.tripId) : undefined

  // 여행 상세
  if (trip) {
    const day = trip.days.find((d) => d.dayNumber === selection?.dayNumber) ?? trip.days[0]
    const country = findCountry(trip.countryCode)
    // 목록으로·여행 이름·일차 탭·공유 — 오른쪽 정보창 맨 위에 둠 (일차가 없으면 화면 위에)
    const tripBar = (
      <div className="trip-bar">
        <button type="button" className="btn small" onClick={() => onSelect(null)}>
          ← {t('목록')}
        </button>
        {renaming !== null ? (
          <form
            className="rename-form"
            onSubmit={(e) => {
              e.preventDefault()
              if (renaming.trim()) onRenameTrip(trip, renaming.trim())
              setRenaming(null)
            }}
          >
            <input className="text-input" value={renaming} onChange={(e) => setRenaming(e.target.value)} autoFocus />
            <button type="submit" className="btn small primary">
              {t('확인')}
            </button>
          </form>
        ) : (
          <h2 className="trip-name">
            {country?.flag} {tripTitle(trip)}
            <button type="button" className="link-btn" onClick={() => setRenaming(trip.name)}>
              {t('이름 변경')}
            </button>
          </h2>
        )}
        <button type="button" className="btn small ghost" disabled={trip.days.length === 0} onClick={() => onPostTrip(trip)}>
          {t('공유')}
        </button>
        {serverEnabled && user && (
          <button type="button" className="btn small ghost" onClick={() => setCompanionsOpen(true)}>
            {t('동행')}
          </button>
        )}
        <div className="day-tabs" role="tablist">
          {trip.days.map((d) => (
            <button
              key={d.dayNumber}
              type="button"
              role="tab"
              aria-selected={d.dayNumber === day?.dayNumber}
              className={`tab ${d.dayNumber === day?.dayNumber ? 'active' : ''}`}
              onClick={() => onSelect({ tripId: trip.id, dayNumber: d.dayNumber })}
            >
              <i className="day-dot" style={{ '--dot': dayColor(d.dayNumber) } as CSSProperties} />
              {t('{n}일차', { n: d.dayNumber })}
            </button>
          ))}
          <button type="button" className="tab add" onClick={() => onAddDay(trip)}>
            {t('+ 일차 추가')}
          </button>
        </div>
      </div>
    )
    return (
      <div className="mypage-detail">
        {day ? (
          <SavedDayView
            trip={trip}
            day={day}
            panelTop={tripBar}
            onEdit={() => onEditDay(trip, day)}
            onDelete={async () => {
              if (await askConfirm(t('{name} {n}일차 일정을 삭제할까요?', { name: tripTitle(trip), n: day.dayNumber }))) {
                onDeleteDay(trip, day.dayNumber)
              }
            }}
          />
        ) : (
          <>
            {tripBar}
            <div className="app-main">
              <p className="hint">{t('저장된 일차가 없습니다. [+ 일차 추가]로 일정을 만들어 주세요.')}</p>
            </div>
          </>
        )}
        {companionsOpen && user && (
          <CompanionsDialog
            trip={trip}
            me={user.id}
            onClose={() => setCompanionsOpen(false)}
            onLeave={() => {
              setCompanionsOpen(false)
              onSelect(null)
              onDeleteTrip(trip)
            }}
          />
        )}
      </div>
    )
  }

  // 찜한 여행 상세 — 내 여행 열기와 같은 지도 화면, [수정하기]는 내 새 일정으로 복사
  if (bookmark) {
    return (
      <SharedTripDetail
        trip={bookmark.trip}
        author={bookmark.author}
        dayNumber={selection?.dayNumber ?? null}
        onBack={() => onSelect(null)}
        onSelectDay={(dayNumber) => onSelect({ tripId: bookmark.postId, dayNumber, bookmark: true })}
        onCopyDay={(day) => onCopyDay(bookmark.trip, day)}
        onPost={() => onPostTrip(bookmark.trip)}
      />
    )
  }

  // 여행 목록
  return (
    <>
      {section === 'all' && user && serverEnabled && (
        <>
          {/* 내 개인 페이지 (다른 사람에게 보이는 모습) */}
          <button type="button" className="my-profile-link" onClick={() => onOpenPerson(user.nickname)}>
            <UserIcon icon={user.icon} name={user.nickname} size="medium" />
            <span className="my-profile-text">
              <strong>{user.nickname}</strong>
              <span className="hint">{t('내 페이지 보기')}</span>
            </span>
            <span className="my-profile-caret" aria-hidden="true">
              {TabIcons.next}
            </span>
          </button>
          <FollowingList userId={user.id} onOpen={onOpenPerson} />
        </>
      )}
      {section === 'all' && (
        <div className="wizard mypage my-trips">
          <div className="schedule-head">
            <h2 className="wizard-title">{t('내 여행')}</h2>
            <button type="button" className="btn small primary" onClick={onNewPlan}>
              {t('+ 새 여행 계획')}
            </button>
          </div>

          {!loggedIn ? (
            <p className="hint">
              {t('로그인하면 저장한 여행을 볼 수 있습니다.')}{' '}
              <button type="button" className="link-btn" onClick={onLogin}>
                {t('로그인하기')}
              </button>
            </p>
          ) : trips.length === 0 ? (
            <p className="hint">
              {t('아직 저장한 여행이 없습니다. 일정을 만든 뒤 결과 화면의 [저장] 버튼으로 1일차, 2일차처럼 저장할 수 있습니다.')}
            </p>
          ) : (
            // 옆으로 끌거나 밀면 다음·이전 페이지 — 페이지들을 가로로 이어 붙여 옆 페이지가 바로 따라옴
            <div ref={listRef} className="swipe-area trip-pages" style={{ height: listHeight }} {...swipe.handlers}>
            <div ref={trackRef} className="swipe-track" style={swipe.trackStyle}>
            {pages.map((pageTrips, i) => (
            <ul key={i} className="trip-list" inert={i !== page}>
              {pageTrips.map((item) => {
                const c = findCountry(item.countryCode)
                // 동행으로 초대받은 여행 — 지우는 대신 나가기
                const shared = !!user && !!item.ownerId && item.ownerId !== user.id
                return (
                  <li key={item.id} className="trip-card">
                    <button type="button" className="trip-card-main as-link" onClick={() => onSelect({ tripId: item.id, dayNumber: null })}>
                      <div className="trip-card-title">
                        {c?.flag} {tripTitle(item)}
                      </div>
                      <div className="hint">
                        {shared && <span className="shared-badge">{t('함께하는 여행')}</span>}
                        {t('{n}일 저장 · 마지막 수정 {date}', { n: item.days.length, date: formatDate(item.updatedAt) })}
                      </div>
                    </button>
                    <ul className="trip-days">
                      {item.days.map((d) => (
                        <li key={d.dayNumber}>
                          <button
                            type="button"
                            className="as-link"
                            onClick={() => onSelect({ tripId: item.id, dayNumber: d.dayNumber })}
                          >
                            <DaySummary day={d} />
                          </button>
                        </li>
                      ))}
                    </ul>
                    <div className="trip-card-actions">
                      <button type="button" className="btn small" onClick={() => onSelect({ tripId: item.id, dayNumber: null })}>
                        {t('일정 보기')}
                      </button>
                      <button type="button" className="btn small ghost" disabled={item.days.length === 0} onClick={() => onPostTrip(item)}>
                        {t('공유')}
                      </button>
                      <button
                        type="button"
                        className="btn small danger"
                        onClick={async () => {
                          const ok = shared
                            ? await askConfirm(
                                t('이 여행에서 나갈까요? 내 여행 목록에서 빠지고, 다시 들어오려면 초대를 받아야 해요.'),
                                t('나가기'),
                              )
                            : await askConfirm(t('"{name}" 여행을 통째로 삭제할까요? ({n}일 일정)', { name: tripTitle(item), n: item.days.length }))
                          if (ok) onDeleteTrip(item)
                        }}
                      >
                        {shared ? t('나가기') : t('여행 삭제')}
                      </button>
                    </div>
                  </li>
                )
              })}
            </ul>
            ))}
            </div>
            </div>
          )}
          {pageCount > 1 && (
            <nav className="page-dots" aria-label={t('내 여행 페이지')}>
              {Array.from({ length: pageCount }, (_, i) => (
                <button
                  key={i}
                  type="button"
                  aria-label={t('{n}페이지', { n: i + 1 })}
                  aria-current={i === page ? 'page' : undefined}
                  onClick={() => goPage(i)}
                />
              ))}
            </nav>
          )}
          <p className="hint">
            {serverEnabled
              ? t('저장한 일정은 계정에 보관되어 다른 기기에서 로그인해도 볼 수 있습니다.')
              : t('저장한 일정은 지금 사용하는 브라우저에만 보관됩니다.')}
          </p>
        </div>
      )}

      {/* 커뮤니티에서 찜한 다른 사람의 여행 — 하단 탭 [찜]에서만 (마이페이지에는 없음) */}
      {section === 'bookmarks' && (
        <div className="wizard mypage">
          <div className="schedule-head">
            <h2 className="wizard-title">{t('찜한 여행')}</h2>
          </div>
          {bookmarks === null ? (
            <p className="hint">{t('로그인하면 커뮤니티에서 찜한 여행을 여기서 볼 수 있습니다.')}</p>
          ) : bookmarks.length === 0 ? (
            <p className="hint">
              {t('아직 찜한 여행이 없습니다. 커뮤니티에서 마음에 드는 여행의 북마크를 누르면 여기에 모입니다.')}{' '}
              <button type="button" className="link-btn" onClick={onOpenCommunity}>
                {t('커뮤니티 둘러보기')}
              </button>
            </p>
          ) : (
            <ul className="trip-list">
              {bookmarks.map((b) => {
                const c = findCountry(b.trip.countryCode)
                return (
                  <li key={b.postId} className="trip-card">
                    <div className="bookmark-author">
                      <UserIcon icon={b.author.icon} name={b.author.nickname} />
                      <span>{b.author.nickname}</span>
                      <span className="hint">· {t('찜한 날 {date}', { date: formatDate(b.savedAt) })}</span>
                    </div>
                    <button
                      type="button"
                      className="trip-card-main as-link"
                      onClick={() => onSelect({ tripId: b.postId, dayNumber: null, bookmark: true })}
                    >
                      <div className="trip-card-title">
                        {c?.flag} {tripTitle(b.trip)}
                      </div>
                      <div className="hint">
                        {c?.name ?? b.trip.countryCode} · {t('{n}일 일정', { n: b.trip.days.length })}
                      </div>
                    </button>
                    <ul className="trip-days">
                      {b.trip.days.map((d) => (
                        <li key={d.dayNumber}>
                          <button
                            type="button"
                            className="as-link"
                            onClick={() => onSelect({ tripId: b.postId, dayNumber: d.dayNumber, bookmark: true })}
                          >
                            <DaySummary day={d} />
                          </button>
                        </li>
                      ))}
                    </ul>
                    <div className="trip-card-actions">
                      <button
                        type="button"
                        className="btn small"
                        onClick={() => onSelect({ tripId: b.postId, dayNumber: null, bookmark: true })}
                      >
                        {t('일정 보기')}
                      </button>
                      <button type="button" className="btn small" disabled={b.trip.days.length === 0} onClick={() => onPostTrip(b.trip)}>
                        {t('공유')}
                      </button>
                      <button
                        type="button"
                        className="btn small danger"
                        onClick={async () => {
                          if (await askConfirm(t('"{name}"을(를) 찜한 여행에서 뺄까요?', { name: tripTitle(b.trip) }), t('찜 해제')))
                            onRemoveBookmark(b.postId)
                        }}
                      >
                        {t('찜 해제')}
                      </button>
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      )}

      {/* 내가 커뮤니티에 올린 글 — 커뮤니티 화면과 같은 게시글 모습 그대로 */}
      {section === 'all' && myPosts.posts.length > 0 && (
        <div className="feed mypage-posts">
          {postError && <p className="notice error-notice">{postError}</p>}
          {myPosts.posts.map((post) => (
            <PostCard
              key={post.id}
              post={post}
              user={user}
              saved={isBookmarked(post.id)}
              onToggleSave={() => onToggleBookmark(post)}
              onRequireLogin={onLogin}
              onShare={setSharing}
              onDelete={async () => {
                if (await askConfirm(t('이 글을 삭제할까요?')))
                  setPostError((await myPosts.remove(post.id)) ? null : t('글을 삭제하지 못했습니다. 잠시 후 다시 시도해 주세요.'))
              }}
              onChangeVisibility={
                serverEnabled
                  ? async (next) => setPostError((await myPosts.changeVisibility(post.id, next)) ? null : t('잠시 후 다시 시도해 주세요.'))
                  : undefined
              }
            />
          ))}
        </div>
      )}
      {sharing && (
        <ShareDialog
          trip={sharing}
          country={findCountry(sharing.countryCode)}
          user={user}
          onRequireLogin={onLogin}
          onClose={() => setSharing(null)}
        />
      )}
    </>
  )
}
