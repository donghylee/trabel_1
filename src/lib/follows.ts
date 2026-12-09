import { supabase } from '../services/supabase'
import type { DmUser } from '../types'

// 팔로우 (서버가 있을 때만 — supabase/migrations/013_follows.sql)

type ProfileRow = { id: string; nickname: string; icon: string | null }
const toUser = (p: ProfileRow): DmUser => ({ id: p.id, nickname: p.nickname, icon: p.icon ?? '' })

/** LIKE 검색의 특수 문자(% _ \)를 글자 그대로 찾게 */
const escapeLike = (text: string) => text.replace(/[\\%_]/g, (c) => `\\${c}`)

/** 닉네임이 정확히 같은 회원 (대소문자 무시). 없거나 실패하면 null */
export async function findProfile(nickname: string): Promise<DmUser | null> {
  if (!supabase) return null
  const client = supabase
  const find = (columns: string) =>
    client.from('profiles').select(columns).ilike('nickname', escapeLike(nickname.trim())).maybeSingle<ProfileRow & { bio?: string }>()
  const withBio = await find('id, nickname, icon, bio')
  // 소개 글 칸(017_profile_page.sql)을 아직 만들지 않은 DB — 소개 없이
  const { data } = withBio.error ? await find('id, nickname, icon') : withBio
  return data ? { ...toUser(data), bio: data.bio ?? '' } : null
}

export type FollowStats = { followers: number; following: number; followed: boolean }

/** 팔로워·팔로잉 수와 내가(me) 이 사람을 팔로우하는지. 실패하면 null */
export async function followStats(userId: string, me?: string): Promise<FollowStats | null> {
  if (!supabase) return null
  const client = supabase
  const count = () => client.from('follows').select('*', { count: 'exact', head: true })
  const [followers, following, mine] = await Promise.all([
    count().eq('following_id', userId),
    count().eq('follower_id', userId),
    me && me !== userId ? count().eq('follower_id', me).eq('following_id', userId) : Promise.resolve({ count: 0, error: null }),
  ])
  if (followers.error || following.error || mine.error) return null
  return { followers: followers.count ?? 0, following: following.count ?? 0, followed: (mine.count ?? 0) > 0 }
}

/** 팔로우하기(on) / 취소. 성공하면 true */
export async function setFollow(me: string, target: string, on: boolean): Promise<boolean> {
  if (!supabase) return false
  const { error } = on
    ? await supabase.from('follows').upsert({ follower_id: me, following_id: target }, { ignoreDuplicates: true })
    : await supabase.from('follows').delete().eq('follower_id', me).eq('following_id', target)
  return !error
}

/** 이 사람의 팔로워(followers) 또는 이 사람이 팔로우하는 사람(following), 최근 순. 실패하면 null */
export async function listFollows(userId: string, kind: 'followers' | 'following'): Promise<DmUser[] | null> {
  if (!supabase) return null
  const [mine, other] = kind === 'followers' ? ['following_id', 'follower_id'] : ['follower_id', 'following_id']
  const { data, error } = await supabase
    .from('follows')
    .select(`profile:profiles!follows_${other}_fkey(id, nickname, icon)`)
    .eq(mine, userId)
    .order('created_at', { ascending: false })
    .limit(200)
  if (error || !data) return null
  return (data as unknown as { profile: ProfileRow | null }[]).flatMap((r) => (r.profile ? [toUser(r.profile)] : []))
}

/** 내가 팔로우하는 사람들의 id. 실패하면 null */
export async function followingIds(me: string): Promise<string[] | null> {
  if (!supabase) return null
  const { data, error } = await supabase.from('follows').select('following_id').eq('follower_id', me).limit(1000)
  return error || !data ? null : data.map((r) => r.following_id as string)
}
