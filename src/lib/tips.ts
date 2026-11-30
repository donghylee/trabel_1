// 일정 결과의 방문 팁 — 언제 가면 좋은지, 동선에서 먼 곳, 많이 걷는 날, 근처에 함께 갈 곳, 쉬는 날
import { bestTimes, closedDays, type BestTime } from '../data/placeTips'
import type { Adjustment, Currency, MealChoices, MealSlots, Place, Schedule, TripInput } from '../types'
import { isSamePlace } from './place'
import { applyAdjustment, buildSchedule, type RealLegs } from './schedule'
import { toMinutes } from './time'
import { distanceMeters } from './travel'

/** 이 장소 하나 때문에 이만큼(분) 넘게 이동이 늘면 알려 줌 */
const FAR_MINUTES = 40
/** 하루에 이만큼(m) 넘게 걸으면 알려 줌 */
const LONG_WALK_METERS = 8000
/** 고른 장소에서 이 거리 안의 기본 목록 장소를 함께 추천 */
const NEARBY_METERS = 700
const NEARBY_COUNT = 2
const WALK_METERS_PER_MINUTE = 75

export type Tip =
  /** fix가 없으면 이미 맨 앞(뒤)이라 안내만 */
  | { kind: 'time'; place: Place; best: BestTime; fix?: Adjustment }
  | { kind: 'far'; place: Place; minutes: number; fix: Adjustment }
  | { kind: 'walk'; meters: number }
  | { kind: 'nearby'; place: Place; near: Place; walkMinutes: number }

/** 기본 목록의 id — 검색으로 고른 같은 곳(이름·위치가 같음)도 찾음 */
function catalogId(place: Place, catalog: Place[]): string | undefined {
  return catalog.find((c) => isSamePlace(c, place))?.id
}

/**
 * 시간표를 보고 방문 팁을 만든다.
 * catalog는 그 나라의 기본 목록 장소 (팁 데이터와 근처 추천은 기본 목록 기준).
 */
export function scheduleTips(
  input: TripInput,
  places: Place[],
  currency: Currency,
  schedule: Schedule,
  customOrder: string[] | null,
  catalog: Place[],
  mealChoices: MealChoices = {},
  mealSlots: MealSlots = {},
  realLegs?: RealLegs,
): Tip[] {
  const tips: Tip[] = []
  const { order } = schedule
  const visits = schedule.items.flatMap((it) => (it.kind === 'visit' ? [it] : []))

  // 1. 추천 시간대보다 이르거나 늦게 들르는 곳 → 맨 뒤(저녁)·맨 앞(아침)으로 옮기기
  for (const visit of visits) {
    const id = catalogId(visit.place, catalog)
    const best = id ? bestTimes[id] : undefined
    if (!best) continue
    const at = toMinutes(best.time)
    const rest = order.filter((x) => x !== visit.place.id)
    if (best.when === 'evening' && visit.start < at) {
      const last = order[order.length - 1] === visit.place.id
      tips.push({ kind: 'time', place: visit.place, best, fix: last ? undefined : { kind: 'reorder', order: [...rest, visit.place.id] } })
    } else if (best.when === 'morning' && visit.start >= at) {
      const first = order[0] === visit.place.id
      tips.push({ kind: 'time', place: visit.place, best, fix: first ? undefined : { kind: 'reorder', order: [visit.place.id, ...rest] } })
    }
  }

  // 2. 혼자 멀리 떨어진 곳 — 빼 보고 줄어드는 이동시간이 가장 큰 한 곳
  if (order.length >= 3) {
    const buffer = input.moveBufferMinutes ?? 0
    let far: { place: Place; minutes: number } | null = null
    for (const visit of visits) {
      const next = applyAdjustment(input, customOrder, { kind: 'remove', placeId: visit.place.id })
      const trial = buildSchedule(next.input, places, currency, next.order ?? undefined, mealChoices, mealSlots, realLegs)
      // 구간이 하나 줄면서 빠지는 이동 여유는 빼고 셈
      const saved = schedule.totalMoveMinutes - trial.totalMoveMinutes - buffer
      if (saved >= FAR_MINUTES && saved > (far?.minutes ?? 0)) far = { place: visit.place, minutes: saved }
    }
    if (far) tips.push({ kind: 'far', ...far, fix: { kind: 'remove', placeId: far.place.id } })
  }

  // 3. 많이 걷는 날
  if (schedule.totalWalkMeters >= LONG_WALK_METERS) tips.push({ kind: 'walk', meters: schedule.totalWalkMeters })

  // 4. 고른 곳 근처의 기본 목록 장소 (가까운 순)
  const picked = visits.map((v) => v.place)
  const nearby = catalog
    .filter((c) => !picked.some((p) => isSamePlace(p, c)))
    .flatMap((c) => {
      const near = picked
        .map((p) => ({ p, m: distanceMeters(p.location, c.location) }))
        .reduce((a, b) => (b.m < a.m ? b : a), { p: picked[0], m: Infinity })
      return near.m <= NEARBY_METERS ? [{ place: c, near: near.p, m: near.m }] : []
    })
    .sort((a, b) => a.m - b.m)
    .slice(0, NEARBY_COUNT)
  for (const n of nearby) {
    tips.push({ kind: 'nearby', place: n.place, near: n.near, walkMinutes: Math.max(1, Math.round(n.m / WALK_METERS_PER_MINUTE)) })
  }

  return tips
}

/** startDate(YYYY-MM-DD)에서 dayOffset일 뒤가 쉬는 날인 장소 */
export function closedOn(places: Place[], catalog: Place[], startDate: string, dayOffset = 0): Place[] {
  const m = startDate.match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (!m) return []
  const weekday = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3] + dayOffset)).getUTCDay()
  return places.filter((p) => {
    const id = catalogId(p, catalog)
    return !!id && !!closedDays[id]?.includes(weekday)
  })
}
