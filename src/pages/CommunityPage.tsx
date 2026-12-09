import { useEffect, useRef, useState, type FormEvent } from 'react'
import { findCountry, tripTitle } from '../data/catalog'
import { getMockFeed } from '../data/mockFeed'
import { t } from '../i18n'
import { findMembers, type SessionUser } from '../lib/auth'
import { findProfile, followStats, listFollows, setFollow, type FollowStats } from '../lib/follows'
import { askReport, confirmBlock, unblock, useBlocked } from '../lib/moderation'
import { askConfirm } from '../lib/confirm'
import { usePosts } from '../hooks/usePosts'
import {
  addComment as saveComment,
  deleteComment,
  isServerPost,
  loadReactions,
  localComments,
  setLiked as saveLiked,
} from '../lib/reactions'
import { parseMention, parseTags, popularTags, textTags } from '../lib/posts'
import { serverEnabled } from '../services/supabase'
import { renderTripImage } from '../lib/shareImage'
import { useSwipe } from '../hooks/useSwipe'
import { TabIcons } from '../components/TabIcons'
import { timeAgo } from '../lib/time'
import type { Country, DmUser, FeedComment, FeedPost, PostVisibility, SavedTrip } from '../types'
import { UserIcon } from '../components/UserIcon'
import ShareDialog from '../components/ShareDialog'
import WriteDialog from '../components/WriteDialog'

/** 완료 안내가 떠 있는 시간 */
const NOTICE_MS = 2000

type Props = {
  user: SessionUser | null
  /** 글쓰기에서 고를 내 여행 */
  trips: SavedTrip[]
  onRequireLogin: () => void
  onNewPlan: () => void
  isBookmarked: (postId: string) => boolean
  onToggleBookmark: (post: FeedPost) => void
  /** 글쓴이에게 메시지 보내기 (다른 사람 글에만) */
  onMessage: (author: DmUser) => void
  /** 마이페이지·찜한 여행 [공유]로 들어오면 이 여행을 골라 둔 채 글쓰기 창을 바로 엶 */
  writeTrip?: SavedTrip | null
  /** writeTrip을 받아 썼음 — 다음에 커뮤니티에 올 때 다시 열리지 않게 */
  onWriteTripUsed?: () => void
  /** 마이페이지 [팔로잉]에서 누른 사람 — 처음부터 그 사람의 글을 보여 줌 */
  initialPerson?: string | null
  onInitialPersonUsed?: () => void
}

/** 여행 일정을 공유하는 피드 — 사람들이 올린 글(서버, 없으면 이 브라우저). 올라온 글이 하나도 없을 때만 예시 게시물(getMockFeed) */
export default function CommunityPage({
  user,
  trips,
  onRequireLogin,
  onNewPlan,
  isBookmarked,
  onToggleBookmark,
  onMessage,
  writeTrip,
  onWriteTripUsed,
  initialPerson,
  onInitialPersonUsed,
}: Props) {
  const [filter, setFilter] = useState<string | null>(null)
  const [sharing, setSharing] = useState<SavedTrip | null>(null)
  // 고른 태그 (#도쿄) — 태그 검색·많이 쓰인 태그·글의 태그를 눌러서
  const [tag, setTag] = useState<string | null>(null)
  // 고른 사람 (@닉네임) — 검색·글쓴이 닉네임·글 속 @닉네임을 눌러서. 태그와 동시에 고르지는 않음
  const [person, setPerson] = useState<string | null>(initialPerson ?? null)
  const [tagText, setTagText] = useState('')
  // "@닉네임"으로 찾았는데 가입한 회원이 아니면 안내
  const [searchNotice, setSearchNotice] = useState<string | null>(null)
  // 태그 검색 칸·많이 쓰인 태그는 [검색]을 눌렀을 때만
  const [searchOpen, setSearchOpen] = useState(false)
  // [팔로잉] — 내가 팔로우하는 사람들의 글만 (태그·사람과 동시에 고르지는 않음)
  const [followingOnly, setFollowingOnly] = useState(false)
  const feed = usePosts(user, false, tag, person, followingOnly && !!user)
  const [writeFor] = useState(() => writeTrip ?? undefined)
  const [writing, setWriting] = useState(() => !!writeTrip && !!user)
  useEffect(() => {
    if (writeTrip) onWriteTripUsed?.()
    if (initialPerson) onInitialPersonUsed?.()
    // 처음 열릴 때 한 번만 받아 씀
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const [loginNeeded, setLoginNeeded] = useState(false)
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null)

  // 완료 안내(글 올림·삭제)는 2초 뒤 저절로 사라짐 — 실패 안내는 읽을 수 있게 그대로 둠
  useEffect(() => {
    if (!notice?.ok) return
    const timer = setTimeout(() => setNotice(null), NOTICE_MS)
    return () => clearTimeout(timer)
  }, [notice])

  // 실제 글이 생기면 예시는 숨김 (불러오는 중에는 예시가 잠깐 보였다 사라지지 않게 비워 둠)
  const showingSamples = !feed.loading && feed.posts.length === 0
  const allPosts: FeedPost[] = showingSamples ? getMockFeed() : feed.posts
  const countries = [...new Set(allPosts.map((p) => p.trip.countryCode))]
  const popular = popularTags(allPosts)
  // 태그를 고르면 서버가 찾아 준 글(최근 50개 밖의 예전 글까지). 예시 게시물·서버 없음이면 지금 목록에서 거름
  const picked = !!(tag || person || (followingOnly && user))
  const taggedFromServer = picked && !showingSamples ? feed.tagged : null
  const tagLoading = picked && serverEnabled && !showingSamples && feed.tagged === null
  // 서버가 찾아 준 글은 이미 태그로 걸러져 있음 — 그 밖(예시·서버 없음)은 글의 태그와 댓글 속 #태그로 거름
  const hasTag = (p: FeedPost, name: string) =>
    p.tags.includes(name) || [...p.comments, ...localComments(p.id)].some((c) => textTags(c.text).includes(name))
  // 방금 차단한 사람의 글도 바로 숨김 (서버는 다음에 불러올 때부터 걸러 줌)
  const blocked = useBlocked(user?.id)
  const posts = (taggedFromServer ?? allPosts).filter(
    (p) =>
      !blocked.some((b) => b.id === p.author.id) &&
      (!filter || p.trip.countryCode === filter) &&
      (!!taggedFromServer ||
        ((!tag || hasTag(p, tag)) && (!person || p.author.nickname.toLowerCase() === person.toLowerCase()))),
  )

  function chooseTag(next: string | null) {
    setTag(next)
    setPerson(null)
    setFollowingOnly(false)
    setTagText('')
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  function choosePerson(nickname: string) {
    setPerson(nickname)
    setTag(null)
    setFollowingOnly(false)
    setTagText('')
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  async function searchTag(e: FormEvent) {
    e.preventDefault()
    const nickname = parseMention(tagText)
    if (nickname) {
      // @는 가입한 회원에게만
      if ((await findMembers([nickname])).has(nickname.toLowerCase())) choosePerson(nickname)
      else setSearchNotice(t('@{name}은(는) 가입한 회원이 아니에요.', { name: nickname }))
      return
    }
    const [first] = parseTags(tagText)
    if (first) chooseTag(first)
  }

  async function publish({
    trip,
    caption,
    tags,
    photos,
    cover,
    video,
    visibility,
  }: {
    trip: SavedTrip
    caption: string
    tags: string[]
    photos: string[]
    cover?: string
    video?: File
    visibility: PostVisibility
  }): Promise<string | null> {
    if (!user) return t('로그인 후 사용 가능한 기능입니다.')
    // 올린 뒤 내 여행을 고쳐도 게시물은 그대로 남게 복사본으로
    const saved = await feed.publish(
      { trip: structuredClone(trip), caption, tags, photos, cover, ...(visibility === 'private' && { visibility }) },
      video,
    )
    // 실패하면 올리지 않고 글쓰기 창에서 안내
    if (!saved)
      return serverEnabled
        ? t('글을 올리지 못했습니다. 인터넷 연결을 확인한 뒤 다시 시도해 주세요.')
        : t('저장 공간이 부족합니다. 사진 수를 줄이거나 예전 글을 지운 뒤 다시 올려 주세요.')
    setWriting(false)
    setFilter(null)
    setTag(null)
    setPerson(null)
    setNotice({ ok: true, text: t('커뮤니티에 글을 올렸습니다.') })
    return null
  }

  return (
    <div className="feed">
      <div className="feed-head">
        <h2 className="wizard-title">{t('커뮤니티')}</h2>
        <div className="chips" role="tablist" aria-label={t('나라별 보기')}>
          <button
            type="button"
            className={`chip ${filter === null && !followingOnly ? 'active' : ''}`}
            onClick={() => {
              setFilter(null)
              setFollowingOnly(false)
            }}
          >
            {t('전체')}
          </button>
          {user && serverEnabled && (
            <button
              type="button"
              className={`chip ${followingOnly ? 'active' : ''}`}
              aria-pressed={followingOnly}
              onClick={() => {
                chooseTag(null)
                setFollowingOnly(!followingOnly)
              }}
            >
              {t('팔로잉')}
            </button>
          )}
          {countries.map((code) => (
            <button
              key={code}
              type="button"
              className={`chip ${filter === code ? 'active' : ''}`}
              onClick={() => setFilter(code)}
            >
              {findCountry(code)?.name ?? code}
            </button>
          ))}
          <button
            type="button"
            className={`chip chip-search ${searchOpen ? 'active' : ''}`}
            aria-expanded={searchOpen}
            aria-controls="tag-search-panel"
            onClick={() => setSearchOpen((open) => !open)}
          >
            {t('검색')}
          </button>
          <button
            type="button"
            className="chip chip-write"
            onClick={() => {
              if (!user) {
                setLoginNeeded(true)
                return
              }
              setNotice(null)
              setWriting(true)
            }}
          >
            {t('글쓰기')}
          </button>
        </div>
        {searchOpen && (
          <div id="tag-search-panel" className="tag-search-panel">
            <form className="tag-search" role="search" onSubmit={searchTag}>
              <input
                className="text-input"
                type="search"
                placeholder={t('#태그 또는 @닉네임 검색')}
                value={tagText}
                onChange={(e) => {
                  setTagText(e.target.value)
                  setSearchNotice(null)
                }}
                aria-label={t('태그·닉네임 검색')}
                enterKeyHint="search"
                autoFocus
              />
              <button type="submit" className="btn small" disabled={!parseMention(tagText) && !parseTags(tagText).length}>
                {t('검색')}
              </button>
            </form>
            {searchNotice && <p className="hint">{searchNotice}</p>}
            {popular.length > 0 && (
              <div className="chips tag-chips" aria-label={t('많이 쓰인 태그')}>
                {popular.map((name) => (
                  <button
                    key={name}
                    type="button"
                    className={`chip tag-chip ${tag === name ? 'active' : ''}`}
                    aria-pressed={tag === name}
                    onClick={() => chooseTag(tag === name ? null : name)}
                  >
                    #{name}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
        {person && (
          <>
            <p className="tag-active">
              <strong>@{person}</strong> {t('님의 글')}
              <button type="button" className="link-btn" onClick={() => chooseTag(null)}>
                {t('필터 지우기')}
              </button>
            </p>
            {serverEnabled && (
              <PersonHeader key={person} nickname={person} user={user} onPerson={choosePerson} onRequireLogin={onRequireLogin} />
            )}
          </>
        )}
        {tag && (
          <p className="tag-active">
            <strong>#{tag}</strong> {t('태그가 달린 글')}
            <button type="button" className="link-btn" onClick={() => chooseTag(null)}>
              {t('필터 지우기')}
            </button>
          </p>
        )}
      </div>
      {loginNeeded && !user && (
        <p className="notice error-notice">
          {t('로그인 후 사용 가능한 기능입니다.')}{' '}
          <button type="button" className="link-btn" onClick={onRequireLogin}>
            {t('로그인하기')}
          </button>
        </p>
      )}
      {notice && <p className={`notice ${notice.ok ? 'success' : 'error-notice'}`}>{notice.text}</p>}
      {!feed.loading && (
        <p className="notice feed-notice">
          {showingSamples
            ? t('아직 올라온 여행이 없어 예시 게시물을 보여 드려요. [글쓰기]로 첫 여행을 올려 보세요!')
            : serverEnabled
              ? t('PLAN:J 사용자들이 올린 여행입니다.')
              : t('이 브라우저에서 올린 글만 보입니다. 서버를 연결하면 다른 사람이 올린 여행도 나옵니다.')}
        </p>
      )}
      {(feed.loading || tagLoading) && <p className="hint">{t('글을 불러오는 중…')}</p>}
      {tag && !feed.loading && !tagLoading && posts.length === 0 && (
        <p className="hint">{t('#{tag} 태그가 달린 글이 없어요.', { tag })}</p>
      )}
      {followingOnly && user && !feed.loading && !tagLoading && posts.length === 0 && (
        <p className="hint">{t('팔로우한 사람이 올린 글이 없어요. 글쓴이 닉네임을 눌러 팔로우해 보세요.')}</p>
      )}
      {person && !feed.loading && !tagLoading && posts.length === 0 && (
        <p className="hint">{t('@{name}님이 올린 글이 없어요.', { name: person })}</p>
      )}
      {feed.loadFailed && <p className="notice error-notice">{t('글을 불러오지 못했습니다. 새로고침해 주세요.')}</p>}
      {posts.map((post) => (
        <PostCard
          key={post.id}
          post={post}
          user={user}
          saved={!!user && isBookmarked(post.id)}
          onToggleSave={() => onToggleBookmark(post)}
          onRequireLogin={onRequireLogin}
          onShare={setSharing}
          onTag={chooseTag}
          onPerson={choosePerson}
          onMessage={
            post.author.id && post.author.id !== user?.id
              ? () => onMessage({ id: post.author.id!, nickname: post.author.nickname, icon: post.author.icon })
              : undefined
          }
          onDelete={
            user && post.author.id === user.id
              ? async () => {
                  if (!(await askConfirm(t('이 글을 삭제할까요?')))) return
                  feed.remove(post.id).then((ok) =>
                    setNotice(
                      ok
                        ? { ok: true, text: t('글을 삭제했습니다.') }
                        : { ok: false, text: t('글을 삭제하지 못했습니다. 잠시 후 다시 시도해 주세요.') },
                    ),
                  )
                }
              : undefined
          }
          onChangeVisibility={
            user && post.author.id === user.id && serverEnabled
              ? (next) =>
                  feed.changeVisibility(post.id, next).then((ok) =>
                    setNotice(
                      ok
                        ? { ok: true, text: next === 'private' ? t('나만 보기로 바꿨습니다.') : t('전체 공개로 바꿨습니다.') }
                        : { ok: false, text: t('잠시 후 다시 시도해 주세요.') },
                    ),
                  )
              : undefined
          }
        />
      ))}
      {writing && (
        <WriteDialog
          // 찜한 여행은 남의 일정이라 내 여행 목록에 없음 — 맨 앞에 넣어 고를 수 있게
          trips={writeFor && !trips.some((x) => x.id === writeFor.id) ? [writeFor, ...trips] : trips}
          initialTripId={writeFor?.id}
          onCancel={() => setWriting(false)}
          onSubmit={publish}
          onNewPlan={onNewPlan}
        />
      )}
      {sharing && (
        <ShareDialog
          trip={sharing}
          country={findCountry(sharing.countryCode)}
          user={user}
          onRequireLogin={onRequireLogin}
          onClose={() => setSharing(null)}
        />
      )}
    </div>
  )
}

/** @닉네임 화면 위쪽: 팔로워·팔로잉 수(누르면 목록)와 [팔로우] 버튼 */
function PersonHeader({
  nickname,
  user,
  onPerson,
  onRequireLogin,
}: {
  nickname: string
  user: SessionUser | null
  onPerson: (nickname: string) => void
  onRequireLogin: () => void
}) {
  const [person, setPerson] = useState<DmUser | null>(null)
  const [stats, setStats] = useState<FollowStats | null>(null)
  const [list, setList] = useState<{ kind: 'followers' | 'following'; users: DmUser[] | null } | null>(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const me = user?.id
  const blocked = useBlocked(me)

  useEffect(() => {
    let cancelled = false
    findProfile(nickname).then(async (found) => {
      if (cancelled || !found) return
      setPerson(found)
      const next = await followStats(found.id, me)
      if (!cancelled) setStats(next)
    })
    return () => {
      cancelled = true
    }
  }, [nickname, me])

  if (!person || !stats) return null
  const isMe = person.id === me
  const isBlocked = blocked.some((b) => b.id === person.id)

  async function toggleFollow() {
    if (!user || !person || !stats) {
      onRequireLogin()
      return
    }
    const on = !stats.followed
    setBusy(true)
    const ok = await setFollow(user.id, person.id, on)
    setBusy(false)
    setFailed(!ok)
    if (ok) setStats({ ...stats, followed: on, followers: stats.followers + (on ? 1 : -1) })
  }

  async function openList(kind: 'followers' | 'following') {
    if (list?.kind === kind) {
      setList(null)
      return
    }
    setList({ kind, users: null })
    const users = await listFollows(person!.id, kind)
    setList((prev) => (prev?.kind === kind ? { kind, users: users ?? [] } : prev))
  }

  return (
    <section className="person-head" aria-label={t('{name}님 프로필', { name: person.nickname })}>
      <div className="person-row">
        <UserIcon icon={person.icon} name={person.nickname} size="medium" />
        <strong className="person-name">{person.nickname}</strong>
        <button
          type="button"
          className="link-btn person-count"
          aria-expanded={list?.kind === 'followers'}
          onClick={() => openList('followers')}
        >
          {t('팔로워 {n}', { n: stats.followers.toLocaleString() })}
        </button>
        <button
          type="button"
          className="link-btn person-count"
          aria-expanded={list?.kind === 'following'}
          onClick={() => openList('following')}
        >
          {t('팔로잉 {n}', { n: stats.following.toLocaleString() })}
        </button>
        {!isMe && !isBlocked && (
          <button
            type="button"
            className={`btn small ${stats.followed ? '' : 'primary'}`}
            aria-pressed={stats.followed}
            disabled={busy}
            onClick={toggleFollow}
          >
            {stats.followed ? t('팔로잉') : t('팔로우')}
          </button>
        )}
        {!isMe && user && (
          <MoreMenu
            label={t('{name}님 더보기', { name: person.nickname })}
            items={[
              {
                label: t('신고'),
                onSelect: () => askReport({ type: 'user', id: person.id, userId: person.id, label: t('@{name}', { name: person.nickname }) }),
              },
              isBlocked
                ? { label: t('차단 해제'), onSelect: () => void unblock(user.id, person.id) }
                : {
                    label: t('차단'),
                    danger: true,
                    onSelect: async () => {
                      // 차단하면 서로의 팔로우가 끊기므로 수를 다시 받아 옴
                      if (await confirmBlock(user.id, person)) setStats((await followStats(person.id, me)) ?? stats)
                    },
                  },
            ]}
          />
        )}
      </div>
      {isBlocked && <p className="hint">{t('차단한 사용자예요. 이분의 글과 댓글이 보이지 않아요.')}</p>}
      {failed && <p className="notice error-notice">{t('잠시 후 다시 시도해 주세요.')}</p>}
      {list && (
        <div className="person-list">
          {list.users === null ? (
            <p className="hint">{t('불러오는 중…')}</p>
          ) : list.users.length === 0 ? (
            <p className="hint">{list.kind === 'followers' ? t('아직 팔로워가 없어요.') : t('아직 팔로우한 사람이 없어요.')}</p>
          ) : (
            <ul>
              {list.users.map((u) => (
                <li key={u.id}>
                  <button type="button" className="person-list-item" onClick={() => onPerson(u.nickname)}>
                    <UserIcon icon={u.icon} name={u.nickname} size="small" /> {u.nickname}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  )
}

/** 일정 요약 이미지 (공유 이미지와 같은 그림, cover가 있으면 사진 배경) */
function TripImage({ trip, country, cover }: { trip: SavedTrip; country: Country | undefined; cover?: string }) {
  const [url, setUrl] = useState<string | null>(null)

  useEffect(() => {
    let made: string | null = null
    let cancelled = false
    renderTripImage(trip, country, cover).then(
      (blob) => {
        if (cancelled) return
        made = URL.createObjectURL(blob)
        setUrl(made)
      },
      () => {},
    )
    return () => {
      cancelled = true
      if (made) URL.revokeObjectURL(made)
    }
  }, [trip, country, cover])

  return (
    <div className="post-image">
      {url ? (
        <img src={url} alt={t('{name} 일정', { name: tripTitle(trip) })} />
      ) : (
        <div className="post-image-loading hint">{t('일정 불러오는 중…')}</div>
      )}
    </div>
  )
}

/** 일정 이미지 + 함께 올린 사진 + 영상을 옆으로 넘겨 보기 */
function PostMedia({
  trip,
  country,
  photos,
  cover,
  video,
}: {
  trip: SavedTrip
  country: Country | undefined
  photos: string[]
  cover?: string
  video?: string
}) {
  const [index, setIndex] = useState(0)
  const videoRef = useRef<HTMLVideoElement>(null)
  const videoIndex = photos.length + 1
  const count = videoIndex + (video ? 1 : 0)
  // 영상 칸에서 다른 칸으로 넘기면 멈춤
  useEffect(() => {
    if (index !== videoIndex) videoRef.current?.pause()
  }, [index, videoIndex])
  const go = (next: number) => setIndex(Math.max(0, Math.min(count - 1, next)))
  const swipe = useSwipe(index, count, go)
  if (count === 1) return <TripImage trip={trip} country={country} cover={cover} />

  return (
    <div
      className="post-media swipe-area"
      {...swipe.handlers}
    >
      {/* 일정 이미지와 사진을 가로로 이어 붙여 끌면 옆 칸이 바로 따라옴 */}
      <div className="swipe-track" style={swipe.trackStyle}>
        <TripImage trip={trip} country={country} cover={cover} />
        {photos.map((src, i) => (
          <div key={i} className="post-photo" inert={i + 1 !== index}>
            <img src={src} alt={t('{name} 사진 {n}', { name: tripTitle(trip), n: i + 1 })} loading="lazy" />
          </div>
        ))}
        {video && (
          <div className="post-photo post-video" inert={index !== videoIndex}>
            <video
              ref={videoRef}
              src={video}
              controls
              playsInline
              preload="metadata"
              aria-label={t('{name} 영상', { name: tripTitle(trip) })}
            />
          </div>
        )}
      </div>
      <span className="post-media-count">
        {index + 1}/{count}
      </span>
      {index > 0 && (
        <button type="button" className="post-media-nav prev" aria-label={t('이전 사진')} onClick={() => go(index - 1)}>
          {TabIcons.prev}
        </button>
      )}
      {index < count - 1 && (
        <button type="button" className="post-media-nav next" aria-label={t('다음 사진')} onClick={() => go(index + 1)}>
          {TabIcons.next}
        </button>
      )}
      {/* 점을 누르면 그 사진으로 바로 */}
      <div className="post-media-dots">
        {Array.from({ length: count }, (_, i) => (
          <button
            key={i}
            type="button"
            aria-label={t('{n}번째 사진으로', { n: i + 1 })}
            aria-current={i === index ? 'true' : undefined}
            onClick={() => go(i)}
          />
        ))}
      </div>
    </div>
  )
}

type MoreItem = { label: string; onSelect: () => void; danger?: boolean }

/** [⋯] 버튼을 누르면 아래로 펼쳐지는 메뉴. 바깥을 누르면 닫힘 */
export function MoreMenu({ items, label = t('더보기'), small = false }: { items: MoreItem[]; label?: string; small?: boolean }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [open])

  return (
    <div ref={ref} className={`post-more-menu ${small ? 'small' : ''}`}>
      <button
        type="button"
        className="icon-btn post-more-btn"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        ⋯
      </button>
      {open && (
        <ul className="tab-menu-list" role="menu">
          {items.map((item) => (
            <li key={item.label}>
              <button
                type="button"
                role="menuitem"
                className={item.danger ? 'danger' : ''}
                onClick={() => {
                  setOpen(false)
                  item.onSelect()
                }}
              >
                {item.label}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

const Icon = {
  heart: (filled: boolean) => (
    <svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true">
      <path
        d="M12 20.5s-7.5-4.6-9.3-9.2C1.4 8 3.4 4.5 6.9 4.5c2 0 3.6 1.1 5.1 3 1.5-1.9 3.1-3 5.1-3 3.5 0 5.5 3.5 4.2 6.8-1.8 4.6-9.3 9.2-9.3 9.2z"
        fill={filled ? '#ef4444' : 'none'}
        stroke={filled ? '#ef4444' : 'currentColor'}
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
    </svg>
  ),
  comment: (
    <svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true">
      <path
        d="M20.5 11.6a8.4 8.4 0 0 1-12.3 7.5L3.5 20.5l1.4-4.5a8.4 8.4 0 1 1 15.6-4.4z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
    </svg>
  ),
  share: (
    <svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true">
      {/* 상자에서 위로 나가는 화살표 — 메시지(DM)로 오해되지 않는 공유 모양 */}
      <path
        d="M12 15V3.5M7.5 8 12 3.5 16.5 8M8 11H5.5v9.5h13V11H16"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  ),
  // 편지봉투 — 글쓴이에게 메시지
  message: (
    <svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true">
      <rect x="3" y="5" width="18" height="14" rx="2" fill="none" stroke="currentColor" strokeWidth="1.8" />
      <path d="m3.6 6.6 8.4 6.4 8.4-6.4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ),
  bookmark: (filled: boolean) => (
    <svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true">
      <path
        d="M5.5 3.5h13v17.5L12 15.6l-6.5 5.4z"
        fill={filled ? 'currentColor' : 'none'}
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
    </svg>
  ),
}

const TAG = /^#[^\s#,]+$/
const MENTION = /^@[^\s@#,]+$/

/** 글 속 #태그와 @닉네임을 누를 수 있게 (누를 곳이 없으면 색만 다르게) */
function TaggedText({
  text,
  onTag,
  onPerson,
}: {
  text: string
  onTag?: (tag: string) => void
  onPerson?: (nickname: string) => void
}) {
  // 공백으로 나눈 조각마다: @닉네임은 조각 맨 앞에서만(메일 주소 a@b.com은 그대로), #태그는 어디서든
  const parts = text.split(/(\s+)/).flatMap((word) => {
    const mention = /^(@[^\s@#,]+)(.*)$/.exec(word)
    const [head, rest] = mention ? [mention[1], mention[2]] : ['', word]
    return [head, ...rest.split(/(#[^\s#,]+)/)].filter(Boolean)
  })
  // @닉네임은 가입한 회원일 때만 표시 (아니면 그냥 글자)
  const mentions = parts.filter((part) => MENTION.test(part)).map((part) => part.slice(1))
  const mentionKey = mentions.join(' ')
  const [members, setMembers] = useState<Set<string>>(new Set())
  useEffect(() => {
    if (!mentionKey) return
    let cancelled = false
    // 닉네임 조각에는 공백이 없어서 공백으로 이어 붙였다가 다시 나눔
    findMembers(mentionKey.split(' ')).then((found) => !cancelled && setMembers(found))
    return () => {
      cancelled = true
    }
  }, [mentionKey])
  return (
    <>
      {parts.map((part, i) => {
        const member = MENTION.test(part) && members.has(part.slice(1).toLowerCase())
        const action = TAG.test(part) ? onTag : member ? onPerson : null
        if (action === null) return part
        return action ? (
          <button key={i} type="button" className="post-tag" onClick={() => action(part.slice(1))}>
            {part}
          </button>
        ) : (
          <span key={i} className="post-tag">
            {part}
          </span>
        )
      })}
    </>
  )
}

/** 게시글 한 개 — 커뮤니티 피드와 마이페이지(내가 올린 글)에서 씀 */
export function PostCard({
  post,
  user,
  saved,
  onToggleSave,
  onRequireLogin,
  onShare,
  onTag,
  onPerson,
  onMessage,
  onDelete,
  onChangeVisibility,
}: {
  post: FeedPost
  user: SessionUser | null
  /** 마이페이지 [찜한 여행]에 들어가 있는지 */
  saved: boolean
  onToggleSave: () => void
  onRequireLogin: () => void
  onShare: (trip: SavedTrip) => void
  /** 태그를 누르면 그 태그가 달린 글만 보기 (커뮤니티에서만 — 없으면 태그는 글자로만) */
  onTag?: (tag: string) => void
  /** 닉네임(글쓴이·글 속 @닉네임)을 누르면 그 사람이 올린 글만 보기 (커뮤니티에서만) */
  onPerson?: (nickname: string) => void
  /** 다른 사람 글일 때만 (예시 게시물은 계정이 없어서 없음) */
  onMessage?: () => void
  /** 내가 쓴 글일 때만 */
  onDelete?: () => void
  /** 내가 쓴 서버 글일 때만 — [⋯]에서 전체 공개 ↔ 나만 보기 */
  onChangeVisibility?: (visibility: PostVisibility) => void
}) {
  const country = findCountry(post.trip.countryCode)
  // 좋아요·사람들이 단 댓글 (서버 글이면 서버에서, 예시 게시물이면 이 브라우저에서 — lib/reactions)
  const [liked, setLikedState] = useState(false)
  const [likedAtLoad, setLikedAtLoad] = useState(false)
  const [addedComments, setAddedComments] = useState<FeedComment[]>([])
  const userId = user?.id
  const blocked = useBlocked(userId)
  // 차단한 사람의 댓글은 숨김
  const comments = [...post.comments, ...addedComments].filter((c) => !blocked.some((b) => b.id === c.author.id))
  // 다른 사람 글·댓글에 [⋯] → 신고·차단 (로그인 + 서버가 있을 때, 예시 게시물은 계정이 없어서 없음)
  const moderate = (kind: 'post' | 'comment', id: string, author: FeedComment['author'], label: string) =>
    user && serverEnabled && author.id && author.id !== user.id
      ? [
          { label: t('신고'), onSelect: () => askReport({ type: kind, id, userId: author.id!, label }) },
          {
            label: t('차단'),
            danger: true,
            onSelect: () => void confirmBlock(user.id, { id: author.id!, nickname: author.nickname, icon: author.icon }),
          },
        ]
      : []
  const postModeration = moderate('post', post.id, post.author, t('{name}님의 글', { name: post.author.nickname }))

  useEffect(() => {
    let cancelled = false
    loadReactions(post.id, userId).then((r) => {
      if (cancelled) return
      setLikedState(r.liked)
      setLikedAtLoad(r.liked)
      setAddedComments(r.comments)
    })
    return () => {
      cancelled = true
    }
  }, [post.id, userId])

  // 서버 글의 좋아요 수에는 처음부터 내 좋아요가 들어 있으니 빼고, 지금 상태로 다시 더함
  const othersLikes = post.likeCount - (isServerPost(post.id) && likedAtLoad ? 1 : 0)
  const [showAll, setShowAll] = useState(false)
  const [draft, setDraft] = useState('')
  const [loginNeeded, setLoginNeeded] = useState(false)
  // 방금 찜했으면 "찜한 여행에 추가" 안내
  const [savedNotice, setSavedNotice] = useState(false)
  const commentRef = useRef<HTMLInputElement>(null)
  /** 아이콘 줄의 🔖와 같은 동작 */
  function toggleSave() {
    requireLogin(() => {
      setSavedNotice(!saved)
      onToggleSave()
    })
  }

  function toggleLike() {
    if (!user) return
    const next = !liked
    setLikedState(next)
    // 저장에 실패하면 되돌림
    saveLiked(user.id, post.id, next).then((ok) => !ok && setLikedState(!next))
  }

  function removeComment(commentId: string) {
    deleteComment(post.id, commentId).then(
      (ok) => ok && setAddedComments((prev) => prev.filter((c) => c.id !== commentId)),
    )
  }

  /** 로그인한 사람만 할 수 있는 동작 */
  function requireLogin(action: () => void) {
    if (!user) {
      setLoginNeeded(true)
      return
    }
    action()
  }

  async function addComment(e: FormEvent) {
    e.preventDefault()
    const text = draft.trim()
    if (!text) return
    if (!user) {
      setLoginNeeded(true)
      return
    }
    const saved = await saveComment(post.id, {
      author: { id: user.id, nickname: user.nickname, icon: user.icon ?? '' },
      text,
      postedAt: new Date().toISOString(),
    })
    if (!saved) return
    setAddedComments((prev) => [...prev, saved])
    setDraft('')
    setShowAll(true)
  }

  const visibleComments = showAll ? comments : comments.slice(-2)

  return (
    <article className="post" id={`post-${post.id}`}>
      <header className="post-head">
        <UserIcon icon={post.author.icon} name={post.author.nickname} size="medium" />
        <div className="post-author">
          {onPerson ? (
            <button type="button" className="post-author-name" onClick={() => onPerson(post.author.nickname)}>
              {post.author.nickname}
            </button>
          ) : (
            <strong>{post.author.nickname}</strong>
          )}
          <span className="hint">
            {post.visibility === 'private' && <span className="private-badge">{t('나만 보기')} · </span>}
            {country?.name ?? post.trip.countryCode} · {t('{n}일 일정', { n: post.trip.days.length })}
          </span>
        </div>
        <span className="hint post-time">{timeAgo(post.postedAt)}</span>
        {/* 글쓴이에게만 보이는 [⋯] 더보기 */}
        {onDelete && (
          <MoreMenu
            items={[
              { label: t('삭제'), onSelect: onDelete, danger: true },
              { label: t('공유'), onSelect: () => onShare(post.trip) },
              { label: saved ? t('찜 해제') : t('찜'), onSelect: toggleSave },
              ...(onChangeVisibility
                ? [
                    post.visibility === 'private'
                      ? { label: t('전체 공개로 바꾸기'), onSelect: () => onChangeVisibility('public') }
                      : { label: t('나만 보기로 바꾸기'), onSelect: () => onChangeVisibility('private') },
                  ]
                : []),
            ]}
          />
        )}
        {!onDelete && postModeration.length > 0 && <MoreMenu items={postModeration} />}
      </header>

      <PostMedia trip={post.trip} country={country} photos={post.photos ?? []} cover={post.cover} video={post.video} />

      <div className="post-actions">
        <button
          type="button"
          className={`icon-btn ${liked ? 'liked' : ''}`}
          aria-label={liked ? t('좋아요 취소') : t('좋아요')}
          aria-pressed={liked}
          onClick={() => requireLogin(toggleLike)}
        >
          {Icon.heart(liked)}
        </button>
        <button type="button" className="icon-btn" aria-label={t('댓글 달기')} onClick={() => commentRef.current?.focus()}>
          {Icon.comment}
        </button>
        <button type="button" className="icon-btn" aria-label={t('공유')} onClick={() => onShare(post.trip)}>
          {Icon.share}
        </button>
        {onMessage && (
          <button type="button" className="icon-btn" aria-label={t('메시지 보내기')} onClick={() => requireLogin(onMessage)}>
            {Icon.message}
          </button>
        )}
        <button
          type="button"
          className="icon-btn post-save"
          aria-label={saved ? t('찜 취소') : t('찜하기')}
          aria-pressed={saved}
          title={saved ? t('찜한 여행에서 빼기') : t('마이페이지 찜한 여행에 추가')}
          onClick={toggleSave}
        >
          {Icon.bookmark(saved)}
        </button>
      </div>

      {loginNeeded && !user && (
        <p className="notice error-notice post-login">
          {t('로그인 후 사용 가능한 기능입니다.')}{' '}
          <button type="button" className="link-btn" onClick={onRequireLogin}>
            {t('로그인하기')}
          </button>
        </p>
      )}

      {savedNotice && saved && (
        <p className="notice success post-login">{t('마이페이지 [찜한 여행]에 추가했습니다.')}</p>
      )}

      <div className="post-body">
        <strong>{t('좋아요 {n}개', { n: (othersLikes + (liked ? 1 : 0)).toLocaleString() })}</strong>
        <p className="post-caption">
          <strong>{post.author.nickname}</strong> <span className="post-trip-name">[{tripTitle(post.trip)}]</span>{' '}
          <TaggedText text={post.caption} onTag={onTag} onPerson={onPerson} />
        </p>
        {post.tags.length > 0 && (
          <p className="post-tags">
            {post.tags.map((tag) =>
              onTag ? (
                <button key={tag} type="button" className="post-tag" onClick={() => onTag(tag)}>
                  #{tag}
                </button>
              ) : (
                <span key={tag} className="post-tag">
                  #{tag}
                </span>
              ),
            )}
          </p>
        )}

        {comments.length > 2 && !showAll && (
          <button type="button" className="post-more" onClick={() => setShowAll(true)}>
            {t('댓글 {n}개 모두 보기', { n: comments.length })}
          </button>
        )}
        {visibleComments.length > 0 && (
          <ul className="post-comments">
            {visibleComments.map((c) => (
              <li key={c.id} className="post-comment">
                <span>
                  <strong>{c.author.nickname}</strong> <TaggedText text={c.text} onTag={onTag} onPerson={onPerson} />{' '}
                  <span className="hint">{timeAgo(c.postedAt)}</span>
                </span>
                {/* 다른 사람 댓글에는 [⋯] → 신고·차단 */}
                {isServerPost(post.id) &&
                  moderate('comment', c.id, c.author, '').length > 0 && (
                    <MoreMenu
                      small
                      label={t('댓글 더보기')}
                      items={moderate('comment', c.id, c.author, t('{name}님의 댓글: {text}', { name: c.author.nickname, text: c.text.slice(0, 40) }))}
                    />
                  )}
                {/* 내가 쓴 댓글에만 [⋯] → 삭제 */}
                {user && c.author.id === user.id && (
                  <MoreMenu
                    small
                    label={t('댓글 더보기')}
                    items={[
                      {
                        label: t('삭제'),
                        danger: true,
                        onSelect: async () => {
                          if (await askConfirm(t('이 댓글을 삭제할까요?'))) removeComment(c.id)
                        },
                      },
                    ]}
                  />
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      <form className="post-comment-form" onSubmit={addComment}>
        <input
          ref={commentRef}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder={t('댓글 달기…')}
          aria-label={t('댓글 달기')}
        />
        <button type="submit" className="link-btn post-comment-submit" disabled={!draft.trim()}>
          {t('게시')}
        </button>
      </form>
    </article>
  )
}
