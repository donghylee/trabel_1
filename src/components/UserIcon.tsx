import { isPhoto } from '../lib/photos'
import { ICON_COLORS } from '../lib/auth'

/** 프로필 아이콘 — 사진이면 동그랗게 잘라서, 아니면 이름 첫 글자를 색 원 위에.
 *  고른 색(#hex)이 없으면(예전 이모지 아이콘 포함) 이름으로 색을 정해 사람마다 늘 같은 색 */
export function UserIcon({ icon, name = '', size = 'small' }: { icon?: string; name?: string; size?: 'small' | 'medium' | 'large' | 'xlarge' }) {
  if (icon && isPhoto(icon)) return <img className={`user-icon ${size}`} src={icon} alt="" />
  const hash = [...name].reduce((h, ch) => (h * 31 + ch.codePointAt(0)!) >>> 0, 0)
  const color = icon?.startsWith('#') ? icon : ICON_COLORS[hash % ICON_COLORS.length]
  return (
    <span className={`user-icon initial ${size}`} style={{ background: color }} aria-hidden="true">
      {[...name.trim()][0]?.toUpperCase() ?? ''}
    </span>
  )
}
