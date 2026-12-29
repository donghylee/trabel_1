import { useEffect, useMemo, useRef, useState } from 'react'
import logo from './assets/logo.png'
import logoDark from './assets/logo-dark.png'
import AuthPage, { SocialSignup } from './pages/AuthPage'
import { UserIcon } from './components/UserIcon'
import CommunityPage from './pages/CommunityPage'
import ConfirmHost from './components/ConfirmDialog'
import ReportHost from './components/ReportDialog'
import InstallButton from './components/InstallButton'
import MessagesPage from './pages/MessagesPage'
import ProfilePage from './pages/ProfilePage'
import MyPage, { SharedTripDetail, type MyPageSelection } from './pages/MyPage'
import SaveDialog from './components/SaveDialog'
import ScheduleView from './components/ScheduleView'
import { TabIcons } from './components/TabIcons'
import WelcomeNotice from './components/WelcomeNotice'
import Wizard from './pages/Wizard'
import { findCountry, placesOf, tripTitle } from './data/catalog'
import { useFetchRealLegs, useRealLegStore } from './hooks/useRealLegs'
import { useBookmarks } from './hooks/useBookmarks'
import { useInbox } from './hooks/useInbox'
import { useTrips } from './hooks/useTrips'
import { askConfirm } from './lib/confirm'
import { dayColor } from './lib/dayColors'
import { t, useI18n } from './i18n'
import { applyAdjustment, buildSchedule, suggestAdjustments } from './lib/schedule'
import { scheduleTips } from './lib/tips'
import { loadSession, logOut, watchSession, type SessionUser } from './lib/auth'
import { openConversation } from './lib/messages'
import { disablePush, syncPush } from './lib/push'
import { deleteDay, deleteTrip, nextDayNumber, renameTrip, upsertDay, type SaveTarget } from './lib/storage'
import { toHHMM } from './lib/time'
import { routeNote } from './services/routes'
import { serverEnabled } from './services/supabase'
import type {
  Adjustment,
  DmUser,
  MealChoices,
  MealKind,
  MealSlots,
  NearbyPlace,
  Place,
  SavedDay,
  SavedTrip,
  TripInput,
} from './types'

const initialInput: TripInput = {
  countryCode: null,
  selections: [],
  customPlaces: [],
  lodging: null,
  startFromLodging: true,
  returnToLodging: true,
  startTime: '09:00',
  endTime: '18:00',
}

/** 지금 만들고 있는 일정이 어느 여행의 몇 일차인지 (저장 대화상자 기본값) */
type Editing = { tripId: string; dayNumber: number }

type View = 'planner' | 'mypage' | 'bookmarks' | 'community' | 'messages' | 'login' | 'profile'

// 보고 있던 화면 — 새 버전을 받아 앱이 저절로 새로고침돼도 같은 화면으로 돌아오게 (이 탭에서만 기억)
const SCREEN_KEY = 'trip-route-planner:screen'
type Screen = { view: View; selection: MyPageSelection; /** 열어 둔 메시지 대화 */ dm?: string | null; /** 보고 있는 개인 페이지 (닉네임) */ profile?: string | null }

// 만들던 일정 — 새로고침하거나 앱을 다시 열어도 이어서 만들 수 있게 이 기기에 둠
const DRAFT_KEY = 'trip-route-planner:draft:v1'
type Draft = {
  input: TripInput
  phase: 'input' | 'result'
  step: number
  customOrder: string[] | null
  mealChoices: MealChoices
  mealSlots: MealSlots
  editing: Editing | null
}

function loadDraft(): Draft | null {
  try {
    const d = JSON.parse(localStorage.getItem(DRAFT_KEY) ?? 'null') as Partial<Draft> | null
    // 형식이 다르면(예전 버전 등) 버림
    if (!d || !Array.isArray(d.input?.selections) || !Array.isArray(d.input?.customPlaces)) return null
    return {
      input: { ...initialInput, ...d.input },
      phase: d.phase === 'result' && d.input.selections.length > 0 ? 'result' : 'input',
      step: typeof d.step === 'number' ? Math.min(Math.max(d.step, 0), 3) : 0,
      customOrder: Array.isArray(d.customOrder) ? d.customOrder : null,
      mealChoices: d.mealChoices ?? {},
      mealSlots: d.mealSlots ?? {},
      editing: d.editing ?? null,
    }
  } catch {
    return null
  }
}

/**
 * 알림을 눌러 연 주소 → 갈 화면 (public/push-sw.js)
 * /?dm=대화 id · /?post=내 글 id (좋아요·댓글) · /?trip=여행 id&day=일차 (일정 10분 전)
 * /?u=닉네임 — 개인 페이지 링크 ([프로필 공유])
 */
function screenOfUrl(url: string): (Screen & { post?: string }) | null {
  const q = new URL(url, window.location.origin).searchParams
  const profile = q.get('u')
  if (profile) return { view: 'profile', selection: null, profile }
  const dm = q.get('dm')
  if (dm) return { view: 'messages', selection: null, dm }
  const post = q.get('post')
  if (post) return { view: 'mypage', selection: null, post }
  const trip = q.get('trip')
  if (trip) return { view: 'mypage', selection: { tripId: trip, dayNumber: Number(q.get('day')) || null } }
  return null
}

function loadScreen(): Screen {
  const opened = screenOfUrl(window.location.href)
  if (opened) return opened
  try {
    const saved = JSON.parse(sessionStorage.getItem(SCREEN_KEY) ?? 'null') as Screen | null
    if (saved?.view) return saved
  } catch {
    // 읽지 못하면 처음 화면
  }
  return { view: 'planner', selection: null }
}

export default function App() {
  // 언어가 바뀌면 App부터 다시 그려 모든 글자가 바뀌게
  const { lang, setLang } = useI18n()
  // bookmarks = 휴대폰 하단 탭바의 [찜] (마이페이지의 찜한 여행만)
  const [view, setView] = useState<View>(() => loadScreen().view)
  // 마이페이지 탭 옆 ▾ 메뉴 (마이페이지 / 커뮤니티)
  // 헤더의 펼침 메뉴: 'pages' = 커뮤니티 ▾ (커뮤니티 / 마이페이지), 'account' = 닉네임 (계정 설정 / 로그아웃)
  const [openMenu, setOpenMenu] = useState<'pages' | 'account' | null>(null)
  const pagesMenuRef = useRef<HTMLDivElement>(null)
  const accountMenuRef = useRef<HTMLDivElement>(null)
  const [user, setUser] = useState<SessionUser | null>(loadSession)
  const [draft] = useState(loadDraft)
  const [input, setInput] = useState<TripInput>(draft?.input ?? initialInput)
  const [phase, setPhase] = useState<'input' | 'result'>(draft?.phase ?? 'input')
  // 일정 만들기 단계 (0 국가 · 1 장소 · 2 숙소 · 3 시간)
  const [wizardStep, setWizardStep] = useState(draft?.step ?? 0)
  // 만들던 도중 로고로 첫 화면에 왔을 때, [진행중인 과정으로...]로 돌아갈 자리
  const [resumeTo, setResumeTo] = useState<{ phase: 'input' | 'result'; step: number } | null>(null)
  // 사용자가 ▲▼로 바꾼 방문 순서. null이면 앱이 정한 최적 순서
  const [customOrder, setCustomOrder] = useState<string[] | null>(draft?.customOrder ?? null)
  // 식사 시간에 고른 음식점
  const [mealChoices, setMealChoices] = useState<MealChoices>(draft?.mealChoices ?? {})
  // 고른 음식점을 끌어서 옮긴 자리 (없으면 식사 시간대에 맞춰 자동)
  const [mealSlots, setMealSlots] = useState<MealSlots>(draft?.mealSlots ?? {})

  const { trips, setTrips, saveFailed } = useTrips(user)
  const bookmarks = useBookmarks(user)
  const [editing, setEditing] = useState<Editing | null>(draft?.editing ?? null)

  useEffect(() => {
    try {
      const next: Draft = { input, phase, step: wizardStep, customOrder, mealChoices, mealSlots, editing }
      localStorage.setItem(DRAFT_KEY, JSON.stringify(next))
    } catch {
      // 저장 공간을 못 쓰면 이어 만들기만 안 될 뿐 앱은 그대로
    }
  }, [input, phase, wizardStep, customOrder, mealChoices, mealSlots, editing])
  const [saveOpen, setSaveOpen] = useState(false)
  // 방금 저장했으면 결과 화면에 안내를 띄움 (일정을 고치면 사라짐)
  const [justSaved, setJustSaved] = useState(false)
  // 로그인하지 않고 저장을 누르면 안내 (로그인하면 만들던 일정으로 돌아옴)
  const [loginNeeded, setLoginNeeded] = useState(false)
  const [myPageSelection, setMyPageSelection] = useState<MyPageSelection>(() => loadScreen().selection)
  // 메시지: 열어 둔 대화, 메시지로 받은 일정을 지도로 보는 중이면 그 일정
  const [dmOpen, setDmOpen] = useState<string | null>(() => loadScreen().dm ?? null)
  // 좋아요·댓글 알림을 눌러 왔으면 마이페이지에서 그 글로 내려 줌
  const [focusPost, setFocusPost] = useState<string | null>(() => screenOfUrl(window.location.href)?.post ?? null)
  // 마이페이지·찜한 여행 [공유]로 커뮤니티 글쓰기를 열 여행
  const [writeTrip, setWriteTrip] = useState<SavedTrip | null>(null)
  // 마이페이지 [팔로잉]에서 누른 사람 — 커뮤니티에서 그 사람의 글을 바로 보여 줌
  const [profileOf, setProfileOf] = useState<string | null>(() => loadScreen().profile ?? null)
  const [dmTrip, setDmTrip] = useState<{ trip: SavedTrip; from: DmUser; dayNumber: number | null } | null>(null)
  const inbox = useInbox(user)

  useEffect(() => {
    try {
      sessionStorage.setItem(SCREEN_KEY, JSON.stringify({ view, selection: myPageSelection, dm: dmOpen, profile: profileOf } satisfies Screen))
    } catch {
      // 저장하지 못해도 앱은 그대로
    }
  }, [view, myPageSelection, dmOpen, profileOf])

  // 화면을 옮길 때마다 브라우저 기록에 남겨 뒤로가기(휴대폰 뒤로 제스처)로 직전 화면에 돌아감.
  // 같은 화면 안에서 일차만 바꾸는 것은 기록을 늘리지 않고 덮어씀
  const step = view === 'planner' && phase === 'input' ? wizardStep : null
  const screen = { view, selection: myPageSelection, dm: dmOpen, profile: profileOf, phase, step }
  const screenKey = JSON.stringify([view, myPageSelection?.tripId, myPageSelection?.bookmark, dmOpen, profileOf, phase, step])
  const historyKey = useRef<string | null>(null)
  useEffect(() => {
    const state = { ...screen, key: screenKey }
    if (historyKey.current === null) {
      // 처음: 알림으로 연 주소(?dm=)는 화면에 반영했으니 주소창에서 지움.
      // 소셜 로그인에서 돌아온 주소(#access_token=, #error=)는 Supabase가 읽고 지우므로 건드리지 않음
      const fromSocialLogin = /[#&](access_token|error)=/.test(window.location.hash)
      window.history.replaceState(state, '', fromSocialLogin ? undefined : window.location.pathname)
    } else if (historyKey.current !== screenKey) {
      window.history.pushState(state, '')
    } else {
      window.history.replaceState(state, '')
    }
    historyKey.current = screenKey
    // screen은 screenKey·dayNumber가 같으면 같은 값
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [screenKey, myPageSelection?.dayNumber])

  useEffect(() => {
    const onPop = (e: PopStateEvent) => {
      const s = e.state as (Screen & { phase?: 'input' | 'result'; step?: number | null; key?: string }) | null
      if (!s?.view) return
      // 되돌아간 화면을 기록으로 다시 쌓지 않게 먼저 표시
      historyKey.current = s.key ?? null
      setView(s.view)
      setMyPageSelection(s.selection ?? null)
      setDmOpen(s.dm ?? null)
      setProfileOf(s.profile ?? null)
      setDmTrip(null)
      if (s.phase) setPhase(s.phase)
      if (typeof s.step === 'number') setWizardStep(s.step)
      setOpenMenu(null)
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])

  // 앱이 열려 있을 때 알림을 누르면 서비스 워커가 알려 줌 → 그 대화로
  useEffect(() => {
    const sw = navigator.serviceWorker
    if (!sw) return
    const onMessage = (e: MessageEvent<{ type?: string; url?: string }>) => {
      if (e.data?.type !== 'open-url' || !e.data.url) return
      const opened = screenOfUrl(e.data.url)
      if (!opened) return
      setDmTrip(null)
      setDmOpen(opened.dm ?? null)
      setProfileOf(opened.profile ?? null)
      setMyPageSelection(opened.selection)
      setFocusPost(opened.post ?? null)
      setView(opened.view)
    }
    sw.addEventListener('message', onMessage)
    return () => sw.removeEventListener('message', onMessage)
  }, [])

  // 이 기기에서 알림을 켜 두었으면 로그인한 계정으로 연결
  const userId = user?.id
  useEffect(() => {
    if (userId) void syncPush()
  }, [userId])

  // 서버 로그인을 쓰면: 기억해 둔 로그인이 아직 유효한지 확인하고, 만료·다른 탭 로그아웃을 반영
  useEffect(() => watchSession(setUser), [])

  useEffect(() => {
    if (!openMenu) return
    const ref = openMenu === 'pages' ? pagesMenuRef : accountMenuRef
    const close = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpenMenu(null)
    }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [openMenu])

  function logout() {
    setUser(null)
    // 이어 만들던 일정의 "n일차 만드는 중"은 그 계정의 여행이라 끊음
    setEditing(null)
    setDmOpen(null)
    setDmTrip(null)
    // 이 기기로 오던 메시지 알림을 끊은 뒤 로그아웃 (로그인한 동안에만 서버에서 지울 수 있음)
    void disablePush()
      .catch(() => {})
      .finally(() => logOut())
  }

  /** 글쓴이와의 대화 열기 (없으면 만듦) */
  async function openDm(other: DmUser) {
    if (!user) {
      setView('login')
      return
    }
    const id = await openConversation(user, other)
    if (!id) return
    setDmTrip(null)
    setDmOpen(id)
    setView('messages')
  }

  /** 개인 페이지 열기 (커뮤니티·메시지·팔로우 목록에서 닉네임·아이콘을 눌러) */
  function openProfile(nickname: string) {
    // 내 닉네임이면 마이페이지(내 페이지 + [내 여행] 탭)로
    if (user && nickname.toLowerCase() === user.nickname.toLowerCase()) {
      setMyPageSelection(null)
      setView('mypage')
      return
    }
    setProfileOf(nickname)
    setView('profile')
  }

  const country = findCountry(input.countryCode)
  const editingTrip = trips.find((t) => t.id === editing?.tripId)

  // 실제 길찾기로 받아 둔 구간 (받는 대로 시간표를 다시 계산)
  const realLegs = useRealLegStore()

  const result = useMemo(() => {
    if (phase !== 'result' || !country) return null
    // 선택한 id를 찾을 장소 목록: 기본 추천 장소 + 검색·주변 추천으로 추가한 곳
    const catalog = placesOf(country)
    const places = [...catalog, ...input.customPlaces]
    const order = customOrder ?? undefined
    const schedule = buildSchedule(input, places, country.currency, order, mealChoices, mealSlots, realLegs.legs)
    const adjustments = suggestAdjustments(
      input,
      places,
      country.currency,
      schedule,
      customOrder,
      mealChoices,
      mealSlots,
      realLegs.legs,
    )
    const tips = scheduleTips(input, places, country.currency, schedule, customOrder, catalog, mealChoices, mealSlots, realLegs.legs)
    return { places, schedule, adjustments, tips }
  }, [phase, input, country, customOrder, mealChoices, mealSlots, realLegs.legs])

  const routeFetch = useFetchRealLegs(country, result?.schedule, realLegs.legs, realLegs.add)

  function move(placeId: string, direction: -1 | 1) {
    if (!result) return
    const order = [...result.schedule.order]
    const i = order.indexOf(placeId)
    ;[order[i], order[i + direction]] = [order[i + direction], order[i]]
    setCustomOrder(order)
    setJustSaved(false)
  }

  function apply(adjustment: Adjustment) {
    const next = applyAdjustment(input, customOrder, adjustment)
    setInput(next.input)
    setCustomOrder(next.order)
    setJustSaved(false)
  }

  function addPlace(place: Place) {
    setInput({
      ...input,
      customPlaces: [...input.customPlaces.filter((p) => p.id !== place.id), place],
      selections: [...input.selections, { placeId: place.id, stayMinutes: place.defaultStayMinutes }],
    })
    // 직접 바꾼 순서가 있으면 끝에 붙이고, 아니면 최적 순서를 다시 계산
    setCustomOrder(customOrder && [...customOrder, place.id])
    setJustSaved(false)
  }

  function chooseMeal(meal: MealKind, poi: NearbyPlace) {
    setMealChoices({ ...mealChoices, [meal]: poi })
    setInput({ ...input, skippedMeals: input.skippedMeals?.filter((m) => m !== meal) })
    setJustSaved(false)
  }

  /** 고른 음식점의 ✕ — 지우고 다시 고르는 칸을 띄움 (자동 식사 시간대가 아니면 지운 자리에) */
  function removeMeal(meal: MealKind, slot: number) {
    if (!result || !country) return
    const choices = { ...mealChoices }
    const slots = { ...mealSlots }
    delete choices[meal]
    delete slots[meal]
    const next = buildSchedule(input, result.places, country.currency, customOrder ?? undefined, choices, slots, realLegs.legs)
    if (!next.items.some((it) => it.kind === 'meal' && it.meal === meal)) slots[meal] = slot
    setMealChoices(choices)
    setMealSlots(slots)
    setJustSaved(false)
  }

  /** 음식점을 고르지 않은 식사 칸의 ✕ — 식사 시간 자체를 뺌 (주변 추천에서 그 식사를 추가하면 다시 들어감) */
  async function skipMeal(meal: MealKind) {
    const message = t(
      '식사 시간을 삭제합니다.\n추가를 원하실 경우 하단의 주변 추천에서\n추가해 주시면 정상적으로 추가됩니다.',
    )
    if (!(await askConfirm(message))) return
    setInput((prev) => ({ ...prev, skippedMeals: [...(prev.skippedMeals ?? []), meal] }))
    setMealSlots((prev) => ({ ...prev, [meal]: undefined }))
    setJustSaved(false)
  }

  function changeStay(placeId: string, stayMinutes: number) {
    setInput({
      ...input,
      selections: input.selections.map((s) => (s.placeId === placeId ? { ...s, stayMinutes } : s)),
    })
    setJustSaved(false)
  }

  /** 결과 화면에서 장소 하나 빼기 (직접 바꾼 순서가 있으면 그 순서에서도 뺌) */
  function removePlace(placeId: string) {
    setInput({
      ...input,
      selections: input.selections.filter((s) => s.placeId !== placeId),
      customPlaces: input.customPlaces.filter((p) => p.id !== placeId),
    })
    setCustomOrder(customOrder && customOrder.filter((id) => id !== placeId))
    setJustSaved(false)
  }

  function changeTimes(startTime: string, endTime: string) {
    setInput({ ...input, startTime, endTime })
    setJustSaved(false)
  }

  function save(target: SaveTarget, dayNumber: number) {
    if (!result) return
    const day: SavedDay = {
      dayNumber,
      savedAt: new Date().toISOString(),
      input,
      customOrder,
      mealChoices,
      mealSlots,
      summary: {
        startTime: input.startTime,
        endTime: toHHMM(result.schedule.endAt),
        placeNames: result.schedule.order.map((id) => result.places.find((p) => p.id === id)?.name ?? id),
        lodgingName: input.lodging?.name ?? null,
      },
    }
    const saved = upsertDay(trips, target, day)
    setTrips(saved.trips)
    setEditing({ tripId: saved.tripId, dayNumber })
    setSaveOpen(false)
    setJustSaved(true)
  }

  /** 같은 나라·숙소·활동 시간으로 다음 일차 일정을 새로 시작 */
  function startDay(trip: SavedTrip | undefined, base: TripInput) {
    setInput({ ...base, selections: [], customPlaces: [], orderFixed: false, skippedMeals: [] })
    setCustomOrder(null)
    setMealChoices({})
    setMealSlots({})
    setEditing(trip ? { tripId: trip.id, dayNumber: nextDayNumber(trip) } : null)
    setJustSaved(false)
    setWizardStep(1)
    setPhase('input')
    setView('planner')
  }

  function editDay(trip: SavedTrip, day: SavedDay) {
    setInput(day.input)
    setCustomOrder(day.customOrder)
    setMealChoices(day.mealChoices)
    setMealSlots(day.mealSlots ?? {})
    setEditing({ tripId: trip.id, dayNumber: day.dayNumber })
    setJustSaved(false)
    setPhase('result')
    setView('planner')
  }

  /** 찜한 다른 사람의 하루 일정을 내 새 일정으로 가져와 결과 화면에서 고치기 — 저장하면 내 여행으로 (원본 글은 그대로) */
  function copyDay(day: SavedDay) {
    setInput(structuredClone(day.input))
    setCustomOrder(day.customOrder)
    setMealChoices(day.mealChoices)
    setMealSlots(day.mealSlots ?? {})
    setEditing(null)
    setJustSaved(false)
    // 나중에 [마이]를 누르면 찜 상세가 아니라 목록이 보이게
    setMyPageSelection(null)
    setPhase('result')
    setView('planner')
  }

  function newPlan() {
    setResumeTo(null)
    setInput(initialInput)
    setCustomOrder(null)
    setMealChoices({})
    setMealSlots({})
    setEditing(null)
    setJustSaved(false)
    setWizardStep(0)
    setPhase('input')
    setView('planner')
  }

  const scheduleTitle =
    editingTrip && editing
      ? `${tripTitle(editingTrip)} · ${t('{n}일차', { n: editing.dayNumber })}`
      : t('{country} 하루 일정', { country: country?.name ?? '' })
  // 지도가 나오는 화면은 창 전체 폭, 나머지는 가운데 카드 폭
  const wide =
    view === 'login' || view === 'community' || view === 'profile'
      ? false
      : view === 'messages'
        ? !!dmTrip
      : view === 'mypage'
        ? !!myPageSelection
        : view === 'bookmarks'
          ? !!myPageSelection?.bookmark
          : phase === 'result'

  return (
    <div className="app">
      {/* 화면에는 로고가 보이므로 검색 엔진과 화면 낭독기만 읽는 페이지 제목 */}
      <h1 className="sr-only">{t('PLAN:J 여행 플래너 - 동선과 시간표를 짜 주는 여행 일정 서비스')}</h1>
      <header className="app-header">
        <div className={`app-header-inner ${wide ? 'wide' : ''}`}>
          {/* 로고를 누르면 메인(일정 만들기) 화면으로 */}
          <button
            type="button"
            className="brand"
            onClick={() => {
              // 국가 선택 화면으로 (입력해 둔 나라·장소·시간은 그대로) — 만들던 중이면 돌아갈 자리를 기억
              if (phase === 'result' || wizardStep > 0) setResumeTo({ phase, step: wizardStep })
              setWizardStep(0)
              setPhase('input')
              setView('planner')
              setOpenMenu(null)
            }}
          >
            <img className="logo-light" src={logo} alt={t('PLAN:J 국가 선택으로')} />
            <img className="logo-dark" src={logoDark} alt={t('PLAN:J 국가 선택으로')} />
          </button>
          <nav className="header-tabs">
            {/* nav-page: 휴대폰에서는 숨기고 하단 탭바로 */}
            <button
              type="button"
              className={`nav-page ${view === 'planner' ? 'active' : ''}`}
              onClick={() => setView('planner')}
            >
              {t('일정 만들기')}
            </button>
            <div
              ref={pagesMenuRef}
              className={`tab-menu nav-page ${view === 'mypage' || view === 'bookmarks' || view === 'community' || view === 'messages' || view === 'profile' ? 'active' : ''}`}
            >
              <button type="button" onClick={() => setView('community')}>
                {view === 'mypage'
                  ? t('마이페이지')
                  : view === 'bookmarks'
                    ? t('찜한 여행')
                    : view === 'messages'
                      ? t('메시지')
                      : t('커뮤니티')}
                {/* 안 읽은 메시지 */}
                {inbox.unread > 0 && (
                  <span className="count unread" aria-label={t('안 읽은 메시지 {n}개', { n: inbox.unread })}>
                    {inbox.unread > 99 ? '99+' : inbox.unread}
                  </span>
                )}
              </button>
              <button
                type="button"
                className="tab-menu-toggle"
                aria-label={t('커뮤니티 메뉴 열기')}
                aria-expanded={openMenu === 'pages'}
                onClick={() => setOpenMenu(openMenu === 'pages' ? null : 'pages')}
              >
                ▾
              </button>
              {openMenu === 'pages' && (
                <ul className="tab-menu-list" role="menu">
                  {(
                    [
                      ['community', t('커뮤니티')],
                      ['messages', t('메시지')],
                      ['bookmarks', t('찜한 여행')],
                      ['mypage', t('마이페이지')],
                    ] as const
                  ).map(([key, label]) => (
                    <li key={key}>
                      <button
                        type="button"
                        role="menuitem"
                        className={view === key ? 'current' : ''}
                        onClick={() => {
                          setView(key)
                          setOpenMenu(null)
                        }}
                      >
                        {label}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            {/* 홈 화면에 설치할 수 있을 때만 보임 */}
            <InstallButton />
            {user ? (
              <div ref={accountMenuRef} className={`tab-menu ${view === 'login' ? 'active' : ''}`}>
                <button
                  type="button"
                  aria-haspopup="menu"
                  aria-expanded={openMenu === 'account'}
                  onClick={() => setOpenMenu(openMenu === 'account' ? null : 'account')}
                >
                  <UserIcon icon={user.icon} name={user.nickname} />
                  <span className="account-name">{t('{name}님', { name: user.nickname })}</span>
                  <span className="tab-menu-caret">▾</span>
                </button>
                {openMenu === 'account' && (
                  <ul className="tab-menu-list" role="menu">
                    <li>
                      <button
                        type="button"
                        role="menuitem"
                        className={view === 'login' ? 'current' : ''}
                        onClick={() => {
                          setView('login')
                          setOpenMenu(null)
                        }}
                      >
                        {t('계정 설정')}
                      </button>
                    </li>
                    <li>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          logout()
                          setOpenMenu(null)
                        }}
                      >
                        {t('로그아웃')}
                      </button>
                    </li>
                  </ul>
                )}
              </div>
            ) : (
              <button type="button" className={view === 'login' ? 'active' : ''} onClick={() => setView('login')}>
                {t('로그인')}
              </button>
            )}
          </nav>
          {/* 한/영 전환 — 닉네임 바로 오른쪽 (탭 묶음 자리는 그대로) */}
          <div className="lang-toggle" role="group" aria-label="Language">
            {(['ko', 'en'] as const).map((code) => (
              <button
                key={code}
                type="button"
                className={lang === code ? 'active' : ''}
                aria-pressed={lang === code}
                onClick={() => setLang(code)}
              >
                {code.toUpperCase()}
              </button>
            ))}
          </div>
        </div>
      </header>

      {user?.needsNickname || user?.needsConsent ? (
        // 소셜 가입 직후: 약관 동의·닉네임부터 (임시 닉네임으로 글·메시지를 쓰지 않게)
        <main className="app-main">
          <SocialSignup user={user} onDone={setUser} />
        </main>
      ) : view === 'community' ? (
        <main className="app-main">
          <CommunityPage
            user={user}
            trips={trips}
            onRequireLogin={() => setView('login')}
            onNewPlan={newPlan}
            isBookmarked={bookmarks.isBookmarked}
            onToggleBookmark={bookmarks.toggle}
            onMessage={(author) => void openDm(author)}
            writeTrip={writeTrip}
            onWriteTripUsed={() => setWriteTrip(null)}
            onOpenProfile={openProfile}
          />
        </main>
      ) : view === 'profile' && profileOf ? (
        <main className="app-main">
          <ProfilePage
            key={profileOf}
            nickname={profileOf}
            user={user}
            isBookmarked={bookmarks.isBookmarked}
            onToggleBookmark={bookmarks.toggle}
            onRequireLogin={() => setView('login')}
            onMessage={(person) => void openDm(person)}
            onOpenProfile={openProfile}
            onBack={() => (window.history.length > 1 ? window.history.back() : setView('community'))}
          />
        </main>
      ) : view === 'messages' ? (
        <main className={`app-main dm-main ${wide ? 'wide' : ''}`}>
          {dmTrip ? (
            <SharedTripDetail
              trip={dmTrip.trip}
              author={dmTrip.from}
              dayNumber={dmTrip.dayNumber}
              backLabel={t('대화')}
              onBack={() => setDmTrip(null)}
              onSelectDay={(dayNumber) => setDmTrip({ ...dmTrip, dayNumber })}
              onCopyDay={(day) => {
                setDmTrip(null)
                copyDay(day)
              }}
            />
          ) : (
            <MessagesPage
              user={user}
              inbox={inbox}
              trips={trips}
              openId={dmOpen}
              onOpen={setDmOpen}
              onLogin={() => setView('login')}
              onOpenCommunity={() => setView('community')}
              onOpenProfile={openProfile}
              onViewTrip={(trip, from) => setDmTrip({ trip, from, dayNumber: null })}
            />
          )}
        </main>
      ) : view === 'login' ? (
        <main className="app-main">
          <AuthPage
            user={user}
            onUserChange={setUser}
            onAccountDeleted={() => {
              // 계정·알림 구독·로그인은 deleteAccount가 이미 지움 — 화면 상태만 로그아웃처럼 정리
              setUser(null)
              setEditing(null)
              setDmOpen(null)
              setDmTrip(null)
            }}
            onLogin={(u) => {
              setUser(u)
              // 로그인하면 일정 만들기로 (저장하려다 로그인했으면 만들던 일정이 그대로 있음)
              setLoginNeeded(false)
              // 다른 계정으로 로그인했으면 전에 열어 둔 대화는 닫음
              setDmOpen(null)
              setDmTrip(null)
              setView('planner')
            }}
          />
        </main>
      ) : view === 'mypage' || view === 'bookmarks' ? (
        <main className={`app-main ${wide ? 'wide' : ''}`}>
          <MyPage
            section={view === 'bookmarks' ? 'bookmarks' : 'all'}
            trips={trips}
            user={user}
            onLogin={() => setView('login')}
            bookmarks={user ? bookmarks.bookmarks : null}
            onRemoveBookmark={bookmarks.remove}
            isBookmarked={bookmarks.isBookmarked}
            onToggleBookmark={bookmarks.toggle}
            onOpenCommunity={() => setView('community')}
            onOpenPerson={openProfile}
            onMessage={(person) => void openDm(person)}
            onPostTrip={(trip) => {
              setWriteTrip(trip)
              setView('community')
            }}
            selection={myPageSelection}
            onSelect={setMyPageSelection}
            focusPost={focusPost}
            onPostFocused={() => setFocusPost(null)}
            onEditDay={editDay}
            onCopyDay={(_, day) => copyDay(day)}
            onAddDay={(trip) => {
              const last = trip.days[trip.days.length - 1]
              startDay(trip, last ? last.input : { ...initialInput, countryCode: trip.countryCode })
            }}
            onDeleteDay={(trip, dayNumber) => setTrips(deleteDay(trips, trip.id, dayNumber))}
            onDeleteTrip={(trip) => {
              setTrips(deleteTrip(trips, trip.id))
              setMyPageSelection(null)
              if (editing?.tripId === trip.id) setEditing(null)
            }}
            onRenameTrip={(trip, name) => setTrips(renameTrip(trips, trip.id, name))}
            onNewPlan={newPlan}
          />
        </main>
      ) : (
        <main className={`app-main ${wide ? 'wide' : ''}`}>
          {phase === 'result' && result && country ? (
            <ScheduleView
              country={country}
              places={result.places}
              schedule={result.schedule}
              adjustments={result.adjustments}
              tips={result.tips}
              isCustomOrder={customOrder !== null}
              mealChoices={mealChoices}
              title={scheduleTitle}
              dayColor={dayColor(editing?.dayNumber ?? 1)}
              actions={
                <>
                  <button
                    type="button"
                    className="btn small"
                    onClick={() => {
                      setWizardStep(3)
                      setPhase('input')
                    }}
                  >
                    {t('수정하기')}
                  </button>
                  {/* 저장을 마치면 같은 자리에 [메인으로] — 새 일정 시작 화면으로 ("○○ 여행 n일차 만드는 중" 표시 없이) */}
                  {justSaved ? (
                    <button type="button" className="btn small primary" onClick={newPlan}>
                      {t('메인으로')}
                    </button>
                  ) : (
                    <button type="button" className="btn small primary" onClick={() => (user ? setSaveOpen(true) : setLoginNeeded(true))}>
                      {t('저장')}
                    </button>
                  )}
                </>
              }
              banner={
                loginNeeded && !user ? (
                  <p className="notice error-notice">
                    {t('로그인 후 사용 가능한 기능입니다.')}{' '}
                    <button type="button" className="link-btn" onClick={() => setView('login')}>
                      {t('로그인하기')}
                    </button>
                  </p>
                ) : saveFailed ? (
                  <p className="notice error-notice">
                    {serverEnabled
                      ? t('서버에 저장하지 못했습니다. 인터넷 연결을 확인한 뒤 다시 저장해 주세요.')
                      : t('이 브라우저에 저장하지 못했습니다. 저장 공간이나 사생활 보호 설정을 확인해 주세요.')}
                  </p>
                ) : justSaved && editingTrip && editing ? (
                  <div className="notice success">
                    <span>
                      <strong>{tripTitle(editingTrip)}</strong> {t('{n}일차로 저장했습니다.', { n: editing.dayNumber })}
                    </span>
                    <span className="notice-actions">
                      <button
                        type="button"
                        className="link-btn"
                        onClick={() => {
                          setMyPageSelection({ tripId: editingTrip.id, dayNumber: editing.dayNumber })
                          setView('mypage')
                        }}
                      >
                        {t('마이페이지에서 보기')}
                      </button>
                      <button type="button" className="btn small primary" onClick={() => startDay(editingTrip, input)}>
                        {t('다음 날({n}일차) 일정 만들기', { n: nextDayNumber(editingTrip) })}
                      </button>
                    </span>
                  </div>
                ) : null
              }
              routeStatus={country && { ...routeFetch, note: routeNote(country) }}
              editor={{
                onMove: move,
                onReorder: (order, slots) => {
                  setCustomOrder(order)
                  setMealSlots((prev) => ({ ...prev, ...slots }))
                  setJustSaved(false)
                },
                onChangeStay: changeStay,
                onRemovePlace: removePlace,
                onChangeTimes: changeTimes,
                pace: { mealMinutes: input.mealMinutes, moveBufferMinutes: input.moveBufferMinutes },
                onChangePace: (patch) => {
                  setInput({ ...input, ...patch })
                  setJustSaved(false)
                },
                onResetOrder: () => {
                  setCustomOrder(null)
                  setJustSaved(false)
                },
                onApply: apply,
                onAddPlace: addPlace,
                onChooseMeal: chooseMeal,
                onRemoveMeal: removeMeal,
                onSkipMeal: skipMeal,
              }}
            />
          ) : (
            <>
              {editingTrip && editing && (
                <p className="notice editing-notice">
                  {tripTitle(editingTrip)} · {t('{n}일차 일정을 만드는 중', { n: editing.dayNumber })}
                </p>
              )}
              <Wizard
                input={input}
                step={wizardStep}
                onStepChange={(next) => {
                  setResumeTo(null)
                  setWizardStep(next)
                }}
                onResume={
                  resumeTo && wizardStep === 0
                    ? () => {
                        setWizardStep(resumeTo.step)
                        setPhase(resumeTo.phase)
                        setResumeTo(null)
                      }
                    : undefined
                }
                onChange={(next) => {
                  // 나라를 바꾸면 그 나라에서 고른 식사도 비움 (고른 장소도 비워지니 돌아갈 자리도 없음)
                  if (next.countryCode !== input.countryCode) {
                    setMealChoices({})
                    setMealSlots({})
                    setResumeTo(null)
                  }
                  setInput(next)
                }}
                onComplete={() => {
                  // 장소 단계에서 순서를 직접 정했으면 그 순서, 아니면 조건이 바뀌었을 수 있으므로 다시 최적화
                  setCustomOrder(input.orderFixed ? input.selections.map((s) => s.placeId) : null)
                  setJustSaved(false)
                  setPhase('result')
                }}
              />
              {/* 첫 화면에 정책 링크 — 구글·카카오·네이버 로그인 앱 심사에서 확인함 */}
              <p className="legal-links">
                <a href="/privacy.html">{t('개인정보처리방침')}</a> · <a href="/terms.html">{t('이용약관')}</a>
              </p>
            </>
          )}
        </main>
      )}

      {/* 휴대폰 하단 탭바 — 넓은 화면에서는 CSS로 숨김 */}
      <nav className="tab-bar" aria-label={t('주요 메뉴')}>
        {(
          [
            ['planner', t('일정 만들기'), TabIcons.planner],
            ['community', t('커뮤니티'), TabIcons.community],
            ['messages', t('메시지'), TabIcons.messages],
            // '찜'의 영어는 버튼용 'Save'라서 탭 이름은 따로
            ['bookmarks', lang === 'en' ? 'Saved' : '찜', TabIcons.bookmarks],
            ['mypage', t('마이페이지'), TabIcons.mypage],
          ] as const
        ).map(([key, label, icon]) => (
          <button
            key={key}
            type="button"
            className={view === key ? 'active' : ''}
            aria-current={view === key ? 'page' : undefined}
            onClick={() => {
              // 메시지 탭을 다시 누르면 대화 목록으로
              if (key === 'messages' && view === 'messages') setDmOpen(null)
              setDmTrip(null)
              setView(key)
              setOpenMenu(null)
            }}
          >
            <span className="tab-icon">
              {icon}
              {key === 'messages' && inbox.unread > 0 && (
                <span className="tab-badge" aria-label={t('안 읽은 메시지 {n}개', { n: inbox.unread })}>
                  {inbox.unread > 99 ? '99+' : inbox.unread}
                </span>
              )}
            </span>
            {label}
          </button>
        ))}
      </nav>

      <WelcomeNotice />
      {/* 삭제 확인 창 (lib/confirm의 askConfirm) */}
      <ConfirmHost />
      <ReportHost />

      {saveOpen && country && (
        <SaveDialog
          country={country}
          trips={trips.filter((t) => t.countryCode === country.code)}
          defaultTripId={editing?.tripId ?? null}
          defaultDayNumber={editing?.dayNumber ?? null}
          stops={result?.schedule.items.flatMap((it) => (it.kind === 'visit' ? [it.place] : [])) ?? []}
          onCancel={() => setSaveOpen(false)}
          onSave={save}
        />
      )}
    </div>
  )
}
