import { TabIcons } from './TabIcons'
import { t } from '../i18n'
import { googleMapsUrl, openInNewWindow } from '../lib/place'
import { nearbyKindLabels, toPlace } from '../lib/recommend'
import { googleEnabled } from '../services/google'
import { formatDistance } from '../lib/travel'
import type { Country, NearbyKind, NearbyPlace, Place, Recommendation } from '../types'
import PlaceSearch from './PlaceSearch'

export type KindFilter = 'all' | NearbyKind
/** 'all' = 동선 전체, 그 밖에는 방문지 id */
export type ScopeFilter = string

type Props = {
  country: Country
  stops: { place: Place; order: number }[]
  kind: KindFilter
  scope: ScopeFilter
  onKindChange: (kind: KindFilter) => void
  onScopeChange: (scope: ScopeFilter) => void
  recommendations: Recommendation[]
  loading: boolean
  highlightedId: string | null
  onFocus: (poiId: string) => void
  /** 이미 일정이나 식사로 넣은 곳인지 */
  isPicked: (place: Place) => boolean
  /** [+ 일정에 추가] — 방문지로 넣을 place와 식사로 넣을 poi. 없으면 버튼과 검색창을 숨김 */
  onAdd?: (place: Place, poi: NearbyPlace) => void
}

const kindTabs: KindFilter[] = ['all', 'restaurant', 'cafe', 'attraction']

export function Stars({ rating, reviewCount }: { rating: number; reviewCount: number }) {
  return (
    <span className="stars">
      <span className="star" aria-hidden="true">★</span> <strong>{rating.toFixed(1)}</strong> <span className="muted">({reviewCount.toLocaleString()})</span>
    </span>
  )
}

export default function NearbyPanel({
  country,
  stops,
  kind,
  scope,
  onKindChange,
  onScopeChange,
  recommendations,
  loading,
  highlightedId,
  onFocus,
  isPicked,
  onAdd,
}: Props) {
  const orderOf = (placeId: string) => stops.find((s) => s.place.id === placeId)?.order

  return (
    <section className="nearby">
      <div className="nearby-head">
        <h3>{t('주변 추천')}</h3>
        <span className="hint">{t('별점·리뷰 수·동선 거리 기준')}</span>
      </div>

      <div className="tabs" role="tablist">
        {kindTabs.map((k) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={kind === k}
            className={`tab ${kind === k ? 'active' : ''}`}
            onClick={() => onKindChange(k)}
          >
            {k === 'all' ? t('전체') : t(nearbyKindLabels[k])}
          </button>
        ))}
      </div>

      {onAdd && (
        <PlaceSearch
          country={country}
          near={(stops.find((s) => s.place.id === scope) ?? stops[0])?.place.location ?? null}
          placeholder={t('직접 검색해서 일정에 추가')}
          isPicked={isPicked}
          pickLabel={t('+ 일정에 추가')}
          // 검색 결과에는 별점이 없음 (요금이 더 높은 필드) — 0이면 화면에 별점을 숨김
          onPick={(place) =>
            onAdd(place, { id: place.id, name: place.name, kind: 'restaurant', location: place.location, rating: 0, reviewCount: 0 })
          }
        />
      )}

      <div className="chips">
        <button
          type="button"
          className={`chip ${scope === 'all' ? 'active' : ''}`}
          onClick={() => onScopeChange('all')}
        >
          {t('동선 전체')}
        </button>
        {stops.map((s) => (
          <button
            key={s.place.id}
            type="button"
            className={`chip ${scope === s.place.id ? 'active' : ''}`}
            onClick={() => onScopeChange(s.place.id)}
          >
            {s.order}. {s.place.name}
          </button>
        ))}
      </div>

      {loading ? (
        <p className="hint">{t('주변 장소를 찾는 중…')}</p>
      ) : recommendations.length === 0 ? (
        <p className="hint">{t('조건에 맞는 추천 장소가 없습니다.')}</p>
      ) : (
        <ol className="rec-list">
          {recommendations.map((rec, i) => (
            <li key={rec.poi.id} id={`stop-${rec.poi.id}`} className={`rec-card ${highlightedId === rec.poi.id ? 'highlighted' : ''}`}>
              <span className="rec-rank">{i + 1}</span>
              <button type="button" className="rec-body as-link" onClick={() => onFocus(rec.poi.id)}>
                <div className="rec-name">
                  {rec.poi.name} <span className="tag">{t(nearbyKindLabels[rec.poi.kind])}</span>
                </div>
                <div className="rec-meta">
                  <Stars rating={rec.poi.rating} reviewCount={rec.poi.reviewCount} />
                  <span className="muted">
                    · {orderOf(rec.anchor.id)}.{' '}
                    {t('{name}에서 도보 {n}분', { name: rec.anchor.name, n: rec.walkMinutes })} ({formatDistance(rec.meters)})
                  </span>
                </div>
              </button>
              <a
                className="btn small ghost gmaps-link"
                href={googleMapsUrl(rec.poi)}
                target="_blank"
                rel="noopener noreferrer"
                onClick={openInNewWindow}
                title={t('Google 지도에서 열기')}
              >
                {t('지도')}
                {TabIcons.external}
              </a>
              {onAdd && (
                <button type="button" className="btn small" onClick={() => onAdd(toPlace(rec.poi), rec.poi)}>
                  {TabIcons.plus}
                  {t('추가')}
                </button>
              )}
            </li>
          ))}
        </ol>
      )}
      <p className="hint">
        {googleEnabled
          ? t('Google 지도의 별점·리뷰 수 기준입니다.')
          : t('지금은 가짜 데이터입니다. Google 키를 넣으면 실제 별점으로 바뀝니다.')}
      </p>
    </section>
  )
}
