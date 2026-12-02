import { useEffect, useState } from 'react'
import { t } from '../i18n'
import { supabase } from '../services/supabase'
import { askConfirm } from './confirm'
import type { DmUser } from '../types'

// 신고·차단 (서버가 있을 때만 — supabase/migrations/016_reports_blocks.sql)
// 차단한 사람의 글·댓글은 서버가 걸러 주고, 화면에서는 방금 차단한 사람을 바로 숨기려고 차단 목록을 들고 있다.

export type ReportReason = 'spam' | 'abuse' | 'sexual' | 'privacy' | 'copyright' | 'other'
export const REPORT_REASONS: { id: ReportReason; label: () => string }[] = [
  { id: 'spam', label: () => t('스팸·광고') },
  { id: 'abuse', label: () => t('욕설·혐오·괴롭힘') },
  { id: 'sexual', label: () => t('음란하거나 선정적인 내용') },
  { id: 'privacy', label: () => t('개인정보 노출') },
  { id: 'copyright', label: () => t('저작권 침해') },
  { id: 'other', label: () => t('기타') },
]

/** 신고할 것 — userId는 글쓴이·댓글 쓴 사람·메시지 보낸 사람 (사람 신고면 그 사람) */
export type ReportTarget = { type: 'post' | 'comment' | 'user' | 'message'; id: string; userId: string; label: string }

/** 신고 보내기: 'ok' / 이미 신고함 'dup' / 실패 'fail' */
export async function sendReport(target: ReportTarget, reason: ReportReason, detail: string): Promise<'ok' | 'dup' | 'fail'> {
  if (!supabase) return 'fail'
  const { error } = await supabase.from('reports').insert({
    target_type: target.type,
    target_id: target.id,
    target_user: target.userId,
    reason,
    detail: detail.trim().slice(0, 500),
  })
  // 23505 = 같은 것을 이미 신고함
  return !error ? 'ok' : error.code === '23505' ? 'dup' : 'fail'
}

// ── 신고 창 (ReportHost가 App 맨 아래에서 그림) ──
let showReport: ((target: ReportTarget) => void) | null = null
export function setReportHost(show: ((target: ReportTarget) => void) | null) {
  showReport = show
}
export function askReport(target: ReportTarget) {
  showReport?.(target)
}

// ── 차단 목록: 로그인한 사람마다 한 번 받아 오고, 차단·해제하면 구독한 화면에 바로 알림 ──
let blocked: { userId: string; users: DmUser[] } | null = null
const listeners = new Set<() => void>()
const notify = () => listeners.forEach((fn) => fn())

async function loadBlocked(userId: string) {
  if (!supabase) return
  const { data, error } = await supabase
    .from('blocks')
    .select('profile:profiles!blocks_blocked_id_fkey(id, nickname, icon)')
    .eq('blocker_id', userId)
    .order('created_at', { ascending: false })
  if (error || !data) return
  const users = (data as unknown as { profile: { id: string; nickname: string; icon: string | null } | null }[]).flatMap((r) =>
    r.profile ? [{ id: r.profile.id, nickname: r.profile.nickname, icon: r.profile.icon ?? '' }] : [],
  )
  blocked = { userId, users }
  notify()
}

/** 내가 차단한 사람들 (로그인하지 않았거나 받아 오는 중이면 빈 목록) */
export function useBlocked(userId: string | undefined): DmUser[] {
  const [, rerender] = useState(0)
  useEffect(() => {
    const fn = () => rerender((n) => n + 1)
    listeners.add(fn)
    if (userId && blocked?.userId !== userId) void loadBlocked(userId)
    return () => {
      listeners.delete(fn)
    }
  }, [userId])
  return userId && blocked?.userId === userId ? blocked.users : []
}

/** 묻고 차단. 차단했으면 true */
export async function confirmBlock(me: string, person: DmUser): Promise<boolean> {
  if (!supabase) return false
  const ok = await askConfirm(
    t('{name}님을 차단할까요? 서로 메시지·팔로우·동행 초대를 할 수 없고, 그분의 글과 댓글이 나에게 보이지 않아요.', {
      name: person.nickname,
    }),
    t('차단'),
  )
  if (!ok) return false
  const { error } = await supabase.from('blocks').upsert({ blocker_id: me, blocked_id: person.id }, { ignoreDuplicates: true })
  if (error) return false
  if (blocked?.userId === me && !blocked.users.some((u) => u.id === person.id)) blocked = { userId: me, users: [person, ...blocked.users] }
  notify()
  return true
}

/** 차단 해제. 성공하면 true */
export async function unblock(me: string, personId: string): Promise<boolean> {
  if (!supabase) return false
  const { error } = await supabase.from('blocks').delete().eq('blocker_id', me).eq('blocked_id', personId)
  if (error) return false
  if (blocked?.userId === me) blocked = { userId: me, users: blocked.users.filter((u) => u.id !== personId) }
  notify()
  return true
}
