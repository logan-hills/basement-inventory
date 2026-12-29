import { supabase } from './supabase'
import { selectAll } from './selectAll'
import { dropUnusedFiles } from './data'
import { batches } from './locations'

/** Reads a typed price or cost. '' = cleared, undefined = not a number the shop can use. */
export function readMoney(raw: string): number | null | undefined {
  const t = raw.replace(/[$,\s]/g, '')
  if (t === '') return null
  const n = Number(t)
  return Number.isNaN(n) || n < 0 ? undefined : Math.round(n * 100) / 100
}

/** Renames one variation (Medium, Red, Lavender). Its Live # and tags stay the same. */
export async function renameVariation(variantId: string, label: string) {
  const { error } = await supabase.from('variants').update({ label }).eq('id', variantId)
  if (error) throw new Error(/duplicate|unique/i.test(error.message) ? `This item already has a variation called ${label}.` : error.message)
}

export type DeleteCheck = { tags: number; damaged: number; lives: number; blocked: string | null }

/** Looks, fresh from the database, at what deleting these variations would take with it.
 *  Anything that was ever sold, is on an order, or is still on the website can't be deleted: its history has to stay. */
export async function checkDelete(variantIds: string[]): Promise<DeleteCheck> {
  const units = await selectAll<{ id: string; status: string; order_id: string | null }>((from, to) =>
    supabase.from('units').select('id,status,order_id').in('variant_id', variantIds).order('id').range(from, to))
  const [lines, listed, lives] = await Promise.all([
    supabase.from('order_lines').select('id').in('variant_id', variantIds).limit(1),
    supabase.from('online_listings').select('variant_id,sku_id,last_qty').in('variant_id', variantIds),
    supabase.from('live_items').select('live_id').in('variant_id', variantIds),
  ])
  for (const r of [lines, listed, lives]) if (r.error) throw new Error(r.error.message)
  const sold = (lines.data ?? []).length > 0 || units.some(u => u.order_id || !['in_stock', 'removed'].includes(u.status))
  const online = (listed.data ?? []).some(l => l.sku_id && l.last_qty !== 0)
  return {
    tags: units.filter(u => u.status === 'in_stock').length,
    damaged: units.filter(u => u.status === 'removed').length,
    lives: new Set((lives.data ?? []).map(l => l.live_id)).size,
    blocked: sold ? 'This one has been sold or is on an order, so it has to stay for your sales records. Fix the count to 0 and it moves to Sold out.'
      : online ? 'This one is still on your website. Turn off Sell online, wait about 5 minutes for the website to update, then delete it.' : null,
  }
}

/** Deletes one variation, or the whole item, for good. Checks again right before deleting. */
export async function deleteStock(shopId: string, itemId: string, variantId: string | null, variantIds: string[]) {
  const check = variantIds.length ? await checkDelete(variantIds) : null
  if (check?.blocked) throw new Error(check.blocked)
  let photos = supabase.from('item_photos').select('path').eq('item_id', itemId)
  if (variantId) photos = photos.eq('variant_id', variantId)
  const { data } = await photos
  const { error } = variantId
    ? await supabase.from('variants').delete().eq('id', variantId).eq('shop_id', shopId)
    : await supabase.from('items').delete().eq('id', itemId).eq('shop_id', shopId)
  if (error) throw new Error(error.message)
  // The photo files go last. A hiccup here only leaves an unseen file behind.
  await dropUnusedFiles((data ?? []).map(p => p.path as string)).catch(() => null)
}

/** Fixes the day an item was received. Tags made that same day move with it, so days in stock is right.
 *  Pieces added later (a restock) keep their own date. */
export async function changeReceived(item: { id: string; created_at: string }, variantIds: string[], day: string) {
  const old = new Date(item.created_at)
  const [y, m, d] = day.split('-').map(Number)
  const next = new Date(y, m - 1, d, 12)
  const start = new Date(old.getFullYear(), old.getMonth(), old.getDate()), end = new Date(old.getFullYear(), old.getMonth(), old.getDate() + 1)
  for (const ids of batches(variantIds, 100)) {
    const { error } = await supabase.from('units').update({ created_at: next.toISOString() }).in('variant_id', ids).gte('created_at', start.toISOString()).lt('created_at', end.toISOString())
    if (error) throw new Error(error.message)
  }
  const { error } = await supabase.from('items').update({ created_at: next.toISOString() }).eq('id', item.id)
  if (error) throw new Error(error.message)
  return next.toISOString()
}
