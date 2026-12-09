import { useId } from 'react'

/**
 * One variation's photo (a scent, size or color), big and simple.
 * Shows the variation's own photo, or the product photo faded with a "Product photo" note when it
 * has none yet. Two big buttons: take a photo with the camera, or pick one from the phone's photos.
 */
export default function VariationPhoto({ name, own, fallback, busy, onPick, onRemove, children }: {
  /** Variation name, for screen readers ("Lavender"). */
  name: string
  /** This variation's own photo (URL), if it has one. */
  own: string | null
  /** The product photo to show when the variation has none. */
  fallback?: string | null
  busy?: boolean
  onPick: (file: File) => void
  onRemove?: () => void
  /** Extra buttons under the photo, like "Use this photo for all variations". */
  children?: React.ReactNode
}) {
  const id = useId()
  const pick = (e: React.ChangeEvent<HTMLInputElement>) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) onPick(f) }
  const shown = own ?? fallback ?? null
  return (
    <div className={`var-photo${own ? ' has-own' : ''}`}>
      <div className={`var-photo-pic${!own && shown ? ' borrowed' : ''}`} aria-label={own ? `Photo of ${name}` : `No photo of ${name} yet`}>
        {shown ? <img src={shown} alt="" /> : <span className="var-photo-empty" aria-hidden="true">📷</span>}
        {!own && shown && <span className="var-photo-badge">Product photo</span>}
        {busy && <span className="var-photo-busy">Saving…</span>}
      </div>
      <div className="var-photo-side">
        <b className="var-photo-title">{own ? 'Photo of this variation' : 'Add a photo of this variation'}</b>
        <div className="var-photo-btns">
          <label className="btn outline-gold var-photo-btn" htmlFor={`${id}-cam`}>📷 Take photo</label>
          <input id={`${id}-cam`} type="file" accept="image/*" capture="environment" hidden disabled={busy} onChange={pick} />
          <label className="btn ghost var-photo-btn" htmlFor={`${id}-lib`}>🖼️ From my photos</label>
          <input id={`${id}-lib`} type="file" accept="image/*" hidden disabled={busy} onChange={pick} />
        </div>
        {children}
        {own && onRemove && <button type="button" className="link-btn muted var-photo-remove" disabled={busy} onClick={onRemove}>Remove this photo</button>}
      </div>
    </div>
  )
}
