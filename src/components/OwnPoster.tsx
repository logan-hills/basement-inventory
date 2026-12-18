import { useRef, useState } from 'react'
import Icon from './Icon'
import { supabase } from '../lib/supabase'
import { compressImage } from '../lib/data'
import { useToast } from '../lib/toast'
import { feedbackOk, tap } from '../lib/feedback'

/** Where a seller's own poster lives: the public show-posters bucket, inside her shop's folder, one per live. */
const ownPath = (shopId: string, liveId: string) => `${shopId}/${liveId}-own.jpg`

/** Saves a poster she made somewhere else (Canva, a designer, her phone) and makes it the show's picture on the website. */
export async function uploadOwnPoster(shopId: string, liveId: string, file: File) {
  const blob = await compressImage(file, 2000)
  const path = ownPath(shopId, liveId)
  const up = await supabase.storage.from('show-posters').upload(path, blob, { upsert: true, contentType: 'image/jpeg', cacheControl: '300' })
  if (up.error) throw up.error
  const url = `${supabase.storage.from('show-posters').getPublicUrl(path).data.publicUrl}?v=${Date.now()}`
  await supabase.from('lives').update({ poster_url: url }).eq('id', liveId)
  return url
}

export async function removeOwnPoster(shopId: string, liveId: string, url: string) {
  await supabase.storage.from('show-posters').remove([ownPath(shopId, liveId)])
  // Only clear the website picture if it is still this one (a studio poster made later stays).
  await supabase.from('lives').update({ poster_url: null }).eq('id', liveId).eq('poster_url', url)
}

/**
 * The poster step's own two buttons: upload a poster she already has, and mark the step done by hand.
 * `own` is the uploaded poster's address, `done` whether the poster step is ticked.
 */
export default function OwnPoster({ shopId, liveId, own, done, onUploaded, onRemoved, onMark, compact }: {
  shopId?: string
  liveId: string
  own?: string
  done: boolean
  onUploaded: (url: string) => void
  onRemoved: () => void
  onMark: (on: boolean) => void
  /** The slimmer look used on top of the poster studio. */
  compact?: boolean
}) {
  const toast = useToast()
  const file = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)

  async function pick(f?: File) {
    if (!f || !shopId) return
    setBusy(true)
    try {
      const url = await uploadOwnPoster(shopId, liveId, f)
      onUploaded(url); feedbackOk()
      toast('Your poster is saved and this step is done.', { kind: 'ok' })
    } catch (e: any) {
      toast(e?.message?.includes('Bucket') ? 'Poster uploads need a quick database update first.' : (e?.message ?? 'That picture would not upload. Try a JPG or PNG.'), { kind: 'bad' })
    } finally { setBusy(false) }
  }

  async function remove() {
    if (!shopId || !own) return
    tap()
    await removeOwnPoster(shopId, liveId, own).catch(() => {})
    onRemoved()
  }

  const input = <input ref={file} type="file" accept="image/*" hidden onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; pick(f) }} />

  return (
    <section className={`stack own-poster ${compact ? 'card compact' : ''}`}>
      {input}
      {own ? (
        <div className="own-poster-row">
          <img src={own} alt="Your poster" className="own-poster-img" />
          <div className="grow stack tight-gap">
            <b>Your own poster is saved</b>
            <span className="muted small">It's also your show's picture on dynamicdazzle.com.</span>
            <div className="row-gap">
              <button className="btn ghost small" onClick={() => file.current?.click()} disabled={busy}>{busy ? 'Uploading…' : 'Replace it'}</button>
              <a className="btn ghost small" href={own} target="_blank" rel="noreferrer">Open it</a>
              <button className="link-btn danger-text" onClick={remove}>Remove</button>
            </div>
          </div>
        </div>
      ) : (
        <button className="ready-bot" onClick={() => { tap(); file.current?.click() }} disabled={busy || !shopId}>
          <span className="action-ico"><Icon name="upload" size={22} /></span>
          <span className="grow"><b>{busy ? 'Uploading your poster…' : 'Upload my own poster'}</b><small>Made it in Canva, on your phone or with a designer? Add the picture here.</small></span>
          <Icon name="chevron" size={20} />
        </button>
      )}
      {done
        ? <div className="row-between own-poster-done"><b className="ok-text">✓ Poster step is done</b><button className="link-btn" onClick={() => { tap(); onMark(false) }}>Not done yet</button></div>
        : <button className={`btn ${compact ? 'ghost' : 'gold'} big`} onClick={() => { feedbackOk(); onMark(true) }}>✓ Mark this step done</button>}
    </section>
  )
}
