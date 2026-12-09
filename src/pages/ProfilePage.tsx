import { useEffect, useState } from 'react'
import { findCountry, tripTitle } from '../data/catalog'
import { t } from '../i18n'
import { MAX_BIO_LENGTH, updateBio, type SessionUser } from '../lib/auth'
import { findProfile, followStats, listFollows, setFollow, type FollowStats } from '../lib/follows'
import { askReport, confirmBlock, unblock, useBlocked } from '../lib/moderation'
import { fetchServerPosts, fetchTogetherPosts } from '../lib/posts'
import { serverEnabled } from '../services/supabase'
import type { DmUser, FeedPost, SavedTrip } from '../types'
import { TabIcons } from '../components/TabIcons'
import { UserIcon } from '../components/UserIcon'
import ShareDialog from '../components/ShareDialog'
import { MoreMenu, PostCard } from './CommunityPage'

type Props = {
  nickname: string
  user: SessionUser | null
  isBookmarked: (postId: string) => boolean
  onToggleBookmark: (post: FeedPost) => void
  onRequireLogin: () => void
  onMessage: (person: DmUser) => void
  /** 다른 사람의 개인 페이지로 (팔로워 목록·글 속 닉네임) */
  onOpenProfile: (nickname: string) => void
  /** [닉네임·아이콘] — 계정 설정 화면으로 */
  onOpenAccount: () => void
  onBack: () => void
}

/** 개인 페이지 링크 (/?u=닉네임 — App의 screenOfUrl이 읽음) */
const profileUrl = (nickname: string) => `${window.location.origin}/?u=${encodeURIComponent(nickname)}`

/** 개인 페이지 — 프로필·팔로워·소개·다녀온 나라, 올린 글과 [함께한 여행]을 바둑판으로 */
export default function ProfilePage({
  nickname,
  user,
  isBookmarked,
  onToggleBookmark,
  onRequireLogin,
  onMessage,
  onOpenProfile,
  onOpenAccount,
  onBack,
}: Props) {
  const me = user?.id
  // undefined: 찾는 중, null: 없는 사람
  const [person, setPerson] = useState<DmUser | null | undefined>(undefined)
  const [stats, setStats] = useState<FollowStats | null>(null)
  const [posts, setPosts] = useState<FeedPost[] | null>(null)
  const [together, setTogether] = useState<FeedPost[] | null>(null)
  const [tab, setTab] = useState<'posts' | 'together'>('posts')
  const [list, setList] = useState<{ kind: 'followers' | 'following'; users: DmUser[] | null } | null>(null)
  const [opened, setOpened] = useState<FeedPost | null>(null)
  const [sharing, setSharing] = useState<SavedTrip | null>(null)
  const [bioDraft, setBioDraft] = useState<string | null>(null)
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
      const [s, p] = await Promise.all([followStats(found.id, me), fetchServerPosts(found.id)])
      if (cancelled) return
      setStats(s)
      setPosts(p ?? [])
    })
    return () => {
      cancelled = true
    }
  }, [nickname, me])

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

  async function saveBio() {
    if (!user || bioDraft === null) return
    setBusy(true)
    const next = await updateBio(user, bioDraft)
    setBusy(false)
    if (!next) return setNotice({ ok: false, text: t('저장하지 못했습니다. 잠시 후 다시 시도해 주세요.') })
    setPerson({ ...found, bio: bioDraft.trim().slice(0, MAX_BIO_LENGTH) })
    setBioDraft(null)
  }

  async function shareProfile() {
    const url = profileUrl(found.nickname)
    try {
      await navigator.clipboard.writeText(url)
      setNotice({ ok: true, text: t('개인 페이지 링크를 복사했습니다.') })
    } catch {
      // 복사가 막힌 브라우저 — 주소를 보여 주어 직접 복사하게
      setNotice({ ok: false, text: url })
    }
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
        />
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
        <button type="button" className="icon-btn" onClick={onBack} aria-label={t('뒤로')}>
          {TabIcons.back}
        </button>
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
          {bioDraft !== null ? (
            <div className="profile-bio-edit">
              <textarea
                className="text-input"
                value={bioDraft}
                maxLength={MAX_BIO_LENGTH}
                rows={3}
                placeholder={t('나를 소개해 보세요. (150자까지)')}
                onChange={(e) => setBioDraft(e.target.value)}
                autoFocus
              />
              <div className="profile-bio-actions">
                <span className="hint">
                  {bioDraft.length}/{MAX_BIO_LENGTH}
                </span>
                <button type="button" className="btn small" onClick={() => setBioDraft(null)}>
                  {t('취소')}
                </button>
                <button type="button" className="btn small primary" disabled={busy} onClick={saveBio}>
                  {t('저장')}
                </button>
              </div>
            </div>
          ) : found.bio ? (
            <p className="profile-bio">{found.bio}</p>
          ) : (
            isMe && <p className="profile-bio hint">{t('소개를 아직 쓰지 않았어요.')}</p>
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
          bioDraft === null && (
            <div className="profile-actions">
              <button type="button" className="btn" onClick={() => setBioDraft(found.bio ?? '')}>
                {t('소개 편집')}
              </button>
              <button type="button" className="btn" onClick={onOpenAccount}>
                {t('닉네임·아이콘')}
              </button>
              <button type="button" className="btn" onClick={shareProfile}>
                {t('프로필 공유')}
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
          </div>
          {shown === null ? (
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
