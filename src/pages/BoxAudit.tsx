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
import { isBoxCode, lineRemaining, loadOrders, orderPicked, orderRemaining, type Order } from '../lib/orders'
import { isBinCode } from '../lib/locations'
import {
  auditedWhen, clearBoxProgress, findBoxUnit, isClean, loadBoxAudits, loadBoxContents, loadBoxProgress, loadCustomerBox, notPackedYet,
  saveBoxAudit, saveBoxProgress, type BoxAuditResult, type BoxExtra, type BoxGroup, type LastBoxAudit,
} from '../lib/boxAudit'

/** Box audit (optional): /box-audit picks a box, /box-audit/:code checks it. */
export default function BoxAudit() {
  const { code } = useParams()
  return code ? <CheckBox key={code} code={code.toUpperCase()} /> : <ChooseBox />
}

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

const liveDay = (d: string | null) => (d ? new Date(d + 'T12:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : null)

// ---------------------------------------------------------------------------------------------
// Step 1: which box? Scan its label, or tap a customer.
type Box = { key: string; name: string; orders: Order[]; packed: number; left: number }

function ChooseBox() {
  const navigate = useNavigate()
  const toast = useToast()
  const [boxes, setBoxes] = useState<Box[] | null>(null)
  const [audits, setAudits] = useState<Record<string, LastBoxAudit>>({})
  const [code, setCode] = useState('')
  const [camera, setCamera] = useCameraPref()
  const inputRef = useRef<HTMLInputElement>(null)
  const quietKb = useQuietKeyboard(inputRef)
  useScanFocus(inputRef)

  useEffect(() => {
    Promise.all([loadOrders({ status: ['picking', 'packed'] }), loadBoxAudits()]).then(([list, a]) => {
      // One box per customer, holding every live she bought from.
      const map = new Map<string, Box>()
      for (const o of list) {
        const k = o.customer?.id ?? o.id
        const b = map.get(k) ?? { key: k, name: o.customer?.name ?? o.code, orders: [], packed: 0, left: 0 }
        b.orders.push(o); b.packed += orderPicked(o); b.left += orderRemaining(o)
        map.set(k, b)
      }
      setBoxes([...map.values()].filter(b => b.packed > 0).sort((x, y) => x.name.localeCompare(y.name, undefined, { sensitivity: 'base' })))
      setAudits(a)
    }).catch(e => { toast(e.message, { kind: 'bad' }); setBoxes([]) })
  }, [toast])

  function open(raw: string) {
    const text = raw.trim().toUpperCase()
    if (!text) return
    if (isBoxCode(text)) { feedbackOk(); navigate(`/box-audit/${text}`); return }
    feedbackBad()
    toast(/^\d{4}-\d/.test(text) ? 'That\'s an item tag. Scan the customer label first (it starts with CU- or DD-), then the tags inside.' : isBinCode(text) ? 'That\'s a bin label. Scan the customer\'s label (it starts with CU- or DD-).' : `"${raw.trim()}" isn't a customer label. Customer labels start with CU- (older ones DD-).`, { kind: 'bad' })
  }
  function submit(e: FormEvent) { e.preventDefault(); open(code); setCode('') }

  const audited = (b: Box) => b.orders.every(o => isClean(audits[o.code]) && new Date(audits[o.code].at).getTime() >= new Date(o.created_at).getTime())

  return (
    <div className="stack wide-gap audit-page">
      <Link to="/shipping" className="back-link">‹ Shipping</Link>
      <div className="page-head">
        <div><span className="eyebrow">Orders · optional</span><h1>Box audit</h1></div>
        <button className={`btn ${camera ? 'gold' : 'outline-gold'}`} onClick={() => setCamera(c => !c)}>{camera ? 'Stop camera' : 'Use camera'}</button>
      </div>
      <p className="audit-lead">Want to double check a box before you tape it? Scan the box label, then every tag inside. We'll show what's there, what's missing and anything that belongs to someone else. This is never required.</p>

      {camera && <CameraScanner onCode={open} />}
      <form onSubmit={submit} className="scan-input">
        <input ref={inputRef} {...quietKb.box} value={code} onChange={e => setCode(e.target.value)} onKeyDown={scanBoxKeyDown}
          placeholder="Scan the box label, like DD-7KQ4MX" autoComplete="off" autoCapitalize="characters" enterKeyHint="go" aria-label="Scan or type a box label" />
        <button className="btn primary">Start</button>
        <KeyboardButton kb={quietKb} />
      </form>

      <section className="stack">
        <h2>Boxes with items packed</h2>
        {boxes == null ? <p className="muted">Loading your boxes…</p>
          : boxes.length === 0 ? (
            <div className="empty card"><b>No packed boxes right now</b><span className="muted">Boxes show here once you've picked items into them.</span><Link className="btn primary" to="/orders">Pick and pack</Link></div>
          ) : (
            <div className="audit-bins">
              {boxes.map(b => {
                const ok = audited(b)
                const lives = new Set(b.orders.map(o => o.live_date ?? o.id)).size
                return (
                  <button key={b.key} className={`audit-bin ${ok ? 'ok' : ''}`} onClick={() => { tap(); navigate(`/box-audit/${b.orders[0].code}`) }}>
                    <b className="audit-bin-name">{b.name}</b>
                    <span className="muted">{b.packed} item{b.packed === 1 ? '' : 's'} packed{lives > 1 ? ` · from ${lives} lives` : ''}</span>
                    {b.left > 0 && <span className="small gold">{b.left} still to pick</span>}
                    <span className={`audit-badge ${ok ? 'ok' : 'none'}`}>{ok ? `✓ ${auditedWhen(audits[b.orders[0].code].at)}` : 'Not audited'}</span>
                  </button>
                )
              })}
            </div>
          )}
      </section>
    </div>
  )
}

// ---------------------------------------------------------------------------------------------
// Step 2: check the box.
type Flash = { kind: 'found' | 'again' | 'extra' | 'miss' | 'info'; title: string; detail: string; photo?: string | null }
type MissingChoice = 'later' | 'repick' | 'short'

const cleanTag = (code: string) => code.trim().toUpperCase().replace(/^(\d{4})[^0-9A-Z]+(\d{3,4})$/, '$1-$2')

function CheckBox({ code }: { code: string }) {
  const { shop } = useSession()
  const toast = useToast()
  const [orders, setOrders] = useState<Order[] | null | undefined>(undefined)
  const [groups, setGroups] = useState<BoxGroup[] | null>(null)
  const [found, setFound] = useState<Set<string>>(new Set())
  const [extras, setExtras] = useState<BoxExtra[]>([])
  const [added, setAdded] = useState(0)
  const [flash, setFlash] = useState<Flash | null>(null)
  const [text, setText] = useState('')
  const [camera, setCamera] = useCameraPref()
  const [finishing, setFinishing] = useState(false)
  const [choices, setChoices] = useState<Record<string, MissingChoice>>({})
  const [saving, setSaving] = useState(false)
  const [done, setDone] = useState<BoxAuditResult | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const quietKb = useQuietKeyboard(inputRef)
  useScanFocus(inputRef)

  const customer = orders?.[0]?.customer ?? null
  const who = customer?.name ?? code
  const progressKey = customer?.id ?? code

  const load = useCallback(async () => {
    const box = await loadCustomerBox(code)
    if (!box) { setOrders(null); return null }
    setOrders(box.orders)
    const g = await loadBoxContents(box.orders)
    setGroups(g)
    return { box, g }
  }, [code])

  // Load, then pick up an audit that was started earlier (a phone call, a reload).
  useEffect(() => {
    let live = true
    load().then(async res => {
      if (!live || !res || !shop) return
      const saved = loadBoxProgress(res.box.first.customer?.id ?? code)
      if (!saved) return
      const ids = new Set(res.g.flatMap(x => x.units.map(u => u.id)))
      const f = saved.found.filter(id => ids.has(id))
      const ex = (await Promise.all(saved.extras.map(c => findBoxUnit(shop.id, c)))).filter(Boolean) as BoxExtra[]
      if (!live || (!f.length && !ex.length)) return
      setFound(new Set(f))
      setExtras(ex.filter(x => !ids.has(x.id)))
      toast(`Picked up where you left off: ${f.length} found so far`)
    }).catch(e => toast(e.message, { kind: 'bad' }))
    return () => { live = false }
  }, [load, code, shop, toast])

  useEffect(() => { if (groups) saveBoxProgress(progressKey, [...found], extras.map(x => x.tag_code)) }, [found, extras, groups, progressKey])

  const units = useMemo(() => (groups ?? []).flatMap(g => g.units.map(u => ({ u, g }))), [groups])
  const byCode = useMemo(() => new Map(units.map(x => [x.u.tag_code.toUpperCase(), x])), [units])
  const expected = units.length
  const foundCount = units.filter(x => found.has(x.u.id)).length
  const missingUnits = units.filter(x => !found.has(x.u.id))
  const pct = expected ? Math.round((foundCount / expected) * 100) : 100
  const waiting = useMemo(() => notPackedYet(orders ?? []), [orders])
  const lives = useMemo(() => [...new Set((orders ?? []).map(o => liveDay(o.live_date) ?? o.code))], [orders])

  function markFound(id: string, on = true) {
    setFound(s => { const n = new Set(s); if (on) n.add(id); else n.delete(id); return n })
  }

  const handle = useScanQueue(readScan, code => { feedbackBad(); toast(`${code} didn't go through. Check your internet and scan it again.`, { kind: 'bad' }) })
  async function readScan(raw: string) {
    const t = raw.trim()
    if (!t || !shop || !orders) return
    const upper = t.toUpperCase()

    if (isBoxCode(upper)) {
      if (orders.some(o => o.code === upper || o.customer?.label_code === upper)) { setFlash({ kind: 'info', title: `That's ${who}'s box label`, detail: 'Good. Now scan each tag inside the box.' }); return }
      feedbackBad()
      setFlash({ kind: 'info', title: `That's a different customer's box`, detail: `Finish checking ${who}'s box first. Then tap "Audit another box".` })
      return
    }
    if (isBinCode(upper)) { feedbackBad(); setFlash({ kind: 'info', title: 'That\'s a bin label', detail: 'Scan the tags on the pieces inside the box.' }); return }
    if (/^\d{3,4}$/.test(upper)) {
      feedbackBad()
      setFlash({ kind: 'miss', title: 'Scan the tag, not the Live #', detail: 'Each piece has its own tag, like 2447-001. Scan or type the whole tag so every piece is counted once.' })
      return
    }

    const tag = cleanTag(upper)
    const hit = byCode.get(tag)
    if (hit) {
      if (found.has(hit.u.id)) { setFlash({ kind: 'again', title: 'Already counted', detail: `${hit.u.tag_code} · ${hit.g.name} was scanned already. No need to scan it twice.` }); return }
      markFound(hit.u.id)
      feedbackOk()
      const inGroup = hit.g.units.filter(u => u.id === hit.u.id || found.has(u.id)).length
      setFlash({ kind: 'found', title: `Belongs here · #${showLive(hit.g.live)}`, detail: `${hit.g.name}${hit.g.label && hit.g.label !== 'Default' && hit.g.label !== 'One size' ? ` · ${hit.g.label}` : ''} · ${inGroup} of ${hit.g.units.length} found`, photo: hit.g.photo })
      return
    }
    if (extras.some(x => x.tag_code.toUpperCase() === tag)) { setFlash({ kind: 'again', title: 'Already on the take-out list', detail: `${tag} is already listed below.` }); return }

    const u = await findBoxUnit(shop.id, tag)
    if (!u) {
      feedbackBad()
      setFlash({ kind: 'miss', title: 'Not a tag in your shop', detail: `The scanner sent "${t}". Check the tag, or type it in the box.` })
      return
    }
    feedbackBad()
    setExtras(x => [u, ...x])
    setFlash({ kind: 'extra', title: packable(u) ? `Hers, but not scanned in · #${showLive(u.variant.live_number)}` : `Doesn't belong in this box · #${showLive(u.variant.live_number)}`, detail: `${u.tag_code} · ${u.variant.item.name}. ${whereItGoes(u)}` })
  }

  /** What to do with a piece that isn't on this box's list. */
  function whereItGoes(u: BoxExtra) {
    if (u.owner && u.status !== 'in_stock') {
      if (u.owner.status === 'shipped') return `It was sold to ${u.owner.name} (${u.owner.code}), and that order is marked shipped. Set it aside and check that order.`
      return `It belongs in ${u.owner.name}'s box (${u.owner.code}). Take it out and set it aside for her.`
    }
    if (u.status === 'in_stock') {
      if (packable(u)) return `${who} bought this, but it wasn't scanned into the box. Tap "Pack it in this box" below.`
      return `Nobody bought this piece. Take it out and put it back${u.location ? ` in ${u.location.code}` : ' on the shelf'}.`
    }
    if (u.status === 'removed') return `It was taken out of stock (${u.removed_reason ?? 'removed'}). Take it out of the box.`
    return 'Take it out of the box and check its item page.'
  }

  /** An in-stock piece this customer bought but that never got scanned in: it can be packed right here. */
  function packable(u: BoxExtra) {
    return u.status === 'in_stock' ? waiting.find(w => w.line.variant_id === u.variant.id) ?? null : null
  }

  async function packHere(u: BoxExtra) {
    const w = packable(u)
    if (!shop || !w) return
    const { error } = await supabase.from('units').update({ status: 'packed', order_id: w.order.id, order_line_id: w.line.id, location_id: null }).eq('id', u.id).eq('status', 'in_stock')
    if (error) { toast(error.message, { kind: 'bad' }); return }
    await supabase.from('movements').insert({ shop_id: shop.id, unit_id: u.id, from_location: u.location_id, to_location: null, action: `pick:${w.order.code}` })
    await supabase.from('order_lines').update({ picked: w.line.picked + 1 }).eq('id', w.line.id)
    const finished = orderRemaining(w.order) - 1 === 0
    await supabase.from('orders').update({ status: finished ? 'packed' : 'picking', updated_at: new Date().toISOString() }).eq('id', w.order.id)
    feedbackOk()
    setExtras(x => x.filter(e => e.id !== u.id))
    setAdded(n => n + 1)
    const res = await load()
    if (res) markFound(u.id)
    setFlash({ kind: 'found', title: `Packed · #${showLive(u.variant.live_number)}`, detail: `${u.variant.item.name} is now in ${who}'s box and counted.` })
  }

  function openFinish() {
    setChoices(c => Object.fromEntries(missingUnits.map(x => [x.u.id, c[x.u.id] ?? 'later'])))
    setFinishing(true)
  }

  async function finish() {
    if (!shop || !orders) return
    setSaving(true)
    try {
      const pick = (c: MissingChoice) => missingUnits.filter(x => choices[x.u.id] === c)
      const lineFix = new Map<string, { picked: number; short: number }>()
      for (const c of ['repick', 'short'] as const) {
        for (const { u, g } of pick(c)) {
          // The piece isn't in the box: take it off the order and out of stock (it can be put back from Damaged if it turns up).
          const { error } = await supabase.from('units').update({ status: 'removed', removed_reason: 'Missing', removed_note: `Box audit of ${g.orderCode}`, removed_at: new Date().toISOString(), order_id: null, order_line_id: null }).eq('id', u.id)
          if (error) throw error
          await supabase.from('movements').insert({ shop_id: shop.id, unit_id: u.id, action: 'damage_out:Missing' })
          if (!u.order_line_id) continue
          const line = orders.flatMap(o => o.lines).find(l => l.id === u.order_line_id)
          if (!line) continue
          const f = lineFix.get(line.id) ?? { picked: line.picked, short: line.short }
          f.picked = Math.max(0, f.picked - 1)
          if (c === 'short') f.short += 1
          lineFix.set(line.id, f)
        }
      }
      for (const [id, f] of lineFix) await supabase.from('order_lines').update(f).eq('id', id)
      // Orders that now need another piece picked go back to Pick and pack.
      for (const o of orders) {
        const rem = o.lines.reduce((s, l) => { const f = lineFix.get(l.id); return s + (f ? Math.max(0, l.qty - f.picked - f.short) : lineRemaining(l)) }, 0)
        const status = rem > 0 ? 'picking' : 'packed'
        if (status !== o.status && (lineFix.size > 0)) await supabase.from('orders').update({ status, updated_at: new Date().toISOString() }).eq('id', o.id)
      }
      const result: BoxAuditResult = {
        expected, found: foundCount, missing: missingUnits.length, extra: extras.length,
        repick: pick('repick').length, short: pick('short').length, added,
      }
      await saveBoxAudit(shop.id, orders.map(o => o.code), result)
      clearBoxProgress(progressKey)
      feedbackOk()
      setFinishing(false)
      setDone(result)
      window.scrollTo(0, 0)
    } catch (e: any) {
      toast(e.message ?? 'That didn\'t save. Check your internet and tap Save again.', { kind: 'bad' })
    }
    setSaving(false)
  }

  function startOver() {
    setFound(new Set()); setExtras([]); setFlash(null); clearBoxProgress(progressKey)
    toast('Starting this audit over')
  }

  if (orders === null) return <div className="empty card"><b>No box with label {code}</b><span className="muted">Check the label and try again.</span><Link to="/box-audit" className="btn ghost">Box audit</Link></div>
  if (!orders || !groups) return <p className="muted">Loading the box…</p>

  if (done) {
    const clean = done.missing === 0 && done.extra === 0
    const backToPick = done.repick > 0
    return (
      <div className="stack wide-gap audit-page">
        <div className={clean ? 'audit-done' : 'audit-done warn'}>
          <span className="stow-check" aria-hidden>{clean ? '✓' : '!'}</span>
          <div>
            <span className="eyebrow light">Box audit saved</span>
            <b>{clean ? `${who}'s box is right` : `${who}'s box is checked`}</b>
            <span>{clean ? 'Everything she bought is in the box, and nothing else. Tape it up!' : `${done.found} of ${done.expected} found${done.extra ? `, ${done.extra} taken out` : ''}.`}</span>
          </div>
        </div>
        <div className="stat-grid three">
          <div className="stat"><span>Found</span><b className="gold">{done.found}/{done.expected}</b></div>
          <div className="stat"><span>Missing</span><b className={done.missing ? 'danger-text' : ''}>{done.missing}</b></div>
          <div className="stat"><span>Taken out</span><b>{done.extra}</b></div>
        </div>
        {backToPick && <p className="warn-box">{done.repick} piece{done.repick === 1 ? '' : 's'} went back on {who}'s pick list. Pick another one before you tape the box.</p>}
        {done.short > 0 && <p className="muted">{done.short} piece{done.short === 1 ? ' is' : 's are'} marked short. Let {who} know and refund or swap it.</p>}
        {done.missing - done.repick - done.short > 0 && <p className="muted">You chose Look later for {done.missing - done.repick - done.short} piece{done.missing - done.repick - done.short === 1 ? '' : 's'}. Audit the box again once you've found {done.missing - done.repick - done.short === 1 ? 'it' : 'them'}.</p>}
        <div className="audit-done-actions">
          {backToPick ? <Link className="btn primary big" to={`/pick?orders=${orders.map(o => o.id).join(',')}`}>Pick the missing piece{done.repick === 1 ? '' : 's'}</Link>
            : <Link className="btn primary big" to="/shipping">Go to Shipping</Link>}
          <Link className="btn outline-gold big" to="/box-audit">Audit another box</Link>
          <button className="btn ghost big" onClick={() => { setDone(null); setFound(new Set()); setExtras([]); setFlash(null); setAdded(0); load() }}>Audit this box again</button>
        </div>
      </div>
    )
  }

  const open = groups.filter(g => g.units.some(u => !found.has(u.id)))
  const complete = groups.filter(g => g.units.every(u => found.has(u.id)))

  return (
    <div className="stack audit-page">
      <Link to="/box-audit" className="back-link">‹ Box audit</Link>
      <div className="audit-head box">
        <div>
          <span className="eyebrow light">Checking the box for</span>
          <b>{who}</b>
          <span className="small">{lives.length > 1 ? `${lives.length} lives in this box: ${lives.join(', ')}` : lives[0] ? `Live ${lives[0]}` : ''}{orders.length > 1 ? ` · labels ${orders.map(o => o.code).join(', ')}` : ` · ${orders[0].code}`}</span>
        </div>
        <div className="audit-progress" aria-label={`${foundCount} of ${expected} found`}>
          <b>{foundCount}<small> of {expected}</small></b>
          <span>found</span>
        </div>
      </div>
      <div className="audit-bar" role="progressbar" aria-valuemin={0} aria-valuemax={expected} aria-valuenow={foundCount}><span style={{ width: `${pct}%` }} /></div>

      <div className="row-gap audit-tools">
        <button className={`btn ${camera ? 'gold' : 'outline-gold'}`} onClick={() => setCamera(c => !c)}>{camera ? 'Stop camera' : 'Use camera'}</button>
        <button className="btn primary" onClick={openFinish}>Finish audit</button>
      </div>
      {camera && <CameraScanner onCode={handle} />}
      <form onSubmit={e => { e.preventDefault(); handle(text); setText('') }} className="scan-input">
        <input ref={inputRef} {...quietKb.box} value={text} onChange={e => setText(e.target.value)} onKeyDown={scanBoxKeyDown}
          placeholder="Scan each tag in the box" autoComplete="off" autoCapitalize="characters" enterKeyHint="go" aria-label="Scan or type a tag" />
        <button className="btn primary">Check it</button>
        <KeyboardButton kb={quietKb} />
      </form>

      {flash ? (
        <div className={`audit-flash ${flash.kind}`} role="status">
          {flash.kind === 'found' && flash.photo ? <img src={flash.photo} alt="" /> : <span className="audit-flash-icon" aria-hidden>{flash.kind === 'found' ? '✓' : flash.kind === 'again' ? '↺' : flash.kind === 'info' ? 'i' : '!'}</span>}
          <div><b>{flash.title}</b><span>{flash.detail}</span></div>
        </div>
      ) : (
        <p className="muted audit-hint">{expected ? `Take each piece out of the box, scan its tag, and set it beside the box. When the box is empty, tap Finish audit and pack it back up.` : `Nothing has been packed into ${who}'s box yet. Scan any tags you find in it.`}</p>
      )}

      {waiting.length > 0 && (
        <div className="warn-box stack">
          <b>Not packed yet: {waiting.reduce((s, w) => s + w.left, 0)} item{waiting.reduce((s, w) => s + w.left, 0) === 1 ? '' : 's'}</b>
          <span>{waiting.map(w => `#${w.line.live_number ? showLive(w.line.live_number) : '—'} ${w.line.variant?.item.name ?? w.line.description ?? ''}${w.left > 1 ? ` ×${w.left}` : ''}`).join(' · ')}</span>
          <Link className="btn ghost self-start" to={`/pick?orders=${orders.map(o => o.id).join(',')}`}>Pick these</Link>
        </div>
      )}

      {extras.length > 0 && (
        <section className="stack">
          <h2 className="audit-h">{extras.every(x => packable(x)) ? 'Scan these into the box' : 'Take these out'} <span className="audit-count extra">{extras.length}</span></h2>
          {extras.map(x => (
            <div key={x.id} className="card audit-extra">
              <div className="hit-main">
                <span className="live-num">#{showLive(x.variant.live_number)}</span>
                <div className="hit-text">
                  <b>{x.variant.item.name}</b>
                  <span className="muted">{x.variant.label} · tag <span className="mono">{x.tag_code}</span></span>
                  <span className="box-owner">{whereItGoes(x)}</span>
                </div>
              </div>
              {packable(x) && <button className="btn gold" onClick={() => packHere(x)}>Pack it in this box</button>}
              {x.owner && x.status !== 'in_stock' && <Link className="btn ghost" to={`/order/${x.owner.code}`}>Open {x.owner.name.split(' ')[0]}'s order</Link>}
            </div>
          ))}
        </section>
      )}

      {open.length > 0 && (
        <section className="stack">
          <h2 className="audit-h">Still to find <span className="audit-count">{expected - foundCount}</span></h2>
          <p className="muted small">Tag won't scan? Tap its code below to count it by hand.</p>
          {open.map(g => <BoxCard key={g.orderCode + g.variantId} g={g} found={found} onToggle={markFound} showLive={lives.length > 1} />)}
        </section>
      )}
      {complete.length > 0 && (
        <section className="stack">
          <h2 className="audit-h">In the box <span className="audit-count ok">{complete.reduce((s, g) => s + g.units.length, 0)}</span></h2>
          {complete.map(g => <BoxCard key={g.orderCode + g.variantId} g={g} found={found} onToggle={markFound} showLive={lives.length > 1} />)}
        </section>
      )}

      <div className="audit-footer">
        <button className="btn primary big" onClick={openFinish}>Finish audit</button>
        {(found.size > 0 || extras.length > 0) && <button className="link-btn" onClick={startOver}>Start this audit over</button>}
      </div>

      <Sheet open={finishing} onClose={() => setFinishing(false)} title={`Finish ${who}'s box`}>
        <div className="stack">
          <div className="stat-grid three">
            <div className="stat"><span>Found</span><b className="gold">{foundCount}/{expected}</b></div>
            <div className="stat"><span>Missing</span><b className={missingUnits.length ? 'danger-text' : ''}>{missingUnits.length}</b></div>
            <div className="stat"><span>Take out</span><b>{extras.length}</b></div>
          </div>

          {missingUnits.length > 0 ? (
            <>
              <h3>Missing pieces: what happened?</h3>
              <p className="muted small">"Look later" changes nothing so you can search. "Pick another" puts it back on her pick list so you grab a new one. "Can't send" marks it short so you can refund or swap it. Both of those take the lost piece out of stock (put it back from Damaged if it turns up).</p>
              <div className="row-gap">
                <button className="link-btn" onClick={() => setChoices(Object.fromEntries(missingUnits.map(x => [x.u.id, 'later'])))}>All: look later</button>
                <button className="link-btn" onClick={() => setChoices(Object.fromEntries(missingUnits.map(x => [x.u.id, 'repick'])))}>All: pick another</button>
              </div>
              <div className="audit-missing">
                {missingUnits.map(({ u, g }) => (
                  <div key={u.id} className="audit-missing-row">
                    <div><b>#{showLive(g.live)} {g.name}</b><span className="muted small">{g.label !== 'Default' && g.label !== 'One size' ? `${g.label} · ` : ''}tag <span className="mono">{u.tag_code}</span></span></div>
                    <div className="seg" role="radiogroup" aria-label={`What happened to ${u.tag_code}`}>
                      {(['later', 'repick', 'short'] as MissingChoice[]).map(c => (
                        <button key={c} role="radio" aria-checked={choices[u.id] === c} className={choices[u.id] === c ? 'on' : ''} onClick={() => setChoices(s => ({ ...s, [u.id]: c }))}>{c === 'later' ? 'Look later' : c === 'repick' ? 'Pick another' : 'Can\'t send'}</button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </>
          ) : expected > 0 ? <p className="ok-box">Every piece {who} bought is in the box.</p> : null}

          {extras.length > 0 && <p className="warn-box">Take out the {extras.length} piece{extras.length === 1 ? '' : 's'} that don't belong before you tape the box.</p>}

          <button className="btn primary big" disabled={saving} onClick={finish}>{saving ? 'Saving…' : 'Save this audit'}</button>
          <button className="btn ghost" onClick={() => setFinishing(false)}>Keep checking</button>
        </div>
      </Sheet>
    </div>
  )
}

function BoxCard({ g, found, onToggle, showLive: withLive }: { g: BoxGroup; found: Set<string>; onToggle: (id: string, on: boolean) => void; showLive: boolean }) {
  const n = g.units.filter(u => found.has(u.id)).length
  const all = n === g.units.length
  const day = liveDay(g.liveDate)
  return (
    <div className={`card audit-item ${all ? 'done' : ''}`}>
      {g.photo ? <img className="audit-photo" src={g.photo} alt="" loading="lazy" /> : <span className="audit-photo none" aria-hidden>#{showLive(g.live)}</span>}
      <div className="audit-item-text">
        <span className="gold strong">#{showLive(g.live)}{g.units.length > 1 ? ` · Qty ${g.units.length}` : ''}</span>
        <b>{g.name}</b>
        <span className="muted small">{g.label !== 'Default' && g.label !== 'One size' ? `${g.label} · ` : ''}{g.price != null ? money(g.price) : 'No price'}{withLive && day ? ` · Live ${day}` : ''}</span>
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
