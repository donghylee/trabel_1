// 앱 전체에서 쓰는 데이터 타입

export type LatLng = { lat: number; lng: number }

export type PlaceCategory = 'sight' | 'museum' | 'shopping' | 'nature' | 'food' | 'cafe' | 'lodging'

/** 지역 안의 방문 가능한 장소 */
export type Place = {
  id: string
  name: string
  category: PlaceCategory
  location: LatLng
  /** 검색으로 찾은 장소의 주소 */
  address?: string
  /** 보통 머무르는 시간(분) — 선택 시 기본값으로 사용 */
  defaultStayMinutes: number
}

export type Region = {
  id: string
  name: string
  center: LatLng
  places: Place[]
}

export type Currency = 'KRW' | 'JPY' | 'VND' | 'TWD' | 'THB' | 'IDR' | 'PHP' | 'SGD' | 'HKD' | 'MYR'

export type Country = {
  code: string
  /** 현지 시간 (UTC 기준 몇 시간 차이) — 대중교통 출발 시각 계산용 */
  utcOffsetHours: number
  name: string
  flag: string
  currency: Currency
  /** 지도 첫 화면 위치 */
  center: LatLng
  /** 장소 검색 범위 [서경, 남위, 동경, 북위] */
  bounds: [number, number, number, number]
  /** 추천 장소를 도시별로 묶어 둔 목록 */
  regions: Region[]
}

/** 사용자가 고른 장소와 머무를 시간 */
export type PlaceSelection = {
  placeId: string
  stayMinutes: number
}

/** 입력 단계에서 모으는 여행 조건 */
export type TripInput = {
  countryCode: string | null
  selections: PlaceSelection[]
  /** 검색이나 주변 추천으로 추가한 장소 (기본 추천 목록에 없는 곳) */
  customPlaces: Place[]
  /** 숙소 (없으면 첫 방문지에서 시작해 마지막 방문지에서 끝남) */
  lodging: Place | null
  /** 숙소에서 출발 */
  startFromLodging: boolean
  /** 마지막에 숙소로 돌아오기 */
  returnToLodging: boolean
  /** "HH:MM" */
  startTime: string
  endTime: string
  /** 식사 한 끼에 쓰는 시간(분). 없으면 60 */
  mealMinutes?: number
  /** 결과 화면에서 ✕로 뺀 식사 — 자동으로 넣지 않음 */
  skippedMeals?: MealKind[]
  /** 이동 구간마다 더하는 여유 시간(분). 없으면 0 */
  moveBufferMinutes?: number
  /** 장소 단계에서 순서를 직접 바꿨으면 true — selections 순서대로 방문 (없거나 false면 앱이 최적 순서로) */
  orderFixed?: boolean
}

export type TravelMode = 'walk' | 'transit' | 'taxi'

/** 한 구간(A→B)에서 이동수단 하나로 이동했을 때의 결과 */
export type TravelOption = {
  mode: TravelMode
  minutes: number
  meters: number
  fare?: number
  transfers?: number
  /** 경로 API 없이 거리로 계산한 값이면 true */
  estimated?: boolean
  /** 요금만 거리로 계산한 값이면 true (시간은 실제) */
  fareEstimated?: boolean
  /** 실제 경로 모양 (없으면 지도에 직선) */
  path?: LatLng[]
  /** 어디서 받은 값인지 (예: "TMAP", "ODsay", "Google") */
  source?: string
}

/** 두 방문지 사이의 구간 */
export type Leg = {
  from: Place
  to: Place
  options: TravelOption[]
  recommended: TravelMode
}

export type MealKind = 'lunch' | 'dinner'

/** 시간표의 한 줄. start/end는 자정부터 지난 분 */
export type ScheduleItem =
  | { kind: 'visit'; place: Place; order: number; start: number; end: number }
  | { kind: 'move'; leg: Leg; start: number; end: number }
  | {
      kind: 'meal'
      meal: MealKind
      near: Place
      start: number
      end: number
      /** 방문을 몇 곳 마친 뒤의 식사인지 (2 = 2번 다음) */
      slot: number
      /** 음식점을 골랐으면 경로에 들어가는 지점 */
      restaurant?: Place
    }
  | { kind: 'lodging'; place: Place; role: 'depart' | 'arrive'; start: number; end: number }

export type Schedule = {
  items: ScheduleItem[]
  /** 방문 순서 (placeId) */
  order: string[]
  startAt: number
  /** 마지막 일정이 끝나는 시각 */
  endAt: number
  /** 사용자가 정한 종료 시각 */
  limitAt: number
  overMinutes: number
  totalMoveMinutes: number
  totalWalkMeters: number
}

/** 시간이 초과됐을 때 제안하는 조정안 */
export type Adjustment =
  | { kind: 'reduceStay'; placeId: string; stayMinutes: number }
  | { kind: 'remove'; placeId: string }
  | { kind: 'extendEnd'; endTime: string }
  /** 방문 순서를 통째로 바꾸기 (방문 팁의 [저녁으로 옮기기] 등) */
  | { kind: 'reorder'; order: string[] }

export type NearbyKind = 'restaurant' | 'cafe' | 'attraction'

/** 주변 장소 검색 결과 (Google Places Nearby Search 결과에 대응) */
export type NearbyPlace = {
  id: string
  name: string
  kind: NearbyKind
  location: LatLng
  rating: number
  reviewCount: number
}

/** 순위가 매겨진 주변 추천 */
export type Recommendation = {
  poi: NearbyPlace
  /** 가장 가까운 방문지 */
  anchor: Place
  meters: number
  walkMinutes: number
  adjustedRating: number
  score: number
}

/** 식사 시간에 고른 음식점 */
export type MealChoices = Partial<Record<MealKind, NearbyPlace>>

/** 사용자가 정한 식사 자리 (몇 번 장소 다음인지, 0 = 첫 장소 전). 음식점 없이 자리만 있으면 다시 고르는 칸 */
export type MealSlots = Partial<Record<MealKind, number>>

/** 저장한 하루 일정 — 입력 조건을 저장해 두고 볼 때 다시 계산 */
export type SavedDay = {
  dayNumber: number
  savedAt: string
  input: TripInput
  customOrder: string[] | null
  mealChoices: MealChoices
  /** 예전에 저장한 일정에는 없을 수 있음 */
  mealSlots?: MealSlots
  /** 목록에서 바로 보여줄 요약 */
  summary: { startTime: string; endTime: string; placeNames: string[]; lodgingName: string | null }
}

/** 여러 날 일정을 묶은 여행 */
export type SavedTrip = {
  id: string
  /** 저장한 사람의 계정 ID. 예전에 저장한 여행에는 없음 (처음 고칠 때 로그인한 사람으로 채움) */
  ownerId?: string
  name: string
  countryCode: string
  createdAt: string
  updatedAt: string
  /** 여행 시작일(1일차 날짜, YYYY-MM-DD). 있으면 일정 10분 전 알림을 보냄 (lib/reminders.ts) */
  startDate?: string
  /** dayNumber 오름차순 */
  days: SavedDay[]
}

// 커뮤니티 — 서버(DB) 테이블 설계는 docs/DATA_MODEL.md

/** 게시물·댓글 작성자. id는 계정 ID (예시 게시물에는 없음) */
export type FeedAuthor = { id?: string; nickname: string; icon: string }

export type FeedComment = { id: string; author: FeedAuthor; text: string; postedAt: string }

/** 글 공개 범위 — private(나만 보기)는 쓴 사람만 봄 (supabase/migrations/015_post_visibility.sql) */
export type PostVisibility = 'public' | 'private'

export type FeedPost = {
  id: string
  author: FeedAuthor
  /** 올릴 때의 일정 복사본 — 올린 뒤 내 여행을 고쳐도 게시물은 그대로 */
  trip: SavedTrip
  caption: string
  tags: string[]
  /** 글쓴이가 함께 올린 사진 (data URL 또는 주소) */
  photos?: string[]
  /** 일정 이미지 배경 사진 (없으면 기본 주황 머리글) — 나라 사진(/countries/..) 또는 올린 사진 주소 */
  cover?: string
  /** 함께 올린 영상 1개 (서버 저장소 주소) — 서버가 있을 때만 */
  video?: string
  /** 다른 사람들이 누른 좋아요 수 (내가 누른 것은 따로 기억해서 더함) */
  likeCount: number
  /** 나만 보기 글이면 'private' (없으면 전체 공개) */
  visibility?: PostVisibility
  /** 게시물에 처음부터 있던 댓글 (내가 단 댓글은 따로 기억해서 붙임) */
  comments: FeedComment[]
  postedAt: string
}

/** 찜한 게시물 — 원본이 지워져도 볼 수 있게 작성자·일정을 같이 둠 */
export type Bookmark = { postId: string; author: FeedAuthor; trip: SavedTrip; savedAt: string }

// 다이렉트 메시지 — 서버 테이블은 supabase/migrations/004_direct_messages.sql

/** 메시지 상대·보낸 사람 (계정 ID가 꼭 있음) */
export type DmUser = { id: string; nickname: string; icon: string; /** 개인 페이지 소개 글 (findProfile만 채움) */ bio?: string }

export type DmMessage = {
  id: string
  conversationId: string
  senderId: string
  body: string
  /** 서버: 비공개 저장소 안 경로 (보여 줄 때 잠깐 쓰는 주소로 바꿈) · 브라우저 저장: data URL */
  photos: string[]
  /** 보낸 여행 일정 복사본 */
  trip?: SavedTrip
  /** 보낸 사람이 지운 메시지 */
  deleted: boolean
  createdAt: string
}

/** 메시지함 목록 한 줄 */
export type DmThread = {
  id: string
  other: DmUser
  /** photos: 마지막 메시지의 사진·영상 경로 (미리보기 문구를 고르는 데만 씀) */
  last: { body: string; photos: string[]; hasTrip: boolean; deleted: boolean; senderId: string; at: string }
  unread: number
}
