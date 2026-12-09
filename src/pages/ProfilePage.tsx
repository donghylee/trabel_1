import { useEffect, useState, type ReactNode } from 'react'
import { findCountry, tripTitle } from '../data/catalog'
import { t } from '../i18n'
import type { SessionUser } from '../lib/auth'
import { findProfile, followStats, listFollows, setFollow, type FollowStats } from '../lib/follows'
import { askReport, confirmBlock, unblock, useBlocked } from '../lib/moderation'
import { fetchServerPosts, fetchTogetherPosts } from '../lib/posts'
import { serverEnabled } from '../services/supabase'
import type { DmUser, FeedPost, PostVisibility, SavedTrip } from '../types'
import { TabIcons } from '../components/TabIcons'
import { UserIcon } from '../components/UserIcon'
import ShareDialog from '../components/ShareDialog'
import { MoreMenu, PostCard } from './CommunityPage'
import { askConfirm } from '../lib/confirm'

type Props = {
  nickname: string
  user: SessionUser | null
  isBookmarked: (postId: string) => boolean
  onToggleBookmark: (post: FeedPost) => void
  onRequireLogin: () => void
  onMessage: (person: DmUser) => void
  /** 다른 사람의 개인 페이지로 (팔로워 목록·글 속 닉네임) */
  onOpenProfile: (nickname: string) => void
  /** 없으면 [←] 없음 (마이페이지) */
  onBack?: () => void
  // ↓ 마이페이지(내 페이지)에서만
  /** [내 여행] 탭 내용 — 있으면 탭이 셋 */
  myTrips?: ReactNode
  /** 내가 올린 글 (MyPage의 usePosts) — 있으면 따로 받지 않고, 글 상세에서 삭제·공개 범위 바꾸기 */
  ownPosts?: {
    posts: FeedPost[]
    loading: boolean
    remove: (postId: string) => Promise<unknown>
    changeVisibility: (postId: string, next: PostVisibility) => Promise<unknown>
  }
  onNewPlan?: () => void
  /** 고른 탭 — 마이페이지는 여행을 열었다 돌아와도 같은 탭이게 바깥에서 들고 있음 */
  tab?: ProfileTab
  onTabChange?: (tab: ProfileTab) => void
  /** 알림으로 온 내 글 — 받아 오면 바로 엶 */
  focusPost?: string | null
  onPostFocused?: () => void
}

export type ProfileTab = 'posts' | 'together' | 'trips'

/** 개인 페이지 — 프로필·팔로워·소개·다녀온 나라, 올린 글과 [함께한 여행]을 바둑판으로 */
export default function ProfilePage({
  nickname,
  user,
  isBookmarked,
  onToggleBookmark,
  onRequireLogin,
  onMessage,
  onOpenProfile,
  onBack,
  myTrips,
  ownPosts,
  onNewPlan,
  tab: tabProp,
  onTabChange,
  focusPost,
  onPostFocused,
}: Props) {
  const me = user?.id
  // undefined: 찾는 중, null: 없는 사람
  const [person, setPerson] = useState<DmUser | null | undefined>(undefined)
  const [stats, setStats] = useState<FollowStats | null>(null)
  const [fetched, setFetched] = useState<FeedPost[] | null>(null)
  const posts = ownPosts ? (ownPosts.loading ? null : ownPosts.posts) : fetched
  const [together, setTogether] = useState<FeedPost[] | null>(null)
  const [ownTab, setOwnTab] = useState<ProfileTab>('posts')
  const tab = tabProp ?? ownTab
  const setTab = onTabChange ?? setOwnTab
  const [list, setList] = useState<{ kind: 'followers' | 'following'; users: DmUser[] | null } | null>(null)
  const [opened, setOpened] = useState<FeedPost | null>(null)
  const [sharing, setSharing] = useState<SavedTrip | null>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null)
  const blocked = useBlocked(me)

  useEffect(() => {
    if (!serverEnabled) return
    let cancelled = false
    findProfile(nickname).then(async (found) => {
      if (cancelled) return
      setPerson(found)
      if (!found) return
      const [s, p] = await Promise.all([followStats(found.id, me), ownPosts ? null : fetchServerPosts(found.id)])
      if (cancelled) return
      setStats(s)
      setFetched(p ?? [])
    })
    return () => {
      cancelled = true
    }
    // ownPosts는 있고 없고만 봄 (글 목록이 바뀔 때마다 프로필을 다시 받지 않게)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nickname, me, !!ownPosts])

  // 알림으로 온 내 글 — 목록을 받아 오면 그 글을 엶
  useEffect(() => {
    const post = focusPost ? posts?.find((p) => p.id === focusPost) : undefined
    if (!post) return
    setOpened(post)
    onPostFocused?.()
  }, [focusPost, posts, onPostFocused])

  // [함께한 여행]은 탭을 처음 열 때 받아 옴
  const personId = person?.id
  useEffect(() => {
    if (tab !== 'together' || !personId || together) return
    let cancelled = false
    fetchTogetherPosts(personId).then((list) => !cancelled && setTogether(list ?? []))
    return () => {
      cancelled = true
    }
  }, [tab, personId, together])

  useEffect(() => {
    if (!notice?.ok) return
    const timer = setTimeout(() => setNotice(null), 2000)
    return () => clearTimeout(timer)
  }, [notice])

  if (!serverEnabled) return <p className="hint">{t('개인 페이지는 서버를 연결하면 볼 수 있습니다.')}</p>
  if (person === undefined) return <p className="hint">{t('불러오는 중…')}</p>
  if (person === null) {
    return (
      <div className="wizard profile-page">
        <p className="hint">{t('@{name}님을 찾을 수 없어요.', { name: nickname })}</p>
        <button type="button" className="btn small" onClick={onBack}>
          {t('뒤로')}
        </button>
      </div>
    )
  }

  const found = person
  const isMe = found.id === me
  const isBlocked = blocked.some((b) => b.id === found.id)
  // 다녀온 나라 — 올린 글의 여행 나라별 개수 (많은 순)
  const counts = new Map<string, number>()
  for (const p of posts ?? []) counts.set(p.trip.countryCode, (counts.get(p.trip.countryCode) ?? 0) + 1)
  const countryCounts = [...counts].sort((a, b) => b[1] - a[1])

  async function toggleFollow() {
    if (!user || !stats) return onRequireLogin()
    const on = !stats.followed
    setBusy(true)
    const ok = await setFollow(user.id, found.id, on)
    setBusy(false)
    if (ok) setStats({ ...stats, followed: on, followers: stats.followers + (on ? 1 : -1) })
    else setNotice({ ok: false, text: t('잠시 후 다시 시도해 주세요.') })
  }

  async function openList(kind: 'followers' | 'following') {
    if (list?.kind === kind) return setList(null)
    setList({ kind, users: null })
    const users = await listFollows(found.id, kind)
    setList((prev) => (prev?.kind === kind ? { kind, users: users ?? [] } : prev))
  }


  // 바둑판에서 누른 글 — 커뮤니티 글 모양으로
  if (opened) {
    return (
      <div className="feed profile-post">
        <div className="profile-top">
          <button type="button" className="icon-btn" onClick={() => setOpened(null)} aria-label={t('목록으로')}>
            {TabIcons.back}
          </button>
          <strong className="profile-top-name">{found.nickname}</strong>
        </div>
        <PostCard
          post={opened}
          user={user}
          saved={!!user && isBookmarked(opened.id)}
          onToggleSave={() => onToggleBookmark(opened)}
          onRequireLogin={onRequireLogin}
          onShare={setSharing}
          onPerson={(name) => (name.toLowerCase() === found.nickname.toLowerCase() ? setOpened(null) : onOpenProfile(name))}
          onMessage={
            opened.author.id && opened.author.id !== me
              ? () => onMessage({ id: opened.author.id!, nickname: opened.author.nickname, icon: opened.author.icon })
              : undefined
          }
          onDelete={
            ownPosts && opened.author.id === me
              ? async () => {
                  if (!(await askConfirm(t('이 글을 삭제할까요?')))) return
                  if (await ownPosts.remove(opened.id)) setOpened(null)
                  else setNotice({ ok: false, text: t('글을 삭제하지 못했습니다. 잠시 후 다시 시도해 주세요.') })
                }
              : undefined
          }
          onChangeVisibility={
            ownPosts && opened.author.id === me
              ? async (next) => {
                  if (await ownPosts.changeVisibility(opened.id, next)) setOpened({ ...opened, visibility: next === 'private' ? 'private' : undefined })
                  else setNotice({ ok: false, text: t('잠시 후 다시 시도해 주세요.') })
                }
              : undefined
          }
        />
        {notice && <p className={`notice ${notice.ok ? 'success' : 'error-notice'}`}>{notice.text}</p>}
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

  const shown = tab === 'posts' ? posts : together

  return (
    <div className="wizard profile-page">
      <div className="profile-top">
        {onBack && (
          <button type="button" className="icon-btn" onClick={onBack} aria-label={t('뒤로')}>
            {TabIcons.back}
          </button>
        )}
        <strong className="profile-top-name">{found.nickname}</strong>
        {!isMe && user && (
          <MoreMenu
            label={t('{name}님 더보기', { name: found.nickname })}
            items={[
              {
                label: t('신고'),
                onSelect: () => askReport({ type: 'user', id: found.id, userId: found.id, label: t('@{name}', { name: found.nickname }) }),
              },
              isBlocked
                ? { label: t('차단 해제'), onSelect: () => void unblock(user.id, found.id) }
                : {
                    label: t('차단'),
                    danger: true,
                    onSelect: async () => {
                      // 차단하면 서로의 팔로우가 끊기므로 수를 다시 받아 옴
                      if (await confirmBlock(user.id, found)) setStats((await followStats(found.id, me)) ?? stats)
                    },
                  },
            ]}
          />
        )}
      </div>

      <section className="profile-head" aria-label={t('{name}님 프로필', { name: found.nickname })}>
        <div className="profile-row">
          <UserIcon icon={found.icon} name={found.nickname} size="xlarge" />
          <div className="profile-stats">
            <div>
              <strong>{posts ? posts.length.toLocaleString() : '-'}</strong>
              <span>{t('여행')}</span>
            </div>
            <button type="button" aria-expanded={list?.kind === 'followers'} onClick={() => openList('followers')}>
              <strong>{stats ? stats.followers.toLocaleString() : '-'}</strong>
              <span>{t('팔로워')}</span>
            </button>
            <button type="button" aria-expanded={list?.kind === 'following'} onClick={() => openList('following')}>
              <strong>{stats ? stats.following.toLocaleString() : '-'}</strong>
              <span>{t('팔로잉')}</span>
            </button>
          </div>
        </div>
        <div>
          <div className="profile-name">{found.nickname}</div>
          {found.bio ? (
            <p className="profile-bio">{found.bio}</p>
          ) : (
            isMe && <p className="profile-bio hint">{t('소개를 아직 쓰지 않았어요. 계정 설정에서 쓸 수 있어요.')}</p>
          )}
        </div>
        {countryCounts.length > 0 && !isBlocked && (
          <div className="profile-countries">
            {countryCounts.map(([code, n]) => (
              <span key={code} className="chip">
                {findCountry(code)?.name ?? code} {n}
              </span>
            ))}
          </div>
        )}
        {isMe ? (
          onNewPlan && (
            <div className="profile-actions">
              <button type="button" className="btn primary" onClick={onNewPlan}>
                {t('+ 새 여행 계획')}
              </button>
            </div>
          )
        ) : (
          !isBlocked && (
            <div className="profile-actions">
              <button
                type="button"
                className={`btn ${stats?.followed ? '' : 'primary'}`}
                aria-pressed={!!stats?.followed}
                disabled={busy}
                onClick={toggleFollow}
              >
                {stats?.followed ? t('팔로잉') : t('팔로우')}
              </button>
              <button type="button" className="btn" onClick={() => (user ? onMessage(found) : onRequireLogin())}>
                {t('메시지')}
              </button>
            </div>
          )
        )}
        {notice && <p className={`notice ${notice.ok ? 'success' : 'error-notice'}`}>{notice.text}</p>}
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
                    <button type="button" className="person-list-item" onClick={() => onOpenProfile(u.nickname)}>
                      <UserIcon icon={u.icon} name={u.nickname} size="small" /> {u.nickname}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </section>

      {isBlocked ? (
        <p className="hint">{t('차단한 사용자예요. 이분의 글과 댓글이 보이지 않아요.')}</p>
      ) : (
        <>
          <div className="profile-tabs" role="tablist">
            <button type="button" role="tab" aria-selected={tab === 'posts'} className={tab === 'posts' ? 'active' : ''} onClick={() => setTab('posts')}>
              {t('게시글')}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'together'}
              className={tab === 'together' ? 'active' : ''}
              onClick={() => setTab('together')}
            >
              {t('함께한 여행')}
            </button>
            {myTrips && (
              <button type="button" role="tab" aria-selected={tab === 'trips'} className={tab === 'trips' ? 'active' : ''} onClick={() => setTab('trips')}>
                {t('내 여행')}
              </button>
            )}
          </div>
          {tab === 'trips' && myTrips ? (
            <div className="profile-trips">{myTrips}</div>
          ) : shown === null ? (
            <p className="hint">{t('불러오는 중…')}</p>
          ) : shown.length === 0 ? (
            <p className="hint profile-empty">
              {tab === 'posts' ? t('아직 올린 여행이 없어요.') : t('동행으로 함께한 공개 여행이 없어요.')}
            </p>
          ) : (
            <ul className="profile-grid">
              {shown.map((post) => (
                <li key={post.id}>
                  <PostTile post={post} onOpen={() => setOpened(post)} />
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  )
}

/** 바둑판 한 칸 — 사진(없으면 일정 표지 사진, 그것도 없으면 주황 바탕) 위에 여행 이름 */
function PostTile({ post, onOpen }: { post: FeedPost; onOpen: () => void }) {
  const photos = post.photos ?? []
  const image = photos[0] ?? post.cover
  const country = findCountry(post.trip.countryCode)
  return (
    <button type="button" className="profile-tile" onClick={onOpen}>
      {image && <img src={image} alt="" loading="lazy" />}
      {post.visibility === 'private' && <span className="profile-tile-badge">{t('나만 보기')}</span>}
      <span className="profile-tile-text">
        <strong>{tripTitle(post.trip)}</strong>
        <span>
          {country?.name ?? post.trip.countryCode} · {t('{n}일', { n: post.trip.days.length })}
          {photos.length > 1 && ` · ${t('사진 {n}장', { n: photos.length })}`}
        </span>
      </span>
    </button>
  )
}
