import { useEffect, useState } from 'react'
import Sheet from './Sheet'
import LiveForm from './LiveForm'
import { useSession } from '../lib/session'
import { useToast } from '../lib/toast'
import { durationText, loadLive, type Live } from '../lib/lives'
import { fitLives, fmtDay, fmtTime, livesWithoutSlot, myBookingStages, putOnShared, rememberStage, type Fit, type PlannedLive, type Stage } from '../lib/stage'

/**
 * Shows up only when the seller has planned lives with no time on the shared calendar. One button books every open
 * one, repeats included. Lives whose time is taken are listed, never moved or dropped: the seller picks a new time.
 * `watch` = the page's own list; when it changes, this checks again.
 */
export default function SharedSync({ onChange, onList, watch }: { onChange: () => void; onList?: (ids: Set<string>) => void; watch?: unknown }) {
  const { shop, isTeam } = useSession()
  const toast = useToast()
  const [missing, setMissing] = useState<PlannedLive[]>([])
  const [pages, setPages] = useState<Stage[]>([])
  const [stageId, setStageId] = useState('')
  const [open, setOpen] = useState(false)
  const [fits, setFits] = useState<Fit[] | null>(null)
  const [err, setErr] = useState('')
  const [done, setDone] = useState<number | null>(null)
  const [editing, setEditing] = useState<Live | null>(null)
  const [n, setN] = useState(0)
  const shopId = shop?.id

  useEffect(() => {
    if (!shopId || isTeam) return
    let alive = true
    Promise.all([livesWithoutSlot(shopId), myBookingStages()]).then(([l, p]) => {
      if (!alive) return
      const list = p.length ? l : []
      setMissing(list); setPages(p); setStageId(s => p.some(x => x.id === s) ? s : p[0]?.id ?? '')
      onList?.(new Set(list.map(x => x.id)))
    }, () => null) // no internet: the page itself already says so
    return () => { alive = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shopId, isTeam, watch, n])

  useEffect(() => {
    if (!open || !stageId || done !== null) return
    let alive = true
    setErr('')
    fitLives(stageId, missing).then(f => { if (alive) setFits(f) }, () => { if (alive) setErr("We couldn't reach the shared calendar. Check your internet and try again.") })
    return () => { alive = false }
  }, [open, stageId, missing, done])

  const ready = (fits ?? []).filter(f => f.state === 'open' || f.state === 'mine')
  const stuck = (fits ?? []).filter(f => f.state === 'taken' || f.state === 'odd')
  const resized = ready.filter(f => f.minutes !== f.live.duration_min)

  async function bookAll() {
    let ok = 0, why = ''
    setDone(0)
    for (const f of ready) {
      const e = await putOnShared(stageId, f).catch(() => 'The internet dropped. Try again.')
      if (e) why = e; else setDone(++ok)
    }
    setDone(null); setFits(null); setN(x => x + 1); onChange()
    if (ok) toast(`${ok} live${ok === 1 ? ' is' : 's are'} on the shared calendar now`, { kind: 'ok' })
    if (ok < ready.length) toast(`${ready.length - ok} didn't go through. ${why}`, { kind: 'bad' })
    else if (!stuck.length) setOpen(false)
  }
  async function newTime(id: string) {
    const r = await loadLive(id).catch(() => null)
    if (!r) { toast("We couldn't open that live. Try again.", { kind: 'bad' }); return }
    setOpen(false); setEditing(r.live)
  }

  if (!missing.length && !open && !editing) return null
  const count = missing.length
  return (
    <>
      {count > 0 && (
        <section className="card stack tight-gap sync-card" aria-label="Shared calendar">
          <b>{count === 1 ? '1 planned live isn’t' : `${count} planned lives aren’t`} on the shared calendar yet</b>
          <span className="muted">Until they are, another seller can book those times.</span>
          <button className="btn gold self-start" onClick={() => { setFits(null); setOpen(true) }}>Put {count === 1 ? 'it' : 'them'} on the shared calendar</button>
        </section>
      )}
      <Sheet open={open} onClose={() => { if (done === null) setOpen(false) }} title="Add to the shared calendar">
        <div className="stack">
          {pages.length > 1 && (
            <label>Which Page?
              <select value={stageId} disabled={done !== null} onChange={e => { rememberStage(e.target.value); setFits(null); setStageId(e.target.value) }}>
                {pages.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </label>
          )}
          {err && <p className="warn-box">{err}</p>}
          {!fits && !err && <p className="muted">Checking the shared calendar…</p>}
          {ready.length > 0 && (
            <div className="stack tight-gap">
              <b className="ok-text">✓ {ready.length} {ready.length === 1 ? 'time is' : 'times are'} open</b>
              <div className="sync-list">
                {ready.map(f => <span key={f.live.id} className="taken-row"><b>{f.live.title}</b><br />{fmtDay(f.live.starts_at)}, {fmtTime(f.live.starts_at)} · {durationText(f.minutes)}{f.minutes !== f.live.duration_min ? ` (was ${durationText(f.live.duration_min)})` : ''}</span>)}
              </div>
              {resized.length > 0 && <p className="muted small">Shared Page lives run 30 minutes to 1.5 hours in half-hour steps, so {resized.length === 1 ? 'one live gets' : `${resized.length} lives get`} a new length. Show going great? In the last 30 minutes of your live, you can extend it if nobody is booked after you.</p>}
              <button className="btn primary big" disabled={done !== null} onClick={bookAll}>{done !== null ? `Booking ${done} of ${ready.length}…` : ready.length === 1 ? 'Book this live' : `Book all ${ready.length} lives`}</button>
            </div>
          )}
          {stuck.length > 0 && (
            <div className="stack tight-gap">
              <b>{stuck.length} need{stuck.length === 1 ? 's' : ''} a new time</b>
              <span className="muted small">Nothing happens to these until you choose.</span>
              <div className="sync-list">
                {stuck.map(f => (
                  <div key={f.live.id} className="taken-row row-between">
                    <span><b>{f.live.title}</b><br />{fmtDay(f.live.starts_at)}, {fmtTime(f.live.starts_at)}<br /><span className="muted">{f.state === 'odd' ? 'Shared lives start on the hour or the half hour' : `Taken by ${f.by}`}</span></span>
                    <button className="btn ghost small" disabled={done !== null} onClick={() => newTime(f.live.id)}>Change time</button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </Sheet>
      <LiveForm open={!!editing} live={editing} onClose={() => setEditing(null)} onSaved={() => { setN(x => x + 1); onChange() }} />
    </>
  )
}
