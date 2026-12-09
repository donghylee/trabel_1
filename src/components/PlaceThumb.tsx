import { useEffect, useState } from 'react'
import { placePhoto } from '../services/placePhotos'
import { categoryLabel } from '../data/catalog'
import type { Place } from '../types'

/** 시간표 방문지 옆 작은 사진 (Wanderlog처럼) */
export default function PlaceThumb({ place }: { place: Place }) {
  const [photo, setPhoto] = useState<{ id: string; url: string | null } | null>(null)

  useEffect(() => {
    let cancelled = false
    placePhoto(place).then((url) => {
      if (!cancelled) setPhoto({ id: place.id, url })
    })
    return () => {
      cancelled = true
    }
  }, [place])

  const url = photo?.id === place.id ? photo.url : null
  return url ? (
    <img className="stop-thumb" src={url} alt="" loading="lazy" />
  ) : (
    <span className="stop-thumb" aria-hidden="true">
      {categoryLabel(place.category)}
    </span>
  )
}
