import { supabase } from './supabase'
import type { ItemExtra } from './itemFields'
import { bestPhoto, ownPhoto, photoSel } from './data'

/** One sellable variation with everything the planning screens need. */
export type StockRow = {
  id: string; label: string; live_number: string; price: number | null; cost: number | null; weight_lb: number | null
  /** Optional extras (null until set, or until supabase/014 has been run). */
  sku: string | null; sale_price: number | null; upc: string | null
  discount_kind: DiscountKind | null; discount_value: number | null
  item: { id: string; name: string; brand: string | null; category: string | null; description: string | null; tags: string[]; created_at: string
    /** The photo to show for this row: the variation's own photo, else the product photo. */
    photo: string | null } & ItemExtra
  /** True when this variation has a photo of its own (not just the product photo). */
  ownPhoto: boolean
  inStock: number
  sold: number
  bins: string[]
  ageDays: number
}

export async function loadStock(): Promise<StockRow[]> {
  // The database sends at most 1,000 rows per ask, so a big shop is read page by page.
  const sel = `*, item:items!inner(*, photos:item_photos(${await photoSel('path,sort')})), units(status,created_at, location:locations(code))`
  const data: any[] = []
  for (let from = 0; ; from += 1000) {
    const { data: page, error } = await supabase.from('variants').select(sel).order('id').range(from, from + 999)
    if (error) throw error
    data.push(...(page ?? []))
    if ((page ?? []).length < 1000) break
  }
  const now = Date.now()
  return (data ?? []).map((v: any) => {
    const inStock = (v.units ?? []).filter((u: any) => u.status === 'in_stock')
    const oldest = inStock.reduce((m: number, u: any) => Math.min(m, new Date(u.created_at).getTime()), new Date(v.item.created_at).getTime())
    return {
      id: v.id, label: v.label, live_number: v.live_number, price: v.price, cost: v.cost, weight_lb: v.weight_lb,
      sku: v.sku ?? null, sale_price: v.sale_price ?? null, upc: v.upc ?? null,
      discount_kind: v.discount_kind ?? null, discount_value: v.discount_value ?? null,
      item: {
        id: v.item.id, name: v.item.name, brand: v.item.brand, category: v.item.category, description: v.item.description, tags: v.item.tags ?? [], created_at: v.item.created_at, photo: bestPhoto(v.item.photos, v.id),
        condition: v.item.condition ?? null, color: v.item.color ?? null, material: v.item.material ?? null, department: v.item.department ?? null,
        supplier: v.item.supplier ?? null, season: v.item.season ?? null, purchased_on: v.item.purchased_on ?? null,
      },
      ownPhoto: !!ownPhoto(v.item.photos, v.id),
      inStock: inStock.length,
      sold: (v.units ?? []).filter((u: any) => ['packed', 'shipped', 'picked'].includes(u.status)).length,
      bins: [...new Set(inStock.map((u: any) => u.location?.code).filter(Boolean))] as string[],
      ageDays: Math.floor((now - oldest) / 86400000),
    }
  })
}

export const margin = (r: { price: number | null; cost: number | null }) =>
  r.price != null && r.cost != null && r.price > 0 ? (r.price - r.cost) / r.price : null

/** What a piece really sells for right now: its sale price when it is on sale (lower than the regular price),
 *  else its regular price. Free items are 0. Used for every "value on the shelf" total. */
export const shelfPrice = (r: { price: number | null; sale_price?: number | null }) =>
  r.sale_price != null && r.price != null && Number(r.sale_price) < Number(r.price) ? Number(r.sale_price) : Number(r.price ?? 0)

/** A discount that stays on a piece without touching its regular price: a percent off, or dollars off. */
export type DiscountKind = 'pct' | 'off'

/** The sale price a discount makes from a regular price (never below $0). Matches supabase/049_item_discounts.sql. */
export function discounted(price: number | null, kind: DiscountKind | null, value: number | null): number | null {
  if (price == null || kind == null || value == null) return null
  const p = Number(price), v = Number(value)
  return Math.max(0, kind === 'pct' ? Math.round(p * (100 - Math.min(v, 100))) / 100 : Math.round((p - v) * 100) / 100)
}

/** Short words for a discount, like "20% off" or "$5 off". */
export function discountText(r: { price: number | null; sale_price?: number | null; discount_kind?: DiscountKind | null; discount_value?: number | null }) {
  if (r.discount_kind === 'pct' && r.discount_value != null) return `${Number(r.discount_value)}% off`
  if (r.discount_kind === 'off' && r.discount_value != null) return `$${Number(r.discount_value).toFixed(Number(r.discount_value) % 1 ? 2 : 0)} off`
  if (r.sale_price != null && r.price != null && Number(r.sale_price) < Number(r.price) && Number(r.price) > 0)
    return `${Math.round((1 - Number(r.sale_price) / Number(r.price)) * 100)}% off`
  return ''
}

/** What a piece sells for on a live: tonight's live price if one was typed, else its shelf price (with any discount). */
export const livePrice = (li: { sale_price: number | null }, v: { price: number | null; sale_price?: number | null } | null | undefined) =>
  li.sale_price != null ? Number(li.sale_price) : v ? shelfPrice(v) : 0

export type DiscountMode = 'none' | DiscountKind | 'price'
export type DiscountPatch = { discount_kind: DiscountKind | null; discount_value: number | null; sale_price: number | null }
export type DiscountFields = { price: number | null; sale_price?: number | null; discount_kind?: DiscountKind | null; discount_value?: number | null }

export const discountMode = (v: DiscountFields): DiscountMode => v.discount_kind ?? (v.sale_price != null ? 'price' : 'none')

/** What to save for a mode and a typed number. Null when the number isn't usable yet. */
export function discountPatch(mode: DiscountMode, raw: string, price: number | null): DiscountPatch | null {
  if (mode === 'none') return { discount_kind: null, discount_value: null, sale_price: null }
  const n = Number(raw.replace(/[$,%\s]/g, ''))
  if (raw.trim() === '' || Number.isNaN(n) || n < 0) return null
  if (mode === 'price') return { discount_kind: null, discount_value: null, sale_price: n }
  const value = mode === 'pct' ? Math.min(n, 100) : n
  return { discount_kind: mode, discount_value: value, sale_price: discounted(price, mode, value) }
}

