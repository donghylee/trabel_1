// 기본 목록 장소의 방문 팁 — 언제 가면 좋은지, 쉬는 요일.
// 실제 붐비는 시간은 Google API로 받을 수 없어서 직접 정해 둔 값.
// shortcut: 시각은 계절과 상관없이 고정, 일몰 시각이 중요해지면 날짜·위치로 계산하도록 바꿀 것

/** evening: 이 시각 이후 추천 · morning: 이 시각 전 추천 */
export type BestTime = { when: 'evening' | 'morning'; time: string; reason: string }

const night = (reason: string, time = '19:00'): BestTime => ({ when: 'evening', time, reason })
const sunset = (): BestTime => ({ when: 'evening', time: '17:30', reason: '노을' })
const market = (): BestTime => ({ when: 'evening', time: '18:00', reason: '야시장' })
const early = (reason = '덜 붐벼요', time = '11:00'): BestTime => ({ when: 'morning', time, reason })

export const bestTimes: Record<string, BestTime> = {
  // 한국
  namsan: night('야경'),
  hangang: night('야경'),
  gwangalli: night('야경'),
  gyeongbokgung: early(),
  jagalchi: early('아침 시장'),
  // 일본
  skytree: night('야경'),
  'umeda-sky': night('야경'),
  dotonbori: night('밤거리'),
  sensoji: early(),
  meiji: early(),
  kuromon: early('아침 시장'),
  // 베트남
  'dragon-bridge': night('조명'),
  'hoian-old-town': night('등불 거리', '18:00'),
  'bui-vien': night('밤거리'),
  'ba-na-hills': early(),
  'marble-mountains': early('덜 더워요'),
  'ho-chi-minh-mausoleum': early('오전에만 열어요', '10:00'),
  // 대만
  'shilin-night-market': market(),
  'liuhe-night-market': market(),
  jiufen: night('등불 거리', '17:30'),
  // 태국
  'khao-san': night('밤거리'),
  'night-bazaar': market(),
  'grand-palace': early('덜 더워요'),
  'wat-pho': early('덜 더워요'),
  // 인도네시아
  uluwatu: sunset(),
  'tanah-lot': sunset(),
  'kuta-beach': sunset(),
  tegallalang: early('덜 더워요'),
  'ubud-monkey-forest': early(),
  // 필리핀
  'tops-lookout': night('야경'),
  'white-beach': sunset(),
  // 싱가포르
  'marina-bay-sands': night('야경'),
  'gardens-by-the-bay': night('조명 쇼'),
  merlion: night('야경'),
  // 홍콩
  'victoria-peak': night('야경'),
  'avenue-of-stars': night('조명 쇼'),
  'temple-street': market(),
  'lan-kwai-fong': night('밤거리', '20:00'),
  // 말레이시아
  petronas: night('야경'),
  'batu-caves': early('덜 더워요'),
  'tanjung-aru': sunset(),
}

/** 쉬는 요일 (0 일요일 ~ 6 토요일) */
export const closedDays: Record<string, number[]> = {
  gyeongbokgung: [2],
  ueno: [1],
  'ho-chi-minh-mausoleum': [1, 5],
  // 주말 시장 — 평일엔 대부분 닫음
  chatuchak: [1, 2, 3, 4, 5],
}
