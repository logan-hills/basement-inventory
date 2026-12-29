import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useToast } from '../lib/toast'
import { fmtTime, goLiveNow, myBookingStages, rememberStage, openNow, watchSlots, MINI_SHOW_MIN, type Slot, type Stage } from '../lib/stage'

const LENGTHS = [30, 45, 60, 75, 90]
const lengthText = (m: number) => (m < 60 ? `${m} min` : `${Math.floor(m / 60)} hr${m % 60 ? ` ${m % 60} min` : ''}`)

/**
 * Go live right now: an impromptu mini show on the shared Page. Works whenever nobody else is on and at least
 * 30 minutes are open before the next seller's booking. Books the time from this minute and opens On Air.
 */
export default function GoLiveNow({ liveId = null, title, stageId }: { liveId?: string | null; title: string; stageId?: string }) {
  const navigate = useNavigate()
  const toast = useToast()
  const [stage, setStage] = useState<Pick<Stage, 'id'> | null | undefined>(stageId ? { id: stageId } : undefined)
  const [pages, setPages] = useState<Stage[]>([])
  const [open, setOpen] = useState<{ minutes: number; next: Slot | null; onNow: Slot | null } | null>(null)
  const [len, setLen] = useState(60)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    // The shared Page screen says which Page; anywhere else the seller can pick between the Pages they're on.
    if (stageId) { setStage({ id: stageId }); setOpen(null); return }
    myBookingStages().then(l => { setPages(l); setStage(l[0] ?? null) }, () => setStage(null))
  }, [stageId])
  useEffect(() => {
    if (!stage) return
    let alive = true
    const check = () => openNow(stage.id).then(o => { if (alive) setOpen(o) }, () => null)
    check()
    const t = setInterval(check, 30000)
    // A cancelled or deleted live frees its time this second, so check again right away.
    const stop = watchSlots(stage.id, check)
    return () => { alive = false; clearInterval(t); stop() }
  }, [stage])

  const pagePick = pages.length > 1 && stage && (
    <label>Which Page?
      <select value={stage.id} onChange={e => { rememberStage(e.target.value); setOpen(null); setStage({ id: e.target.value }) }}>
        {pages.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select>
    </label>
  )
  if (!stage || !open) return pagePick || null
  const fits = LENGTHS.filter(m => m <= open.minutes)
  const pick = fits.includes(len) ? len : fits[fits.length - 1] ?? MINI_SHOW_MIN

  async function go() {
    if (!stage) return
    setBusy(true)
    const r = await goLiveNow(stage.id, liveId, title, pick)
    setBusy(false)
    if (r.error || !r.id) { toast(r.error ?? 'Could not book the time', { kind: 'bad' }); return }
    toast(`The Page is yours for ${lengthText(pick)}. Your Go Live key is on its way.`, { kind: 'ok' })
    navigate(`/on-air/${r.id}`)
  }

  if (open.minutes < MINI_SHOW_MIN) {
    return (<>
      {pagePick}
      <p className="muted small">
        {open.onNow ? `${open.onNow.seller_name} is live on the Page until ${fmtTime(open.onNow.ends_at)}.` : open.next ? `${open.next.seller_name} starts at ${fmtTime(open.next.starts_at)}, so there isn’t 30 minutes open right now.` : 'The Page isn’t open right now.'} Go live now needs at least {MINI_SHOW_MIN} minutes open.
      </p>
    </>)
  }
  return (
    <div className="stack tight-gap go-now">
      {pagePick}
      <span className="small"><b className="ok-text">The Page is open right now</b>{open.next ? `, until ${open.next.seller_name} at ${fmtTime(open.next.starts_at)}` : ''}. Go live on the spot for a mini show.</span>
      <div className="row-gap">
        <select aria-label="How long" value={pick} onChange={e => setLen(parseInt(e.target.value, 10))}>
          {fits.map(m => <option key={m} value={m}>{lengthText(m)}</option>)}
        </select>
        <button type="button" className="btn gold" disabled={busy} onClick={go}>{busy ? 'Booking…' : 'Go live now'}</button>
      </div>
    </div>
  )
}
