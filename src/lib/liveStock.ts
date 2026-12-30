// What a live can really sell, and for how much. The comment bot, the banner and the orders all read it from here,
// so a shopper is never shown one price and charged another, and a piece is never promised twice.
import { supabase } from './supabase'
import { selectAll } from './selectAll'
import { shelfPrice } from './stock'
import { livePrice, type Live, type LiveItem } from './lives'
import { FREE_LIVE, isFree } from './liveNumbers'
import { localDay } from './dates'

export type Product = { variantId: string; liveNumber: string; name: string; label: string; price: number; available: number; onList: boolean }

type UseLine = {
  id: string; variant_id: string | null; live_number: string | null; qty: number; picked: number; short: number
  o: { id: string; status: string; live_id: string | null; live_date: string | null; source: string | null }
}
const USE_SELECT = 'id,variant_id,live_number,qty,picked,short, o:orders!inner(id,status,live_id,live_date,source)'
const keyOf = (l: UseLine) => l.variant_id ?? (isFree(l.live_number) ? FREE_LIVE : null)
const add = (m: Map<string, number>, k: string | null, n: number) => { if (k && n > 0) m.set(k, (m.get(k) ?? 0) + n) }

/**
 * Pieces that orders have already spoken for, by variation (free items not chosen yet count under #100).
 * promised = still on the shelf, but owed to an order that isn't packed yet. boxed = from this live, already packed.
 * With a live: its own orders are left out of `promised`, because the bot counts those claims itself.
 */
export async function loadOrderUse(live?: Pick<Live, 'id' | 'starts_at'>): Promise<{ promised: Map<string, number>; boxed: Map<string, number> }> {
  const promised = new Map<string, number>(), boxed = new Map<string, number>()
  const day = live ? localDay(live.starts_at) : ''
  // This live's orders: made by the bot, or from a sales sheet for the same day. Website orders are never the live's.
  const mine = (o: UseLine['o']) => !!live && (o.live_id === live.id || (!o.live_id && o.source !== 'online' && o.live_date === day))
  const open = await selectAll<UseLine>((from, to) => supabase.from('order_lines').select(USE_SELECT)
    .in('o.status', ['open', 'picking']).order('id').range(from, to) as any)
  for (const l of open) if (!mine(l.o)) add(promised, keyOf(l), l.qty - l.picked - l.short)
  if (live) {
    const packed = (own: (q: any) => any) => selectAll<UseLine>((from, to) => own(supabase.from('order_lines').select(USE_SELECT)
      .gt('picked', 0).neq('o.status', 'cancelled')).order('id').range(from, to))
    const seen = new Set<string>()
    const lists = await Promise.all([packed(q => q.eq('o.live_id', live.id)), packed(q => q.is('o.live_id', null).eq('o.live_date', day))])
    for (const l of lists.flat()) if (!seen.has(l.id) && mine(l.o)) { seen.add(l.id); add(boxed, keyOf(l), l.picked) }
  }
  return { promised, boxed }
}

/** Pieces shoppers claimed on wall drops that aren't on an order yet, by variation. A live never sells those again. */
export async function loadWallHeld(): Promise<Map<string, number>> {
  const { data } = await supabase.rpc('wall_held')
  return new Map(((data ?? []) as { variant_id: string; held: number }[]).map(h => [h.variant_id, h.held]))
}

/** A wall drop sells only its own pieces. The server counts what's free, the same way it does when it answers comments. */
async function loadWallProducts(liveId: string, items: LiveItem[]): Promise<Map<string, Product>> {
  const { data, error } = await supabase.rpc('live_available', { p_live: liveId })
  if (error) throw error
  const free = new Map(((data ?? []) as { variant_id: string; available: number }[]).map(a => [a.variant_id, a.available]))
  return new Map(items.filter(li => li.variant).map(li => [li.variant.live_number, {
    variantId: li.variant_id, liveNumber: li.variant.live_number, name: li.variant.item?.name ?? 'Item', label: li.variant.label,
    price: livePrice(li), available: free.get(li.variant_id) ?? 0, onList: true,
  }]))
}

/**
 * Every Live # the shop has, with tonight's price and how many this live can sell. Tonight's list sets the count,
 * but never more than are really there: pieces owed to other orders don't count, and pieces from this live that are
 * already in a box still do (they were sold here). Anything off the list sells what's on the shelf.
 */
export async function loadLiveProducts(live: Live, items: LiveItem[]): Promise<Map<string, Product>> {
  if (live.kind === 'wall') return loadWallProducts(live.id, items)
  const [vs, use, held] = await Promise.all([
    selectAll<any>((from, to) => supabase.from('variants').select('id,live_number,label,price,sale_price, item:items(name), units(status)').order('id').range(from, to)),
    loadOrderUse(live).catch(() => ({ promised: new Map<string, number>(), boxed: new Map<string, number>() })), // plans without orders
    loadWallHeld(),
  ])
  const onList = new Map(items.map(li => [li.variant_id, li]))
  const map = new Map<string, Product>()
  // Free items all share #100. They pool into one "Free item" spot: "sold 100" holds one for the buyer,
  // and the seller picks which free piece they get after watching the replay. The spot is always there,
  // even with no free pieces in stock yet (shoppers wait in line until there is one).
  const free: Product = { variantId: '', liveNumber: FREE_LIVE, name: 'Free item', label: 'You pick from the replay', price: 0, available: 0, onList: false }
  let freeReal = (use.boxed.get(FREE_LIVE) ?? 0) - (use.promised.get(FREE_LIVE) ?? 0), freeTags = false, freeListed = 0
  for (const v of vs) {
    const units = (v.units ?? []) as { status: string }[]
    const real = units.filter(u => u.status === 'in_stock').length - (use.promised.get(v.id) ?? 0) - (held.get(v.id) ?? 0) + (use.boxed.get(v.id) ?? 0)
    const li = onList.get(v.id)
    if (v.live_number === FREE_LIVE) {
      freeReal += real
      if (units.length) freeTags = true
      if (li) { free.onList = true; freeListed += li.qty }
      continue
    }
    const available = Math.max(0, !li ? real : units.length ? Math.min(li.qty, real) : li.qty)
    map.set(v.live_number, {
      variantId: v.id, liveNumber: v.live_number, name: v.item?.name ?? 'Item', label: v.label, available, onList: !!li,
      price: li ? livePrice(li) : shelfPrice(v),
    })
  }
  free.available = Math.max(0, !free.onList ? freeReal : freeTags ? Math.min(freeListed, freeReal) : freeListed)
  map.set(FREE_LIVE, free)
  return map
}
