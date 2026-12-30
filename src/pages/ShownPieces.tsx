import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Link, useParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useSession } from '../lib/session'
import { useToast } from '../lib/toast'
import { scanBoxKeyDown, useQuietKeyboard } from '../lib/scanner'
import { feedbackBad, feedbackOk, tap } from '../lib/feedback'
import { isFree, showLive } from '../lib/liveNumbers'
import { loadLive, type Live, type LiveItem } from '../lib/lives'
import { savePlan, type Plan } from '../lib/planner'
import { binLabel, createBinFromCode, findBin, isBinCode, loadBins, matchBinLoose, type Bin } from '../lib/locations'
import {
  HOME_WHY, findTag, getShownBox, homeBin, isShownCode, loadShownBox, pullSample, pulledForLive, putBack,
  type HomeWhy, type ShopUnit, type ShownPiece,
} from '../lib/shown'
import CameraScanner from '../components/CameraScanner'
import KeyboardButton from '../components/KeyboardButton'
import ReadyBar from '../components/ReadyBar'
import Icon from '../components/Icon'

/* Show one, keep the rest shelved.
   /lives/:id/pull        before the live: pull ONE sample of each Live # into the shown box.
   /lives/:id/leftovers   after packing: scan each unsold sample, see its bin in big letters, scan the bin to put it back.
   /leftovers             the same put-away, for everything in the shown box. */

type Flash = { kind: 'found' | 'extra' | 'miss' | 'info'; title: string; detail: string }

function useScanFocus(ref: React.RefObject<HTMLInputElement | null>) {
  useEffect(() => {
    const refocus = () => { if (!document.querySelector('.sheet-panel')) ref.current?.focus({ preventScroll: true }) }
    refocus()
    const t = window.setInterval(() => {
      const a = document.activeElement
      if (!a || a === document.body || a.tagName === 'BUTTON' || a.tagName === 'A') refocus()
    }, 500)
    return () => clearInterval(t)
  }, [ref])
}

function useCameraPref() {
  const [camera, setCamera] = useState(() => { try { return localStorage.getItem('scanCamera') === 'on' } catch { return false } })
  useEffect(() => { try { localStorage.setItem('scanCamera', camera ? 'on' : 'off') } catch { /* ignore */ } }, [camera])
  return [camera, setCamera] as const
}

function FlashBox({ flash }: { flash: Flash }) {
  return (
    <div className={`audit-flash ${flash.kind}`} role="status">
      <span className="audit-flash-icon" aria-hidden>{flash.kind === 'found' ? '✓' : flash.kind === 'info' ? 'i' : '!'}</span>
      <div><b>{flash.title}</b><span>{flash.detail}</span></div>
    </div>
  )
}

const looksLikeTag = (t: string) => /^\d{4}\W?\d{3,4}$/.test(t.trim())

// =============================================================================================
// Before the live: pull one of each
// =============================================================================================
type Row = { li: LiveItem; shelf: { id: string; tag_code: string; location_id: string | null; code: string | null }[] }

export function PullSamples() {
  const { id } = useParams()
  const { shop } = useSession()
  const toast = useToast()
  const [live, setLive] = useState<Live | null | undefined>(undefined)
  const [rows, setRows] = useState<Row[]>([])
  const [pulled, setPulled] = useState<Record<string, string>>({})
  const [shownId, setShownId] = useState<string | null>(null)
  const [plan, setPlan] = useState<Plan>({})
  const [flash, setFlash] = useState<Flash | null>(null)
  const [code, setCode] = useState('')
  const [camera, setCamera] = useCameraPref()
  const [busy, setBusy] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const quietKb = useQuietKeyboard(inputRef)
  useScanFocus(inputRef)

  const load = useCallback(async () => {
    if (!shop) return
    const [r, box, p] = await Promise.all([
      loadLive(id!).catch(() => null),
      getShownBox(shop.id).catch(() => null),
      supabase.from('lives').select('plan').eq('id', id!).maybeSingle(),
    ])
    setLive(r?.live ?? null)
    setPlan(((p.data as any)?.plan ?? {}) as Plan)
    if (!r || !box) return
    setShownId(box.id)
    const vids = r.items.map(i => i.variant_id)
    const { data } = vids.length
      ? await supabase.from('units').select('id,tag_code,variant_id,location_id, location:locations(code)').in('variant_id', vids).eq('status', 'in_stock').order('tag_code')
      : { data: [] as any[] }
    const byV = new Map<string, Row['shelf']>()
    for (const u of (data ?? []) as any[]) {
      if (u.location_id === box.id) continue
      byV.set(u.variant_id, [...(byV.get(u.variant_id) ?? []), { id: u.id, tag_code: u.tag_code, location_id: u.location_id, code: u.location?.code ?? null }])
    }
    // Walk the shelves in bin order, so pulling is one trip.
    const list = r.items.map(li => ({ li, shelf: byV.get(li.variant_id) ?? [] }))
      .sort((a, b) => (a.shelf[0]?.code ?? 'ZZZ').localeCompare(b.shelf[0]?.code ?? 'ZZZ', undefined, { numeric: true }))
    setRows(list)
    setPulled(await pulledForLive(id!, box.id))
  }, [id, shop])
  useEffect(() => { load() }, [load])

  const need = rows.filter(r => r.shelf.length > 0 || pulled[r.li.variant_id])
  const doneCount = need.filter(r => pulled[r.li.variant_id]).length
  const allDone = need.length > 0 && doneCount === need.length

  // Tick the Get ready step once every Live # has its sample.
  useEffect(() => {
    if (!allDone || plan.ready?.pull || !id) return
    const next = { ...plan, ready: { ...(plan.ready ?? {}), pull: true } }
    setPlan(next)
    savePlan(id, next).catch(() => { /* the step still shows as done here */ })
  }, [allDone, plan, id])

  async function pull(unit: ShopUnit, row: Row) {
    if (!shop || !shownId) return
    const fromCode = unit.location?.code ?? null
    const undo = await pullSample(shop.id, unit, id!, shownId)
    feedbackOk()
    const left = row.shelf.filter(s => s.id !== unit.id).length
    setFlash({ kind: 'found', title: `Pulled #${showLive(row.li.variant.live_number)}`, detail: `${row.li.variant.item.name}${row.li.variant.label !== 'One size' ? ` · ${row.li.variant.label}` : ''}. ${left ? `Leave the other ${left} in ${fromCode ?? 'the bin'}. ` : ''}Set this one in your shown box.` })
    toast(`#${showLive(row.li.variant.live_number)} is in your shown box`, { kind: 'ok', undo: async () => { await undo(); setFlash(null); load() } })
    load()
  }

  async function handle(raw: string) {
    const text = raw.trim()
    if (!text || !shop || busy) return
    setBusy(true)
    try {
      if (isBinCode(text)) { feedbackBad(); setFlash({ kind: 'info', title: 'That\'s a bin label', detail: 'Scan the tag on ONE piece from the bin. Leave the rest on the shelf.' }); return }
      const unit = await findTag(shop.id, text)
      if (!unit) { feedbackBad(); setFlash({ kind: 'miss', title: 'Not one of your tags', detail: `The scanner read "${text}". Try again, or tap Pull one on the list.` }); return }
      const row = rows.find(r => r.li.variant_id === unit.variant.id)
      if (unit.status !== 'in_stock') { feedbackBad(); setFlash({ kind: 'miss', title: `${unit.tag_code} isn't in stock`, detail: `It's marked ${unit.status === 'removed' ? (unit.removed_reason ?? 'removed') : unit.status}. Grab a different tag of #${showLive(unit.variant.live_number)}.` }); return }
      if (unit.location_id === shownId) { feedbackOk(); setFlash({ kind: 'info', title: 'Already in your shown box', detail: `${unit.tag_code} is pulled. Nothing to do.` }); return }
      if (!row) { feedbackBad(); setFlash({ kind: 'extra', title: `#${showLive(unit.variant.live_number)} isn't on tonight's list`, detail: 'Put it back on the shelf, or add it to the live first with Add items.' }); return }
      if (pulled[row.li.variant_id]) {
        feedbackBad()
        setFlash({ kind: 'extra', title: `You already pulled a #${showLive(row.li.variant.live_number)}`, detail: `${pulled[row.li.variant_id]} is your sample. Put this one back so the rest stay on the shelf. One per number keeps you organized.` })
        return
      }
      await pull(unit, row)
    } catch (e: any) { toast(e.message, { kind: 'bad' }) } finally { setBusy(false) }
  }
  function submit(e: FormEvent) { e.preventDefault(); handle(code); setCode('') }

  async function pullOne(row: Row) {
    tap()
    const pick = row.shelf.find(s => s.location_id) ?? row.shelf[0]
    if (!pick || !shop) return
    const unit = await findTag(shop.id, pick.tag_code)
    if (unit) await pull(unit, row).catch(e => toast(e.message, { kind: 'bad' }))
  }

  if (live === undefined) return <div className="skeleton-list"><div /><div /><div /></div>
  if (live === null) return <div className="empty card"><b>That live wasn't found</b><Link className="btn ghost" to="/live">Back to Get ready</Link></div>

  return (
    <div className="stack shown-page">
      <ReadyBar liveId={live.id} step="pull" />
      <div className="audit-head">
        <div>
          <span className="eyebrow light">Pull one of each</span>
          <b>{live.title}</b>
          <span className="small">One sample per Live # goes in your shown box. The rest stay on the shelf.</span>
        </div>
        <div className="audit-progress" aria-label={`${doneCount} of ${need.length} pulled`}>
          <b>{doneCount}<small> of {need.length}</small></b>
          <span>pulled</span>
        </div>
      </div>
      <div className="audit-bar" role="progressbar" aria-valuemin={0} aria-valuemax={need.length} aria-valuenow={doneCount}><span style={{ width: `${need.length ? (doneCount / need.length) * 100 : 0}%` }} /></div>

      <div className="row-gap audit-tools">
        <button className={`btn ${camera ? 'gold' : 'outline-gold'}`} onClick={() => setCamera(c => !c)}>{camera ? 'Stop camera' : 'Use camera'}</button>
        <Link className="btn ghost" to={`/lives/${live.id}`}>Item list</Link>
      </div>
      {camera && <CameraScanner onCode={handle} />}
      <form onSubmit={submit} className="scan-input">
        <input ref={inputRef} {...quietKb.box} value={code} onChange={e => setCode(e.target.value)} onKeyDown={scanBoxKeyDown}
          placeholder="Scan the tag of the one you pull" autoComplete="off" autoCapitalize="characters" enterKeyHint="go" aria-label="Scan or type a tag" />
        <button className="btn primary">Pull it</button>
        <KeyboardButton kb={quietKb} />
      </form>

      {allDone ? (
        <div className="audit-allgood"><span aria-hidden>✓</span><div><b>Every number has its sample</b><span>Your shown box is ready for the live. Everything else is still on the shelf, ready to pack.</span></div></div>
      ) : flash ? <FlashBox flash={flash} /> : (
        <p className="muted audit-hint">Go to the bin shown on each line. Take out just one piece, scan its tag, and set it in your shown box. The list is in bin order, so it's one trip around your shelves.</p>
      )}
      {allDone && <Link className="btn gold big self-start" to={`/lives/${live.id}/ready`}>Back to my steps</Link>}

      {rows.length === 0 && <div className="empty card"><b>Nothing on this live yet</b><span className="muted">Pick what you'll sell first, then pull one of each.</span><Link className="btn gold" to={`/live?for=${live.id}`}>Pick items</Link></div>}
      <div className="stack shown-list">
        {rows.map(r => {
          const tag = pulled[r.li.variant_id]
          const bins = [...new Set(r.shelf.map(s => s.code ?? 'No bin'))]
          return (
            <div key={r.li.id} className={`card shown-row ${tag ? 'done' : ''}`}>
              <span className="live-num">#{showLive(r.li.variant.live_number)}</span>
              <div className="hit-text grow">
                <b>{r.li.variant.item.name}{isFree(r.li.variant.live_number) ? ' 🎁' : ''}</b>
                {r.li.variant.label !== 'One size' && <span className="muted">{r.li.variant.label}</span>}
                <span className={tag ? 'ok-text' : 'gold'}>
                  {tag ? `✓ Pulled ${tag} · ${r.shelf.length} still on the shelf` : r.shelf.length ? `Pull 1 from ${bins[0]}${bins.length > 1 ? ` (also in ${bins.slice(1).join(', ')})` : ''} · ${r.shelf.length} on the shelf` : 'None on the shelf'}
                </span>
              </div>
              {!tag && r.shelf.length > 0 && <button className="btn outline-gold" onClick={() => pullOne(r)}>Pull one</button>}
            </div>
          )
        })}
      </div>
    </div>
  )
}

// =============================================================================================
// After packing: put away leftovers
// =============================================================================================
type Holding = { unit: ShopUnit; home: { bin: Bin; why: HomeWhy } | null }

export function PutAwayLeftovers() {
  const { id: liveId } = useParams()
  const { shop } = useSession()
  const toast = useToast()
  const [live, setLive] = useState<Live | null>(null)
  const [pieces, setPieces] = useState<ShownPiece[] | null>(null)
  const [shownId, setShownId] = useState<string | null>(null)
  const [holding, setHolding] = useState<Holding | null>(null)
  const [wrong, setWrong] = useState<Bin | null>(null)
  const [flash, setFlash] = useState<Flash | null>(null)
  const [bins, setBins] = useState<Bin[]>([])
  const [choose, setChoose] = useState(false)
  const [code, setCode] = useState('')
  const [camera, setCamera] = useCameraPref()
  const [putCount, setPutCount] = useState(0)
  const [busy, setBusy] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const quietKb = useQuietKeyboard(inputRef)
  useScanFocus(inputRef)

  const load = useCallback(async () => {
    if (!shop) return
    const [box, l, b] = await Promise.all([loadShownBox(shop.id), liveId ? loadLive(liveId).catch(() => null) : null, loadBins().catch(() => [])])
    setShownId(box.shownId); setPieces(box.pieces); setLive(l?.live ?? null); setBins(b)
  }, [shop, liveId])
  useEffect(() => { load().catch(e => { toast(e.message, { kind: 'bad' }); setPieces([]) }) }, [load, toast])

  const tonight = useMemo(() => (pieces ?? []).filter(p => liveId && p.pulledFor === liveId), [pieces, liveId])
  const others = useMemo(() => (pieces ?? []).filter(p => !(liveId && p.pulledFor === liveId)), [pieces, liveId])

  async function hold(unit: ShopUnit) {
    const home = await homeBin(unit, shownId)
    feedbackOk()
    setHolding({ unit, home }); setWrong(null); setChoose(!home)
    setFlash(null)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  async function place(bin: Bin) {
    if (!shop || !holding) return
    const u = holding.unit
    const undo = await putBack(shop.id, u, bin.id)
    feedbackOk()
    setFlash({ kind: 'found', title: `Back in ${bin.code}`, detail: `#${showLive(u.variant.live_number)} ${u.variant.item.name} (${u.tag_code}) is home. Scan the next piece.` })
    toast(`${u.tag_code} put away in ${bin.code}`, { kind: 'ok', undo: async () => { await undo(); load() } })
    setHolding(null); setWrong(null); setChoose(false); setPutCount(n => n + 1)
    load()
  }

  async function resolveBin(text: string): Promise<Bin | null> {
    if (!shop) return null
    let bin = isBinCode(text) ? await findBin(text, shop.id) : null
    if (!bin && isBinCode(text)) bin = await createBinFromCode(shop.id, text)
    if (!bin && !looksLikeTag(text)) bin = await matchBinLoose(shop.id, text)
    return bin
  }

  async function handle(raw: string) {
    const text = raw.trim()
    if (!text || !shop || busy) return
    setBusy(true)
    try {
      // A tag: what is it, and where does it go?
      if (looksLikeTag(text) || !isBinCode(text)) {
        const unit = await findTag(shop.id, text)
        if (unit) {
          if (unit.status === 'in_stock') { await hold(unit); return }
          feedbackBad()
          const sold = ['reserved', 'picked', 'packed', 'shipped'].includes(unit.status)
          setFlash(sold
            ? { kind: 'extra', title: `${unit.tag_code} sold!`, detail: `This piece belongs in a buyer's box, not back on the shelf. Open Pick and pack to see whose.` }
            : { kind: 'miss', title: `${unit.tag_code} is marked ${unit.removed_reason ?? 'removed'}`, detail: 'Found it? Open Damaged and tap Put back first.' })
          return
        }
      }
      // A bin label.
      const bin = await resolveBin(text)
      if (!bin) { feedbackBad(); setFlash({ kind: 'miss', title: 'Not one of your tags or bins', detail: `The scanner read "${text}". Try again, or type the tag code.` }); return }
      if (!holding) { feedbackBad(); setFlash({ kind: 'info', title: 'Scan the piece first', detail: `Scan the tag on the leftover piece, then we'll tell you its bin. Then scan ${bin.code}.` }); return }
      if (!holding.home || bin.id === holding.home.bin.id) { await place(bin); return }
      feedbackBad()
      setWrong(bin)
    } catch (e: any) { toast(e.message, { kind: 'bad' }) } finally { setBusy(false) }
  }
  function submit(e: FormEvent) { e.preventDefault(); handle(code); setCode('') }

  const empty = pieces != null && pieces.length === 0
  const back = liveId ? `/lives/${liveId}` : '/orders'

  return (
    <div className="stack shown-page">
      <Link to={back} className="back-link">‹ {liveId ? (live?.title ?? 'This live') : 'Pick and pack'}</Link>
      <div className="audit-head">
        <div>
          <span className="eyebrow light">After the live</span>
          <b>Put away leftovers</b>
          <span className="small">Scan a piece from your shown box. We'll tell you its bin. Scan the bin to put it back.</span>
        </div>
        <div className="audit-progress" aria-label={`${pieces?.length ?? 0} left in the shown box`}>
          <b>{pieces?.length ?? '…'}</b>
          <span>left in the box</span>
        </div>
      </div>

      <div className="row-gap audit-tools">
        <button className={`btn ${camera ? 'gold' : 'outline-gold'}`} onClick={() => setCamera(c => !c)}>{camera ? 'Stop camera' : 'Use camera'}</button>
      </div>
      {camera && <CameraScanner onCode={handle} />}
      <form onSubmit={submit} className="scan-input">
        <input ref={inputRef} {...quietKb.box} value={code} onChange={e => setCode(e.target.value)} onKeyDown={scanBoxKeyDown}
          placeholder={holding ? `Now scan the bin label${holding.home ? `, ${holding.home.bin.code}` : ''}` : 'Scan the tag on a leftover piece'} autoComplete="off" autoCapitalize="characters" enterKeyHint="go" aria-label="Scan or type a tag or bin label" />
        <button className="btn primary">Go</button>
        <KeyboardButton kb={quietKb} />
      </form>

      {holding ? (
        <section className={`shown-home ${wrong ? 'wrong' : ''}`} aria-live="polite">
          <span className="shown-kicker">#{showLive(holding.unit.variant.live_number)} · {holding.unit.variant.item.name}{holding.unit.variant.label !== 'One size' ? ` · ${holding.unit.variant.label}` : ''} · tag {holding.unit.tag_code}</span>
          {wrong && holding.home ? (
            <>
              <b className="shown-big">Wrong bin!</b>
              <span className="shown-why">This piece goes in <b className="mono">{holding.home.bin.code}</b>, not {wrong.code}.</span>
              <div className="row-gap">
                <button className="btn glass big" onClick={() => setWrong(null)}>OK, I'll find {holding.home.bin.code}</button>
                <button className="btn ghost" onClick={() => place(wrong)}>Put it in {wrong.code} anyway</button>
              </div>
            </>
          ) : holding.home ? (
            <>
              <span className="shown-goes">Goes back in</span>
              <b className="shown-big mono">{holding.home.bin.code}</b>
              {holding.home.bin.name && holding.home.bin.name !== holding.home.bin.code && <span className="shown-name">{holding.home.bin.name}</span>}
              <span className="shown-why">{HOME_WHY[holding.home.why]} Scan its label to put it back.</span>
              <div className="row-gap">
                <button className="btn primary" onClick={() => place(holding.home!.bin)}>Label won't scan? Put it in {holding.home.bin.code}</button>
                <button className="btn ghost" onClick={() => setChoose(c => !c)}>A different bin</button>
                <button className="btn ghost" onClick={() => setHolding(null)}>Cancel</button>
              </div>
            </>
          ) : (
            <>
              <span className="shown-goes">Which bin?</span>
              <b className="shown-big">No bin on file</b>
              <span className="shown-why">This piece was never put in a bin. Scan any bin label to put it there, or choose one below.</span>
              <button className="btn ghost self-start" onClick={() => setHolding(null)}>Cancel</button>
            </>
          )}
          {choose && (
            <div className="shown-choose">
              <label className="field">Choose a bin
                <select defaultValue="" onChange={e => { const b = bins.find(x => x.id === e.target.value); if (b) place(b) }}>
                  <option value="" disabled>Pick a bin…</option>
                  {bins.map(b => <option key={b.id} value={b.id}>{binLabel(b)}</option>)}
                </select>
              </label>
            </div>
          )}
        </section>
      ) : flash ? <FlashBox flash={flash} /> : empty ? (
        <div className="audit-allgood"><span aria-hidden>✓</span><div><b>{putCount ? 'All put away!' : 'Your shown box is empty'}</b><span>{putCount ? `${putCount} piece${putCount === 1 ? ' is' : 's are'} back in ${putCount === 1 ? 'its bin' : 'their bins'}. Your shelves match your app.` : 'Pulled pieces by hand, without scanning? Scan each leftover piece anyway. We\'ll still tell you its bin.'}</span></div></div>
      ) : (
        <p className="muted audit-hint">Pick up any piece from your shown box and scan its tag. Its bin shows up in big letters. Walk it over, scan the bin label, and it's home. Just that one piece moves; the rest of its Live # stays put.</p>
      )}

      {pieces == null ? <p className="muted">Loading your shown box…</p> : (
        <>
          {tonight.length > 0 && <PieceList title="From this live" list={tonight} onPick={u => { tap(); hold(u) }} holdingId={holding?.unit.id} />}
          {others.length > 0 && <PieceList title={liveId ? 'Also in your shown box' : 'In your shown box'} list={others} onPick={u => { tap(); hold(u) }} holdingId={holding?.unit.id} />}
        </>
      )}
      {!holding && empty && putCount > 0 && <Link className="btn gold big self-start" to={back}>Done</Link>}
    </div>
  )
}

function PieceList({ title, list, onPick, holdingId }: { title: string; list: ShownPiece[]; onPick: (u: ShopUnit) => void; holdingId?: string }) {
  return (
    <section className="stack">
      <h2 className="audit-h">{title} <span className="audit-count">{list.length}</span></h2>
      <p className="muted small">Tag won't scan? Tap the piece.</p>
      {list.map(p => (
        <button key={p.id} className={`card shown-row as-button ${holdingId === p.id ? 'on' : ''}`} onClick={() => onPick(p)}>
          <span className="live-num">#{showLive(p.variant.live_number)}</span>
          <span className="hit-text grow">
            <b>{p.variant.item.name}</b>
            <span className="muted">{p.variant.label !== 'One size' ? `${p.variant.label} · ` : ''}tag <span className="mono">{p.tag_code}</span></span>
            <span className="gold">{p.fromCode && !isShownCode(p.fromCode) ? `Came from ${p.fromCode}` : 'Bin: we\'ll check'}</span>
          </span>
          <Icon name="chevron" size={20} />
        </button>
      ))}
    </section>
  )
}
