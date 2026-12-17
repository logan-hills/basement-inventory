import { supabase } from './supabase'
import type { ItemExtra } from './itemFields'
import { bestPhoto, ownPhoto, photoSel } from './data'

/** One sellable variation with everything the planning screens need. */
export type StockRow = {
  id: string; label: string; live_number: string; price: number | null; cost: number | null; weight_lb: number | null
  /** Optional extras (null until set, or until supabase/014 has been run). */
  sku: string | null; sale_price: number | null; upc: string | null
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
