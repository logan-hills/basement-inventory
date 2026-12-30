import { useEffect, useRef, useState, type FormEvent } from 'react'
import { scanBoxKeyDown, useQuietKeyboard, useScanQueue } from '../lib/scanner'
import { Link, useSearchParams } from 'react-router-dom'
import CameraScanner from '../components/CameraScanner'
import KeyboardButton from '../components/KeyboardButton'
import FreeCameraTip from '../components/FreeCameraTip'
import DamageSheet from '../components/DamageSheet'
import { findByLiveNumber, findUnit, money, type UnitInfo } from '../lib/data'
import { feedbackBad, feedbackOk, setSound, soundEnabled } from '../lib/feedback'
import { spotText, useLayout } from '../lib/useLayout'
import { binLabel, createBinFromCode, findBin, isBinCode, loadBins, matchBinLoose, loadSiblings, moveUnit, moveUnitsTogether, type Bin, type Sibling } from '../lib/locations'
import { useSession } from '../lib/session'
import { useToast } from '../lib/toast'
import { isBoxCode, isCustomerCode, isOrderCode, loadBoxByLabel, loadOrderByCode, orderUnits, STATUS_LABEL, type Order } from '../lib/orders'
import { supabase } from '../lib/supabase'
import { showLive } from '../lib/liveNumbers'
import { isShownCode } from '../lib/shown'

type Hit =
  | { kind: 'unit'; code: string; unit: UnitInfo; into?: string } // into: the bin this scan put it in
  | { kind: 'variant'; code: string; v: any }
  | { kind: 'miss'; code: string }
  | { kind: 'bin'; code: string; bin: Bin }
  | { kind: 'order'; code: string; order: Order }
  | { kind: 'customer'; code: string; customer: { id: string; name: string } } // their label, with nothing in the box yet

/** The big answer under the bin sign: what the last scan did, and which bin the piece belongs in. */
type Result = {
  tone: 'ok' | 'same' | 'bad'
  kicker: string
  big: string
  detail: string
  /** Set after a one-at-a-time put-away, when no bin is left open: offers to keep filling this one. */
  keep?: Bin
  undo?: () => Promise<void>
}

export default function Scan() {
  const [camera, setCamera] = useState(() => {
    try { return localStorage.getItem('scanCamera') === 'on' } catch { return false }
  })
  const [manual, setManual] = useState('')
  const [hits, setHits] = useState<Hit[]>([])
  const [sound, setSoundState] = useState(soundEnabled())
  const [damage, setDamage] = useState<UnitInfo | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const quietKb = useQuietKeyboard(inputRef)
  const { shop } = useSession()
  const toast = useToast()
  const [params] = useSearchParams()
  const [activeBin, setActiveBin] = useState<Bin | null>(null)
  const layout = useLayout()
  const binRef = useRef<Bin | null>(null)
  binRef.current = activeBin
  // A tag with no bin yet waits here for the next bin scan: scan the tag, then the bin, and they're linked.
  const [pending, setPending] = useState<UnitInfo | null>(null)
  const pendingRef = useRef<UnitInfo | null>(null)
  // The bins, for "pick the bin from a list" when a label won't scan.
  const [allBins, setAllBins] = useState<Bin[]>([])
  const [chosenBin, setChosenBin] = useState('')
  const [pickOpen, setPickOpen] = useState(false)
  useEffect(() => { loadBins().then(setAllBins, () => setAllBins([])) }, [])
  async function putInChosen() {
    const b = allBins.find(x => x.id === chosenBin)
    if (!b) return
    settledRef.current = null // choosing it by hand is always on purpose
    const r = await binScanned(b, b.code)
    if (!r) return
    feedbackOk()
    setChosenBin(''); setPickOpen(false)
  }
  pendingRef.current = pending
  const [result, setResult] = useState<Result | null>(null)
  // How many pieces went in the open bin since it was opened.
  const [binCount, setBinCount] = useState(0)
  // Full-screen flash each time a different bin opens, so a switch can't slip by.
  const [opened, setOpened] = useState<{ bin: Bin; from: string | null } | null>(null)
  useEffect(() => {
    if (!opened) return
    const id = window.setTimeout(() => setOpened(null), 1700)
    return () => clearTimeout(id)
  }, [opened])
  // A piece that already lives in another bin, scanned while a bin is open. It only moves on a yes, because
  // the usual reason is a forgotten open bin. askOff: "moving a lot", until this bin is finished.
  const [moving, setMoving] = useState<UnitInfo | null>(null)
  const movingRef = useRef<UnitInfo | null>(null)
  movingRef.current = moving
  const askOffRef = useRef(false)
  // The bin that just took a one-at-a-time put-away. The camera reads a label again every 2 seconds while it's
  // in view, and that must not open the bin by accident.
  const settledRef = useRef<{ id: string; at: number } | null>(null)

  // After every scan the answer comes into view (with the camera still showing above it), even if they had scrolled down.
  // "Move it here?" needs a tap, so there the camera makes room for the buttons.
  const topRef = useRef<HTMLDivElement>(null)
  const signRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (result || moving || pending || activeBin) (moving ? signRef : topRef).current?.scrollIntoView({ block: 'start', behavior: 'smooth' })
  }, [result, moving, pending, activeBin])

  function openBin(bin: Bin) {
    const from = binRef.current
    if (from?.id !== bin.id) {
      askOffRef.current = false
      setBinCount(0)
      setOpened({ bin, from: from?.code ?? null })
    }
    settledRef.current = null
    binRef.current = bin; movingRef.current = null
    setActiveBin(bin); setMoving(null); setResult(null)
  }
  function closeBin() {
    binRef.current = null; movingRef.current = null; askOffRef.current = false
    setActiveBin(null); setMoving(null); setResult(null); setOpened(null)
  }

  /** Undo on the green box: put it back, then show each piece where it really is again. */
  function undoWith(back: () => Promise<unknown>, codes: string[], bin: Bin) {
    return async () => {
      try { await back() } catch { feedbackBad(); toast('Undo didn\'t save. Check your internet and try again.', { kind: 'bad' }); return }
      setResult(null)
      if (binRef.current?.id === bin.id) setBinCount(c => Math.max(0, c - codes.length))
      const fresh = await Promise.all(codes.slice(0, 30).map(c => findUnit(c).catch(() => null)))
      setHits(h => h.map(x => {
        const u = x.kind === 'unit' ? fresh.find(f => f?.id === x.unit.id) : null
        return u && x.kind === 'unit' ? { ...x, unit: u, into: undefined } : x
      }))
      toast('Undone. It\'s back where it was.', { kind: 'ok' })
    }
  }

  /** Puts one piece in the open bin and says so. Gives back the piece with its new home. */
  async function putInOpenBin(u: UnitInfo, bin: Bin): Promise<UnitInfo> {
    const from = await moveUnit(shop!.id, u.id, bin.id)
    setBinCount(c => c + 1)
    const list = await loadSiblings(u.variant.id).catch(() => [])
    const here = list.filter(x => x.location_id === bin.id).length
    setResult({
      tone: 'ok', kicker: 'Put it in', big: bin.code,
      detail: `#${showLive(u.variant.live_number)} ${u.variant.item.name}${list.length > 1 ? ` · ${here} of ${list.length} are in this bin` : ''}`,
      undo: undoWith(() => moveUnit(shop!.id, u.id, from), [u.tag_code], bin),
    })
    return { ...u, location: { code: bin.code, name: bin.name } }
  }

  function addHit(hit: Hit) {
    // A piece shows once, at the top, with its latest home.
    setHits(h => [hit, ...h.filter(x => !(hit.kind === 'unit' && x.kind === 'unit' && x.unit.id === hit.unit.id))].slice(0, 30))
  }

  /** Yes to "move it here?" */
  async function moveItHere(dontAsk = false) {
    const u = movingRef.current, bin = binRef.current
    if (!u || !bin || !shop) return
    movingRef.current = null
    setMoving(null)
    if (dontAsk) askOffRef.current = true
    try {
      const unit = await putInOpenBin(u, bin)
      feedbackOk()
      addHit({ kind: 'unit', code: u.tag_code, unit, into: bin.id })
    } catch {
      movingRef.current = u
      setMoving(u)
      feedbackBad()
      toast('That didn\'t save. Check your internet and try again.', { kind: 'bad' })
    }
  }
  function leaveIt() {
    const u = movingRef.current
    movingRef.current = null
    setMoving(null)
    if (u) setResult({ tone: 'same', kicker: 'Nothing moved. Take it back to', big: u.location?.code ?? 'its bin', detail: `#${showLive(u.variant.live_number)} ${u.variant.item.name}` })
  }

  // The other tags of the same Live # (2447-001, -002, …). By default they all go in the bin together.
  const [group, setGroup] = useState<Sibling[]>([])
  const [justOne, setJustOne] = useState(false)
  const groupRef = useRef<{ list: Sibling[]; justOne: boolean }>({ list: [], justOne: false })
  groupRef.current = { list: group, justOne }
  useEffect(() => {
    setGroup([]); setJustOne(false)
    if (!pending) return
    let live = true
    loadSiblings(pending.variant.id).then(list => { if (live) setGroup(list) })
    return () => { live = false }
  }, [pending])

  // "Try it now" on Recommended gear opens Scan with the camera on.
  useEffect(() => { if (params.get('camera') === 'on') setCamera(true) }, [params])

  useEffect(() => {
    const b = params.get('bin')
    if (b) findBin(b, shop?.id).then(found => { if (found) openBin(found) }, () => null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params, shop?.id])

  useEffect(() => { try { localStorage.setItem('scanCamera', camera ? 'on' : 'off') } catch { /* ignore */ } }, [camera])

  // USB and Bluetooth scanners type the code and press Enter, so keep the box focused.
  useEffect(() => {
    const refocus = () => { if (!document.querySelector('.sheet-panel')) inputRef.current?.focus({ preventScroll: true }) }
    refocus()
    // After tapping a button (Skip, Done…) focus sits on that button and a scanner's typing would go nowhere,
    // so pull it back to the scan box unless they're typing in some other field.
    const id = window.setInterval(() => {
      const a = document.activeElement
      if (!a || a === document.body || a.tagName === 'BUTTON' || a.tagName === 'A') refocus()
    }, 500)
    return () => clearInterval(id)
  }, [])

  /** A bin label was scanned (or a bin chosen from the list). If a tag is waiting for a bin, it goes in and the
      job is finished: that bin does NOT stay open, or the next tag would quietly land in it too. With no tag waiting,
      the bin opens for filling. Returns null when saving failed. */
  async function binScanned(bin: Bin | null, code: string): Promise<Hit | null> {
    const waiting = pendingRef.current
    if (bin && waiting && shop) {
      try {
        // The other tags may still be loading when the bin is scanned right after the tag: get them now.
        const g = { justOne: groupRef.current.justOne, list: groupRef.current.list.length ? groupRef.current.list : await loadSiblings(waiting.variant.id) }
        const all = !g.justOne && g.list.length > 1
        let back: () => Promise<unknown>
        if (all) back = await moveUnitsTogether(shop.id, g.list, bin.id)
        else { const from = await moveUnit(shop.id, waiting.id, bin.id); back = () => moveUnit(shop.id, waiting.id, from) }
        const moved = all ? g.list : [waiting]
        const movedIds = new Set(moved.map(u => u.id))
        const loc = { code: bin.code, name: bin.name }
        setHits(h => h.map(x => (x.kind === 'unit' && movedIds.has(x.unit.id) ? { ...x, unit: { ...x.unit, location: loc }, into: bin.id } : x)))
        // The refs change right away, so a scan already waiting its turn sees that this one is finished.
        pendingRef.current = null
        setPending(null)
        closeBin()
        settledRef.current = { id: bin.id, at: Date.now() }
        const v = waiting.variant
        setResult({
          tone: 'ok', kicker: all ? `Put all ${moved.length} in` : 'Put it in', big: bin.code,
          detail: `#${showLive(v.live_number)} ${v.item.name}${!all && g.list.length > 1 ? ` · just tag ${waiting.tag_code}` : ''}`,
          keep: bin, undo: undoWith(back, moved.map(u => u.tag_code), bin),
        })
        return { kind: 'bin', code, bin }
      } catch {
        toast('That didn\'t save. Check your internet and scan the bin again.')
        feedbackBad()
        return null
      }
    } else if (bin) {
      const done = settledRef.current
      if (done?.id === bin.id && Date.now() - done.at < 4000) { done.at = Date.now(); return null } // the camera is still looking at it
      // Scanning the open bin again is a yes to "move it here?"
      if (binRef.current?.id === bin.id && movingRef.current) { await moveItHere(); return null }
      openBin(bin)
      return { kind: 'bin', code, bin }
    }
    return { kind: 'miss', code }
  }

  const handle = useScanQueue(readScan, code => { feedbackBad(); toast(`${code} didn't go through. Check your internet and scan it again.`, { kind: 'bad' }) })
  async function readScan(raw: string) {
    const code = raw.trim().toUpperCase()
    if (!code) return
    let hit: Hit
    if (isBoxCode(code)) {
      // A customer label (CU-…) opens her open box: her oldest unshipped order.
      const order = isOrderCode(code) ? await loadOrderByCode(code) : (await loadBoxByLabel(code))[0] ?? null
      hit = order ? { kind: 'order', code, order } : { kind: 'miss', code }
      // Printed from the customer's page before they bought: say whose it is instead of "not found".
      if (!order && isCustomerCode(code)) {
        const { data } = await supabase.from('customers').select('id,name').eq('label_code', code).maybeSingle()
        if (data) hit = { kind: 'customer', code, customer: data as any }
      }
    } else if (isBinCode(code)) {
      let bin = await findBin(code, shop?.id)
      // A label printed earlier for a bin that's no longer in the app: add the bin so the label just works.
      if (!bin && shop) {
        bin = await createBinFromCode(shop.id, code)
        if (bin) toast(`New bin ${bin.code} added to your warehouse`)
      }
      const r = await binScanned(bin, code)
      if (!r) return
      hit = r
    } else if (code === '0100' || code === '100') {
      // Many free items share #100, so a number alone can't say which one.
      feedbackBad(); toast('#100 is your free-item number. Scan the item\'s tag to see which free item it is.'); return
    } else if (/^\d{4}$/.test(code)) {
      const v = await findByLiveNumber(code)
      hit = v ? { kind: 'variant', code, v } : { kind: 'miss', code }
    } else {
      let unit = await findUnit(code)
      // Not a tag either? It may still be a bin label that the scanner typed with extra bits (a prefix, odd
      // symbols for the dash). Match it against this shop's bins by their letters and digits.
      const loose = !unit && shop ? await matchBinLoose(shop.id, code) : null
      if (loose) {
        const r = await binScanned(loose, code)
        if (!r) return
        feedbackOk()
        return
      }
      const bin = binRef.current
      let into: string | undefined
      movingRef.current = null
      setMoving(null); setResult(null)
      if (bin && !unit) {
        setResult({ tone: 'bad', kicker: 'Not put away', big: 'Tag not found', detail: `The scanner read "${code}". Nothing went in ${bin.code}.` })
      } else if (unit && bin && shop && unit.status !== 'in_stock') {
        feedbackBad()
        setResult({ tone: 'bad', kicker: 'Not put away', big: unit.removed_reason || unit.status, detail: `Tag ${unit.tag_code} isn't in stock, so it didn't go in ${bin.code}. Set it aside.` })
        addHit({ kind: 'unit', code, unit })
        return
      } else if (unit && bin && shop) {
        const home = unit.location?.code
        if (home === bin.code) {
          setResult({ tone: 'same', kicker: 'Already in', big: bin.code, detail: `#${showLive(unit.variant.live_number)} ${unit.variant.item.name} · tag ${unit.tag_code}` })
        } else if (home && !isShownCode(home) && !askOffRef.current) {
          feedbackBad()
          movingRef.current = unit
          setMoving(unit)
          addHit({ kind: 'unit', code, unit })
          return
        } else {
          unit = await putInOpenBin(unit, bin)
          into = bin.id
        }
      }
      hit = unit ? { kind: 'unit', code, unit, into } : { kind: 'miss', code }
      // No bin open and this tag has no home yet: ask for a bin (they can skip and just look).
      const ask = unit && !bin && unit.status === 'in_stock' && !unit.location ? unit : null
      pendingRef.current = ask
      setPending(ask)
    }
    if (hit.kind === 'order' || hit.kind === 'customer' || hit.kind === 'variant') {
      pendingRef.current = null; movingRef.current = null
      setPending(null); setMoving(null); setResult(null)
    }
    if (hit.kind === 'miss') feedbackBad()
    else feedbackOk()
    // A bin scan only opens the bin (the big sign shows it). It never goes in the list of scanned pieces,
    // so it can't look like the bin itself was put away.
    if (hit.kind !== 'bin') addHit(hit)
  }

  function submit(e: FormEvent) {
    e.preventDefault()
    handle(manual)
    setManual('')
  }

  const okCount = hits.filter(h => h.kind !== 'miss').length

  async function refreshUnit(code: string) {
    const unit = await findUnit(code)
    if (unit) setHits(h => h.map(x => (x.kind === 'unit' && x.code === code ? { ...x, unit } : x)))
  }

  const hitCard = (h: Hit, latest: boolean) => (
      <div key={h.kind === 'unit' ? h.unit.id : `${h.kind}-${h.code}-${hits.length - hits.indexOf(h)}`} className={`card scan-hit ${h.kind === 'miss' ? 'miss' : ''} ${latest ? 'latest' : ''}`}>
        {h.kind === 'miss' && <><b className="mono">{h.code}</b><span className="danger-text">{isBinCode(h.code) ? 'This bin isn\'t in your shop yet. Check your internet, then scan it again.' : 'Not found in your inventory or your bins. This is exactly what the scanner sent.'}</span></>}
        {h.kind === 'order' && (
          <>
            <div className="hit-main"><span className="live-num">Box</span><div className="hit-text"><b className="mono">{h.order.code}</b><span className="muted">{h.order.customer?.name ?? 'Customer'} · {orderUnits(h.order)} items · {STATUS_LABEL[h.order.status] ?? h.order.status}</span></div></div>
            <Link className="btn ghost" to={`/order/${h.order.code}`}>Open order</Link>
          </>
        )}
        {h.kind === 'customer' && (
          <>
            <div className="hit-main"><span className="live-num">Box</span><div className="hit-text"><b>{h.customer.name}</b><span className="muted"><span className="mono">{h.code}</span> · No orders waiting</span></div></div>
            <Link className="btn ghost" to={`/customers?id=${h.customer.id}`}>Open customer</Link>
          </>
        )}
        {h.kind === 'variant' && (
          <>
            <div className="hit-main">
              <span className="live-num">#{showLive(h.v.live_number)}</span>
              <div className="hit-text"><b>{h.v.item.name}</b><span className="muted">{h.v.label} · {money(h.v.price)}</span></div>
            </div>
            <Link className="btn ghost" to={`/item/${h.v.item.id}`}>Open</Link>
          </>
        )}
        {h.kind === 'unit' && (
          <>
            <div className="hit-main">
              <span className="live-num">#{showLive(h.unit.variant.live_number)}</span>
              <div className="hit-text">
                <b>{h.unit.variant.item.name}</b>
                <span className="muted">{h.unit.variant.label} · {money(h.unit.variant.price)} · tag {h.unit.tag_code}</span>
                <span className={h.unit.status === 'in_stock' ? 'muted' : 'danger-text'}>
                  {h.unit.status === 'in_stock' ? (h.unit.location ? [`In ${h.unit.location.code}`, spotText(layout, h.unit.location.code)].filter(Boolean).join(' · ') : 'In stock · no bin yet') : `Removed · ${h.unit.removed_reason ?? h.unit.status}`}
                </span>
              </div>
            </div>
            <div className="row-gap">
              <Link className="btn ghost" to={`/item/${h.unit.variant.item.id}`}>Open</Link>
              {h.unit.status === 'in_stock' && !h.unit.location && pending?.id !== h.unit.id && <button className="btn outline-gold" onClick={() => (activeBin ? handle(h.unit.tag_code) : (setResult(null), setPending(h.unit)))}>{activeBin ? `Put in ${activeBin.code}` : 'Put away'}</button>}
              {h.unit.status === 'in_stock' && <button className="btn ghost danger-text" onClick={() => setDamage(h.unit)}>Damage out</button>}
            </div>
          </>
        )}
      </div>
  )
  const binPicker = (id: string, verb: string) => (
    <div className="row-gap">
      <select id={id} aria-label="Choose a bin" value={chosenBin} onChange={e => setChosenBin(e.target.value)}>
        <option value="">Choose a bin…</option>
        {allBins.map(b => <option key={b.id} value={b.id}>{binLabel(b)}</option>)}
      </select>
      <button className="btn gold big" disabled={!chosenBin} onClick={putInChosen}>{verb} {allBins.find(b => b.id === chosenBin)?.code ?? '…'}</button>
    </div>
  )
  /** The seller's own name for the bin, and where it sits on the map. */
  const binWhere = (b: Bin) => [b.name !== b.code ? b.name : '', spotText(layout, b.code)].filter(Boolean).join(' · ')
  const inThisBin = activeBin ? hits.filter(h => h.kind === 'unit' && h.into === activeBin.id) : []
  const others = activeBin ? hits.filter(h => !inThisBin.includes(h)) : hits

  return (
    <div className={`stack ${activeBin ? 'filling' : ''}`}>
      <div className="page-head">
        <div>
          <span className="eyebrow">Stock</span>
          <h1>Scan</h1>
        </div>
        <div className="row-gap">
          <button className={`btn ${sound ? 'ghost' : 'ghost dim'}`} onClick={() => { setSound(!sound); setSoundState(!sound) }}>{sound ? 'Sound on' : 'Sound off'}</button>
          <button className={`btn ${camera ? 'gold' : 'outline-gold'}`} onClick={() => setCamera(c => !c)}>{camera ? 'Stop camera' : 'Use camera'}</button>
        </div>
      </div>

      {/* Camera first, so it's always in the same spot above everything else. */}
      {!camera && <FreeCameraTip onUse={() => setCamera(true)} />}
      {camera && <div ref={topRef} className="scan-top"><CameraScanner onCode={handle} /></div>}
      {!camera && <div ref={topRef} className="scan-top" />}
      <div ref={signRef} className="scan-top" />

      {/* One sign, always in the same spot, that says which bin is open. It stays on screen while you scroll. */}
      {activeBin ? (
        <section className="bin-sign" aria-label={`Filling ${activeBin.code}`}>
          <div className="bin-sign-text">
            <span className="bin-sign-kicker">You are filling</span>
            <b className={`bin-sign-code mono ${activeBin.code.length > 7 ? 'long' : ''}`}>{activeBin.code}</b>
            {binWhere(activeBin) && <span className="bin-sign-name">{binWhere(activeBin)}</span>}
          </div>
          <div className="bin-sign-side">
            <span className="bin-sign-count"><b>{binCount}</b> put in</span>
            <button className="btn" onClick={closeBin} aria-label={`Done with ${activeBin.code}`}>Done</button>
          </div>
        </section>
      ) : !pending && !result && (
        <section className="bin-sign none">
          <div className="bin-sign-text">
            <span className="bin-sign-kicker">Put away</span>
            <b className="bin-sign-title">No bin is open</b>
            <span className="bin-sign-name"><b>Filling a bin?</b> Scan the bin label, then every piece that goes in it.</span>
            <span className="bin-sign-name"><b>Just one item?</b> Scan its tag, then its bin.</span>
          </div>
          {allBins.length > 0 && (pickOpen
            ? <div className="putaway-pick">{binPicker('open-pick', 'Fill')}</div>
            : <button className="btn outline-gold" onClick={() => setPickOpen(true)}>Pick a bin from a list</button>)}
        </section>
      )}

      {result && !moving && !pending && (
        <section className={`put-result ${result.tone} ${result.keep ? 'keep' : ''}`} role="status">
          <span className="put-result-mark" aria-hidden>{result.tone === 'ok' ? '✓' : result.tone === 'bad' ? '!' : '='}</span>
          <div className="put-result-text">
            <span>{result.kicker}</span>
            <b>{result.big}</b>
            <span>{result.detail}</span>
          </div>
          {(result.undo || result.keep) && (
            <div className="put-result-acts">
              {result.keep && <p><b>{result.keep.code} is closed.</b> Scan the next tag, and we'll ask for its bin.</p>}
              {result.keep && <button className="btn glass" onClick={() => openBin(result.keep!)}>Keep filling {result.keep.code}</button>}
              {result.undo && <button className="btn glass" onClick={result.undo}>Undo</button>}
            </div>
          )}
        </section>
      )}

      {moving && activeBin && (
        <section className="putaway-ask stop" role="alert">
          <span className="putaway-ask-badge">Stop! Not moved yet</span>
          <div className="putaway-ask-item">
            <span className="live-num">#{showLive(moving.variant.live_number)}</span>
            <div className="hit-text"><b>{moving.variant.item.name}</b><span className="muted">{moving.variant.label} · tag <span className="mono">{moving.tag_code}</span></span></div>
          </div>
          <h2 className="putaway-ask-title">This piece lives in <span className="nowrap">{moving.location?.code}.</span> You are filling <span className="nowrap">{activeBin.code}.</span></h2>
          <div className="putaway-ask-actions">
            <button className="btn gold big" onClick={() => moveItHere()}>Move it to {activeBin.code}</button>
            <button className="btn ghost big" onClick={leaveIt}>Leave it in {moving.location?.code}</button>
          </div>
          <button className="link-btn self-start" onClick={() => moveItHere(true)}>Moving a lot into {activeBin.code}? Move it and stop asking</button>
        </section>
      )}

      {pending && (
        <div className="putaway-ask" role="alert">
          <span className="putaway-ask-badge">No bin yet</span>
          <div className="putaway-ask-item">
            <span className="live-num">#{showLive(pending.variant.live_number)}</span>
            <div className="hit-text">
              <b>{pending.variant.item.name}</b>
              <span className="muted">{pending.variant.label} · tag <span className="mono">{pending.tag_code}</span></span>
            </div>
          </div>
          <h2 className="putaway-ask-title">Now scan the bin {group.length > 1 && !justOne ? `for all ${group.length}` : 'for this piece'}</h2>
          {group.length > 1 ? (
            <div className="putaway-ask-group">
              <p>{justOne
                ? <>Only tag <b className="mono">{pending.tag_code}</b> goes in the bin you scan.</>
                : <>All <b>{group.length} tags</b> for #{showLive(pending.variant.live_number)} ({group[0].tag_code} to {group[group.length - 1].tag_code}) go in the bin you scan, whatever the last number.</>}</p>
              {!justOne && group.some(u => u.location_id) && (
                <p className="muted small">{group.filter(u => u.location_id).map(u => `${u.tag_code} is in ${u.location?.code ?? 'a bin'}`).join(' · ')}. It moves too.</p>
              )}
              <button className="btn ghost" onClick={() => setJustOne(j => !j)}>{justOne ? `Put all ${group.length} tags here instead` : 'Just this one tag'}</button>
            </div>
          ) : (
            <p className="muted">Scan the bin label where this piece will live, and they're linked.</p>
          )}
          {allBins.length > 0 && (
            <div className="putaway-pick">
              <label htmlFor="putaway-pick">Label won't scan? Pick the bin:</label>
              {binPicker('putaway-pick', 'Put in')}
            </div>
          )}
          <p className="muted">Just looking? Skip it.</p>
          <div className="putaway-ask-actions">
            <button className="btn ghost big" onClick={() => setPending(null)}>Skip</button>
            <Link className="btn outline-gold big" to={`/item/${pending.variant.item.id}`}>Review product</Link>
          </div>
        </div>
      )}


      <form onSubmit={submit} className="scan-input">
        <input ref={inputRef} {...quietKb.box} value={manual} onChange={e => setManual(e.target.value)} onKeyDown={scanBoxKeyDown}
          placeholder="Scan with a scanner, or type a tag or Live #" autoComplete="off" autoCapitalize="characters" enterKeyHint="go" aria-label="Scan or type a code" />
        <button className="btn primary">Look up</button>
        <KeyboardButton kb={quietKb} />
      </form>

      {hits.length > 0 && (
        <div className="scan-counter"><span className="gold big-num">{okCount}</span> scanned this session{hits.length > okCount ? ` · ${hits.length - okCount} not found` : ''}
          <button className="link-btn" onClick={() => setHits([])}>Clear</button>
        </div>
      )}

      {activeBin && inThisBin.length > 0 && <h2 className="bin-list-h">Just put in {activeBin.code}</h2>}
      {inThisBin.length > 0 && <div className="stack">{inThisBin.map((h, i) => hitCard(h, i === 0))}</div>}
      {activeBin && others.length > 0 && <h2 className="bin-list-h muted">Other scans, not put in {activeBin.code}</h2>}
      <div className="stack">{others.map((h, i) => hitCard(h, !activeBin && i === 0))}</div>

      {opened && (
        <div className="bin-flash" role="status" key={opened.bin.id}>
          {opened.from && <span className="bin-flash-from">{opened.from} is closed</span>}
          <span>Now filling</span>
          <b className="mono">{opened.bin.code}</b>
          {binWhere(opened.bin) && <span>{binWhere(opened.bin)}</span>}
        </div>
      )}

      <DamageSheet
        unit={damage ? { id: damage.id, tag_code: damage.tag_code, label: `${damage.variant.item.name} · ${damage.variant.label}` } : null}
        onClose={() => setDamage(null)}
        onChanged={() => damage && refreshUnit(damage.tag_code)}
      />
    </div>
  )
}
