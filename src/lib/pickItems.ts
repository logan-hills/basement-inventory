// Picking what to sell on a live, from a shelf with thousands of pieces: quick picks, groups and the lineup mix.
import { supabase } from './supabase'
import { selectAll } from './selectAll'
import { isFree } from './liveNumbers'
import { abc } from './settings'
import { ageViews } from './stockFilters'
import { margin, shelfPrice, type StockRow } from './stock'

// ---------- Which lives a piece has been on ----------
export type History = {
  /** The last time each variation was on a live's list, as a date (ms). */
  last: Map<string, number>
  /** Everything on the most recent live's list. */
  lastLive: { title: string; at: number; ids: Set<string> } | null
  /** Upcoming lives (not this one) that already list the variation. */
  upcoming: Map<string, { title: string; at: number }>
}
export const NO_HISTORY: History = { last: new Map(), lastLive: null, upcoming: new Map() }

/** Reads every live's list once. `except` is the live being filled right now. */
export async function loadHistory(except: string | null): Promise<History> {
  type Line = { variant_id: string; live: { id: string; title: string; starts_at: string } }
  const lines = await selectAll<Line>((from, to) => supabase.from('live_items')
    .select('id,variant_id, live:lives!inner(id,title,starts_at)').eq('live.kind', 'live').neq('live.status', 'cancelled').order('id').range(from, to))
  const h: History = { last: new Map(), lastLive: null, upcoming: new Map() }, now = Date.now()
  let newest = ''
  for (const { variant_id: v, live } of lines) {
    if (live.id === except) continue
    const at = Date.parse(live.starts_at)
    if (at > now) {
      const u = h.upcoming.get(v)
      if (!u || at < u.at) h.upcoming.set(v, { title: live.title, at })
      continue
    }
    if (at > (h.last.get(v) ?? 0)) h.last.set(v, at)
    if (!h.lastLive || at > h.lastLive.at) { newest = live.id; h.lastLive = { title: live.title, at, ids: new Set() } }
    if (live.id === newest) h.lastLive.ids.add(v)
  }
  return h
}

// ---------- Quick picks ----------
export type PickSort = 'newest' | 'oldest' | 'sold' | 'margin' | 'price_hi' | 'price_lo' | 'stock' | 'name'
export type RackKey = 'theme' | 'never' | 'new' | 'old' | 'best' | 'last' | 'free'
export type Rack = { key: RackKey; title: string; hint: string; icon: string; sort: PickSort; ids: Set<string> }

/** Words in a theme that say nothing about what to sell. */
const FILLER = new Set('a an and the of for to in on at with my your our live lives show night nights day days sale sales party special event edition week weekend monday tuesday wednesday thursday friday saturday sunday new all it is deal deals steal'.split(' '))
/** What a theme asks for: "$2 Tuesday" means pieces up to $2, "Bag Bonanza" means bags, "Holiday Glam" means holiday. */
export function themeTest(theme: string): ((r: StockRow) => boolean) | null {
  const upTo = theme.match(/\$\s?(\d+(?:\.\d+)?)/)
  const words = [...new Set(theme.toLowerCase().replace(/\$\s?[\d.]+/g, ' ').split(/[^a-z]+/))]
    .map(w => (w.length > 4 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w)).filter(w => w.length > 2 && !FILLER.has(w))
  if (!upTo && !words.length) return null
  const re = words.length ? new RegExp(`\\b(${words.join('|')})`, 'i') : null
  return r => {
    if (upTo) return !isFree(r.live_number) && r.price != null && shelfPrice(r) <= Number(upTo[1])
    return re!.test([r.item.name, r.item.category, r.item.season, r.item.color, r.item.material, r.label, ...r.item.tags].filter(Boolean).join(' '))
  }
}

const shortDay = (at: number) => new Date(at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })

/** The quick picks that have something in them, for this shop today. */
export function buildRacks(rows: StockRow[], h: History, theme: string, oldDays: number): Rack[] {
  const ids = (test: (r: StockRow) => boolean) => new Set(rows.filter(test).map(r => r.id))
  const fits = theme ? themeTest(theme) : null
  const soldBy = new Map<string, number>()
  for (const r of rows) if (r.sold > 0 && !isFree(r.live_number)) soldBy.set(r.id, r.sold)
  // Best sellers: the top quarter of what has sold, and at least 2 sold.
  const sold = [...soldBy.values()].sort((a, b) => b - a)
  const bar = Math.max(2, sold[Math.floor(sold.length / 4)] ?? 2)
  const all: Rack[] = [
    { key: 'new', title: 'New arrivals', hint: 'Added in the last 7 days', icon: 'receive', sort: 'newest', ids: ids(r => r.ageDays <= 7) },
    { key: 'old', title: 'Older stock', hint: `On your shelf ${oldDays}+ days, oldest first. Set a live price in your cart to move them`, icon: 'clock', sort: 'oldest', ids: ids(r => r.ageDays >= oldDays) },
    { key: 'theme', title: 'Fits your theme', hint: `Pieces that match "${theme}"`, icon: 'sparkle', sort: 'newest', ids: fits ? ids(fits) : new Set() },
    { key: 'never', title: 'Never shown', hint: 'Not on any past live\'s list yet', icon: 'live', sort: 'oldest', ids: h.last.size ? ids(r => !h.last.has(r.id)) : new Set() },
    { key: 'best', title: 'Best sellers', hint: 'Sold the most, and you still have some', icon: 'trend', sort: 'sold', ids: ids(r => (soldBy.get(r.id) ?? 0) >= bar) },
    { key: 'last', title: 'From your last live', hint: h.lastLive ? `On ${h.lastLive.title}, ${shortDay(h.lastLive.at)}, and still on the shelf` : '', icon: 'calendar', sort: 'newest', ids: h.lastLive ? ids(r => h.lastLive!.ids.has(r.id)) : new Set() },
    { key: 'free', title: 'Free items', hint: 'Every free piece goes out as #100', icon: 'gift', sort: 'newest', ids: ids(r => isFree(r.live_number)) },
  ]
  return all.filter(x => x.ids.size > 0)
}

// ---------- One card per product ----------
export type Product = { key: string; item: StockRow['item']; rows: StockRow[] }

/** Clothing sizes go small to large; everything else goes A to Z with numbers in counting order. */
const SIZES = ['xxs', 'xs', 's', 'small', 'm', 'medium', 'l', 'large', 'xl', '1x', 'xxl', '2xl', '2x', 'xxxl', '3xl', '3x', '4xl', '4x', '5xl', '5x']
export const byLabel = (a: StockRow, b: StockRow) => {
  const x = SIZES.indexOf(a.label.trim().toLowerCase()), y = SIZES.indexOf(b.label.trim().toLowerCase())
  return x >= 0 && y >= 0 ? x - y : abc(a.label, b.label)
}

const best = (list: StockRow[], n: (r: StockRow) => number, dir: 1 | -1) => list.reduce((m, r) => (dir * n(r) > dir * m ? n(r) : m), -dir * Infinity)
const SORT_VALUE: Record<Exclude<PickSort, 'name'>, (p: Product) => number> = {
  newest: p => best(p.rows, r => r.ageDays, -1),
  oldest: p => -best(p.rows, r => r.ageDays, 1),
  sold: p => -p.rows.reduce((s, r) => s + r.sold, 0),
  margin: p => -best(p.rows, r => margin({ price: r.price == null ? null : shelfPrice(r), cost: r.cost }) ?? -9, 1),
  price_hi: p => -best(p.rows, r => shelfPrice(r), 1),
  price_lo: p => best(p.rows, r => (r.price == null ? 1e9 : shelfPrice(r)), -1),
  stock: p => -p.rows.reduce((s, r) => s + r.inStock, 0),
}

/** Sizes, scents and colors of one product share a card, so the list is as long as what you carry, not how many sizes. */
export function toProducts(rows: StockRow[], sort: PickSort): Product[] {
  const by = new Map<string, Product>()
  for (const r of rows) {
    const p = by.get(r.item.id)
    if (p) p.rows.push(r); else by.set(r.item.id, { key: r.item.id, item: r.item, rows: [r] })
  }
  const list = [...by.values()]
  for (const p of list) p.rows.sort(byLabel)
  if (sort === 'name') return list.sort((a, b) => abc(a.item.name, b.item.name))
  const val = new Map(list.map(p => [p, SORT_VALUE[sort](p)]))
  return list.sort((a, b) => val.get(a)! - val.get(b)! || abc(a.item.name, b.item.name))
}

// ---------- Lineup mix ----------
export type TierKey = 'open' | 'core' | 'show'
export const TIERS: { key: TierKey; title: string; range: string; min: string; max: string; aim: number }[] = [
  { key: 'open', title: 'Door-openers', range: 'Under $10', min: '', max: '9.99', aim: 30 },
  { key: 'core', title: 'Core', range: '$10 to $24.99', min: '10', max: '24.99', aim: 50 },
  { key: 'show', title: 'Showstoppers', range: '$25 and up', min: '25', max: '', aim: 20 },
]
export const tierOf = (price: number): TierKey => (price < 10 ? 'open' : price < 25 ? 'core' : 'show')

export type LineupLine = { live: string; qty: number; price: number | null }
export function lineup(lines: LineupLine[]) {
  const n: Record<TierKey, number> = { open: 0, core: 0, show: 0 }
  let free = 0, total = 0, pieces = 0
  for (const l of lines) {
    pieces += l.qty; total += l.qty * (l.price ?? 0)
    if (isFree(l.live)) free += l.qty
    else if (l.price != null) n[tierOf(l.price)] += l.qty
  }
  return { n, free, total, pieces, priced: n.open + n.core + n.show }
}
/** The tier that is running low, once there is enough on the table to tell. */
export function shortTier(n: Record<TierKey, number>, theme: string): TierKey | null {
  const all = n.open + n.core + n.show
  if (all < 10 || /\$\s?\d/.test(theme)) return null // a "$2 Tuesday" is meant to be all one price
  if (n.open / all < .15) return 'open'
  if (n.core / all < .25) return 'core'
  return n.show / all < .05 ? 'show' : null
}

// ---------- Groups ----------
export type GroupBy = 'none' | 'price' | 'bin' | 'category' | 'age' | 'brand'
export const GROUPS: { key: GroupBy; label: string }[] = [
  { key: 'price', label: 'Price' }, { key: 'bin', label: 'Bin' }, { key: 'category', label: 'Category' }, { key: 'age', label: 'Time on the shelf' }, { key: 'brand', label: 'Brand' }, { key: 'none', label: 'No groups' },
]
export type Section = { key: string; title: string; note?: string; rows: StockRow[] }

export function toSections(rows: StockRow[], by: GroupBy, oldDays: number): Section[] {
  if (by === 'none') return rows.length ? [{ key: 'all', title: '', rows }] : []
  const ages = ageViews(oldDays)
  const place = (r: StockRow): { key: string; title: string; note?: string; order?: number } => {
    if (by === 'price') {
      if (isFree(r.live_number)) return { key: 'free', title: 'Free', note: 'Live # 100', order: 3 }
      if (r.price == null) return { key: 'none', title: 'No price yet', order: 4 }
      const i = TIERS.findIndex(t => t.key === tierOf(shelfPrice(r)))
      return { key: TIERS[i].key, title: TIERS[i].range, note: TIERS[i].title, order: i }
    }
    if (by === 'age') {
      const i = r.ageDays <= 7 ? 1 : r.ageDays >= oldDays ? 3 : 2
      return i === 2 ? { key: 'mid', title: ages[2].label, order: i } : { key: ages[i].key, title: i === 1 ? 'New arrivals' : 'Older stock', note: i === 1 ? 'Last 7 days' : `${oldDays}+ days`, order: i }
    }
    const v = by === 'bin' ? r.bins[0] : by === 'category' ? r.item.category?.trim() : r.item.brand?.trim()
    return v ? { key: v.toLowerCase(), title: v } : { key: '', title: by === 'bin' ? 'Not in a bin yet' : by === 'category' ? 'No category yet' : 'No brand' }
  }
  const out = new Map<string, Section & { order?: number }>()
  for (const r of rows) {
    const p = place(r), s = out.get(p.key)
    if (s) s.rows.push(r); else out.set(p.key, { ...p, rows: [r] })
  }
  return [...out.values()].sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || Number(!a.key) - Number(!b.key) || abc(a.title, b.title))
}
