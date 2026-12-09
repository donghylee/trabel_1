import { supabase } from '../services/supabase'
import { followingIds } from './follows'
import type { FeedPost, PostVisibility, SavedTrip } from '../types'

// 커뮤니티에 직접 올린 글.
// - 서버(Supabase)를 쓰면 posts 테이블 (fetchServerPosts / insertServerPost / deleteServerPost)
// - 아니면 이 브라우저(localStorage)에만 (loadPosts / savePosts)

const STORAGE_KEY = 'trip-route-planner:posts:v1'
const FEED_LIMIT = 50

type FeedRow = {
  id: string
  author_id: string
  author_nickname: string
  author_icon: string | null
  trip_snapshot: SavedTrip
  caption: string
  tags: string[]
  photos: string[]
  /** 2026-11 추가 (supabase/migrations/003_post_cover.sql) — 그 전 DB에는 없음 */
  cover?: string | null
  /** 2026-11 추가 (supabase/migrations/008_post_video.sql) — 그 전 DB에는 없음 */
  video?: string | null
  like_count: number
  /** 2026-12 추가 (supabase/migrations/015_post_visibility.sql) — 그 전 DB에는 없음 */
  visibility?: string
  created_at: string
}

const toPost = (r: FeedRow): FeedPost => ({
  id: r.id,
  author: { id: r.author_id, nickname: r.author_nickname, icon: r.author_icon ?? '' },
  trip: r.trip_snapshot,
  caption: r.caption,
  tags: r.tags,
  photos: r.photos,
  cover: r.cover ?? undefined,
  video: r.video ?? undefined,
  // 서버 수에는 내 좋아요도 들어 있음 — 화면(PostCard)에서 내 것을 빼고 다시 더함
  likeCount: r.like_count,
  ...(r.visibility === 'private' && { visibility: 'private' as const }),
  // 댓글은 글마다 따로 받아 옴 (lib/reactions)
  comments: [],
  postedAt: r.created_at,
})

/** 최근 글 (새 글이 앞). authorId를 주면 그 사람 글 전부. 실패하면 null */
export async function fetchServerPosts(authorId?: string): Promise<FeedPost[] | null> {
  if (!supabase) return null
  const query = supabase.from('post_feed').select('*').order('created_at', { ascending: false })
  const { data, error } = await (authorId ? query.eq('author_id', authorId) : query.limit(FEED_LIMIT))
  return error || !data ? null : (data as FeedRow[]).map(toPost)
}

/** LIKE 검색의 특수 문자(% _ \)를 글자 그대로 찾게 */
const escapeLike = (text: string) => text.replace(/[\\%_]/g, (c) => `\\${c}`)

/** @닉네임 — 그 사람이 올린 글 전부 (닉네임은 대소문자 무시, 정확히 같은 사람만). 그런 사람이 없으면 빈 목록, 실패하면 null */
export async function fetchPostsByNickname(nickname: string): Promise<FeedPost[] | null> {
  if (!supabase) return null
  // 와일드카드 없는 ILIKE = 대소문자만 무시한 같은 글자 (닉네임은 대소문자 무시로 겹치지 않음 — schema.sql)
  const { data, error } = await supabase
    .from('profiles')
    .select('id')
    .ilike('nickname', escapeLike(nickname))
    .maybeSingle<{ id: string }>()
  if (error) return null
  return data ? fetchServerPosts(data.id) : []
}

/** 그 태그가 달린 글 + 댓글에 #그태그를 쓴 글 (새 글이 앞, 최근 글 목록 밖의 예전 글까지). 실패하면 null */
export async function fetchTaggedPosts(tag: string): Promise<FeedPost[] | null> {
  if (!supabase) return null
  const client = supabase
  const feed = () => client.from('post_feed').select('*').order('created_at', { ascending: false }).limit(FEED_LIMIT)
  // 댓글은 LIKE로 후보를 찾고, #맛집투어 같은 다른 태그는 빼도록 정확히 같은 태그인지 다시 확인
  const { data: found, error } = await client
    .from('comments')
    .select('post_id, text')
    .ilike('text', `%#${escapeLike(tag)}%`)
    .limit(200)
  if (error) return null
  const ids = [...new Set((found ?? []).filter((c) => textTags(c.text).includes(tag)).map((c) => c.post_id as string))]
  const [byTag, byComment] = await Promise.all([
    feed().contains('tags', [tag]),
    ids.length ? feed().in('id', ids) : Promise.resolve({ data: [], error: null }),
  ])
  if (byTag.error || byComment.error) return null
  const rows = new Map([...(byTag.data ?? []), ...(byComment.data ?? [])].map((r) => [r.id as string, r as FeedRow]))
  return [...rows.values()]
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .slice(0, FEED_LIMIT)
    .map(toPost)
}

/** [함께한 여행] — 이 사람이 주인·동행인 여행을 다른 사람이 공개로 올린 글 (017_profile_page.sql). 실패하면 null */
export async function fetchTogetherPosts(personId: string): Promise<FeedPost[] | null> {
  if (!supabase) return null
  const { data: ids, error } = await supabase.rpc('together_post_ids', { person: personId })
  if (error) return null
  if (!ids?.length) return []
  const { data, error: feedError } = await supabase
    .from('post_feed')
    .select('*')
    .in('id', ids as string[])
    .order('created_at', { ascending: false })
  return feedError || !data ? null : (data as FeedRow[]).map(toPost)
}

/** 내가 팔로우하는 사람들이 올린 글 (새 글이 앞). 실패하면 null */
export async function fetchFollowingPosts(me: string): Promise<FeedPost[] | null> {
  if (!supabase) return null
  const ids = await followingIds(me)
  if (!ids) return null
  if (!ids.length) return []
  const { data, error } = await supabase
    .from('post_feed')
    .select('*')
    .in('author_id', ids)
    .order('created_at', { ascending: false })
    .limit(FEED_LIMIT)
  return error || !data ? null : (data as FeedRow[]).map(toPost)
}

/** 글을 올리고 서버가 정한 id·시각을 붙인 글을 돌려줌. 실패하면 null */
export async function insertServerPost(post: Omit<FeedPost, 'id' | 'postedAt'>, userId: string): Promise<FeedPost | null> {
  if (!supabase) return null
  const { data, error } = await supabase
    .from('posts')
    .insert({
      author_id: userId,
      trip_snapshot: post.trip,
      caption: post.caption,
      tags: post.tags,
      photos: post.photos ?? [],
      // 배경을 고르지 않았으면 열을 아예 보내지 않음 (cover 열을 추가하기 전 DB에서도 글쓰기가 되게)
      ...(post.cover ? { cover: post.cover } : {}),
      ...(post.video ? { video: post.video } : {}),
      // 전체 공개면 보내지 않음 (015 SQL을 아직 안 돌린 DB에서도 글쓰기가 되게)
      ...(post.visibility === 'private' ? { visibility: 'private' } : {}),
    })
    .select('id, created_at')
    .single<{ id: string; created_at: string }>()
  return error || !data ? null : { ...post, id: data.id, postedAt: data.created_at }
}

/** 공개 범위 바꾸기 (글쓴이만). 성공하면 true */
export async function setServerPostVisibility(postId: string, visibility: PostVisibility): Promise<boolean> {
  if (!supabase) return false
  const { error } = await supabase.from('posts').update({ visibility }).eq('id', postId)
  return !error
}

export async function deleteServerPost(postId: string): Promise<boolean> {
  if (!supabase) return false
  const { error } = await supabase.from('posts').delete().eq('id', postId)
  return !error
}

/** 예전 저장 형식: 작성자 ID가 author 밖(authorId)에 있었음 */
type StoredPost = FeedPost & { authorId?: string }

export function loadPosts(): FeedPost[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]')
    if (!Array.isArray(parsed)) return []
    return (parsed as StoredPost[]).map(({ authorId, ...post }) =>
      authorId && !post.author.id ? { ...post, author: { ...post.author, id: authorId } } : post,
    )
  } catch {
    return []
  }
}

/** 저장에 성공하면 true */
export function savePosts(posts: FeedPost[]): boolean {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(posts))
    return true
  } catch {
    return false
  }
}

export const MAX_TAGS = 10
export const MAX_TAG_LENGTH = 20

/** "#도쿄 #3박4일, 맛집" → ['도쿄', '3박4일', '맛집'] (한 글에 10개, 한 태그에 20자까지) */
export function parseTags(text: string): string[] {
  const tags = text.split(/[\s,#]+/).map((t) => [...t.trim()].slice(0, MAX_TAG_LENGTH).join(''))
  return [...new Set(tags.filter(Boolean))].slice(0, MAX_TAGS)
}

/** "@닉네임" 검색어 → 닉네임 (띄어쓰기가 있는 닉네임도 그대로). @로 시작하지 않으면 null */
export function parseMention(text: string): string | null {
  const trimmed = text.trim()
  return trimmed.startsWith('@') ? trimmed.slice(1).trim() || null : null
}

/** 글 속 해시태그 (댓글 "여기 #맛집 #야경 좋아요" → ['맛집', '야경']) — 글의 태그 칸과 같은 구분(공백·쉼표·#) */
export function textTags(text: string): string[] {
  return [...text.matchAll(/#([^\s#,]+)/g)].map((m) => m[1])
}

/** 글들에 많이 달린 태그 (많은 순, 같으면 먼저 나온 순) */
export function popularTags(posts: FeedPost[], count = 8): string[] {
  const counts = new Map<string, number>()
  for (const post of posts) for (const tag of post.tags) counts.set(tag, (counts.get(tag) ?? 0) + 1)
  return [...counts].sort((a, b) => b[1] - a[1]).slice(0, count).map(([tag]) => tag)
}
