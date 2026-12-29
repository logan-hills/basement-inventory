import type { StockRow } from './stock'
import { shelfPrice } from './stock'
import { isFree, showLive } from './liveNumbers'

/** Everything Stock can be narrowed by. Each list filter takes as many choices as the seller wants:
 *  choices inside one filter add up (Bags or Shoes), and different filters narrow together (Bags AND Gold). */
export type StockView = 'in' | 'low' | 'out' | 'all'
export type AgeView = '' | 'new' | 'mid' | 'old'
export type ListKey = 'category' | 'brand' | 'variation' | 'color' | 'bin' | 'condition' | 'tag' | 'department' | 'season' | 'supplier' | 'material' | 'selling' | 'missing'
export type FilterKey = ListKey | 'stock' | 'price' | 'age'
export type Filters = { stock: StockView; min: string; max: string; age: AgeView } & Record<ListKey, string[]>

export const NO_FILTERS: Filters = {
  stock: 'in', min: '', max: '', age: '',
  category: [], brand: [], variation: [], color: [], bin: [], condition: [], tag: [], department: [], season: [], supplier: [], material: [], selling: [], missing: [],
}

/** "Not set" choice inside a filter, like No brand yet or Not in a bin. */
export const NONE = '__none'
/** "Gold", "gold " and "GOLD" are one choice. */
export const norm = (s: string) => s.trim().toLowerCase()

/** Almost gone: this many or fewer left. */
export const LOW = 2
export const STOCK_VIEWS: { key: StockView; label: string }[] = [
  { key: 'in', label: 'In stock' }, { key: 'low', label: `Almost gone (1 or ${LOW} left)` }, { key: 'out', label: 'Sold out' }, { key: 'all', label: 'Everything' },
]
export const PRICE_STEPS: { label: string; min: string; max: string }[] = [
  { label: 'Under $10', min: '', max: '9.99' }, { label: '$10 to $25', min: '10', max: '25' },
  { label: '$25 to $50', min: '25', max: '50' }, { label: '$50 and up', min: '50', max: '' },
]
export const ageViews = (oldDays: number): { key: AgeView; label: string }[] => [
  { key: '', label: 'Any' }, { key: 'new', label: 'New this week' }, { key: 'mid', label: `8 to ${oldDays - 1} days` }, { key: 'old', label: `${oldDays}+ days (old stock)` },
]
const FIXED: Partial<Record<ListKey, Record<string, string>>> = {
  selling: { sale: 'On sale', regular: 'Regular price', free: 'Free (#100)' },
  missing: { photo: 'No photo', price: 'No price', cost: 'No cost', bin: 'Not in a bin', category: 'No category', weight: 'No weight' },
}

const one = (x: string | null | undefined) => (x && x.trim() ? [x.trim()] : [NONE])
export const LISTS: { key: ListKey; label: string; none?: string; get: (r: StockRow) => string[] }[] = [
  { key: 'category', label: 'Category', none: 'No category yet', get: r => one(r.item.category) },
  { key: 'brand', label: 'Brand', none: 'No brand', get: r => one(r.item.brand) },
  { key: 'variation', label: 'Size or variation', get: r => one(r.label) },
  { key: 'color', label: 'Color', none: 'No color', get: r => one(r.item.color) },
  { key: 'bin', label: 'Bin', none: 'Not in a bin yet', get: r => (r.bins.length ? r.bins : r.inStock > 0 ? [NONE] : []) },
  { key: 'condition', label: 'Condition', none: 'Not set', get: r => one(r.item.condition) },
  { key: 'tag', label: 'Tags', none: 'No tags', get: r => (r.item.tags.length ? r.item.tags : [NONE]) },
  { key: 'department', label: 'Department', none: 'Not set', get: r => one(r.item.department) },
  { key: 'season', label: 'Season', none: 'Not set', get: r => one(r.item.season) },
  { key: 'supplier', label: 'Supplier', none: 'Not set', get: r => one(r.item.supplier) },
  { key: 'material', label: 'Material', none: 'Not set', get: r => one(r.item.material) },
  { key: 'selling', label: 'Sale or free', get: r => [isFree(r.live_number) ? 'free' : r.price != null && shelfPrice(r) < Number(r.price) ? 'sale' : 'regular'] },
  { key: 'missing', label: 'Missing info', get: r => [
    !r.item.photo && 'photo', r.price == null && 'price', r.cost == null && 'cost', r.inStock > 0 && !r.bins.length && 'bin', !r.item.category && 'category', r.weight_lb == null && 'weight',
  ].filter(Boolean) as string[] },
]
const LIST = Object.fromEntries(LISTS.map(l => [l.key, l])) as Record<ListKey, (typeof LISTS)[number]>
export const FILTER_LABEL: Record<FilterKey, string> = { stock: 'Show', price: 'Price', age: 'Time on the shelf', ...(Object.fromEntries(LISTS.map(l => [l.key, l.label])) as Record<ListKey, string>) }
export const isList = (k: FilterKey): k is ListKey => k in LIST

const num = (s: string) => { const n = Number(s); return s.trim() === '' || Number.isNaN(n) ? null : n }

function passes(r: StockRow, f: Filters, k: FilterKey, oldDays: number): boolean {
  if (k === 'stock') return f.stock === 'all' || (f.stock === 'in' ? r.inStock > 0 : f.stock === 'low' ? r.inStock > 0 && r.inStock <= LOW : r.inStock === 0)
  if (k === 'age') return !f.age || (f.age === 'new' ? r.ageDays <= 7 : f.age === 'old' ? r.ageDays >= oldDays : r.ageDays > 7 && r.ageDays < oldDays)
  if (k === 'price') {
    const min = num(f.min), max = num(f.max)
    if (min == null && max == null) return true
    if (r.price == null) return false
    const p = shelfPrice(r)
    return (min == null || p >= min) && (max == null || p <= max)
  }
  const want = f[k]
  return !want.length || LIST[k].get(r).some(v => want.includes(v === NONE ? NONE : norm(v)))
}
const KEYS: FilterKey[] = ['stock', 'price', 'age', ...LISTS.map(l => l.key)]

/** Does this row pass every filter (leaving one out when counting that filter's own choices)? */
export const matches = (r: StockRow, f: Filters, oldDays: number, except?: FilterKey) => KEYS.every(k => k === except || passes(r, f, k, oldDays))

export type Option = { value: string; label: string; count: number }
const byName = (a: Option, b: Option) => a.label.localeCompare(b.label, undefined, { numeric: true, sensitivity: 'base' })
/** The choices in one filter, each with how many rows it would show with the other filters on.
 *  Choices with nothing to show go last. */
export function optionsFor(rows: StockRow[], f: Filters, k: ListKey, oldDays: number): Option[] {
  const list = LIST[k], fixed = FIXED[k], out = new Map<string, Option>()
  if (fixed) for (const [value, label] of Object.entries(fixed)) out.set(value, { value, label, count: 0 })
  for (const r of rows) {
    const counts = matches(r, f, oldDays, k)
    for (const v of new Set(list.get(r).map(x => (x === NONE ? NONE : norm(x))))) {
      if (v === NONE && !list.none) continue
      const o = out.get(v) ?? { value: v, label: v === NONE ? list.none! : list.get(r).find(x => norm(x) === v)!.trim(), count: 0 }
      if (counts) o.count++
      out.set(v, o)
    }
  }
  const all = [...out.values()]
  const named = all.filter(o => o.value !== NONE)
  if (!fixed) named.sort(byName)
  return [...named.filter(o => o.count), ...all.filter(o => o.value === NONE && o.count), ...named.filter(o => !o.count)]
}

/** Which filters are on right now. In stock is the everyday view, so it doesn't count as a filter. */
export const activeKeys = (f: Filters): FilterKey[] => KEYS.filter(k => k === 'stock' ? f.stock !== 'in' : k === 'age' ? !!f.age : k === 'price' ? num(f.min) != null || num(f.max) != null : f[k].length > 0)
export const clearKey = (f: Filters, k: FilterKey): Filters => (k === 'price' ? { ...f, min: '', max: '' } : { ...f, [k]: NO_FILTERS[k] })

/** A choice's own words, as typed on the item. */
export function labelOf(rows: StockRow[], k: ListKey, value: string): string {
  if (value === NONE) return LIST[k].none ?? 'Not set'
  const fixed = FIXED[k]?.[value]
  if (fixed) return fixed
  for (const r of rows) { const hit = LIST[k].get(r).find(x => x !== NONE && norm(x) === value); if (hit) return hit.trim() }
  return value
}

/** What a filter is set to, in a few words: "Bags, Shoes", "$10 to $25", "Any". */
export function summary(rows: StockRow[], f: Filters, k: FilterKey, oldDays: number): string {
  if (k === 'stock') return STOCK_VIEWS.find(v => v.key === f.stock)!.label.replace(/ \(.*/, '')
  if (k === 'age') return ageViews(oldDays).find(v => v.key === f.age)!.label.replace(/ \(.*/, '')
  if (k === 'price') {
    const min = num(f.min), max = num(f.max)
    return min != null && max != null ? `$${min} to $${max}` : min != null ? `$${min} and up` : max != null ? `Up to $${max}` : 'Any'
  }
  return f[k].length ? f[k].map(v => labelOf(rows, k, v)).join(', ') : 'Any'
}

/** A scanned tag like 2447-003 searches for its Live # (2447). */
export const searchText = (raw: string) => { const t = raw.trim().toLowerCase(); const m = t.match(/^(\d{4})-\d{1,4}$/); return m ? m[1] : t }
/** Every word typed has to be somewhere on the piece, in any order: "gold hoop" finds "Rose gold hoop earrings". */
export function searchHit(r: StockRow, words: string[]) {
  if (!words.length) return true
  const hay = [isFree(r.live_number) ? 'free 100' : '', r.item.name, r.item.brand, r.item.category, r.live_number, showLive(r.live_number), r.label, r.sku, r.upc, r.item.color, r.item.material, r.item.department, r.item.supplier, r.item.season, r.item.condition, r.item.description, ...r.item.tags, ...r.bins].filter(Boolean).join(' ').toLowerCase()
  return words.every(w => hay.includes(w))
}
