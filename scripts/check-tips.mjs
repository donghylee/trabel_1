// 방문 팁(추천 시간대·먼 곳·근처 장소·쉬는 날)이 맞게 나오는지 확인한다.
import assert from 'node:assert/strict'
import { createServer } from 'vite'

// i18n이 불러올 때 문서 제목·언어를 적으므로 빈 문서를 둠
globalThis.document = { documentElement: {} }

const vite = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' })
try {
  const { buildSchedule, applyAdjustment } = await vite.ssrLoadModule('/src/lib/schedule.ts')
  const { scheduleTips, closedOn } = await vite.ssrLoadModule('/src/lib/tips.ts')
  const { findCountry, placesOf } = await vite.ssrLoadModule('/src/data/catalog.ts')
  const catalog = placesOf(findCountry('KR'))
  const byId = (id) => catalog.find((p) => p.id === id)
  const input = (ids, startTime = '09:00', endTime = '21:00') => ({
    skippedMeals: ['lunch', 'dinner'],
    countryCode: 'KR',
    customPlaces: [],
    lodging: null,
    startFromLodging: false,
    returnToLodging: false,
    startTime,
    endTime,
    selections: ids.map((id) => ({ placeId: id, stayMinutes: 120 })),
  })
  const tipsOf = (inp, order = null) => {
    const schedule = buildSchedule(inp, catalog, 'KRW', order ?? undefined)
    return { schedule, tips: scheduleTips(inp, catalog, 'KRW', schedule, order, catalog) }
  }

  // N서울타워를 낮에 들르면 [저녁으로 옮기기] → 옮기면 맨 뒤
  const seoul = input(['namsan', 'myeongdong', 'museum-korea'])
  const night = tipsOf(seoul, ['namsan', 'myeongdong', 'museum-korea'])
  const namsan = night.tips.find((t) => t.kind === 'time' && t.place.id === 'namsan')
  assert.ok(namsan?.fix, 'N서울타워 저녁 팁이 없음')
  const moved = applyAdjustment(seoul, ['namsan', 'myeongdong', 'museum-korea'], namsan.fix)
  assert.equal(moved.order.at(-1), 'namsan')
  // 이미 맨 뒤면 옮길 버튼 없이 안내만
  const already = tipsOf(seoul, moved.order).tips.find((t) => t.kind === 'time' && t.place.id === 'namsan')
  assert.equal(already?.fix, undefined)
  // 19시 이후에 들르면 팁 없음
  const late = tipsOf(input(['namsan'], '19:00', '22:00')).tips
  assert.equal(late.filter((t) => t.kind === 'time').length, 0)

  // 경복궁을 늦게 들르면 [앞으로 옮기기], 검색으로 고른 같은 곳(id가 달라도)도 찾음
  const searched = { ...byId('gyeongbokgung'), id: 'g-abc' }
  const withSearched = { ...input(['myeongdong', 'g-abc']), customPlaces: [searched] }
  const schedule = buildSchedule(withSearched, [...catalog, searched], 'KRW', ['myeongdong', 'g-abc'])
  const morning = scheduleTips(withSearched, [...catalog, searched], 'KRW', schedule, ['myeongdong', 'g-abc'], catalog)
  const gyeong = morning.find((t) => t.kind === 'time' && t.place.id === 'g-abc')
  assert.deepEqual(gyeong?.fix, { kind: 'reorder', order: ['g-abc', 'myeongdong'] })

  // 서울 일정에 부산 해운대가 끼면 먼 곳으로 알려 줌
  const far = tipsOf(input(['gyeongbokgung', 'insadong', 'myeongdong', 'haeundae']), null).tips.find((t) => t.kind === 'far')
  assert.equal(far?.place.id, 'haeundae')
  assert.ok(far.minutes >= 40)
  // 서울끼리면 먼 곳 없음
  assert.equal(tipsOf(input(['gyeongbokgung', 'insadong', 'myeongdong'])).tips.some((t) => t.kind === 'far'), false)

  // 경복궁 근처 북촌한옥마을 추천 (이미 고른 곳은 빼고)
  const near = tipsOf(input(['gyeongbokgung'])).tips.filter((t) => t.kind === 'nearby')
  assert.ok(near.some((t) => t.place.id === 'bukchon'))
  assert.equal(tipsOf(input(['gyeongbokgung', 'bukchon'])).tips.some((t) => t.kind === 'nearby' && t.place.id === 'bukchon'), false)

  // 2026-11-30은 월요일 → 다음 날(2일차, 화요일)은 경복궁이 쉼
  const gb = [byId('gyeongbokgung'), byId('myeongdong')]
  assert.deepEqual(closedOn(gb, catalog, '2026-11-30', 0), [])
  assert.deepEqual(closedOn(gb, catalog, '2026-11-30', 1).map((p) => p.id), ['gyeongbokgung'])
  assert.deepEqual(closedOn(gb, catalog, ''), [])

  console.log('방문 팁 계산이 맞습니다.')
} finally {
  await vite.close()
}
