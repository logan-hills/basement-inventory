import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { scanBoxKeyDown, useQuietKeyboard } from '../lib/scanner'
import { Link, useSearchParams } from 'react-router-dom'
import CameraScanner from '../components/CameraScanner'
import KeyboardButton from '../components/KeyboardButton'
import FreeCameraTip from '../components/FreeCameraTip'
import { supabase } from '../lib/supabase'
import { selectAll } from '../lib/selectAll'
import { bestPhoto, findUnit, photoSel, photoUrls, UNIT_SELECT, type UnitInfo } from '../lib/data'
import JsBarcode from 'jsbarcode'
import { feedbackBad, feedbackOk } from '../lib/feedback'
import FreeChooser from '../components/FreeChooser'
import { addPicked, batchesOf, boxCodeOf, chooseFreeItem, isBoxCode, isOpenFreeLine, labelFits, lineRemaining, loadOpenBoxes, loadOrders, loadOrdersWithBoxmates, orderRemaining, orderUnits, type OpenBox, type Order, type OrderLine } from '../lib/orders'
import { isBinCode, normalizeBinCode } from '../lib/locations'
import { useLayout } from '../lib/useLayout'
import { BinOnMap } from '../components/FloorMap'
import Sheet from '../components/Sheet'
import { isShownCode } from '../lib/shown'
import { useSession } from '../lib/session'
import { useToast } from '../lib/toast'
import { isFree, showLive } from '../lib/liveNumbers'
import { money } from '../lib/data'

type Held = { unit: UnitInfo; fromBin: string | null; fromBinId: string | null }
type Msg = { kind: 'ok' | 'bad' | 'info'; text: string }
type Extra = { upc: string | null; photo: string | null }

/** "A3-S2-C-01" → aisle 3, section 2, shelf C, bin 1. */
function splitBin(code?: string) {
  const m = code?.match(/^A(\d+)-S(\d+)-([A-Z])-(\d+)$/)
  return m ? { aisle: m[1], section: m[2], shelf: m[3], bin: String(Number(m[4])) } : null
}

function UpcBars({ value }: { value: string }) {
  const ref = useRef<SVGSVGElement>(null)
  useEffect(() => {
    if (!ref.current) return
    const fmt = /^\d{12}$/.test(value) ? 'UPC' : /^\d{13}$/.test(value) ? 'EAN13' : 'CODE128'
    try { JsBarcode(ref.current, value, { format: fmt, displayValue: false, margin: 0, height: 46, width: 2, background: 'transparent', lineColor: '#1B1210' }) }
    catch { try { JsBarcode(ref.current, value, { format: 'CODE128', displayValue: false, margin: 0, height: 46, width: 2, background: 'transparent', lineColor: '#1B1210' }) } catch { /* ignore */ } }
  }, [value])
  return <svg ref={ref} aria-hidden="true" />
}

/** Grocery-style picking: scan an item tag, then scan the customer's box label. */
export default function Pick() {
  const [params] = useSearchParams()
  const ids = params.get('orders')?.split(',').filter(Boolean) ?? null
  const idsKey = ids?.join(',') ?? ''
  // Two ways to pick: every box together (walk the shelves once), or one customer at a time.
  const [oneMode, setOneMode] = useState(() => params.get('one') === '1')
  const [oneId, setOneId] = useState<string | null>(null)
  const [wrong, setWrong] = useState<string | null>(null)
  const wrongTimer = useRef<number | undefined>(undefined)
  const { shop } = useSession()
  const toast = useToast()
  const [orders, setOrders] = useState<Order[] | null>(null)
  const [stock, setStock] = useState<Record<string, { code: string; n: number; name?: string }[]>>({})
  // Every piece in your hand, all the same item: a buyer who got 2 gets both scanned, then her box once.
  const [hand, showHand] = useState<Held[]>([])
  const held = hand[0] ?? null
  // The refs change right away, so the very next scan already knows what's in your hand.
  const setHand = (list: Held[]) => { handRef.current = list; heldRef.current = list[0] ?? null; showHand(list) }
  const setHeld = (h: Held | null) => setHand(h ? [h] : [])
  const [msg, setMsg] = useState<Msg>({ kind: 'info', text: 'Go to the bin shown. Scan the bin label to check it, then scan the tag (or tap "Picked it").' })
  const [manual, setManual] = useState('')
  const [camera, setCamera] = useState(() => { try { return localStorage.getItem('scanCamera') === 'on' } catch { return false } })
  const [done, setDone] = useState<string[]>([])
  const [extra, setExtra] = useState<Record<string, Extra>>({})
  const [focus, setFocus] = useState(0)
  const [choosing, setChoosing] = useState<{ order: Order; line: OrderLine } | null>(null)
  // The layout map, if this shop drew one: "Show me on the map" lights up the shelf the bin sits on.
  const layout = useLayout()
  const [mapFor, setMapFor] = useState<string | null>(null)
  const onMap = (code?: string) => layout?.bins.find(b => b.code === code && b.pieceId)
  const inputRef = useRef<HTMLInputElement>(null)
  const quietKb = useQuietKeyboard(inputRef)
  const heldRef = useRef<Held | null>(null)
  heldRef.current = held
  const handRef = useRef<Held[]>([])
  handRef.current = hand
  // In one-at-a-time mode, only the current customer's box is in play.
  const pending = useMemo(() => (orders ?? []).filter(o => orderRemaining(o) > 0), [orders])
  const current = oneMode ? (orders ?? []).find(o => o.id === oneId) ?? pending[0] ?? null : null
  // Her box is every open order of hers in this pick (she may have bought on two lives).
  const sameBox = (a: Order, b: Order) => a.id === b.id || (!!a.customer && a.customer.id === b.customer?.id)
  const active = useMemo(() => (oneMode ? (current ? (orders ?? []).filter(o => sameBox(o, current)) : []) : orders), [oneMode, current, orders])
  const boxLeft = (o: Order) => (orders ?? []).filter(x => sameBox(x, o)).reduce((n, x) => n + orderRemaining(x), 0)
  const boxUnits = (o: Order) => (orders ?? []).filter(x => sameBox(x, o)).reduce((n, x) => n + orderUnits(x), 0)
  const ordersRef = useRef<Order[] | null>(null)
  ordersRef.current = active
  // One label per customer: her own label ID (CU-…) covers every live and every sales sheet she bought from.
  const [boxes, setBoxes] = useState<Map<string, OpenBox>>(new Map())
  const boxesRef = useRef(boxes)
  boxesRef.current = boxes
  const boxOf = (o: Order) => boxCodeOf(o, boxesRef.current)
  /** Orders that go in the box with this label: her CU-… label, or an older DD-… label already on her box. */
  const inBox = (list: Order[] | null, code: string) => (list ?? []).filter(o => labelFits(o, code, boxesRef.current))

  const loadNo = useRef(0)
  const load = useCallback(async () => {
    const no = ++loadNo.current
    const stale = () => no !== loadNo.current // a newer load started: its answer is the right one
    const list = ids ? await loadOrdersWithBoxmates(ids) : await loadOrders({ status: ['open', 'picking'] })
    // Boxes show in the same order as your Pick and pack list (and your printed labels); her other orders sit with her.
    const firstOf = new Map<string, number>()
    list.forEach(o => { const i = ids?.indexOf(o.id) ?? -1; const k = o.customer?.id ?? o.id; if (i >= 0 && !firstOf.has(k)) firstOf.set(k, i) })
    const rank = (o: Order) => (firstOf.get(o.customer?.id ?? o.id) ?? 1e6) + (ids?.includes(o.id) ? 0 : 0.5)
    const active = list.filter(o => o.status !== 'cancelled' && o.status !== 'shipped').sort((a, b) => (ids ? rank(a) - rank(b) : (a.customer?.name ?? '').localeCompare(b.customer?.name ?? '')))
    if (stale()) return
    setOrders(active)
    loadOpenBoxes(active.map(o => o.customer?.id)).then(setBoxes)
    const variantIds = [...new Set(active.flatMap(o => o.lines.filter(l => l.variant_id && lineRemaining(l) > 0).map(l => l.variant_id!)))]
    if (variantIds.length) {
      const data: any[] = []
      for (const some of batchesOf(variantIds)) data.push(...await selectAll<any>((from, to) => supabase.from('units').select('variant_id, location:locations(code,name)').eq('status', 'in_stock').in('variant_id', some).order('id').range(from, to)).catch(() => []))
      if (stale()) return
      const map: Record<string, Record<string, number>> = {}
      const names: Record<string, string> = {}
      for (const u of data) {
        const code = u.location?.code ?? 'No bin'
        if (u.location?.name) names[code] = u.location.name
        map[u.variant_id] ??= {}
        map[u.variant_id][code] = (map[u.variant_id][code] ?? 0) + 1
      }
      setStock(Object.fromEntries(Object.entries(map).map(([v, m]) => [v, Object.entries(m).map(([code, n]) => ({ code, n, name: names[code] as string | undefined })).sort((a, b) => Number(isShownCode(a.code)) - Number(isShownCode(b.code)) || a.code.localeCompare(b.code))])))
      const ph = await photoSel('path,sort')
      const vs: any[] = []
      for (const some of batchesOf(variantIds)) {
        let { data: got, error } = await supabase.from('variants').select(`id,upc, item:items(photos:item_photos(${ph}))`).in('id', some)
        if (error) ({ data: got } = await supabase.from('variants').select(`id, item:items(photos:item_photos(${ph}))`).in('id', some) as any)
        vs.push(...(got ?? []))
      }
      // The scent, size or color's own photo when it has one, so the picker grabs the right one.
      const firstPhoto = (v: any) => bestPhoto(v.item?.photos, v.id)
      const urls = await photoUrls([...new Set(((vs ?? []) as any[]).map(firstPhoto).filter(Boolean))] as string[])
      setExtra(Object.fromEntries(((vs ?? []) as any[]).map(v => [v.id, { upc: v.upc ?? null, photo: urls[firstPhoto(v) ?? ""] ?? null }])))
    } else setStock({})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idsKey])
  useEffect(() => { load() }, [load])

  useEffect(() => { try { localStorage.setItem('scanCamera', camera ? 'on' : 'off') } catch { /* ignore */ } }, [camera])
  useEffect(() => {
    const refocus = () => { if (!document.querySelector('.sheet-panel')) inputRef.current?.focus({ preventScroll: true }) }
    refocus()
    const id = window.setInterval(() => { if (document.activeElement === document.body) refocus() }, 800)
    return () => clearInterval(id)
  }, [])

  // One row per item still to pick, sorted by bin so you walk the aisles in order.
  const tasks = useMemo(() => {
    const byVariant = new Map<string, { line: OrderLine; need: number; orders: Order[] }>()
    const unknown: { order: Order; line: OrderLine }[] = []
    const free: { order: Order; line: OrderLine }[] = []
    for (const o of active ?? []) for (const l of o.lines) {
      const rem = lineRemaining(l)
      if (!rem) continue
      if (isOpenFreeLine(l)) { free.push({ order: o, line: l }); continue }
      if (!l.variant_id) { unknown.push({ order: o, line: l }); continue }
      const t = byVariant.get(l.variant_id) ?? { line: l, need: 0, orders: [] }
      t.need += rem
      if (!t.orders.includes(o)) t.orders.push(o)
      byVariant.set(l.variant_id, t)
    }
    const list = [...byVariant.entries()].map(([vid, t]) => ({ vid, ...t, bins: stock[vid] ?? [] }))
    list.sort((a, b) => (a.bins[0]?.code ?? 'ZZZ').localeCompare(b.bins[0]?.code ?? 'ZZZ'))
    return { list, unknown, free }
  }, [active, stock])

  /** Orders (and their line) that still need this variation. */
  function needing(variantId: string) {
    const out: { order: Order; line: OrderLine }[] = []
    for (const o of ordersRef.current ?? []) for (const l of o.lines) if (l.variant_id === variantId && lineRemaining(l) > 0) out.push({ order: o, line: l })
    return out
  }

  /** Boxes still waiting on a free item (#100) whose piece hasn't been chosen yet. */
  function needingFree() {
    const out: { order: Order; line: OrderLine }[] = []
    for (const o of ordersRef.current ?? []) for (const l of o.lines) if (isOpenFreeLine(l)) out.push({ order: o, line: l })
    return out
  }

  // Scans are handled one at a time, in order. On slow internet a tag can still be looking itself up when the box
  // is scanned: the box waits its turn instead of being missed.
  const scanLine = useRef<Promise<void>>(Promise.resolve())
  const scanNow = useRef<(raw: string) => Promise<void>>(async () => {})
  function handle(raw: string) {
    scanLine.current = scanLine.current.then(async () => {
      try { await scanNow.current(raw) }
      catch { feedbackBad(); setMsg({ kind: 'bad', text: `${raw.trim()} didn’t go through. Check your internet and scan it again.` }) }
      await new Promise(r => setTimeout(r, 30)) // let the screen catch up before the next scan
    })
  }
  scanNow.current = readScan
  async function readScan(raw: string) {
    const code = raw.trim().toUpperCase()
    if (!code) return
    if (isBoxCode(code)) return scanBox(code)
    if (isBinCode(code)) return scanBin(normalizeBinCode(code)!)
    const unit = await findUnit(code)
    if (!unit) {
      // A product UPC or a Live # works too: grab any in-stock piece of that item.
      const vid = Object.entries(extra).find(([, x]) => x.upc && x.upc === code)?.[0]
        ?? tasks.list.find(t => (t.line.variant?.live_number ?? t.line.live_number) === code.padStart(4, '0'))?.vid
      if (vid) return grab(vid)
      feedbackBad(); setMsg({ kind: 'bad', text: `${code} isn't one of your tags or products in this pick.` }); return
    }
    const inHand = handRef.current
    if (inHand.length && inHand[0].unit.variant.id !== unit.variant.id) {
      stop(`Box first! You're holding #${showLive(inHand[0].unit.variant.live_number)}. Scan its customer's box, or tap Put back.`); return
    }
    if (inHand.some(h => h.unit.id === unit.id)) { feedbackBad(); setMsg({ kind: 'info', text: `That tag is already in your hand. Grab another #${showLive(unit.variant.live_number)}, or scan the box.` }); return }
    if (unit.status !== 'in_stock') { feedbackBad(); setMsg({ kind: 'bad', text: `${code} isn't in stock (${unit.status}). Grab a different tag of #${showLive(unit.variant.live_number)}.` }); return }
    const need = needing(unit.variant.id)
    // A free item (#100): the seller decides who gets it from the replay. Scan the free tag, then the winner's box.
    if (!need.length && isFree(unit.variant.live_number) && needingFree().length) {
      const { data: loc } = await supabase.from('units').select('location_id').eq('id', unit.id).single()
      feedbackOk()
      setHeld({ unit, fromBin: unit.location?.code ?? null, fromBinId: (loc as any)?.location_id ?? null })
      setMsg({ kind: 'info', text: `🎁 Free item! Check your replay, then scan the box of the buyer who won it: ${[...new Set(needingFree().map(n => n.order.customer?.name ?? n.order.code))].join(', ')}.` })
      return
    }
    if (!need.length) {
      const later = oneMode && (orders ?? []).some(o => o.lines.some(l => l.variant_id === unit.variant.id && lineRemaining(l) > 0))
      stop(later ? `Not for ${current?.customer?.name ?? 'this customer'}. #${showLive(unit.variant.live_number)} is for another customer. Put it back for now.` : `Nobody in this pick needs #${showLive(unit.variant.live_number)}. Put it back.`)
      return
    }
    const total = need.reduce((n, x) => n + lineRemaining(x.line), 0)
    if (inHand.length >= total) { feedbackBad(); setMsg({ kind: 'bad', text: `You already have all ${total} #${showLive(unit.variant.live_number)} this pick needs. Put that one back and scan the box.` }); return }
    const { data: loc } = await supabase.from('units').select('location_id').eq('id', unit.id).single()
    feedbackOk()
    const now = [...inHand, { unit, fromBin: unit.location?.code ?? null, fromBinId: (loc as any)?.location_id ?? null }]
    setHand(now)
    const names = need.map(n => `${n.order.customer?.name ?? 'Customer'}${lineRemaining(n.line) > 1 ? ` (×${lineRemaining(n.line)})` : ''}`)
    const most = Math.max(...need.map(n => lineRemaining(n.line)))
    const counted = total > 1 ? `${now.length} of ${total} in your hand. ` : ''
    setMsg({ kind: 'info', text: need.length === 1
      ? (now.length < most ? `${counted}Scan the next #${showLive(unit.variant.live_number)} tag, then ${names[0]}'s box.` : `${counted}Now scan ${need[0].order.customer?.name ?? 'the'}'s box.`)
      : `${counted}Scan another tag, or scan any of these boxes: ${[...new Set(names)].join(', ')}.` })
  }

  /** Pick a piece without scanning its tag: takes one in-stock piece of this item (from the first bin). */
  async function grab(vid: string) {
    const need = needing(vid)
    if (!need.length) { feedbackBad(); setMsg({ kind: 'bad', text: 'Nobody in this pick needs that item.' }); return }
    const { data } = await supabase.from('units').select(UNIT_SELECT + ', location_id').eq('variant_id', vid).eq('status', 'in_stock').limit(50)
    // Pack from the shelf first; the sample in the shown box goes last (it's the one you put away if it doesn't sell).
    const list = ((data ?? []) as any[]).sort((a, b) => Number(isShownCode(a.location?.code)) - Number(isShownCode(b.location?.code)) || (a.location?.code ?? 'ZZZ').localeCompare(b.location?.code ?? 'ZZZ'))
    if (!list.length) { feedbackBad(); setMsg({ kind: 'bad', text: 'None of these are in stock. Tap "Can\'t find it".' }); return }
    // Grab every piece this pick needs (or all there are), so 2 for one buyer go in together.
    const total = need.reduce((n, x) => n + lineRemaining(x.line), 0)
    const pieces: Held[] = list.slice(0, total).map(u => ({ unit: u as UnitInfo, fromBin: u.location?.code ?? null, fromBinId: u.location_id ?? null }))
    if (need.length === 1) return packInto(need[0].order, need[0].line, pieces)
    feedbackOk(); setHand(pieces)
    setMsg({ kind: 'info', text: `${pieces.length} in your hand. Scan each buyer's box or tap it below.` })
  }

  /** Warehouse style: scan the bin you're standing at to confirm it's the right one before you grab. */
  function scanBin(code: string) {
    if (heldRef.current) { feedbackBad(); setMsg({ kind: 'bad', text: `That's a bin label. Scan the customer's box for #${showLive(heldRef.current.unit.variant.live_number)}, or tap Put back.` }); return }
    const idx = tasks.list.findIndex(t => t.bins.some(b => b.code === code))
    if (idx >= 0) {
      const t = tasks.list[idx]
      setFocus(idx)
      feedbackOk()
      setMsg({ kind: 'ok', text: `Right bin! Grab ${t.need > 1 ? `${t.need} of ` : ''}#${t.line.variant?.live_number ?? t.line.live_number} from ${code}, then scan ${t.need > 1 ? 'each tag' : 'its tag'}.` })
      return
    }
    const next = tasks.list[Math.min(focus, tasks.list.length - 1)]
    feedbackBad()
    setMsg({ kind: 'bad', text: next?.bins[0] ? `Wrong bin. Nothing in this pick is in ${code}. Next up is #${next.line.variant?.live_number ?? next.line.live_number} in ${next.bins[0].code}.` : `Nothing in this pick is in ${code}.` })
  }

  /** A big red stop sign that can't be missed, then it fades on its own. */
  function stop(text: string) {
    feedbackBad()
    setMsg({ kind: 'bad', text })
    setWrong(text)
    window.clearTimeout(wrongTimer.current)
    wrongTimer.current = window.setTimeout(() => setWrong(null), 3500)
  }

  async function scanBox(code: string) {
    const h = heldRef.current
    if (!h) {
      // One customer at a time: scanning a box with empty hands switches to that customer.
      const mine = oneMode ? inBox(orders, code) : []
      const other = mine.find(o => orderRemaining(o) > 0) ?? mine[0]
      if (other) { feedbackOk(); setOneId(other.id); setFocus(0); setMsg({ kind: 'ok', text: `Now picking for ${other.customer?.name ?? other.code}. Go to the bin shown.` }); return }
      feedbackBad(); setMsg({ kind: 'bad', text: 'Scan an item first, then its box.' }); return
    }
    // Her box can hold orders from more than one live: the label scans for all of them.
    const cands = inBox(ordersRef.current, code)
    let order: Order | undefined, match: OrderLine | undefined
    for (const o of cands) { const l = o.lines.find(x => x.variant_id === h.unit.variant.id && lineRemaining(x) > 0); if (l) { order = o; match = l; break } }
    // An order already finished for this item (its customer already has hers) is a wrong box too.
    if (!match && isFree(h.unit.variant.live_number)) {
      for (const o of cands) { const f = o.lines.find(isOpenFreeLine); if (f) return packFree(h, o, f) }
    }
    if (!order || !match) {
      const right = needing(h.unit.variant.id).map(n => `${n.order.customer?.name ?? 'Customer'} (${boxOf(n.order)})`)
      const other = inBox(orders, code)[0]
      const whose = other ? `That box is ${other.customer?.name ?? other.code}'s. ` : ''
      stop(`Wrong box! Don't put it in. ${whose}#${showLive(h.unit.variant.live_number)} goes to ${[...new Set(right)].join(' or ') || 'nobody in this pick'}.`)
      return
    }
    await packInto(order, match)
  }

  /** This buyer won a free item: this free piece becomes theirs, then goes in their box. */
  async function packFree(h: Held, order: Order, line: OrderLine) {
    if (!shop) return
    try {
      const chosen = await chooseFreeItem(shop.id, line, { id: h.unit.variant.id, name: h.unit.variant.item.name, label: h.unit.variant.label })
      await packInto(order, chosen, [h])
    } catch (e: any) { feedbackBad(); setMsg({ kind: 'bad', text: e.message ?? 'That didn’t save. Try again.' }) }
  }

  /** Puts the pieces in your hand into this box: as many as this buyer still needs. Any extra stay in your hand. */
  async function packInto(order: Order, line: OrderLine, pieces: Held[] = handRef.current) {
    if (!shop || !pieces.length) return
    const go = pieces.slice(0, Math.max(1, lineRemaining(line)))
    const left = pieces.slice(go.length)
    const packed: Held[] = []
    let finished = false
    try {
      // Save the spot on the order first. If another helper already packed it, nothing leaves the shelf twice.
      const spots = await addPicked(line.id, go.length)
      if (!spots) { setHand([]); stop(`Another helper already packed #${showLive(go[0].unit.variant.live_number)} for ${order.customer?.name ?? order.code}. Put yours back.`); load(); return }
      let failed = ''
      for (const h of go.slice(0, spots)) {
        const { data: moved, error } = await supabase.from('units').update({ status: 'packed', order_id: order.id, order_line_id: line.id, location_id: null }).eq('id', h.unit.id).eq('status', 'in_stock').select('id')
        if (error) { failed = error.message; break }
        if (!moved?.length) { failed = `Tag ${h.unit.tag_code} was just taken by another helper. Grab a different one.`; continue }
        await supabase.from('movements').insert({ shop_id: shop.id, unit_id: h.unit.id, from_location: h.fromBinId, to_location: null, action: `pick:${order.code}` })
        packed.push(h)
      }
      if (packed.length < spots) await addPicked(line.id, packed.length - spots)
      if (!packed.length) { setHand([]); feedbackBad(); setMsg({ kind: 'bad', text: failed }); load(); return }
      const { data: now } = await supabase.from('order_lines').select('qty,picked,short').eq('order_id', order.id)
      finished = !!now && now.every(l => l.qty - l.picked - l.short <= 0)
    } catch (e: any) { feedbackBad(); setMsg({ kind: 'bad', text: e.message ?? 'That didn’t save. Try again.' }); load(); return }
    const n = packed.length
    // Show it as packed right away, so the next scan counts from here.
    setOrders(list => (list ?? []).map(o => o.id !== order.id ? o : { ...o, lines: o.lines.map(l => l.id === line.id ? { ...l, picked: l.picked + n } : l) }))
    // Her box is only complete when every live she bought from is in it.
    const moreHere = (orders ?? []).some(x => x.id !== order.id && x.customer && x.customer.id === order.customer?.id && orderRemaining(x) > 0)
    // Her box may also hold an order from another live that isn't in this pick list.
    const box = order.customer ? boxesRef.current.get(order.customer.id) : undefined
    const elsewhere = !!box && box.orderIds.some(id => !(orders ?? []).some(x => x.id === id))
    const boxDone = finished && !moreHere && !elsewhere
    await supabase.from('orders').update({ status: finished ? 'packed' : 'picking', updated_at: new Date().toISOString() }).eq('id', order.id)
    feedbackOk()
    setHand(left)
    const who = order.customer?.name ?? order.code
    const live = `#${showLive(packed[0].unit.variant.live_number)}`
    const what = n > 1 ? `${n} of ${live} are` : `${live} is`
    if (left.length) setMsg({ kind: 'ok', text: `${what} in ${who}'s box. ${left.length} more in your hand: scan the next box.` })
    else if (finished) {
      setDone(d => [...d, order.code])
      setMsg({ kind: 'ok', text: boxDone ? `${what} in. ${who}'s box is complete! Tape it up.` : moreHere ? `${what} in ${who}'s box. She has more from another live: scan the next item.` : `${what} in. ${who}'s box also holds her order from another live (${boxOf(order)}). Tape it once that's packed too.` })
    } else setMsg({ kind: 'ok', text: `${what} in ${who}'s box. Scan the next item.` })
    toast(`${n > 1 ? `${n} × ${live}` : packed[0].unit.tag_code} → ${boxOf(order)}`, {
      undo: async () => {
        for (const h of packed) {
          await supabase.from('units').update({ status: 'in_stock', order_id: null, order_line_id: null, location_id: h.fromBinId }).eq('id', h.unit.id)
          await supabase.from('movements').insert({ shop_id: shop.id, unit_id: h.unit.id, to_location: h.fromBinId, action: `unpick:${order.code}` })
        }
        await addPicked(line.id, -n)
        await supabase.from('orders').update({ status: 'picking' }).eq('id', order.id)
        setDone(d => d.filter(c => c !== order.code))
        load()
      },
    })
    load()
  }

  async function markShort(t: { vid: string }) {
    const need = needing(t.vid)
    const first = need[0]
    if (!first) return
    await supabase.from('order_lines').update({ short: first.line.short + 1 }).eq('id', first.line.id)
    if (orderRemaining(first.order) - 1 === 0) await supabase.from('orders').update({ status: 'packed', updated_at: new Date().toISOString() }).eq('id', first.order.id)
    toast(`Marked 1 short for ${first.order.code}`, {
      undo: async () => { await supabase.from('order_lines').update({ short: first.line.short }).eq('id', first.line.id); await supabase.from('orders').update({ status: 'picking' }).eq('id', first.order.id); load() },
    })
    load()
  }

  function submit(e: FormEvent) { e.preventDefault(); handle(manual); setManual('') }

  if (!orders) return <p className="muted">Loading…</p>

  const totalUnits = orders.reduce((s, o) => s + orderUnits(o), 0)
  const left = orders.reduce((s, o) => s + orderRemaining(o), 0)
  const pct = totalUnits ? Math.round(((totalUnits - left) / totalUnits) * 100) : 0
  const heldNeed = held ? needing(held.unit.variant.id) : []
  const heldFree = held && !heldNeed.length && isFree(held.unit.variant.live_number) ? needingFree() : []

  return (
    <div className="stack wide-gap">
      <Link to="/orders" className="back-link">‹ Orders</Link>
      <div className="page-head">
        <div><span className="eyebrow">Pick and pack · {orders.length} order{orders.length === 1 ? '' : 's'}</span><h1>Picking</h1></div>
        <div className="row-gap">
          {orders.length > 1 && (
            <div className="seg" role="tablist" aria-label="How to pick">
              <button role="tab" aria-selected={!oneMode} className={!oneMode ? 'on' : ''} onClick={() => { setOneMode(false); setHeld(null); setFocus(0) }}>All together</button>
              <button role="tab" aria-selected={oneMode} className={oneMode ? 'on' : ''} onClick={() => { setOneMode(true); setHeld(null); setFocus(0) }}>One customer at a time</button>
            </div>
          )}
          <Link className="btn ghost" to={`/box-labels?ids=${orders.map(o => o.id).join(',')}`}>Print customer labels</Link>
          <button className={`btn ${camera ? 'gold' : 'outline-gold'}`} onClick={() => setCamera(c => !c)}>{camera ? 'Stop camera' : 'Use camera'}</button>
        </div>
      </div>

      <div className="progress"><span style={{ width: `${pct}%` }} /></div>
      <p className="muted small">{totalUnits - left} of {totalUnits} items packed{left === 0 && totalUnits ? '. Every box is done.' : ''}</p>
      {left === 0 && totalUnits > 0 && (
        <div className="audit-allgood"><span aria-hidden>✓</span><div><b>Every box is packed</b><span>Last step: put the unsold samples from your shown box back in their bins. Want to double check a box first? Box audit is there if you need it.</span><div className="row-gap"><Link className="btn glass self-start" to="/leftovers">Put away leftovers</Link><Link className="btn glass self-start" to="/box-audit">Box audit (optional)</Link></div></div></div>
      )}

      {wrong && <div className="pick-stop" role="alert" onClick={() => setWrong(null)}><span aria-hidden="true">✋</span><b>{wrong}</b></div>}

      {oneMode && (
        <section className="card stack one-at-a-time" aria-label="Customer you're picking for">
          <span className="eyebrow">One customer at a time · tap a name or scan their box to switch</span>
          <div className="cust-strip">
            {orders.filter((o, i) => orders.findIndex(x => sameBox(x, o)) === i).map(o => {
              const r = boxLeft(o), u = boxUnits(o)
              return (
                <button key={o.id} className={`cust-chip ${current && sameBox(o, current) ? 'on' : ''} ${r === 0 ? 'done' : ''}`} disabled={!!held} onClick={() => { setOneId((orders.find(x => sameBox(x, o) && orderRemaining(x) > 0) ?? o).id); setFocus(0) }}>
                  <b>{o.customer?.name ?? o.code}</b><small>{r === 0 ? 'Done ✓' : `${u - r} of ${u}`}</small>
                </button>
              )
            })}
          </div>
          {current && boxLeft(current) === 0 && (
            <div className="one-done">
              <b>✓ {current.customer?.name ?? current.code}'s box is complete. Tape it up!</b>
              <Link className="link-btn self-start" to={`/box-audit/${boxOf(current)}`}>Nervous? Audit this box before you tape it (optional)</Link>
              {pending[0]
                ? <button className="btn gold big" onClick={() => { setOneId(pending[0].id); setFocus(0); setMsg({ kind: 'info', text: `Now picking for ${pending[0].customer?.name ?? pending[0].code}.` }) }}>Next customer: {pending[0].customer?.name ?? pending[0].code}</button>
                : <span className="ok-text">Every box is done.</span>}
            </div>
          )}
        </section>
      )}

      {(() => {
        const t = held ? tasks.list.find(x => x.vid === held.unit.variant.id) : tasks.list[Math.min(focus, tasks.list.length - 1)]
        if (!t) return null
        const x = extra[t.vid] ?? { upc: null, photo: null }
        const where = splitBin(held?.fromBin ?? t.bins[0]?.code)
        const live = t.line.variant?.live_number ?? t.line.live_number
        return (
          <section className={`pick-hero${held ? ' holding' : ''}${x.photo ? '' : ' no-photo'}`} aria-label="Next item to pick">
            {x.photo && <div className="pick-photo"><img src={x.photo} alt="" /></div>}
            <div className="pick-info">
              <span className="pick-kicker">{held ? (t.need > 1 ? `In your hand · ${hand.length} of ${t.need}` : 'In your hand') : `Next up · ${Math.min(focus, tasks.list.length - 1) + 1} of ${tasks.list.length}`}</span>
              <div className="pick-live-row">
                <span className="pick-live">#{live}</span>
                {t.need > 1 && <span className="pick-qty" aria-label={`Quantity ${t.need}`}><small>Qty</small><b>{t.need}</b></span>}
              </div>
              <b className="pick-name">{t.line.variant ? t.line.variant.item.name : t.line.description}</b>
              <span className="pick-variant">{t.line.variant?.label && t.line.variant.label !== 'One size' ? t.line.variant.label : ''}{t.need > 1 ? `${t.line.variant?.label && t.line.variant.label !== 'One size' ? ' · ' : ''}Grab ${t.need}` : ''}</span>
              {where ? (
                <div className="pick-where">
                  <span><small>Aisle</small><b>{where.aisle}</b></span>
                  <span><small>Section</small><b>{where.section}</b></span>
                  <span><small>Shelf</small><b>{where.shelf}</b></span>
                  <span><small>Bin</small><b>{where.bin}</b></span>
                </div>
              ) : t.bins[0] && /^BIN-\d+$/.test(held?.fromBin ?? t.bins[0].code) ? (
                <div className="pick-where named">
                  <span><small>Bin</small><b>{held?.fromBin ?? t.bins[0].code}</b></span>
                  {(() => { const nm = t.bins.find(b => b.code === (held?.fromBin ?? t.bins[0].code))?.name; return nm && <span className="pick-binname"><small>Look for</small><b>{nm}</b></span> })()}
                </div>
              ) : <p className="pick-nobin">{t.bins[0] ? (isShownCode(held?.fromBin ?? t.bins[0].code) ? 'In your shown box (the sample from the live)' : `Location: ${t.bins[0].code}`) : 'Not in a bin yet. Check the "No bin" pile.'}</p>}
              {onMap(held?.fromBin ?? t.bins[0]?.code) && <button className="link-btn self-start" onClick={() => setMapFor(held?.fromBin ?? t.bins[0].code)}>Show me on the map</button>}
              {t.bins.length > 1 && <span className="muted small">Also in: {t.bins.slice(1).map(b => isShownCode(b.code) ? `your shown box (${b.n})` : b.code).join(', ')}</span>}
              {t.line.price != null && <span className="pick-price">{Number(t.line.price) === 0 ? 'Free' : `${money(t.line.price)} each`}</span>}
              {x.upc && <div className="pick-upc"><UpcBars value={x.upc} /><span>UPC {x.upc}</span></div>}
              <div className="pick-buyers">
                <small>{t.orders.length === 1 ? 'Bought by' : `Bought by ${t.orders.length} customers · any order is fine`}</small>
                <div>{t.orders.map(o => {
                  const n = o.lines.filter(l => l.variant_id === t.vid).reduce((sum, l) => sum + lineRemaining(l), 0)
                  return <span key={o.id} className="buyer-chip">{o.customer?.name ?? o.code}{n > 1 ? ` ×${n}` : ''}</span>
                })}</div>
              </div>
              {!held && (
                <div className="pick-actions">
                  <button className="btn gold big" onClick={() => grab(t.vid)}>Picked it</button>
                  <button className="btn ghost big" onClick={() => markShort(t)}>Can't find it</button>
                  {tasks.list.length > 1 && <button className="btn ghost big" onClick={() => setFocus(f => (f + 1) % tasks.list.length)}>Skip for now</button>}
                </div>
              )}
            </div>
          </section>
        )
      })()}

      <div className={`pick-step ${held ? 'box' : 'item'}`}>
        <div className="pick-steps">
          <span className={!held ? 'on' : 'done'}>1 · Scan bin, then item</span>
          <span className={held ? 'on' : ''}>2 · Scan customer box</span>
        </div>
        {held && (
          <div className="hit-main">
            <span className="live-num">#{showLive(held.unit.variant.live_number)}</span>
            <div className="hit-text"><b>{held.unit.variant.item.name}</b><span className="muted">{held.unit.variant.label} · {hand.length > 1 ? `tags ${hand.map(h => h.unit.tag_code).join(', ')}` : `tag ${held.unit.tag_code}`}</span></div>
            {(() => { const need = heldNeed.reduce((n, x) => n + lineRemaining(x.line), 0); return need > 1 && <span className="hand-count" aria-label={`${hand.length} of ${need} in your hand`}><b>{hand.length}</b><small>of {need}</small></span> })()}
            <button className="link-btn" onClick={() => { setHeld(null); setMsg({ kind: 'info', text: 'Put it back. Scan an item tag.' }) }}>Put back</button>
          </div>
        )}
        <p className={`pick-msg ${msg.kind}`}>{msg.text}</p>
        {held && heldNeed.length > 0 && (
          <div className="row-gap">
            <span className="muted">No scanner? Tap the box:</span>
            {heldNeed.map(n => <button key={n.line.id} className="btn gold big" onClick={() => packInto(n.order, n.line)}>{n.order.customer?.name ?? n.order.code}{lineRemaining(n.line) > 1 ? ` · needs ${lineRemaining(n.line)}` : ''}</button>)}
          </div>
        )}
        {held && heldFree.length > 0 && (
          <div className="row-gap">
            <span className="muted">Who won this free item? Tap their box:</span>
            {heldFree.map(n => <button key={n.line.id} className="btn gold big" onClick={() => packFree(held, n.order, n.line)}>🎁 {n.order.code} · {n.order.customer?.name ?? ''}</button>)}
          </div>
        )}
      </div>

      {!camera && <FreeCameraTip onUse={() => setCamera(true)} />}
      {camera && <CameraScanner onCode={handle} repeatDelay={1500} />}
      <form onSubmit={submit} className="scan-input">
        <input ref={inputRef} {...quietKb.box} value={manual} onChange={e => setManual(e.target.value)} onKeyDown={scanBoxKeyDown} placeholder={held ? 'Scan the box label (DD-…)' : 'Scan the bin, then the item tag'} autoComplete="off" autoCapitalize="characters" enterKeyHint="go" aria-label="Scan" />
        <button className="btn primary">Enter</button>
        <KeyboardButton kb={quietKb} />
      </form>

      <FreeChooser line={choosing?.line ?? null} buyer={choosing?.order.customer?.name ?? 'this buyer'} onClose={() => setChoosing(null)} onChosen={() => { setChoosing(null); load() }} />

      <div className="detail-layout">
        <div className="card stack">
          <span className="eyebrow">Pick list · walk in this order</span>
          {tasks.list.length === 0 && tasks.unknown.length === 0 && tasks.free.length === 0 && <p className="muted">Nothing left to pick.</p>}
          {tasks.list.map(t => (
            <div key={t.vid} className={`order-line ${held?.unit.variant.id === t.vid ? 'active' : ''}`}>
              <span className="live-num small-live">#{showLive(t.line.variant?.live_number ?? t.line.live_number)}</span>
              <div className="hit-text grow">
                <b>{t.line.variant ? `${t.line.variant.item.name} · ${t.line.variant.label}` : t.line.description}</b>
                <span className="muted small">
                  {t.bins.length ? t.bins.map(b => `${isShownCode(b.code) ? 'shown box' : b.code}${b.n > 1 ? ` (${b.n})` : ''}`).join(', ') : <span className="danger-text">none in stock</span>}
                  {t.line.price != null ? ` · ${money(t.line.price)}` : ''}
                  {' · for '}{t.orders.map(o => o.customer?.name ?? o.code).join(', ')}
                </span>
              </div>
              <b className="gold">×{t.need}</b>
              <button className="link-btn danger-text" onClick={() => markShort(t)} title="Can't find one">Short</button>
            </div>
          ))}
          {tasks.free.map(({ order, line }) => (
            <div key={line.id} className="order-line free-line">
              <span className="live-num small-live">#100</span>
              <div className="hit-text grow"><b>🎁 Free item{line.qty > 1 ? ` × ${lineRemaining(line)}` : ''} for {order.customer?.name ?? order.code}</b><span className="muted small">Check the replay. Scan any free tag, then this box, or choose it here.</span></div>
              <button className="btn gold" onClick={() => setChoosing({ order, line })}>Choose it</button>
            </div>
          ))}
          {tasks.unknown.map(({ order, line }) => (
            <div key={line.id} className="order-line">
              <span className="live-num small-live danger-text">#{showLive(line.live_number ?? '—')}</span>
              <div className="hit-text grow"><b>{line.description ?? 'Item not in inventory'}</b><span className="muted small">Not in inventory · for {order.customer?.name ?? order.code}. Pack by hand, then mark it.</span></div>
              <button className="link-btn" onClick={async () => { await supabase.from('order_lines').update({ picked: line.picked + lineRemaining(line) }).eq('id', line.id); if (orderRemaining(order) - lineRemaining(line) === 0) await supabase.from('orders').update({ status: 'packed' }).eq('id', order.id); load() }}>Packed by hand</button>
              <button className="link-btn danger-text" onClick={async () => { await supabase.from('order_lines').update({ short: line.short + lineRemaining(line) }).eq('id', line.id); load() }}>Short</button>
            </div>
          ))}
        </div>
        <div className="card stack">
          <span className="eyebrow">Boxes</span>
          {orders.map(o => {
            const r = orderRemaining(o)
            return (
              <Link key={o.id} to={`/order/${o.code}`} className={`box-row ${r === 0 ? 'complete' : ''} ${done.includes(o.code) ? 'pop' : ''}`}>
                <span className="mono gold">{boxOf(o)}</span>
                <span className="grow">{o.customer?.name ?? '—'}{boxOf(o) !== o.code && <small className="muted"> · same box, {o.live_date ? `live ${new Date(o.live_date + 'T12:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}` : o.code}</small>}</span>
                <span className={r === 0 ? 'ok-text' : 'muted'}>{r === 0 ? 'Done ✓' : `${orderUnits(o) - r}/${orderUnits(o)}`}</span>
              </Link>
            )
          })}
        </div>
      </div>
      <Sheet open={!!mapFor && !!onMap(mapFor)} onClose={() => setMapFor(null)} title={mapFor ?? ''}>
        {layout && mapFor && onMap(mapFor) && <BinOnMap layout={layout} binId={onMap(mapFor)!.id} bare />}
      </Sheet>
    </div>
  )
}
