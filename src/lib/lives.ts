import { supabase } from './supabase'
import { shelfPrice } from './stock'

export type Live = {
  id: string; title: string; theme: string | null; starts_at: string; duration_min: number
  host: string | null; notes: string | null; status: string
  items?: { qty: number; sale_price: number | null; variant: { price: number | null; sale_price?: number | null } | null }[]
}

/** A wall drop (posts on the Page, src/lib/wall.ts) keeps its claims on a `lives` row of its own, marked with this status. */
export const isWall = (l: Pick<Live, 'status'>) => l.status === 'wall'

export type LiveItem = {
  id: string; live_id: string; variant_id: string; qty: number; sale_price: number | null; sort: number
  variant: {
    id: string; label: string; live_number: string; price: number | null; sale_price?: number | null; cost: number | null; weight_lb: number | null
    item: { id: string; name: string; brand: string | null; category: string | null; description: string | null; tags?: string[] }
    units: { status: string; location: { code: string } | null }[]
  }
}

const LIVE_SELECT = 'id,title,theme,starts_at,duration_min,host,notes,status, items:live_items(qty,sale_price, variant:variants(price,sale_price))'

export async function loadLives(from?: Date, to?: Date): Promise<Live[]> {
  let q = supabase.from('lives').select(LIVE_SELECT).neq('status', 'wall').order('starts_at')
  if (from) q = q.gte('starts_at', from.toISOString())
  if (to) q = q.lt('starts_at', to.toISOString())
  const { data, error } = await q
  if (error) throw error
  return (data ?? []) as any
}

export async function loadLive(id: string) {
  const { data, error } = await supabase.from('lives').select('id,title,theme,starts_at,duration_min,host,notes,status').eq('id', id).maybeSingle()
  if (error) throw error
  if (!data) return null
  const { data: items } = await supabase.from('live_items')
    .select('id,live_id,variant_id,qty,sale_price,sort, variant:variants(id,label,live_number,price,sale_price,cost,weight_lb,upc, item:items(*), units(status, location:locations(code)))')
    .eq('live_id', id).order('sort').order('created_at')
  const live = data as Live
  const { items: kept, trimmed } = await trimRemoved(live, (items ?? []) as any as LiveItem[])
  return { live, items: kept, trimmed }
}

/**
 * Damaged, lost or missing pieces never go on a live. Before a planned live starts, any piece on its list that
 * has since been taken out of stock (Damaged, Missing…) comes off the list, so the seller can't show it and the bot
 * can't sell it. Only lists that count more pieces than are left on the shelf AND have removed pieces are touched,
 * so Bot Only shops (no tags in the app) and lives already under way are left alone.
 */
async function trimRemoved(live: Live, items: LiveItem[]): Promise<{ items: LiveItem[]; trimmed: { live: string; name: string; removed: number }[] }> {
  if (live.status !== 'planned' || Date.parse(live.starts_at) <= Date.now()) return { items, trimmed: [] }
  const trimmed: { live: string; name: string; removed: number }[] = []
  const out: LiveItem[] = []
  for (const li of items) {
    const units = li.variant?.units ?? []
    const left = units.filter(u => u.status === 'in_stock').length
    const removed = units.some(u => u.status === 'removed')
    if (!removed || li.qty <= left) { out.push(li); continue }
    const r = left > 0
      ? await supabase.from('live_items').update({ qty: left }).eq('id', li.id)
      : await supabase.from('live_items').delete().eq('id', li.id)
    if (r.error) { out.push(li); continue }
    trimmed.push({ live: li.variant.live_number, name: li.variant.item?.name ?? 'Item', removed: li.qty - left })
    if (left > 0) out.push({ ...li, qty: left })
  }
  return { items: out, trimmed }
}

/**
 * What one piece sells for on this live: tonight's live price if you set one, else its sale price when it's on sale,
 * else its regular price. The bot, the banner, the orders and every total use this same price.
 */
export const livePrice = (li: { sale_price: number | null; variant: { price: number | null; sale_price?: number | null } | null }) =>
  li.sale_price != null ? Number(li.sale_price) : li.variant ? shelfPrice(li.variant) : 0

/** What the live brings in if everything on its list sells. */
export function projected(l: Live) {
  return (l.items ?? []).reduce((s, i) => s + i.qty * livePrice(i), 0)
}

export const liveEnd = (l: Live) => new Date(new Date(l.starts_at).getTime() + l.duration_min * 60000)

export function liveWhen(l: Live) {
  const s = new Date(l.starts_at)
  const day = s.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: s.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' })
  const t = (d: Date) => d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  return `${day} · ${t(s)} to ${t(liveEnd(l))}`
}

export function durationText(min: number) {
  const h = Math.floor(min / 60), m = min % 60
  return [h ? `${h} hr` : '', m ? `${m} min` : ''].filter(Boolean).join(' ')
}
