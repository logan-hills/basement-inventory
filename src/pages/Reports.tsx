import { useEffect, useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { selectAll } from '../lib/selectAll'
import { useSession } from '../lib/session'
import { money } from '../lib/data'
import { downloadFile, toCsv } from '../lib/csv'
import { loadStock, margin, shelfPrice, type StockRow } from '../lib/stock'
import { BarList, ColumnChart, SegmentBar } from '../components/Charts'
import Icon from '../components/Icon'
import { allocate, availability, type Claim as BotClaim } from '../lib/livebot'
import { livePrice } from '../lib/lives'
import { localDay } from '../lib/dates'
import { can, FEATURE_PLAN, PLAN_NAMES, type Feature } from '../lib/plan'

type OrderRow = { id: string; status: string; total: number | null; live_date: string | null; created_at: string; customer_id: string | null; customer: { name: string } | null; lines: { qty: number; price: number | null; picked: number; short: number; variant_id: string | null; live_number: string | null; description: string | null; variant: { cost: number | null; label: string; item: { name: string; category: string | null } } | null }[] }
type TonightItem = { live_id: string; qty: number; sale_price: number | null; variant: { live_number: string; price: number | null; sale_price: number | null } | null }
type Removed = { removed_reason: string | null; removed_at: string | null; variant: { price: number | null; cost: number | null } | null }

/** Every report a seller can print, in page order. Every plan gets Reports; `need` says which plan's tools a report
 *  reads from (Basic: your Shared Page lives; Bot Only: the bot's claims; Gem: stock; Crown and up: orders and sales). */
const REPORTS = [
  { k: 'summary', label: 'Big numbers', hint: 'The totals for the tools on your plan', icon: 'dollar', need: 'live' },
  { k: 'myLives', icon: 'live', label: 'My Shared Page lives', hint: 'Slots you booked and how long you were live', need: 'live' },
  { k: 'botLives', icon: 'reports', label: 'Bot claims by live', hint: 'Claims, buyers and pieces the bot caught each live', need: 'bot' },
  { k: 'botBuyers', icon: 'users', label: 'Top bot buyers', hint: 'Who claims the most on your lives', need: 'bot' },
  { k: 'categories', icon: 'tag', label: 'Top categories', hint: 'What sold in each category, in percents', need: 'toolkit' },
  { k: 'lives', icon: 'reports', label: 'Sales by live', hint: 'Each live night\'s totals', need: 'toolkit' },
  { k: 'best', icon: 'sparkle', label: 'Best sellers', hint: 'Your top pieces', need: 'toolkit' },
  { k: 'customers', icon: 'users', label: 'Top customers', hint: 'Your biggest buyers', need: 'toolkit' },
  { k: 'stockAge', icon: 'clock', label: 'Stock age', hint: 'How long pieces have sat', need: 'inventory' },
  { k: 'stockCat', icon: 'inventory', label: 'Stock by category', hint: 'What\'s on the shelf, by category', need: 'inventory' },
  { k: 'oldest', icon: 'clock', label: 'Oldest stock', hint: 'Pieces to put on sale', need: 'inventory' },
  { k: 'lowMargin', icon: 'trend', label: 'Low margin items', hint: 'Pieces making you the least', need: 'inventory' },
  { k: 'damage', icon: 'damaged', label: 'Damage by reason', hint: 'What went wrong most', need: 'inventory' },
] as const satisfies readonly { k: string; label: string; hint: string; icon: string; need: Feature }[]
type Slot = { id: string; title: string; starts_at: string; ends_at: string; status: string; went_live_at: string | null; ended_at: string | null }
type Claim = BotClaim & { live_id: string; live: { title: string; starts_at: string } | null }
type ReportKey = typeof REPORTS[number]['k']

const RANGES = [{ k: '30', label: 'Last 30 days' }, { k: '90', label: 'Last 90 days' }, { k: '365', label: 'Last 12 months' }, { k: 'all', label: 'All time' }]
const pct = (n: number | null) => (n == null ? '—' : `${Math.round(n * 100)}%`)

function ReportHead({ title, sub, onPrint, csv }: { title: string; sub?: string; onPrint: () => void; csv?: { file: string; rows: (string | number)[][] } }) {
  return (
    <div className="report-head">
      <div><h2>{title}</h2>{sub && <span className="muted small">{sub}</span>}</div>
      <div className="report-actions no-print">
        {csv && csv.rows.length > 1 && <button className="link-btn" onClick={() => downloadFile(csv.file, toCsv(csv.rows) + '\r\n')}>Download CSV</button>}
        <button className="btn ghost small" onClick={onPrint}><Icon name="print" size={16} /> Print</button>
      </div>
    </div>
  )
}

function Table({ title, head, rows, file, cls, onPrint }: { title: string; head: string[]; rows: (string | number)[][]; file: string; cls?: string; onPrint: () => void }) {
  return (
    <section className={`card stack report-block ${cls ?? ''}`}>
      <ReportHead title={title} onPrint={onPrint} csv={{ file, rows: [head, ...rows] }} />
      {rows.length === 0 ? <p className="muted small">No data yet.</p> : (
        <div className="table-box"><table className="data-table">
          <thead><tr>{head.map(h => <th key={h}>{h}</th>)}</tr></thead>
          <tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody>
        </table></div>
      )}
    </section>
  )
}

export default function Reports() {
  const { view } = useParams<{ view?: string }>()
  const { settings, shop, session, isTeam } = useSession()
  // No shop yet (a Basic "just stream" account) counts as the free Basic plan.
  const plan = shop ? shop.plan : 'stream'
  const mine = REPORTS.filter(r => can(plan, r.need))
  const locked = REPORTS.filter(r => !can(plan, r.need))
  const has = (f: Feature) => can(plan, f)
  const current = mine.find(r => r.k === view && r.k !== 'summary')
  const [range, setRange] = useState('90')
  const [picker, setPicker] = useState(false)
  const [picked, setPicked] = useState<Set<ReportKey>>(() => new Set(mine.map(r => r.k)))
  const [printing, setPrinting] = useState<Set<ReportKey> | null>(null)
  const [catSort, setCatSort] = useState<'units' | 'revenue'>('units')
  const [openCat, setOpenCat] = useState<string | null>(null)
  const [allItems, setAllItems] = useState<Set<string>>(new Set())
  const [stock, setStock] = useState<StockRow[] | null>(null)
  const [orders, setOrders] = useState<OrderRow[]>([])
  const [removed, setRemoved] = useState<Removed[]>([])
  const [slots, setSlots] = useState<Slot[]>([])
  const [claims, setClaims] = useState<Claim[]>([])
  const [tonight, setTonight] = useState<TonightItem[]>([])

  // Print only the chosen reports: hide the rest, open the print window, then put the page back.
  useEffect(() => {
    if (!printing) return
    const done = () => setPrinting(null)
    window.addEventListener('afterprint', done)
    const t = window.setTimeout(() => window.print(), 80)
    return () => { window.clearTimeout(t); window.removeEventListener('afterprint', done) }
  }, [printing])
  const printOnly = (keys: ReportKey[]) => { setPicker(false); setPrinting(new Set(keys)) }
  /** On screen: Big numbers on the main page, one report per sub-page. When printing: just the ones picked. */
  const on = (k: ReportKey) => mine.some(r => r.k === k) && (printing ? printing.has(k) : current ? current.k === k : k === 'summary')
  const togglePick = (k: ReportKey) => setPicked(p => { const n = new Set(p); if (n.has(k)) n.delete(k); else n.add(k); return n })

  useEffect(() => {
    const uid = session?.user.id
    if (uid) supabase.from('live_slots').select('id,title,starts_at,ends_at,status,went_live_at,ended_at').eq('user_id', uid).order('starts_at', { ascending: false })
      .then(({ data }) => setSlots((data ?? []) as Slot[]))
    if (shop && has('bot')) selectAll<any>((from, to) => supabase.from('live_claims').select('id,live_id,live_number,variant_id,buyer_name,buyer_fb_id,qty,state,commented_at,comment_text,comment_id,source,order_id, live:lives(title,starts_at)').neq('source', 'practice').order('id').range(from, to))
      .then(rows => setClaims(rows as any), () => setClaims([]))
    if (shop && has('inventory')) selectAll<TonightItem>((from, to) => supabase.from('live_items').select('live_id,qty,sale_price, variant:variants(id,live_number,price,sale_price)').order('id').range(from, to) as any)
      .then(setTonight, () => setTonight([]))
    if (!shop) { setStock([]); return }
    if (has('inventory')) loadStock().then(setStock).catch(() => setStock([])); else setStock([])
    if (!has('toolkit') && !has('inventory')) return
    selectAll<any>((from, to) => supabase.from('orders').select('id,status,total,live_date,created_at,customer_id, customer:customers(name), lines:order_lines(qty,price,picked,short,variant_id,live_number,description, variant:variants(cost,label, item:items(name,category)))').order('id').range(from, to))
      .then(rows => { if (has('toolkit')) setOrders(rows as any) }, () => setOrders([]))
    if (has('inventory')) selectAll<Removed>((from, to) => supabase.from('units').select('removed_reason,removed_at, variant:variants(price,cost)').eq('status', 'removed').order('id').range(from, to)).then(setRemoved, () => setRemoved([]))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shop?.id, plan, session?.user.id])

  const since = range === 'all' ? 0 : Date.now() - Number(range) * 86400000
  const sales = useMemo(() => orders.filter(o => o.status !== 'cancelled' && new Date(o.live_date ? o.live_date + 'T12:00' : o.created_at).getTime() >= since), [orders, since])

  const s = stock ?? []
  const live = s.filter(r => r.inStock > 0)
  const units = live.reduce((a, r) => a + r.inStock, 0)
  const retail = live.reduce((a, r) => a + r.inStock * shelfPrice(r), 0)
  const cost = live.reduce((a, r) => a + r.inStock * Number(r.cost ?? 0), 0)
  const noCost = live.filter(r => r.cost == null).length
  const margins = live.map(margin).filter((m): m is number => m != null)
  const avgMargin = margins.length ? margins.reduce((a, b) => a + b, 0) / margins.length : null
  const old = live.filter(r => r.ageDays >= settings.oldStockDays)

  const revenue = sales.reduce((a, o) => a + Number(o.total ?? 0), 0)
  const soldUnits = sales.reduce((a, o) => a + o.lines.reduce((b, l) => b + l.qty, 0), 0)
  const cogs = sales.reduce((a, o) => a + o.lines.reduce((b, l) => b + l.qty * Number(l.variant?.cost ?? 0), 0), 0)
  const customers = new Set(sales.map(o => o.customer_id).filter(Boolean)).size
  const shortUnits = sales.reduce((a, o) => a + o.lines.reduce((b, l) => b + l.short, 0), 0)
  const shipped = sales.filter(o => o.status === 'shipped').length
  const damagedValue = removed.reduce((a, r) => a + Number(r.variant?.cost ?? r.variant?.price ?? 0), 0)

  const buckets = [[0, 30], [31, 60], [61, 90], [91, 180], [181, 99999]].map(([a, b]) => {
    const rs = live.filter(r => r.ageDays >= a && r.ageDays <= b)
    return [b > 9999 ? `${a}+ days` : `${a}–${b} days`, rs.reduce((x, r) => x + r.inStock, 0), money(rs.reduce((x, r) => x + r.inStock * shelfPrice(r), 0)), money(rs.reduce((x, r) => x + r.inStock * Number(r.cost ?? 0), 0))]
  })

  const byCat = new Map<string, { units: number; retail: number; cost: number }>()
  for (const r of live) { const k = r.item.category ?? 'No category'; const v = byCat.get(k) ?? { units: 0, retail: 0, cost: 0 }; v.units += r.inStock; v.retail += r.inStock * shelfPrice(r); v.cost += r.inStock * Number(r.cost ?? 0); byCat.set(k, v) }

  const byLive = new Map<string, { orders: number; units: number; revenue: number; customers: Set<string> }>()
  for (const o of sales) { const k = o.live_date ?? localDay(o.created_at); const v = byLive.get(k) ?? { orders: 0, units: 0, revenue: 0, customers: new Set() }; v.orders++; v.units += o.lines.reduce((b, l) => b + l.qty, 0); v.revenue += Number(o.total ?? 0); if (o.customer_id) v.customers.add(o.customer_id); byLive.set(k, v) }

  const top = new Map<string, { name: string; units: number; revenue: number }>()
  for (const o of sales) for (const l of o.lines) { const k = l.variant_id ?? `x${l.live_number}${l.description}`; const v = top.get(k) ?? { name: l.variant ? `#${l.live_number ?? ''} ${l.variant.item.name}${l.variant.label !== 'One size' ? ` · ${l.variant.label}` : ''}` : (l.description ?? `#${l.live_number}`), units: 0, revenue: 0 }; v.units += l.qty; v.revenue += l.qty * Number(l.price ?? 0); top.set(k, v) }

  const topCust = new Map<string, { name: string; orders: number; spent: number }>()
  for (const o of sales) { if (!o.customer_id) continue; const v = topCust.get(o.customer_id) ?? { name: o.customer?.name ?? '—', orders: 0, spent: 0 }; v.orders++; v.spent += Number(o.total ?? 0); topCust.set(o.customer_id, v) }

  // Top categories: what sold in each category, and each piece's share inside its category.
  const catSales = new Map<string, { units: number; revenue: number; items: Map<string, { name: string; units: number; revenue: number }> }>()
  for (const o of sales) for (const l of o.lines) {
    const c = l.variant?.item.category?.trim() || 'No category'
    const v = catSales.get(c) ?? { units: 0, revenue: 0, items: new Map() }
    const rev = l.qty * Number(l.price ?? 0)
    v.units += l.qty; v.revenue += rev
    const k = l.variant_id ?? `x${l.live_number}${l.description}`
    const it = v.items.get(k) ?? { name: l.variant ? `#${l.live_number ?? ''} ${l.variant.item.name}${l.variant.label !== 'One size' ? ` · ${l.variant.label}` : ''}` : (l.description ?? `#${l.live_number}`), units: 0, revenue: 0 }
    it.units += l.qty; it.revenue += rev
    v.items.set(k, it); catSales.set(c, v)
  }
  const totalRev = [...catSales.values()].reduce((a, v) => a + v.revenue, 0)
  const cats = [...catSales.entries()].map(([name, v]) => ({
    name, units: v.units, revenue: v.revenue,
    unitShare: soldUnits ? v.units / soldUnits : 0, revShare: totalRev ? v.revenue / totalRev : 0,
    items: [...v.items.values()].sort((a, b) => b.units - a.units || b.revenue - a.revenue),
  })).sort((a, b) => (catSort === 'units' ? b.units - a.units || b.revenue - a.revenue : b.revenue - a.revenue || b.units - a.units))
  const leader = cats[0]
  const catCsv: (string | number)[][] = [['Category', 'Category items sold', 'Category % of all items sold', 'Category sales', 'Category % of sales', 'Item', 'Item sold', 'Item % of category', 'Item sales']]
  for (const c of cats) for (const it of c.items) catCsv.push([c.name, c.units, pct(c.unitShare), money(c.revenue), pct(c.revShare), it.name, it.units, pct(c.units ? it.units / c.units : 0), money(it.revenue)])
  const rangeLabel = RANGES.find(r => r.k === range)!.label

  // Basic: your Shared Page lives.
  const mySlots = slots.filter(x => new Date(x.starts_at).getTime() >= since && x.status !== 'cancelled')
  const wentLive = mySlots.filter(x => x.went_live_at)
  const liveMin = (x: Slot) => (x.went_live_at ? Math.max(0, Math.round(((x.ended_at ? new Date(x.ended_at).getTime() : Math.min(Date.now(), new Date(x.ends_at).getTime())) - new Date(x.went_live_at).getTime()) / 60000)) : 0)
  const minutesLive = wentLive.reduce((a, x) => a + liveMin(x), 0)
  const SLOT_STATUS: Record<string, string> = { booked: 'Booked', preparing: 'Getting ready', ready: 'Ready', live: 'Live now', ending: 'Ending', ended: 'Went live', missed: 'Missed' }
  // Bot Only: what the bot caught.
  const myClaims = claims.filter(c => c.state === 'active' && c.live && new Date(c.live.starts_at).getTime() >= since)
  // Who really won each piece, worked out the same way the bot does it: someone still waiting in line hasn't bought anything.
  const wonBy = new Map<string, { pieces: number; value: number }>()
  for (const liveId of new Set(myClaims.map(c => c.live_id))) {
    const list = myClaims.filter(c => c.live_id === liveId)
    const base = new Map<string, number>(), price = new Map<string, number>()
    for (const r of stock ?? []) { base.set(r.live_number, r.inStock + (base.get(r.live_number) ?? 0)); price.set(r.live_number, shelfPrice(r)) }
    for (const c of list) if (c.order_id && base.has(c.live_number)) base.set(c.live_number, base.get(c.live_number)! + c.qty)
    const listed = new Set<string>()
    for (const li of tonight) if (li.live_id === liveId && li.variant) {
      const n = li.variant.live_number
      base.set(n, (listed.has(n) ? base.get(n) ?? 0 : 0) + li.qty); listed.add(n) // free items share #100: their counts add up
      price.set(n, livePrice(li))
    }
    for (const a of allocate(list, availability(base, list, !has('inventory'))).values()) wonBy.set(a.claim.id, { pieces: a.won, value: a.won * (price.get(a.claim.live_number) ?? 0) })
  }
  const claimPieces = (c: Claim) => wonBy.get(c.id)?.pieces ?? 0
  const claimValue = (c: Claim) => wonBy.get(c.id)?.value ?? 0
  const botByLive = new Map<string, { title: string; when: string; claims: number; pieces: number; buyers: Set<string>; value: number }>()
  for (const c of myClaims) { const v = botByLive.get(c.live_id) ?? { title: c.live!.title, when: c.live!.starts_at, claims: 0, pieces: 0, buyers: new Set(), value: 0 }; v.claims++; v.pieces += claimPieces(c); v.buyers.add(c.buyer_fb_id ?? c.buyer_name); v.value += claimValue(c); botByLive.set(c.live_id, v) }
  const botBuyers = new Map<string, { name: string; claims: number; pieces: number; lives: Set<string>; value: number }>()
  for (const c of myClaims) { const k = c.buyer_fb_id ?? c.buyer_name; const v = botBuyers.get(k) ?? { name: c.buyer_name, claims: 0, pieces: 0, lives: new Set(), value: 0 }; v.claims++; v.pieces += claimPieces(c); v.lives.add(c.live_id); v.value += claimValue(c); botBuyers.set(k, v) }
  const botPieces = myClaims.reduce((a, c) => a + claimPieces(c), 0)
  const botValue = myClaims.reduce((a, c) => a + claimValue(c), 0)

  const dmg = new Map<string, number>()
  for (const r of removed) dmg.set(r.removed_reason ?? 'Other', (dmg.get(r.removed_reason ?? 'Other') ?? 0) + 1)

  const salesChart = byLive.size ? <ColumnChart label="Sales by live" format={n => money(n).replace(/\.\d\d$/, '')}
    data={[...byLive.entries()].sort((a, b) => a[0].localeCompare(b[0])).slice(-16).map(([d, v]) => ({ label: new Date(d + 'T12:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' }), value: v.revenue, detail: `${v.orders} orders` }))} />
    : <div className="chart-empty"><Icon name="reports" size={28} /><span className="muted small">No sales in this range yet.</span></div>
  const ageBar = <SegmentBar data={[[0, 30, 'Under 30 days'], [31, 60, '31–60'], [61, 90, '61–90'], [91, 180, '91–180'], [181, 1e9, '181+']].map(([a, b, l]) => ({ label: l as string, value: live.filter(r => r.ageDays >= (a as number) && r.ageDays <= (b as number)).reduce((x, r) => x + r.inStock, 0) }))} />

  return (
    <div className={`stack wide-gap report-page${printing ? ' printing' : ''}`}>
      {current && <Link to="/reports" className="back-link no-print">‹ Reports</Link>}
      <div className="page-head no-print">
        <div><h1>{current ? current.label : 'Reports'}</h1>{current && <span className="muted">{current.hint}</span>}</div>
        <div className="report-top-actions">
          <select value={range} onChange={e => setRange(e.target.value)} aria-label="Date range">{RANGES.map(r => <option key={r.k} value={r.k}>{r.label}</option>)}</select>
          {current
            ? <button className="btn gold" onClick={() => printOnly([current.k])}><Icon name="print" size={18} /> Print</button>
            : <button className="btn gold" onClick={() => setPicker(p => !p)} aria-expanded={picker}><Icon name="print" size={18} /> Print reports</button>}
        </div>
      </div>

      <div className="print-only print-title">
        <h1>{shop?.name ?? 'My shop'} · Reports</h1>
        <p>{rangeLabel} · printed {new Date().toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' })}</p>
      </div>

      {picker && (
        <section className="card stack print-picker no-print" aria-label="Choose reports to print">
          <div className="row-between">
            <div><h2>Which reports do you want to print?</h2><span className="muted small">Tick the ones you want. They print in this order, using the {rangeLabel.toLowerCase()} range.</span></div>
            <div className="report-row">
              <button className="btn ghost small" onClick={() => setPicked(new Set(mine.map(r => r.k)))}>Select all</button>
              <button className="btn ghost small" onClick={() => setPicked(new Set())}>Clear</button>
            </div>
          </div>
          <div className="pick-grid">
            {mine.map(r => (
              <label key={r.k} className={`pick-tile${picked.has(r.k) ? ' on' : ''}`}>
                <input type="checkbox" checked={picked.has(r.k)} onChange={() => togglePick(r.k)} />
                <span><b>{r.label}</b><small>{r.hint}</small></span>
              </label>
            ))}
          </div>
          <div className="report-row">
            <button className="btn gold" disabled={!picked.size} onClick={() => printOnly(mine.filter(r => picked.has(r.k)).map(r => r.k))}>
              <Icon name="print" size={18} /> {picked.size === mine.length ? 'Print all reports' : `Print ${picked.size} report${picked.size === 1 ? '' : 's'}`}
            </button>
            <button className="btn ghost" onClick={() => setPicker(false)}>Cancel</button>
          </div>
          <p className="muted small">Tip: in the print window, choose "Save as PDF" to keep a copy or email it to your bookkeeper.</p>
        </section>
      )}

      {on('summary') && <section className={`stack report-block report-plain`}>
        <ReportHead title="Big numbers" onPrint={() => printOnly(['summary'])} />
        <span className="eyebrow">Shared Page lives · {rangeLabel.toLowerCase()}</span>
        <div className="stat-row">
          <div className="stat"><span>Slots booked</span><b>{mySlots.length}</b></div>
          <div className="stat"><span>Went live</span><b className="gold">{wentLive.length}</b><small className="muted">{mySlots.filter(x => x.status === 'missed').length} missed</small></div>
          <div className="stat"><span>Time live</span><b>{Math.floor(minutesLive / 60)}h {minutesLive % 60}m</b></div>
        </div>
        {has('bot') && <>
          <span className="eyebrow">Comment bot · {rangeLabel.toLowerCase()}</span>
          <div className="stat-row">
            <div className="stat"><span>Claims</span><b className="gold">{myClaims.length}</b><small className="muted">{botByLive.size} live{botByLive.size === 1 ? '' : 's'}</small></div>
            <div className="stat"><span>Pieces claimed</span><b>{botPieces}</b></div>
            <div className="stat"><span>Buyers</span><b>{botBuyers.size}</b></div>
            {botValue > 0 && <div className="stat"><span>Claimed value</span><b>{money(botValue)}</b><small className="muted">pieces with a price</small></div>}
          </div>
        </>}
        {has('toolkit') && <>
        <span className="eyebrow">Sales · {rangeLabel.toLowerCase()}</span>
        <div className="stat-row">
          <div className="stat"><span>Sales</span><b className="gold">{money(revenue)}</b></div>
          <div className="stat"><span>Gross profit</span><b className="ok-text">{money(revenue - cogs)}</b><small className="muted">{revenue ? pct((revenue - cogs) / revenue) : '—'} margin</small></div>
          <div className="stat"><span>Orders</span><b>{sales.length}</b><small className="muted">{shipped} shipped</small></div>
          <div className="stat"><span>Avg order</span><b>{money(sales.length ? revenue / sales.length : 0)}</b></div>
          <div className="stat"><span>Items sold</span><b>{soldUnits}</b><small className="muted">{shortUnits} short</small></div>
          <div className="stat"><span>Buyers</span><b>{customers}</b></div>
        </div>
        </>}
        {has('inventory') && <>
        <span className="eyebrow">Inventory right now</span>
        <div className="stat-row">
          <div className="stat"><span>Items in stock</span><b>{units}</b><small className="muted">{live.length} variations</small></div>
          <div className="stat"><span>Retail value</span><b className="gold">{money(retail)}</b></div>
          <div className="stat"><span>Cost value</span><b>{money(cost)}</b>{noCost > 0 && <small className="muted">{noCost} without a cost</small>}</div>
          <div className="stat"><span>Profit waiting</span><b className="ok-text">{money(retail - cost)}</b></div>
          <div className="stat"><span>Avg margin</span><b>{pct(avgMargin)}</b></div>
          <div className="stat"><span>Old stock</span><b className={old.length ? 'danger-text' : ''}>{old.length}</b><small className="muted">{settings.oldStockDays}+ days</small></div>
          <div className="stat"><span>Damaged out</span><b>{removed.length}</b><small className="muted">{money(damagedValue)} lost</small></div>
        </div>
        </>}
      </section>}

      {!current && !printing && <>
        {(has('toolkit') || has('inventory')) && <div className="chart-grid no-print">
          {has('toolkit') && <section className="card stack">
            <div className="row-between"><div><h2>Sales by live</h2><span className="muted small">Hover a bar for the exact total</span></div><Link to="/reports/lives" className="link-btn">Details</Link></div>
            {salesChart}
          </section>}
          {has('inventory') && <section className="card stack">
            <div className="row-between"><div><h2>Stock age</h2><span className="muted small">Items in stock by days since they arrived</span></div><Link to="/reports/stockAge" className="link-btn">Details</Link></div>
            {ageBar}
          </section>}
        </div>}
        <section className="stack no-print">
          <h2 className="section-title">More reports</h2>
          <div className="hub-list">
            {mine.filter(r => r.k !== 'summary').map(r => (
              <Link key={r.k} to={`/reports/${r.k}`} className="hub-row">
                <span className="action-ico"><Icon name={r.icon} size={22} /></span>
                <span className="action-text"><b>{r.label}</b><small>{r.hint}</small></span>
                <Icon name="chevron" size={20} className="action-chev" />
              </Link>
            ))}
          </div>
          {locked.length > 0 && !isTeam && (
            <Link to="/plans" className="hub-row report-more-plans">
              <span className="action-ico"><Icon name="sparkle" size={22} /></span>
              <span className="action-text"><b>{locked.length} more report{locked.length === 1 ? '' : 's'} on bigger plans</b><small>{[...new Set(locked.map(r => PLAN_NAMES[FEATURE_PLAN[r.need]]))].join(', ')}: {locked.slice(0, 3).map(r => r.label.toLowerCase()).join(', ')}{locked.length > 3 ? ' and more' : ''}</small></span>
              <Icon name="chevron" size={20} className="action-chev" />
            </Link>
          )}
        </section>
      </>}

      {on('categories') && <section className={`card stack report-block`}>
        <ReportHead title="Top categories" sub="What your buyers pick most, and what sold inside each category" onPrint={() => printOnly(['categories'])} csv={{ file: 'top-categories.csv', rows: catCsv }} />
        {cats.length === 0 ? <div className="chart-empty"><Icon name="tag" size={28} /><span className="muted small">Nothing sold in this range yet. Once orders come in, your top categories show up here.</span></div> : <>
          {leader && <p className="cat-insight"><Icon name="sparkle" size={18} /> <span><b>{leader.name}</b> is your buyers' favorite: <b>{pct(catSort === 'units' ? leader.unitShare : leader.revShare)}</b> of {catSort === 'units' ? 'everything sold' : 'your sales'}.{leader.items[0] && <> Inside it, <b>{leader.items[0].name}</b> leads with {pct(leader.units ? leader.items[0].units / leader.units : 0)} of the pieces sold.</>}</span></p>}
          <div className="seg no-print" role="group" aria-label="Rank categories by">
            <button className={catSort === 'units' ? 'on' : ''} onClick={() => setCatSort('units')}>By items sold</button>
            <button className={catSort === 'revenue' ? 'on' : ''} onClick={() => setCatSort('revenue')}>By sales $</button>
          </div>
          <ol className="cat-list">
            {cats.map((c, i) => {
              const open = openCat === c.name, showAll = allItems.has(c.name)
              const share = catSort === 'units' ? c.unitShare : c.revShare
              return (
                <li key={c.name} className={`cat-card${open ? ' open' : ''}`}>
                  <button className="cat-row" onClick={() => setOpenCat(open ? null : c.name)} aria-expanded={open}>
                    <span className="cat-rank">{i + 1}</span>
                    <span className="cat-main">
                      <span className="cat-name">{c.name}</span>
                      <span className="cat-track"><span style={{ width: `${Math.max(2, share * 100)}%` }} /></span>
                      <span className="cat-meta">{c.units} sold · {money(c.revenue)} · {pct(c.unitShare)} of items · {pct(c.revShare)} of sales</span>
                    </span>
                    <span className="cat-pct">{pct(share)}</span>
                    <span className="cat-chev no-print" aria-hidden>{open ? '−' : '+'}</span>
                  </button>
                  <div className="cat-items">
                    <span className="eyebrow">Inside {c.name}: share of the {c.units} piece{c.units === 1 ? '' : 's'} sold</span>
                    {c.items.map((it, n) => {
                      const sh = c.units ? it.units / c.units : 0
                      return (
                        <div key={it.name + n} className={`cat-item${n >= 5 && !showAll ? ' more' : ''}`}>
                          <span className="cat-item-name">{it.name}</span>
                          <span className="cat-item-track"><span style={{ width: `${Math.max(2, sh * 100)}%` }} /></span>
                          <span className="cat-item-num"><b>{pct(sh)}</b> <small className="muted">{it.units} · {money(it.revenue)}</small></span>
                        </div>
                      )
                    })}
                    {c.items.length > 5 && <button className="link-btn no-print" onClick={() => setAllItems(s => { const n = new Set(s); if (n.has(c.name)) n.delete(c.name); else n.add(c.name); return n })}>{showAll ? 'Show top 5' : `Show all ${c.items.length} pieces`}</button>}
                  </div>
                </li>
              )
            })}
          </ol>
          <p className="muted small no-print">Tap a category to see what sold inside it. Pieces with no category show as "No category"; add one on the item page.</p>
        </>}
      </section>}

      {current && !printing && current.k === 'lives' && <section className="card stack no-print">{salesChart}</section>}
      {current && !printing && current.k === 'best' && <section className="card stack no-print">{top.size ? <BarList data={[...top.values()].sort((a, b) => b.units - a.units).slice(0, 6).map(v => ({ label: v.name, value: v.units }))} /> : <div className="chart-empty"><Icon name="tag" size={28} /><span className="muted small">Nothing sold in this range yet.</span></div>}</section>}
      {current && !printing && current.k === 'stockAge' && <section className="card stack no-print">{ageBar}</section>}
      {current && !printing && current.k === 'stockCat' && <section className="card stack no-print"><div><h2>Retail value on the shelf</h2></div>{byCat.size ? <BarList data={[...byCat.entries()].sort((a, b) => b[1].retail - a[1].retail).slice(0, 8).map(([label, v]) => ({ label, value: v.retail }))} format={n => money(n).replace(/\.\d\d$/, '')} /> : <div className="chart-empty"><Icon name="inventory" size={28} /><span className="muted small">Receive items to see your mix.</span></div>}</section>}

      <div className="stack report-tables">
        {on('myLives') && <Table title="My Shared Page lives" head={['Date', 'Live', 'What happened', 'Minutes live']} file="my-shared-page-lives.csv" onPrint={() => printOnly(['myLives'])}
          rows={mySlots.map(x => [new Date(x.starts_at).toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }), x.title, SLOT_STATUS[x.status] ?? x.status, x.went_live_at ? liveMin(x) : '—'])} />}
        {on('botLives') && <Table title="Bot claims by live" head={['Live', 'Date', 'Claims', 'Pieces', 'Buyers', 'Claimed value']} file="bot-claims-by-live.csv" onPrint={() => printOnly(['botLives'])}
          rows={[...botByLive.values()].sort((a, b) => b.when.localeCompare(a.when)).map(v => [v.title, new Date(v.when).toLocaleDateString(), v.claims, v.pieces, v.buyers.size, v.value ? money(v.value) : '—'])} />}
        {on('botBuyers') && <Table title="Top bot buyers" head={['Buyer', 'Claims', 'Pieces', 'Lives', 'Claimed value']} file="top-bot-buyers.csv" onPrint={() => printOnly(['botBuyers'])}
          rows={[...botBuyers.values()].sort((a, b) => b.pieces - a.pieces || b.value - a.value).slice(0, 25).map(v => [v.name, v.claims, v.pieces, v.lives.size, v.value ? money(v.value) : '—'])} />}
        {on('lives') && <Table title="Sales by live" head={['Live date', 'Orders', 'Items', 'Buyers', 'Sales']} file="sales-by-live.csv" onPrint={() => printOnly(['lives'])}
          rows={[...byLive.entries()].sort((a, b) => b[0].localeCompare(a[0])).map(([d, v]) => [new Date(d + 'T12:00').toLocaleDateString(), v.orders, v.units, v.customers.size, money(v.revenue)])} />}
        {on('best') && <Table title="Best sellers" head={['Item', 'Sold', 'Sales']} file="best-sellers.csv" onPrint={() => printOnly(['best'])}
          rows={[...top.values()].sort((a, b) => b.units - a.units).slice(0, 15).map(v => [v.name, v.units, money(v.revenue)])} />}
        {on('customers') && <Table title="Top customers" head={['Customer', 'Orders', 'Spent']} file="top-customers.csv" onPrint={() => printOnly(['customers'])}
          rows={[...topCust.values()].sort((a, b) => b.spent - a.spent).slice(0, 15).map(v => [v.name, v.orders, money(v.spent)])} />}
        {on('stockAge') && <Table title="Stock age" head={['Age', 'Items', 'Retail', 'Cost']} file="stock-age.csv" rows={buckets} onPrint={() => printOnly(['stockAge'])} />}
        {on('stockCat') && <Table title="Stock by category" head={['Category', 'Items', 'Retail', 'Cost', 'Margin']} file="stock-by-category.csv" onPrint={() => printOnly(['stockCat'])}
          rows={[...byCat.entries()].sort((a, b) => b[1].retail - a[1].retail).map(([k, v]) => [k, v.units, money(v.retail), money(v.cost), v.retail ? pct((v.retail - v.cost) / v.retail) : '—'])} />}
        {on('oldest') && <Table title="Oldest stock" head={['Live #', 'Item', 'Days', 'In stock', 'Price']} file="oldest-stock.csv" onPrint={() => printOnly(['oldest'])}
          rows={[...old].sort((a, b) => b.ageDays - a.ageDays).slice(0, 20).map(r => [r.live_number, `${r.item.name}${r.label !== 'One size' ? ` · ${r.label}` : ''}`, r.ageDays, r.inStock, money(r.price)])} />}
        {on('lowMargin') && <Table title="Low margin items" head={['Live #', 'Item', 'Price', 'Cost', 'Margin']} file="low-margin.csv" onPrint={() => printOnly(['lowMargin'])}
          rows={live.filter(r => margin(r) != null).sort((a, b) => margin(a)! - margin(b)!).slice(0, 15).map(r => [r.live_number, r.item.name, money(r.price), money(r.cost), pct(margin(r))])} />}
        {on('damage') && <Table title="Damage by reason" head={['Reason', 'Items']} file="damage.csv" rows={[...dmg.entries()].sort((a, b) => b[1] - a[1])} onPrint={() => printOnly(['damage'])} />}
      </div>
    </div>
  )
}
