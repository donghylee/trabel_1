import { useMemo, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react'
import { useDragReorder } from '../hooks/useDragReorder'
import { useNearby } from '../hooks/useNearby'
import { t } from '../i18n'
import { isIos } from '../hooks/useInstallPrompt'
import {
  googleDirectionsUrl,
  googleMapsUrl,
  isSamePlace,
  naverDirectionsUrl,
  naverWebDirectionsUrl,
  openInNewWindow,
  openNaverDirections,
} from '../lib/place'
import { rankNearby, toPlace } from '../lib/recommend'
import { mealLabels } from '../lib/schedule'
import type { Tip } from '../lib/tips'
import { STAY_OPTIONS, formatDuration, toHHMM, toMinutes } from '../lib/time'
import { TabIcons } from './TabIcons'
import { formatDistance, formatFare, modeLabels, pathStyles, recommendedOption } from '../lib/travel'
import { PaceFields } from './steps/TimeStep'
import type {
  Adjustment,
  Country,
  Leg,
  MealChoices,
  MealKind,
  MealSlots,
  NearbyPlace,
  Place,
  Recommendation,
  Schedule,
  TravelMode,
  TravelOption,
} from '../types'
import AddToPlanDialog from './AddToPlanDialog'
import MapView, { type MapMarker, type MapPath } from './MapView'
import NearbyPanel, { Stars, type KindFilter, type ScopeFilter } from './NearbyPanel'
import PlaceThumb from './PlaceThumb'

type Props = {
  country: Country
  /** 선택한 장소 id를 이름으로 바꿀 때 쓰는 장소 목록 */
  places: Place[]
  schedule: Schedule
  adjustments: Adjustment[]
  /** 방문 팁 (추천 시간대·먼 곳·많이 걷는 날·근처 장소) — 편집할 때만 보여 줌 */
  tips?: Tip[]
  isCustomOrder: boolean
  mealChoices: MealChoices
  title: string
  /** 제목 오른쪽 버튼들 */
  actions?: ReactNode
  /** 제목 아래 알림 (저장 완료 등) */
  banner?: ReactNode
  /** 오른쪽 정보창 맨 위에 둘 내용 (마이페이지: 목록·일차 탭·공유) */
  panelTop?: ReactNode
  /** 없으면 읽기 전용 (마이페이지에서 저장한 일정 볼 때) */
  editor?: ScheduleEditor
  routeStatus?: RouteStatus
  /** 일차 색 (지도 번호 마커·시간표 번호). 없으면 시그니처 주황 */
  dayColor?: string
}

export type ScheduleEditor = {
  onMove: (placeId: string, direction: -1 | 1) => void
  /** 끌어서 놓았을 때 새 방문 순서와 음식점(빨간 원) 자리 */
  onReorder: (order: string[], mealSlots: MealSlots) => void
  onChangeStay: (placeId: string, minutes: number) => void
  onRemovePlace: (placeId: string) => void
  onChangeTimes: (startTime: string, endTime: string) => void
  /** 식사 시간(한 끼)·이동 시간(구간마다) — 지금 값과 바꾸기 */
  pace: { mealMinutes?: number; moveBufferMinutes?: number }
  onChangePace: (patch: { mealMinutes?: number; moveBufferMinutes?: number }) => void
  onResetOrder: () => void
  onApply: (adjustment: Adjustment) => void
  onAddPlace: (place: Place) => void
  onChooseMeal: (meal: MealKind, poi: NearbyPlace) => void
  onRemoveMeal: (meal: MealKind, slot: number) => void
  onSkipMeal: (meal: MealKind) => void
}

const RECOMMENDATION_COUNT = 6
const MEAL_OPTION_COUNT = 3

/** 휴대폰 하단 시트 높이 (결과 화면 높이에 대한 비율) — 지도 조금 / 반 / 거의 전체 */
type SheetSize = 'peek' | 'half' | 'full'
const SHEET_RATIO: Record<SheetSize, number> = { peek: 0.24, half: 0.52, full: 0.94 }
const SHEET_MIN_RATIO = 0.12
const nextSheet: Record<SheetSize, SheetSize> = { peek: 'half', half: 'full', full: 'peek' }
/** 지도 위에 시트가 겹쳐 뜨는 화면 폭 (index.css의 900px과 같게) */
const isSheetLayout = () => window.matchMedia('(max-width: 900px)').matches

/** 이동 구간 길찾기 상태 — 실제 경로 API를 쓰는지, 불러오는 중인지 */
export type RouteStatus = { enabled: boolean; loading: boolean; note: string }

function optionText(option: TravelOption, country: Country, showSource: boolean): string {
  const parts = [`${t(modeLabels[option.mode])} ${formatDuration(option.minutes)}`]
  if (option.fare) parts.push(formatFare(option.fare, country.currency) + (option.fareEstimated ? t('(추정)') : ''))
  if (option.transfers) parts.push(t('환승 {n}회', { n: option.transfers }))
  // 실제 길찾기를 쓰는 중이면 거리로 계산한 값에만 "추정"을 붙여 구분
  if (showSource && option.estimated) parts.push(t('추정'))
  return parts.join(' · ')
}

/** 이동 구간 — 평소엔 "대중교통 15분 · 1.2km" 한 줄, 누르면 요금·추천·다른 수단까지 */
/** buffer: 시간 단계에서 정한 이동 여유 (시간표에는 이동 시간에 더해져 있음) */
function MoveRow({ leg, country, showSource, buffer }: { leg: Leg; country: Country; showSource: boolean; buffer: number }) {
  const [open, setOpen] = useState(false)
  const best = leg.options.find((o) => o.mode === leg.recommended)!
  const others = leg.options.filter((o) => o.mode !== leg.recommended)
  // 한국은 Google 지도로 도보 길찾기가 안 돼서 네이버 지도로 — 휴대폰은 앱 먼저, PC는 웹
  const naver = country.code === 'KR'
  const phone = isIos() || /Android/.test(navigator.userAgent)
  return (
    <div className="move-row">
      <div className="move-line">
        <button type="button" className="move-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
          <span className="move-icon">{t(modeLabels[best.mode])}</span>
          <span>
            {formatDuration(best.minutes)} · {formatDistance(best.meters)}
            {buffer > 0 && <span className="move-buffer"> · {t('여유 +{d}', { d: formatDuration(buffer) })}</span>}
          </span>
          <span className="move-caret" aria-hidden="true">
            {open ? '▴' : '▾'}
          </span>
        </button>
        <a
          className="move-nav"
          href={naver ? naverWebDirectionsUrl(leg, best.mode) : googleDirectionsUrl(leg, best.mode)}
          data-app={naver && phone ? naverDirectionsUrl(leg, best.mode) : undefined}
          target="_blank"
          rel="noopener noreferrer"
          onClick={naver && phone ? openNaverDirections : openInNewWindow}
        >
          {naver ? t('네이버 지도 길찾기') : t('Google 지도 길찾기')}
          {TabIcons.external}
        </a>
      </div>
      {open && (
        <div className="move-detail">
          <div className="move-main">
            <span>{optionText(best, country, showSource)}</span>
            <span className="badge">{t('추천')}</span>
            {showSource && best.source && <span className="source-tag">{best.source}</span>}
          </div>
          {others.length > 0 && (
            <div className="move-alt">{others.map((o) => optionText(o, country, showSource)).join('  /  ')}</div>
          )}
        </div>
      )}
    </div>
  )
}

/** 결과 화면에서 바로 바꾸는 활동 시간 — 종료가 출발보다 늦을 때만 반영 */
function TimeRangeEditor({
  startTime,
  endTime,
  onChange,
}: {
  startTime: string
  endTime: string
  onChange: (startTime: string, endTime: string) => void
}) {
  const [start, setStart] = useState(startTime)
  const [end, setEnd] = useState(endTime)
  // 조정안 버튼 등 다른 곳에서 시간이 바뀌면 입력칸도 맞춤 (입력 중인 칸은 다시 만들지 않아 포커스 유지)
  const [synced, setSynced] = useState({ startTime, endTime })
  if (synced.startTime !== startTime || synced.endTime !== endTime) {
    setSynced({ startTime, endTime })
    setStart(startTime)
    setEnd(endTime)
  }
  const valid = !!start && !!end && toMinutes(end) > toMinutes(start)

  function update(nextStart: string, nextEnd: string) {
    setStart(nextStart)
    setEnd(nextEnd)
    if (nextStart && nextEnd && toMinutes(nextEnd) > toMinutes(nextStart)) onChange(nextStart, nextEnd)
  }

  return (
    <div className="time-edit">
      <span className="time-edit-label">{t('활동 시간')}</span>
      <input type="time" aria-label={t('출발 시각')} value={start} onChange={(e) => update(e.target.value, end)} />
      <span className="muted">~</span>
      <input type="time" aria-label={t('종료 시각')} value={end} onChange={(e) => update(start, e.target.value)} />
      {!valid && <span className="hint error">{t('종료 시각은 출발 시각보다 늦어야 합니다.')}</span>}
    </div>
  )
}

export default function ScheduleView({
  country,
  places,
  schedule,
  adjustments,
  tips = [],
  isCustomOrder,
  mealChoices,
  title,
  actions,
  banner,
  panelTop,
  editor,
  routeStatus,
  dayColor,
}: Props) {
  const [focus, setFocus] = useState<{ id: string; seq: number } | null>(null)
  const [highlightedId, setHighlightedId] = useState<string | null>(null)
  // 목록에서 마우스를 올린 장소 — 지도 마커를 잠깐 크게
  const [hoverId, setHoverId] = useState<string | null>(null)
  const hoverProps = (id: string) => ({
    onMouseEnter: () => setHoverId(id),
    onMouseLeave: () => setHoverId((prev) => (prev === id ? null : prev)),
  })

  // 휴대폰: 지도 위 하단 시트 — 손잡이를 끌거나 눌러서 크기 바꾸기
  const layoutRef = useRef<HTMLDivElement>(null)
  const [sheet, setSheet] = useState<SheetSize>('half')
  const [sheetDragPx, setSheetDragPx] = useState<number | null>(null)
  const sheetDrag = useRef<{ startY: number; startPx: number; moved: boolean } | null>(null)
  const sheetHandleProps = {
    onPointerDown: (e: PointerEvent<HTMLButtonElement>) => {
      const height = layoutRef.current?.clientHeight ?? 0
      sheetDrag.current = { startY: e.clientY, startPx: SHEET_RATIO[sheet] * height, moved: false }
      e.currentTarget.setPointerCapture(e.pointerId)
    },
    onPointerMove: (e: PointerEvent<HTMLButtonElement>) => {
      const d = sheetDrag.current
      const height = layoutRef.current?.clientHeight ?? 0
      if (!d || !height) return
      const dy = d.startY - e.clientY
      if (Math.abs(dy) > 4) d.moved = true
      if (d.moved) {
        setSheetDragPx(Math.min(height * SHEET_RATIO.full, Math.max(height * SHEET_MIN_RATIO, d.startPx + dy)))
      }
    },
    onPointerUp: () => {
      const d = sheetDrag.current
      sheetDrag.current = null
      if (!d) return
      const height = layoutRef.current?.clientHeight ?? 0
      if (!d.moved || sheetDragPx === null || !height) {
        // 그냥 눌렀으면 다음 크기로
        setSheet(nextSheet[sheet])
      } else {
        // 놓은 높이에서 가장 가까운 크기로 붙임
        const ratio = sheetDragPx / height
        const sizes = Object.keys(SHEET_RATIO) as SheetSize[]
        setSheet(sizes.reduce((a, b) => (Math.abs(SHEET_RATIO[b] - ratio) < Math.abs(SHEET_RATIO[a] - ratio) ? b : a)))
      }
      setSheetDragPx(null)
    },
    onPointerCancel: () => {
      sheetDrag.current = null
      setSheetDragPx(null)
    },
  }
  // 끌어서 옮길 수 있는 줄: 방문 장소(id)와 경로에 넣은 음식점("meal:lunch")
  const dragIds = schedule.items.flatMap((it) =>
    it.kind === 'visit' ? [it.place.id] : it.kind === 'meal' && it.restaurant ? [`meal:${it.meal}`] : [],
  )
  const { drag, rowProps } = useDragReorder(dragIds, (sequence) => {
    // 새 줄 순서 → 방문 순서 + 음식점이 몇 번 장소 다음인지
    const order = sequence.filter((id) => !id.startsWith('meal:'))
    const slots: MealSlots = {}
    sequence.forEach((id, index) => {
      if (id.startsWith('meal:')) {
        slots[id.slice(5) as MealKind] = sequence.slice(0, index).filter((x) => !x.startsWith('meal:')).length
      }
    })
    editor?.onReorder(order, slots)
  })
  // 끄는 중: 끄는 줄을 뺀 목록에서 몇 번째 자리에 놓일지 → 그 자리에 파란 선
  const dragOthers = drag ? dragIds.filter((id) => id !== drag.id) : []
  const dropChanges = drag ? dragIds.indexOf(drag.id) !== drag.overIndex : false
  const dropBeforeId = drag && dropChanges ? dragOthers[drag.overIndex] : undefined
  const dropAfterId =
    drag && dropChanges && drag.overIndex === dragOthers.length ? dragOthers[dragOthers.length - 1] : undefined
  const dragClasses = (id: string) =>
    [
      editor && 'draggable',
      drag?.id === id && 'dragging',
      dropBeforeId === id && 'drop-before',
      dropAfterId === id && 'drop-after',
    ]
      .filter(Boolean)
      .join(' ')
  const dragGhostName = drag
    ? drag.id.startsWith('meal:')
      ? mealChoices[drag.id.slice(5) as MealKind]?.name
      : places.find((p) => p.id === drag.id)?.name
    : undefined
  const [kind, setKind] = useState<KindFilter>('all')
  const [scope, setScope] = useState<ScopeFilter>('all')
  // [+ 일정에 추가]를 누른 곳 — 점심·저녁·일정 중 고르는 중
  const [adding, setAdding] = useState<{ place: Place; poi: NearbyPlace } | null>(null)

  const placeName = (id: string) => places.find((p) => p.id === id)?.name ?? id
  const spare = schedule.limitAt - schedule.endAt

  const stops = useMemo(
    () => schedule.items.flatMap((it) => (it.kind === 'visit' ? [{ place: it.place, order: it.order }] : [])),
    [schedule],
  )
  const stopPlaces = useMemo(() => stops.map((s) => s.place), [stops])
  const { results: nearby, loading } = useNearby(stopPlaces, country.currency)

  // 선택한 방문지가 일정에서 빠지면 '동선 전체'로
  const activeScope = scope === 'all' || stops.some((s) => s.place.id === scope) ? scope : 'all'

  // 이미 일정에 있거나 식사 장소로 고른 곳은 추천에서 제외
  const excludeIds = useMemo(
    () =>
      new Set([
        ...stops.map((s) => s.place.id),
        ...Object.values(mealChoices).flatMap((poi) => (poi ? [poi.id] : [])),
      ]),
    [stops, mealChoices],
  )

  const isPicked = (place: Place) =>
    [...stopPlaces, ...Object.values(mealChoices).flatMap((poi) => (poi ? [toPlace(poi)] : []))].some((p) =>
      isSamePlace(p, place),
    )

  const recommendations = useMemo(() => {
    const candidates = (activeScope === 'all' ? Object.values(nearby).flat() : nearby[activeScope] ?? []).filter(
      (p) => kind === 'all' || p.kind === kind,
    )
    const anchors = activeScope === 'all' ? stopPlaces : stopPlaces.filter((p) => p.id === activeScope)
    return rankNearby(candidates, anchors, excludeIds, RECOMMENDATION_COUNT)
  }, [nearby, stopPlaces, kind, activeScope, excludeIds])

  function mealOptions(near: Place): Recommendation[] {
    const restaurants = (nearby[near.id] ?? []).filter((p) => p.kind === 'restaurant')
    return rankNearby(restaurants, [near], excludeIds, MEAL_OPTION_COUNT)
  }

  const { markers, paths } = useMemo(() => {
    const markers: MapMarker[] = []
    const paths: MapPath[] = []
    for (const item of schedule.items) {
      if (item.kind === 'visit') {
        markers.push({
          id: item.place.id,
          label: String(item.order),
          title: item.place.name,
          subtitle: `${toHHMM(item.start)} ~ ${toHHMM(item.end)}`,
          position: item.place.location,
        })
      } else if (item.kind === 'move') {
        // 실제 경로 API를 붙이기 전까지는 두 장소를 직선으로 연결
        paths.push({
          id: `${item.leg.from.id}>${item.leg.to.id}`,
          // 실제 길찾기 경로 모양이 있으면 그대로, 없으면 두 지점을 직선으로
          points: recommendedOption(item.leg).path ?? [item.leg.from.location, item.leg.to.location],
          mode: item.leg.recommended,
        })
      } else if (item.kind === 'lodging') {
        const existing = markers.find((m) => m.id === item.place.id)
        const time = t(item.role === 'depart' ? '출발 {time}' : '도착 {time}', { time: toHHMM(item.start) })
        if (existing) {
          existing.subtitle += ` · ${time}`
        } else {
          markers.push({
            id: item.place.id,
            label: '',
            title: `${t('숙소')} · ${item.place.name}`,
            subtitle: time,
            position: item.place.location,
            variant: 'lodging',
          })
        }
      } else {
        const chosen = mealChoices[item.meal]
        if (chosen && item.restaurant) {
          // 고른 음식점은 경로 지점 — 번호 없이 빨간 원으로 표시
          markers.push({
            id: chosen.id,
            label: '',
            title: `${t(mealLabels[item.meal])} · ${chosen.name}`,
            subtitle: `${chosen.reviewCount > 0 ? `★ ${chosen.rating.toFixed(1)} (${chosen.reviewCount.toLocaleString()}) · ` : ''}${toHHMM(item.start)} ~ ${toHHMM(item.end)}`,
            position: item.restaurant.location,
            variant: 'meal',
          })
        }
      }
    }
    for (const rec of recommendations) {
      if (markers.some((m) => m.id === rec.poi.id)) continue
      markers.push({
        id: rec.poi.id,
        label: '',
        title: rec.poi.name,
        subtitle: `★ ${rec.poi.rating.toFixed(1)} (${rec.poi.reviewCount.toLocaleString()}) · ${t('도보 {n}분', { n: rec.walkMinutes })}`,
        position: rec.poi.location,
        variant: 'poi',
      })
    }
    return { markers, paths }
  }, [schedule, recommendations, mealChoices])

  const usedModes = [...new Set(paths.map((p) => p.mode))]

  function focusOnMap(id: string) {
    setHighlightedId(id)
    setFocus((prev) => ({ id, seq: (prev?.seq ?? 0) + 1 }))
    // 휴대폰: 시트를 내려서 지도가 보이게
    if (isSheetLayout()) setSheet('peek')
  }

  function onMarkerClick(id: string) {
    setHighlightedId(id)
    // 휴대폰: 시트가 내려가 있으면 올려서 그 장소 줄이 보이게
    if (isSheetLayout() && sheet === 'peek') setSheet('half')
    document.getElementById(`stop-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }

  function adjustmentText(a: Adjustment): string {
    switch (a.kind) {
      case 'reduceStay':
        return t('{name} 머무는 시간을 {d}으로 줄이기', { name: placeName(a.placeId), d: formatDuration(a.stayMinutes) })
      case 'remove':
        return t('{name} 일정에서 빼기', { name: placeName(a.placeId) })
      case 'extendEnd':
        return t('종료 시각을 {time}까지 늦추기', { time: a.endTime })
      case 'reorder':
        return t('순서 바꾸기')
    }
  }

  /** 팁 한 줄의 문장과 버튼 (버튼이 없으면 안내만) */
  function tipLine(tip: Tip): { text: string; button?: { label: string; onClick: () => void } } {
    switch (tip.kind) {
      case 'time': {
        const evening = tip.best.when === 'evening'
        const text = t(evening ? '{name}: {time} 이후에 가면 좋아요 ({reason})' : '{name}: {time} 전에 가면 좋아요 ({reason})', {
          name: tip.place.name,
          time: tip.best.time,
          reason: t(tip.best.reason),
        })
        const fix = tip.fix
        return {
          text,
          button: fix && editor && { label: evening ? t('저녁으로 옮기기') : t('앞으로 옮기기'), onClick: () => editor.onApply(fix) },
        }
      }
      case 'far':
        return {
          text: t('{name}: 이 장소 때문에 이동이 {d} 늘어요.', { name: tip.place.name, d: formatDuration(tip.minutes) }),
          button: editor && { label: t('일정에서 빼기'), onClick: () => editor.onApply(tip.fix) },
        }
      case 'walk':
        return { text: t('오늘 걷는 거리가 {d}예요. 일부 구간은 대중교통이나 택시를 타 보세요.', { d: formatDistance(tip.meters) }) }
      case 'nearby':
        return {
          text: t('{near} 근처에 {name}도 있어요 (도보 {n}분).', { near: tip.near.name, name: tip.place.name, n: tip.walkMinutes }),
          button: editor && { label: t('+ 일정에 추가'), onClick: () => editor.onAddPlace(tip.place) },
        }
    }
  }

  return (
    <div
      ref={layoutRef}
      className="result-layout"
      style={dayColor ? ({ '--day-color': dayColor } as CSSProperties) : undefined}
    >
      <section className="result-map">
        <MapView
          center={country.center}
          markers={markers}
          paths={paths}
          focus={focus}
          activeId={hoverId ?? highlightedId}
          onMarkerClick={onMarkerClick}
        />
        {usedModes.length > 0 && (
          <div className="map-legend">
            {usedModes.map((mode: TravelMode) => (
              <span key={mode}>
                <i
                  className="legend-line"
                  style={{
                    borderTopColor: pathStyles[mode].color,
                    borderTopStyle: pathStyles[mode].dashArray ? 'dashed' : 'solid',
                  }}
                />
                {t(modeLabels[mode])}
              </span>
            ))}
          </div>
        )}
      </section>

      <div
        className={`result-sheet ${sheetDragPx !== null ? 'dragging' : ''}`}
        style={{ '--sheet-h': sheetDragPx !== null ? `${sheetDragPx}px` : `${SHEET_RATIO[sheet] * 100}%` } as CSSProperties}
      >
        <button type="button" className="sheet-handle" aria-label={t('정보창 크기 바꾸기')} {...sheetHandleProps} />
        <div className="wizard schedule">
          {panelTop}
          <div className="schedule-head">
            <h2 className="wizard-title">
              {country.flag} {title}
            </h2>
            {actions && <div className="schedule-actions">{actions}</div>}
          </div>
          {banner}

          <dl className="stats">
            <div>
              <dt>{t('일정')}</dt>
              <dd>
                {toHHMM(schedule.startAt)} ~ {toHHMM(schedule.endAt)}
              </dd>
            </div>
            <div>
              <dt>{t('총 이동')}</dt>
              <dd>{formatDuration(schedule.totalMoveMinutes)}</dd>
            </div>
            <div>
              <dt>{t('걷는 거리')}</dt>
              <dd>{formatDistance(schedule.totalWalkMeters)}</dd>
            </div>
            <div>
              <dt>{spare >= 0 ? t('남는 시간') : t('초과')}</dt>
              <dd className={spare < 0 ? 'error' : ''}>{formatDuration(Math.abs(spare))}</dd>
            </div>
          </dl>

          {editor && (
            <div className="time-box">
              <TimeRangeEditor
                startTime={toHHMM(schedule.startAt)}
                endTime={toHHMM(schedule.limitAt)}
                onChange={editor.onChangeTimes}
              />
              <PaceFields
                className="pace-edit"
                mealMinutes={editor.pace.mealMinutes}
                moveBufferMinutes={editor.pace.moveBufferMinutes}
                onChange={editor.onChangePace}
              />
            </div>
          )}

          {schedule.overMinutes > 0 && (
            <div className="warning">
              <p>
                {t('종료 시각({time})보다', { time: toHHMM(schedule.limitAt) })}{' '}
                <strong>{formatDuration(schedule.overMinutes)}</strong> {t('늦게 끝납니다.')}
                {editor && ` ${t('아래 중 하나를 고르면 바로 다시 계산합니다.')}`}
              </p>
              {editor && (
                <div className="adjustments">
                  {adjustments.map((a) => (
                    <button key={JSON.stringify(a)} type="button" className="btn small" onClick={() => editor.onApply(a)}>
                      {adjustmentText(a)}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {editor && tips.length > 0 && (
            <ul className="tips" aria-label={t('방문 팁')}>
              {tips.map((tip) => {
                const { text, button } = tipLine(tip)
                return (
                  <li key={text}>
                    <span>{text}</span>
                    {button && (
                      <button type="button" className="btn small" onClick={button.onClick}>
                        {button.label}
                      </button>
                    )}
                  </li>
                )
              })}
            </ul>
          )}

          {editor && (
            <div className="order-bar">
              <span className="hint">
                {isCustomOrder ? t('직접 바꾼 순서입니다.') : t('이동시간이 가장 짧은 순서로 정했습니다.')}{' '}
                {t('장소나 빨간 원을 꾹 눌러 끌면 순서를 바꿀 수 있어요.')}
              </span>
              {/* 순서를 바꾸거나 장소를 더한 뒤에도 언제든 다시 최적화 */}
              <button
                type="button"
                className="btn small ghost"
                disabled={!isCustomOrder}
                title={isCustomOrder ? undefined : t('이미 최적 순서입니다')}
                onClick={editor.onResetOrder}
              >
                {t('경로 최적화')}
              </button>
            </div>
          )}

          <ol className="timeline">
            {schedule.items.map((item, i) => {
              if (item.kind === 'move') {
                return (
                  <li
                    key={i}
                    className="timeline-move"
                    style={{ borderLeftColor: pathStyles[item.leg.recommended].color }}
                  >
                    <MoveRow
                      leg={item.leg}
                      country={country}
                      showSource={!!routeStatus?.enabled}
                      buffer={item.end - item.start - recommendedOption(item.leg).minutes}
                    />
                  </li>
                )
              }
              if (item.kind === 'meal') {
                const chosen = mealChoices[item.meal]
                const options = chosen ? [] : mealOptions(item.near)
                const dragId = `meal:${item.meal}`
                const movable = !!item.restaurant
                return (
                  <li
                    key={i}
                    id={chosen ? `stop-${chosen.id}` : undefined}
                    className={[
                      'timeline-stop meal',
                      chosen && highlightedId === chosen.id && 'highlighted',
                      movable && dragClasses(dragId),
                    ]
                      .filter(Boolean)
                      .join(' ')}
                    {...(chosen ? hoverProps(chosen.id) : {})}
                    {...(editor && movable ? rowProps(dragId) : {})}
                  >
                    {editor && movable && (
                      <span className="drag-grip" aria-hidden="true">
                        ⠿
                      </span>
                    )}
                    <span className="stop-time">{toHHMM(item.start)}</span>
                    {item.restaurant ? (
                      <span className="stop-marker meal-stop" aria-label={t('식사 장소')} />
                    ) : (
                      <span className="stop-marker meal-empty" aria-hidden="true" />
                    )}
                    <div className="stop-body">
                      {chosen ? (
                        <>
                          <button type="button" className="as-link" onClick={() => focusOnMap(chosen.id)}>
                            <div className="stop-name">
                              {t(mealLabels[item.meal])} · {chosen.name}
                            </div>
                          </button>
                          <div className="hint">
                            {chosen.reviewCount > 0 && (
                              <>
                                <Stars rating={chosen.rating} reviewCount={chosen.reviewCount} /> ·{' '}
                              </>
                            )}
                            {formatDuration(item.end - item.start)}
                          </div>
                        </>
                      ) : (
                        <>
                          <div className="stop-name">{t('{meal} 식사', { meal: t(mealLabels[item.meal]) })}</div>
                          <div className="hint">
                            {t('{name} 근처', { name: item.near.name })} · {formatDuration(item.end - item.start)}
                            {' · '}
                            {editor ? t('아래에서 음식점을 골라 주세요') : t('음식점 미정')}
                          </div>
                          {!editor ? null : loading ? (
                            <p className="hint">{t('음식점을 찾는 중…')}</p>
                          ) : (
                            <ul className="meal-options">
                              {options.map((rec) => (
                                <li key={rec.poi.id}>
                                  <a
                                    className="meal-option-name gmaps-name"
                                    href={googleMapsUrl(rec.poi)}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    onClick={openInNewWindow}
                                    title={t('Google 지도에서 열기')}
                                  >
                                    {rec.poi.name} ↗
                                  </a>
                                  <Stars rating={rec.poi.rating} reviewCount={rec.poi.reviewCount} />
                                  <span className="muted">{t('도보 {n}분', { n: rec.walkMinutes })}</span>
                                  <button
                                    type="button"
                                    className="btn small"
                                    onClick={() => editor.onChooseMeal(item.meal, rec.poi)}
                                  >
                                    {t('선택')}
                                  </button>
                                </li>
                              ))}
                            </ul>
                          )}
                        </>
                      )}
                    </div>
                    {editor && (
                      <button
                        type="button"
                        className="remove-btn stop-remove"
                        aria-label={t('{name} 빼기', { name: chosen?.name ?? t('{meal} 식사', { meal: t(mealLabels[item.meal]) }) })}
                        title={t('일정에서 빼기')}
                        onClick={() => (chosen ? editor.onRemoveMeal(item.meal, item.slot) : editor.onSkipMeal(item.meal))}
                      >
                        {TabIcons.close}
                      </button>
                    )}
                  </li>
                )
              }
              if (item.kind === 'lodging') {
                // 출발·도착 두 줄 중 첫 줄에만 id를 붙여 지도 마커 클릭 시 스크롤 대상이 되게 함
                const isFirst = schedule.items.findIndex((it) => it.kind === 'lodging') === i
                return (
                  <li
                    key={i}
                    id={isFirst ? `stop-${item.place.id}` : undefined}
                    className={`timeline-stop lodging ${highlightedId === item.place.id ? 'highlighted' : ''}`}
                    {...hoverProps(item.place.id)}
                  >
                    <span className="stop-time">{toHHMM(item.start)}</span>
                    <span className="stop-marker lodging-mark" aria-hidden="true" />
                    <button type="button" className="stop-body as-link" onClick={() => focusOnMap(item.place.id)}>
                      <div className="stop-name">{item.role === 'depart' ? t('숙소에서 출발') : t('숙소 도착')}</div>
                      <div className="hint">{item.place.name}</div>
                    </button>
                  </li>
                )
              }
              const last = schedule.order.length
              const id = item.place.id
              const rowClass = ['timeline-stop', highlightedId === id && 'highlighted', dragClasses(id)]
                .filter(Boolean)
                .join(' ')
              const stayMinutes = item.end - item.start
              // 목록에 없는 값(예: 45분)도 고를 수 있게 끼워 넣음
              const stayChoices = STAY_OPTIONS.includes(stayMinutes)
                ? STAY_OPTIONS
                : [...STAY_OPTIONS, stayMinutes].sort((a, b) => a - b)
              return (
                <li key={i} id={`stop-${id}`} className={rowClass} {...hoverProps(id)} {...(editor ? rowProps(id) : {})}>
                  {editor && (
                    <span className="drag-grip" aria-hidden="true">
                      ⠿
                    </span>
                  )}
                  <span className="stop-time">{toHHMM(item.start)}</span>
                  <span className="stop-marker number">{item.order}</span>
                  <PlaceThumb place={item.place} />
                  {/* 머무를 시간은 이름 아래 줄에 — 사진이 들어가도 이름이 꺾이지 않게 */}
                  <div className="stop-body">
                    <button type="button" className="as-link" onClick={() => focusOnMap(item.place.id)}>
                      <div className="stop-name">{item.place.name}</div>
                      <div className="hint">
                        {toHHMM(item.start)} ~ {toHHMM(item.end)}
                        {!editor && ` · ${formatDuration(stayMinutes)}`}
                        <span className="map-hint"> · {t('지도에서 보기')}</span>
                      </div>
                    </button>
                    {editor && (
                      <select
                        className="stay-inline"
                        aria-label={t('{name} 보낼 시간', { name: item.place.name })}
                        value={stayMinutes}
                        onChange={(e) => editor.onChangeStay(id, Number(e.target.value))}
                      >
                        {stayChoices.map((m) => (
                          <option key={m} value={m}>
                            {formatDuration(m)}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                  {editor && (
                  <div className="reorder">
                    <button
                      type="button"
                      aria-label={t('앞으로')}
                      disabled={item.order === 1}
                      onClick={() => editor.onMove(item.place.id, -1)}
                    >
                      {TabIcons.up}
                    </button>
                    <button
                      type="button"
                      aria-label={t('뒤로')}
                      disabled={item.order === last}
                      onClick={() => editor.onMove(item.place.id, 1)}
                    >
                      {TabIcons.down}
                    </button>
                  </div>
                  )}
                  {editor && (
                    <button
                      type="button"
                      className="remove-btn stop-remove"
                      aria-label={t('{name} 빼기', { name: item.place.name })}
                      title={last > 1 ? t('일정에서 빼기') : t('장소가 하나뿐이라 뺄 수 없습니다')}
                      disabled={last <= 1}
                      onClick={() => editor.onRemovePlace(item.place.id)}
                    >
                      {TabIcons.close}
                    </button>
                  )}
                </li>
              )
            })}
          </ol>
          {drag && (
            <div className="drag-ghost" style={{ left: drag.x + 14, top: drag.y - 22 }} aria-hidden="true">
              ⠿ {dragGhostName ?? ''}
            </div>
          )}
          <p className="hint">
            {routeStatus?.loading ? `${t('실제 경로를 불러오는 중…')} ` : ''}
            {routeStatus?.note ?? t('이동시간은 거리로 계산한 추정치이고, 지도 경로선은 직선입니다.')}
          </p>

          <NearbyPanel
            country={country}
            stops={stops}
            kind={kind}
            scope={activeScope}
            onKindChange={setKind}
            onScopeChange={setScope}
            recommendations={recommendations}
            loading={loading}
            highlightedId={highlightedId}
            onFocus={focusOnMap}
            isPicked={isPicked}
            onAdd={editor && ((place, poi) => setAdding({ place, poi }))}
          />
        </div>
      </div>
      {editor && adding && (
        <AddToPlanDialog
          name={adding.place.name}
          mealChoices={mealChoices}
          onMeal={(meal) => {
            editor.onChooseMeal(meal, adding.poi)
            setAdding(null)
          }}
          onPlace={() => {
            editor.onAddPlace(adding.place)
            setAdding(null)
          }}
          onCancel={() => setAdding(null)}
        />
      )}
    </div>
  )
}
