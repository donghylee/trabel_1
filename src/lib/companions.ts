import { t } from '../i18n'
import { supabase } from '../services/supabase'
import { findProfile } from './follows'
import type { DmUser } from '../types'

// 동행 초대 — 여행을 함께 보고 고치는 사람 (서버가 있을 때만 — supabase/migrations/014_trip_members.sql)

type ProfileRow = { id: string; nickname: string; icon: string | null }
const toUser = (p: ProfileRow): DmUser => ({ id: p.id, nickname: p.nickname, icon: p.icon ?? '' })

export type Companions = { owner: DmUser; members: DmUser[] }

/** 여행 주인과 동행 목록 (초대한 순서). 실패하면 null */
export async function listCompanions(tripId: string): Promise<Companions | null> {
  if (!supabase) return null
  const [trip, members] = await Promise.all([
    supabase.from('trips').select('owner:profiles!trips_owner_id_fkey(id, nickname, icon)').eq('id', tripId).maybeSingle(),
    supabase
      .from('trip_members')
      .select('profile:profiles!trip_members_user_id_fkey(id, nickname, icon)')
      .eq('trip_id', tripId)
      .order('created_at'),
  ])
  const owner = (trip.data as unknown as { owner: ProfileRow | null } | null)?.owner
  if (trip.error || members.error || !owner) return null
  return {
    owner: toUser(owner),
    members: (members.data as unknown as { profile: ProfileRow | null }[]).flatMap((r) => (r.profile ? [toUser(r.profile)] : [])),
  }
}

/** 닉네임으로 동행 초대 (주인만). 초대한 사람을 돌려주고, 안 되면 이유 */
export async function inviteCompanion(tripId: string, nickname: string, me: string): Promise<DmUser | string> {
  if (!supabase) return t('잠시 후 다시 시도해 주세요.')
  const person = await findProfile(nickname)
  if (!person) return t('@{name}은(는) 가입한 회원이 아니에요.', { name: nickname.trim() })
  if (person.id === me) return t('나는 초대할 수 없어요.')
  const { error } = await supabase.from('trip_members').insert({ trip_id: tripId, user_id: person.id, invited_by: me })
  // 23505 = 이미 들어 있음
  if (error?.code === '23505') return t('{name}님은 이미 동행이에요.', { name: person.nickname })
  return error ? t('초대하지 못했습니다. 잠시 후 다시 시도해 주세요.') : person
}

/** 동행 빼기 (주인) — 나가기는 여행 목록에서 지우면 됨 (lib/storage pushServerTrips). 성공하면 true */
export async function removeCompanion(tripId: string, userId: string): Promise<boolean> {
  if (!supabase) return false
  const { error } = await supabase.from('trip_members').delete().eq('trip_id', tripId).eq('user_id', userId)
  return !error
}
