import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useSession } from '../lib/session'
import { useToast } from '../lib/toast'
import { scanBoxKeyDown, useQuietKeyboard, useScanQueue } from '../lib/scanner'
import { feedbackBad, feedbackOk, tap } from '../lib/feedback'
import { money } from '../lib/data'
import { showLive } from '../lib/liveNumbers'
import CameraScanner from '../components/CameraScanner'
import KeyboardButton from '../components/KeyboardButton'
import Sheet from '../components/Sheet'
import { allPages, batches, createBinFromCode, findBin, isBinCode, loadBins, matchBinLoose, moveUnit, moveUnitsTogether, normalizeBinCode, type Bin } from '../lib/locations'
import {
  AUDIT_EVERY_DAYS, auditOrder, clearProgress, countedWhen, findShopUnit, isDue, loadBinAudits, loadBinContents, loadLastAudits,
  loadProgress, nextDue, saveAudit, saveProgress, type AuditExtra, type AuditGroup, type AuditResult, type LastAudit,
} from '../lib/audit'

/** Bin audit: /audit picks a bin, /audit/:id counts it. */
export default function BinAudit() {
  const { id } = useParams()
  return id ? <CountBin key={id} binId={id} /> : <ChooseBin />
}

// ---------------------------------------------------------------------------------------------
// Shared: keep the scan box focused so a USB / Bluetooth scanner's typing always lands in it.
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

// ---------------------------------------------------------------------------------------------
// Step 1: which bin? Scan its label, or tap one from the "due for a count" list.
function ChooseBin() {
  const { shop } = useSession()
  const toast = useToast()
  const navigate = useNavigate()
  const [bins, setBins] = useState<Bin[] | null>(null)
  const [counts, setCounts] = useState<Record<string, number>>({})
  const [last, setLast] = useState<Record<string, LastAudit>>({})
  const [code, setCode] = useState('')
  const [camera, setCamera] = useCameraPref()
  const [showAll, setShowAll] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const quietKb = useQuietKeyboard(inputRef)
  useScanFocus(inputRef)

  useEffect(() => {
    Promise.all([
      loadBins(),
      allPages(() => supabase.from('units').select('location_id').eq('status', 'in_stock').not('location_id', 'is', null).order('id')),
      loadLastAudits(),
    ]).then(([b, u, l]) => {
      const c: Record<string, number> = {}
      for (const row of (u.data ?? []) as any[]) c[row.location_id] = (c[row.location_id] ?? 0) + 1
      setBins(b); setCounts(c); setLast(l)
    }).catch(e => { toast(e.message, { kind: 'bad' }); setBins([]) })
  }, [toast])

  const open = useScanQueue(openCode, code => { feedbackBad(); toast(`${code} didn't go through. Check your internet and scan it again.`, { kind: 'bad' }) })
  async function openCode(raw: string) {
    const text = raw.trim()
    if (!text || !shop) return
    let bin = isBinCode(text) ? await findBin(text, shop.id) : null
    if (!bin && isBinCode(text)) bin = await createBinFromCode(shop.id, text)
    if (!bin) bin = await matchBinLoose(shop.id, text)
    if (!bin) {
      feedbackBad()
      toast(/^\d{4}-\d/.test(text) ? 'That\'s an item tag. Scan the bin\'s label first, then the tags inside it.' : `"${text}" isn't one of your bin labels. Try again, or tap the bin below.`, { kind: 'bad' })
      return
    }
    feedbackOk()
    navigate(`/audit/${bin.id}`)
  }
  function submit(e: FormEvent) { e.preventDefault(); open(code); setCode('') }

  const ordered = useMemo(() => auditOrder(bins ?? [], last, counts), [bins, last, counts])
  const due = ordered.filter(b => isDue(last[b.id]) && ((counts[b.id] ?? 0) > 0 || last[b.id]))
  const shown = showAll ? ordered : due
  const upToDate = ordered.filter(b => !isDue(last[b.id])).length

  return (
    <div className="stack wide-gap audit-page">
      <Link to="/locations" className="back-link">‹ Warehouse</Link>
      <div className="page-head">
        <div><span className="eyebrow">Stock</span><h1>Bin audit</h1></div>
        <button className={`btn ${camera ? 'gold' : 'outline-gold'}`} onClick={() => setCamera(c => !c)}>{camera ? 'Stop camera' : 'Use camera'}</button>
      </div>
      <p className="audit-lead">Count one bin at a time. Scan the bin's label, then scan every tag inside. We'll show you what's there, what's missing and what doesn't belong.</p>

      {camera && <CameraScanner onCode={open} />}
      <form onSubmit={submit} className="scan-input">
        <input ref={inputRef} {...quietKb.box} value={code} onChange={e => setCode(e.target.value)} onKeyDown={scanBoxKeyDown}
          placeholder="Scan the bin label, like BIN-004" autoComplete="off" autoCapitalize="characters" enterKeyHint="go" aria-label="Scan or type a bin label" />
        <button className="btn primary">Start</button>
        <KeyboardButton kb={quietKb} />
      </form>

      <section className="stack">
        <div className="row-gap audit-list-head">
          <h2>{showAll ? 'All your bins' : 'Due for a count'}</h2>
          {bins && bins.length > 0 && <button className="link-btn" onClick={() => setShowAll(s => !s)}>{showAll ? 'Show only bins that are due' : `Show all ${bins.length} bins`}</button>}
        </div>
        {bins == null ? <p className="muted">Loading your bins…</p>
          : bins.length === 0 ? (
            <div className="empty card"><b>No bins yet</b><span className="muted">Make a bin in Warehouse and put some stock in it first. Then come back to count it.</span><Link className="btn primary" to="/locations">Open Warehouse</Link></div>
          ) : shown.length === 0 ? (
            <div className="audit-allgood"><span aria-hidden>✓</span><div><b>Every bin is up to date</b><span>Each bin with stock was counted in the last {AUDIT_EVERY_DAYS} days. Nice work.</span></div></div>
          ) : (
            <div className="audit-bins">
              {shown.map(b => {
                const l = last[b.id]
                const n = counts[b.id] ?? 0
                const dueNow = isDue(l)
                return (
                  <button key={b.id} className={`audit-bin ${dueNow ? 'due' : 'ok'}`} onClick={() => { tap(); navigate(`/audit/${b.id}`) }}>
                    <span className="audit-bin-code mono">{b.code}</span>
                    <b className="audit-bin-name">{b.name}</b>
                    <span className="muted">{n} piece{n === 1 ? '' : 's'}</span>
                    <span className={`audit-badge ${dueNow ? 'due' : 'ok'}`}>{dueNow ? (l ? `Due · ${countedWhen(l).toLowerCase()}` : 'Never counted') : countedWhen(l)}</span>
                    {l && (l.result.missing ?? 0) > 0 && <span className="small danger-text">{l.result.missing} missing last time</span>}
                  </button>
                )
              })}
            </div>
          )}
        {!showAll && upToDate > 0 && <p className="muted small">{upToDate} bin{upToDate === 1 ? ' is' : 's are'} up to date (counted in the last {AUDIT_EVERY_DAYS} days).</p>}
      </section>
    </div>
  )
}

// ---------------------------------------------------------------------------------------------
// Step 2: count the bin.
type Flash =
  | { kind: 'found'; title: string; detail: string; photo?: string | null }
  | { kind: 'again'; title: string; detail: string }
  | { kind: 'extra'; title: string; detail: string }
  | { kind: 'miss'; title: string; detail: string }
  | { kind: 'info'; title: string; detail: string }

type MissingChoice = 'later' | 'Missing' | 'Damaged'

const cleanTag = (code: string) => code.trim().toUpperCase().replace(/^(\d{4})[^0-9A-Z]+(\d{3,4})$/, '$1-$2')

function CountBin({ binId }: { binId: string }) {
  const { shop } = useSession()
  const toast = useToast()
  const navigate = useNavigate()
  const [bin, setBin] = useState<Bin | null>(null)
  const [gone, setGone] = useState(false)
  const [groups, setGroups] = useState<AuditGroup[] | null>(null)
  const [found, setFound] = useState<Set<string>>(new Set())
  const [extras, setExtras] = useState<AuditExtra[]>([])
  const [movedIn, setMovedIn] = useState<Set<string>>(new Set())
  const [flash, setFlash] = useState<Flash | null>(null)
  const [code, setCode] = useState('')
  const [camera, setCamera] = useCameraPref()
  const [history, setHistory] = useState<LastAudit[]>([])
  const [finishing, setFinishing] = useState(false)
  const [choices, setChoices] = useState<Record<string, MissingChoice>>({})
  const [moveExtra, setMoveExtra] = useState<Record<string, boolean>>({})
  const [saving, setSaving] = useState(false)
  const [done, setDone] = useState<(AuditResult & { at: string }) | null>(null)
  const [nextBin, setNextBin] = useState<Bin | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const quietKb = useQuietKeyboard(inputRef)
  useScanFocus(inputRef)

  const load = useCallback(async () => {
    const { data: b, error } = await supabase.from('locations').select('id,code,name,aisle,section,level,bin_no').eq('id', binId).maybeSingle()
    // Deleted, or a link that isn't one of your bins.
    if (!b && (!error || error.code === '22P02')) { setGone(true); return [] }
    if (error) throw error
    setBin(b as Bin)
    const g = await loadBinContents(binId)
    setGroups(g)
    setHistory(await loadBinAudits(binId, 3))
    return g
  }, [binId])

  // Load, then pick up a count that was started earlier (a phone call, a reload).
  useEffect(() => {
    let live = true
    load().then(async g => {
      const saved = loadProgress(binId)
      if (!live || !saved || !shop) return
      const ids = new Set(g.flatMap(x => x.units.map(u => u.id)))
      const f = saved.found.filter(id => ids.has(id))
      const ex = (await Promise.all(saved.extras.map(c => findShopUnit(shop.id, c)))).filter(Boolean) as AuditExtra[]
      if (!live || (!f.length && !ex.length)) return
      setFound(new Set(f))
      setExtras(ex.filter(x => x.location_id !== binId))
      toast(`Picked up where you left off: ${f.length} found so far`)
    }).catch(e => toast(e.message, { kind: 'bad' }))
    return () => { live = false }
  }, [load, binId, shop, toast])

  useEffect(() => { if (groups) saveProgress(binId, [...found], extras.map(x => x.tag_code)) }, [found, extras, groups, binId])

  const units = useMemo(() => (groups ?? []).flatMap(g => g.units.map(u => ({ u, g }))), [groups])
  const byCode = useMemo(() => new Map(units.map(x => [x.u.tag_code.toUpperCase(), x])), [units])
  const expected = units.length
  const foundCount = units.filter(x => found.has(x.u.id)).length
  const missingUnits = units.filter(x => !found.has(x.u.id))
  const pct = expected ? Math.round((foundCount / expected) * 100) : 100

  function markFound(id: string, on = true) {
    setFound(s => { const n = new Set(s); if (on) n.add(id); else n.delete(id); return n })
  }

  const handle = useScanQueue(readScan, code => { feedbackBad(); toast(`${code} didn't go through. Check your internet and scan it again.`, { kind: 'bad' }) })
  async function readScan(raw: string) {
    const text = raw.trim()
    if (!text || !shop || !bin) return
    const upper = text.toUpperCase()

    // A bin label: this bin, or a different one.
    const asBin = normalizeBinCode(upper)
    if (asBin) {
      if (asBin === bin.code) setFlash({ kind: 'info', title: `This is ${bin.code}`, detail: 'Good. Now scan each tag inside it.' })
      else { feedbackBad(); setFlash({ kind: 'info', title: `That's ${asBin}, a different bin`, detail: `Finish counting ${bin.code} first. Then tap "Count the next bin".` }) }
      return
    }
    if (/^\d{3,4}$/.test(upper)) {
      feedbackBad()
      setFlash({ kind: 'miss', title: 'Scan the tag, not the Live #', detail: 'Each piece has its own tag, like 2447-001. Scan or type the whole tag so every piece is counted once.' })
      return
    }

    const tag = cleanTag(upper)
    const hit = byCode.get(tag)
    if (hit) {
      if (found.has(hit.u.id)) {
        setFlash({ kind: 'again', title: 'Already counted', detail: `${hit.u.tag_code} · ${hit.g.name} was scanned already. No need to scan it twice.` })
        return
      }
      markFound(hit.u.id)
      feedbackOk()
      const inGroup = hit.g.units.filter(u => u.id === hit.u.id || found.has(u.id)).length
      setFlash({ kind: 'found', title: `Found · #${showLive(hit.g.live)}`, detail: `${hit.g.name}${hit.g.label && hit.g.label !== 'Default' ? ` · ${hit.g.label}` : ''} · ${inGroup} of ${hit.g.units.length} found`, photo: hit.g.photo })
      return
    }
    if (extras.some(x => x.tag_code.toUpperCase() === tag)) {
      setFlash({ kind: 'again', title: 'Already on the extras list', detail: `${tag} is already listed below as not belonging here.` })
      return
    }

    const u = await findShopUnit(shop.id, tag)
    if (!u) {
      // It may be a bin label the scanner typed oddly.
      const loose = await matchBinLoose(shop.id, text)
      feedbackBad()
      if (loose) setFlash({ kind: 'info', title: loose.id === bin.id ? `This is ${bin.code}` : `That's ${loose.code}, a different bin`, detail: loose.id === bin.id ? 'Now scan each tag inside it.' : `Finish counting ${bin.code} first.` })
      else setFlash({ kind: 'miss', title: 'Not a tag in your shop', detail: `The scanner sent "${text}". Check the tag, or type it in the box.` })
      return
    }
    if (u.status === 'in_stock' && u.location_id === bin.id) {
      // It was put away in this bin after the count started: add it to the list and count it.
      const g = await loadBinContents(binId)
      setGroups(g)
      markFound(u.id)
      feedbackOk()
      setFlash({ kind: 'found', title: `Found · #${showLive(u.variant.live_number)}`, detail: `${u.variant.item.name} · just put away here` })
      return
    }
    feedbackBad()
    setExtras(x => [u, ...x])
    setMoveExtra(m => ({ ...m, [u.id]: u.status === 'in_stock' }))
    const where = u.status !== 'in_stock'
      ? (u.status === 'removed' ? `It was taken out of stock (${u.removed_reason ?? 'removed'}).` : 'It was sold. It belongs in a buyer\'s box.')
      : u.location ? `The app has it in ${u.location.code}${u.location.name && u.location.name !== u.location.code ? ` (${u.location.name})` : ''}.` : 'It has no bin yet.'
    setFlash({ kind: 'extra', title: `Doesn't belong here · #${showLive(u.variant.live_number)}`, detail: `${u.tag_code} · ${u.variant.item.name}. ${where}` })
  }

  function submit(e: FormEvent) { e.preventDefault(); handle(code); setCode('') }

  async function moveHere(u: AuditExtra) {
    if (!shop || !bin) return
    try {
      if (u.status === 'removed') {
        // Found after all: back in stock, in this bin.
        const { error } = await supabase.from('units').update({ status: 'in_stock', removed_reason: null, removed_note: null, removed_at: null, location_id: bin.id }).eq('id', u.id).eq('status', 'removed')
        if (error) throw error
        await supabase.from('movements').insert({ shop_id: shop.id, unit_id: u.id, from_location: u.location_id, to_location: bin.id, action: 'restore' })
        toast(`${u.tag_code} is back in stock, in ${bin.code}`, { kind: 'ok' })
      } else {
        const from = await moveUnit(shop.id, u.id, bin.id)
        toast(`${u.tag_code} moved into ${bin.code}`, { undo: async () => { await moveUnit(shop.id, u.id, from); setMovedIn(s => { const n = new Set(s); n.delete(u.id); return n }) } })
      }
      tap()
      setMovedIn(s => new Set(s).add(u.id))
    } catch (e: any) { toast(e.message ?? 'That didn\'t save. Check your internet and try again.', { kind: 'bad' }) }
  }

  function openFinish() {
    setChoices(c => Object.fromEntries(missingUnits.map(x => [x.u.id, c[x.u.id] ?? 'later'])))
    setFinishing(true)
  }

  async function finish() {
    if (!shop || !bin) return
    setSaving(true)
    try {
      const marked = (reason: MissingChoice) => missingUnits.filter(x => choices[x.u.id] === reason).map(x => x.u.id)
      for (const reason of ['Missing', 'Damaged'] as const) {
        const ids = marked(reason)
        if (!ids.length) continue
        for (const part of batches(ids)) {
          const { error } = await supabase.from('units').update({ status: 'removed', removed_reason: reason, removed_note: `Bin audit of ${bin.code}`, removed_at: new Date().toISOString() }).in('id', part).eq('status', 'in_stock')
          if (error) throw error
          await supabase.from('movements').insert(part.map(id => ({ shop_id: shop.id, unit_id: id, from_location: bin.id, action: `damage_out:${reason}` })))
        }
      }
      const toMove = extras.filter(x => x.status === 'in_stock' && !movedIn.has(x.id) && moveExtra[x.id])
      if (toMove.length) await moveUnitsTogether(shop.id, toMove.map(x => ({ id: x.id, tag_code: x.tag_code, location_id: x.location_id, location: x.location ? { code: x.location.code } : null })), bin.id)
      const result: AuditResult = {
        expected, found: foundCount, missing: missingUnits.length, extra: extras.length,
        movedIn: movedIn.size + toMove.length, markedMissing: marked('Missing').length, markedDamaged: marked('Damaged').length,
      }
      await saveAudit(shop.id, bin.id, result)
      clearProgress(bin.id)
      feedbackOk()
      setFinishing(false)
      setDone({ ...result, at: new Date().toISOString() })
      window.scrollTo(0, 0)
      // Suggest the next bin that's due.
      const [bins, last, u] = await Promise.all([loadBins(), loadLastAudits(), allPages(() => supabase.from('units').select('location_id').eq('status', 'in_stock').not('location_id', 'is', null).order('id'))])
      const c: Record<string, number> = {}
      for (const row of (u.data ?? []) as any[]) c[row.location_id] = (c[row.location_id] ?? 0) + 1
      setNextBin(auditOrder(bins.filter(b => b.id !== bin.id), last, c).find(b => isDue(last[b.id]) && (c[b.id] ?? 0) > 0) ?? null)
    } catch (e: any) {
      toast(e.message ?? 'That didn\'t save. Check your internet and tap Save again.', { kind: 'bad' })
    }
    setSaving(false)
  }

  function startOver() {
    setFound(new Set()); setExtras([]); setMovedIn(new Set()); setFlash(null); clearProgress(binId)
    toast('Starting this count over')
  }

  if (gone) return <div className="empty card"><b>That bin isn't here anymore</b><span className="muted">It may have been deleted. Pick another bin to count.</span><Link to="/audit" className="btn ghost">Bin audit</Link></div>
  if (!bin || !groups) return <p className="muted">Loading the bin…</p>

  if (done) {
    const clean = done.missing === 0 && done.extra === 0
    return (
      <div className="stack wide-gap audit-page">
        <div className="audit-done">
          <span className="stow-check" aria-hidden>✓</span>
          <div>
            <span className="eyebrow light">Bin audit saved</span>
            <b>{bin.code} is counted</b>
            <span>{clean ? 'Everything was right where it should be. Beautiful.' : `${done.found} of ${done.expected} found${done.extra ? `, ${done.extra} extra` : ''}.`}</span>
          </div>
        </div>
        <div className="stat-grid three">
          <div className="stat"><span>Found</span><b className="gold">{done.found}/{done.expected}</b></div>
          <div className="stat"><span>Missing</span><b className={done.missing ? 'danger-text' : ''}>{done.missing}</b></div>
          <div className="stat"><span>Moved in</span><b>{done.movedIn}</b></div>
        </div>
        {(done.markedMissing > 0 || done.markedDamaged > 0) && (
          <p className="muted">{done.markedMissing + done.markedDamaged} piece{done.markedMissing + done.markedDamaged === 1 ? ' was' : 's were'} taken out of stock. If one turns up, open <Link to="/damaged">Damaged</Link> and tap Put back.</p>
        )}
        {done.missing - done.markedMissing - done.markedDamaged > 0 && (
          <p className="muted">{done.missing - done.markedMissing - done.markedDamaged} missing piece{done.missing - done.markedMissing - done.markedDamaged === 1 ? ' is' : 's are'} still in stock so you can look for {done.missing - done.markedMissing - done.markedDamaged === 1 ? 'it' : 'them'}. Count this bin again once you've looked.</p>
        )}
        <p className="muted">Next count for this bin is due around <b className="gold">{nextDue(done.at)}</b>.</p>
        <div className="audit-done-actions">
          {nextBin && <button className="btn primary big" onClick={() => navigate(`/audit/${nextBin.id}`)}>Count the next bin: {nextBin.code}</button>}
          <Link className="btn outline-gold big" to="/audit">Choose another bin</Link>
          <Link className="btn ghost big" to={`/bin/${bin.id}`}>See what's in {bin.code}</Link>
        </div>
      </div>
    )
  }

  const open = groups.filter(g => g.units.some(u => !found.has(u.id)))
  const complete = groups.filter(g => g.units.every(u => found.has(u.id)))

  return (
    <div className="stack audit-page">
      <Link to="/audit" className="back-link">‹ Bin audit</Link>
      <div className="audit-head">
        <div>
          <span className="eyebrow light">Counting bin</span>
          <b className="mono">{bin.code}</b>
          {bin.name && bin.name !== bin.code && <span>{bin.name}</span>}
          <span className="small">{history[0] ? `Last count: ${countedWhen(history[0]).replace('Counted ', '')}` : 'First count for this bin'}</span>
        </div>
        <div className="audit-progress" aria-label={`${foundCount} of ${expected} found`}>
          <b>{foundCount}<small> of {expected}</small></b>
          <span>found</span>
        </div>
      </div>
      <div className="audit-bar" role="progressbar" aria-valuemin={0} aria-valuemax={expected} aria-valuenow={foundCount}><span style={{ width: `${pct}%` }} /></div>

      <div className="row-gap audit-tools">
        <button className={`btn ${camera ? 'gold' : 'outline-gold'}`} onClick={() => setCamera(c => !c)}>{camera ? 'Stop camera' : 'Use camera'}</button>
        <button className="btn primary" onClick={openFinish}>Finish count</button>
      </div>
      {camera && <CameraScanner onCode={handle} />}
      <form onSubmit={submit} className="scan-input">
        <input ref={inputRef} {...quietKb.box} value={code} onChange={e => setCode(e.target.value)} onKeyDown={scanBoxKeyDown}
          placeholder="Scan each tag in the bin" autoComplete="off" autoCapitalize="characters" enterKeyHint="go" aria-label="Scan or type a tag" />
        <button className="btn primary">Count it</button>
        <KeyboardButton kb={quietKb} />
      </form>

      {flash ? (
        <div className={`audit-flash ${flash.kind}`} role="status">
          {flash.kind === 'found' && flash.photo ? <img src={flash.photo} alt="" /> : <span className="audit-flash-icon" aria-hidden>{flash.kind === 'found' ? '✓' : flash.kind === 'again' ? '↺' : flash.kind === 'info' ? 'i' : '!'}</span>}
          <div><b>{flash.title}</b><span>{flash.detail}</span></div>
        </div>
      ) : (
        <p className="muted audit-hint">{expected ? `Take each piece out of ${bin.code}, scan its tag, and set it aside. When the bin is empty, tap Finish count.` : `The app thinks ${bin.code} is empty. Scan any tags you find in it, then tap Finish count.`}</p>
      )}

      {extras.length > 0 && (
        <section className="stack">
          <h2 className="audit-h">Doesn't belong here <span className="audit-count extra">{extras.length}</span></h2>
          {extras.map(x => {
            const moved = movedIn.has(x.id)
            const sold = x.status !== 'in_stock' && x.status !== 'removed'
            return (
              <div key={x.id} className={`card audit-extra ${moved ? 'moved' : ''}`}>
                <div className="hit-main">
                  <span className="live-num">#{showLive(x.variant.live_number)}</span>
                  <div className="hit-text">
                    <b>{x.variant.item.name}</b>
                    <span className="muted">{x.variant.label} · tag <span className="mono">{x.tag_code}</span></span>
                    <span className={moved ? 'gold' : 'muted'}>{moved ? `Now in ${bin.code}` : sold ? 'Sold: set it aside for the buyer\'s box' : x.status === 'removed' ? `Marked ${x.removed_reason ?? 'removed'}` : x.location ? `App says it's in ${x.location.code}` : 'No bin yet'}</span>
                  </div>
                </div>
                {!moved && !sold && <button className="btn gold" onClick={() => moveHere(x)}>{x.status === 'removed' ? 'Put back in stock here' : 'Move it here'}</button>}
                {sold && <Link className="btn ghost" to={`/item/${x.variant.item.id}`}>Open item</Link>}
              </div>
            )
          })}
        </section>
      )}

      {open.length > 0 && (
        <section className="stack">
          <h2 className="audit-h">Still to find <span className="audit-count">{expected - foundCount}</span></h2>
          <p className="muted small">Tag won't scan? Tap its code below to count it by hand.</p>
          {open.map(g => <GroupCard key={g.variantId} g={g} found={found} onToggle={markFound} />)}
        </section>
      )}
      {complete.length > 0 && (
        <section className="stack">
          <h2 className="audit-h">Found <span className="audit-count ok">{complete.reduce((s, g) => s + g.units.length, 0)}</span></h2>
          {complete.map(g => <GroupCard key={g.variantId} g={g} found={found} onToggle={markFound} />)}
        </section>
      )}

      <div className="audit-footer">
        <button className="btn primary big" onClick={openFinish}>Finish count</button>
        {(found.size > 0 || extras.length > 0) && <button className="link-btn" onClick={startOver}>Start this count over</button>}
      </div>

      <Sheet open={finishing} onClose={() => setFinishing(false)} title={`Finish counting ${bin.code}`}>
        <div className="stack">
          <div className="stat-grid three">
            <div className="stat"><span>Found</span><b className="gold">{foundCount}/{expected}</b></div>
            <div className="stat"><span>Missing</span><b className={missingUnits.length ? 'danger-text' : ''}>{missingUnits.length}</b></div>
            <div className="stat"><span>Extra</span><b>{extras.length}</b></div>
          </div>

          {missingUnits.length > 0 ? (
            <>
              <h3>Missing pieces: what happened?</h3>
              <p className="muted small">"Look later" keeps it in stock so you can search. "Missing" or "Damaged" takes it out of stock so nobody can buy it. You can put it back from Damaged if it turns up.</p>
              <div className="row-gap">
                <button className="link-btn" onClick={() => setChoices(Object.fromEntries(missingUnits.map(x => [x.u.id, 'later'])))}>All: look later</button>
                <button className="link-btn" onClick={() => setChoices(Object.fromEntries(missingUnits.map(x => [x.u.id, 'Missing'])))}>All: missing</button>
              </div>
              <div className="audit-missing">
                {missingUnits.map(({ u, g }) => (
                  <div key={u.id} className="audit-missing-row">
                    <div><b>#{showLive(g.live)} {g.name}</b><span className="muted small">{g.label !== 'Default' ? `${g.label} · ` : ''}tag <span className="mono">{u.tag_code}</span></span></div>
                    <div className="seg" role="radiogroup" aria-label={`What happened to ${u.tag_code}`}>
                      {(['later', 'Missing', 'Damaged'] as MissingChoice[]).map(c => (
                        <button key={c} role="radio" aria-checked={choices[u.id] === c} className={choices[u.id] === c ? 'on' : ''} onClick={() => setChoices(s => ({ ...s, [u.id]: c }))}>{c === 'later' ? 'Look later' : c}</button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </>
          ) : expected > 0 ? <p className="ok-box">Every piece the app expected is here.</p> : null}

          {extras.some(x => x.status === 'in_stock' && !movedIn.has(x.id)) && (
            <>
              <h3>Extra pieces you found here</h3>
              {extras.filter(x => x.status === 'in_stock' && !movedIn.has(x.id)).map(x => (
                <label key={x.id} className="check-row">
                  <input type="checkbox" checked={!!moveExtra[x.id]} onChange={e => setMoveExtra(m => ({ ...m, [x.id]: e.target.checked }))} />
                  Move <b className="mono">{x.tag_code}</b> {x.variant.item.name} into {bin.code}{x.location ? ` (from ${x.location.code})` : ''}
                </label>
              ))}
              <p className="muted small">Untick one to leave it where the app has it now, and carry it back to that bin.</p>
            </>
          )}

          <button className="btn primary big" disabled={saving} onClick={finish}>{saving ? 'Saving…' : 'Save this count'}</button>
          <button className="btn ghost" onClick={() => setFinishing(false)}>Keep counting</button>
        </div>
      </Sheet>
    </div>
  )
}

function GroupCard({ g, found, onToggle }: { g: AuditGroup; found: Set<string>; onToggle: (id: string, on: boolean) => void }) {
  const n = g.units.filter(u => found.has(u.id)).length
  const all = n === g.units.length
  return (
    <div className={`card audit-item ${all ? 'done' : ''}`}>
      {g.photo ? <img className="audit-photo" src={g.photo} alt="" loading="lazy" /> : <span className="audit-photo none" aria-hidden>#{showLive(g.live)}</span>}
      <div className="audit-item-text">
        <span className="gold strong">#{showLive(g.live)}</span>
        <b>{g.name}</b>
        <span className="muted small">{g.label !== 'Default' ? `${g.label} · ` : ''}{g.price != null ? money(g.price) : 'No price'}</span>
        <div className="audit-tags">
          {g.units.map(u => {
            const on = found.has(u.id)
            return <button key={u.id} className={`audit-tag mono ${on ? 'on' : ''}`} aria-pressed={on} onClick={() => { tap(); onToggle(u.id, !on) }} title={on ? 'Counted. Tap to undo.' : 'Tap to count by hand'}>{on ? '✓ ' : ''}{u.tag_code}</button>
          })}
        </div>
      </div>
      <span className={`audit-item-count ${all ? 'ok' : ''}`}>{n}<small>/{g.units.length}</small></span>
    </div>
  )
}
