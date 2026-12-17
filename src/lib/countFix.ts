import { supabase } from './supabase'
import { selectAll } from './selectAll'

/**
 * Fixing a typo in a stock count ("I meant 10, not 100").
 *
 * Damage out is for real pieces that got broken, stained or lost: they stay on the Damaged list and count as a
 * loss in Reports. Extra tags made by a typo were never real pieces, so they are DELETED instead. They leave no
 * damage cost, no shelf value and no piece count behind. A history note (a movements row with no tag) records
 * what was fixed. Only tags that are still on the shelf and were never on an order can be taken off.
 */

/** Everything about a tag, so Undo can put it back exactly as it was. */
type SavedUnit = Record<string, unknown> & { id: string; tag_code: string; variant_id: string; shop_id: string }

export type CountFixResult = { removed: number; codes: string[]; saved: SavedUnit[] }

/** Tags that can be taken off as a typo: on the shelf, never on an order. Newest tag numbers first. */
export async function extraTagsFor(variantIds: string[]): Promise<SavedUnit[]> {
  if (!variantIds.length) return []
  const rows = await selectAll<SavedUnit>((from, to) => supabase.from('units').select('*')
    .in('variant_id', variantIds).eq('status', 'in_stock').is('order_id', null)
    .order('tag_code', { ascending: false }).range(from, to))
  return rows
}

/** Deletes the given tags in chunks (long lists would make the web address too long). */
async function deleteTags(shopId: string, rows: SavedUnit[], note: string) {
  for (let i = 0; i < rows.length; i += 200) {
    const ids = rows.slice(i, i + 200).map(r => r.id)
    const { error } = await supabase.from('units').delete().in('id', ids).eq('status', 'in_stock').is('order_id', null)
    if (error) throw new Error(error.message)
  }
  await supabase.from('movements').insert({ shop_id: shopId, unit_id: null, action: note })
}

/** Takes `drop[variantId]` extra tags off each variation, newest tag numbers first. */
export async function removeExtraByCount(shopId: string, drop: Record<string, number>): Promise<CountFixResult> {
  const want = Object.entries(drop).filter(([, n]) => n > 0)
  const all = await extraTagsFor(want.map(([id]) => id))
  const pick: SavedUnit[] = []
  for (const [id, n] of want) pick.push(...all.filter(u => u.variant_id === id).slice(0, n))
  return removeExtraTags(shopId, pick)
}

/** Takes exactly these tags off as a typo. Sold or ordered tags are skipped. */
export async function removeExtraTags(shopId: string, rows: SavedUnit[]): Promise<CountFixResult> {
  const ok = rows.filter(r => r.status === 'in_stock' && !r.order_id)
  if (!ok.length) return { removed: 0, codes: [], saved: [] }
  const codes = ok.map(r => r.tag_code).sort()
  await deleteTags(shopId, ok, `count_fix:removed=${ok.length};tags=${shortList(codes)}`)
  return { removed: ok.length, codes, saved: ok }
}

/**
 * Damaged-out tags that were really a typo: deletes them, so they drop off the Damaged list and stop counting
 * as a loss in Reports. Only tags that are on the Damaged list (status removed) are touched.
 */
export async function clearDamageTypos(shopId: string, ids: string[]): Promise<CountFixResult> {
  const rows = await selectAll<SavedUnit>((from, to) => supabase.from('units').select('*').in('id', ids).eq('status', 'removed').order('id').range(from, to))
  if (!rows.length) return { removed: 0, codes: [], saved: [] }
  for (let i = 0; i < rows.length; i += 200) {
    const { error } = await supabase.from('units').delete().in('id', rows.slice(i, i + 200).map(r => r.id)).eq('status', 'removed')
    if (error) throw new Error(error.message)
  }
  const codes = rows.map(r => r.tag_code).sort()
  await supabase.from('movements').insert({ shop_id: shopId, unit_id: null, action: `count_fix:damage_cleared=${rows.length};tags=${shortList(codes)}` })
  return { removed: rows.length, codes, saved: rows }
}

/** Undo: puts the deleted tags back exactly as they were (same tag codes, bins and dates). */
export async function putTagsBack(shopId: string, saved: SavedUnit[]) {
  for (let i = 0; i < saved.length; i += 200) {
    const { error } = await supabase.from('units').insert(saved.slice(i, i + 200))
    if (error) throw new Error(error.message)
  }
  await supabase.from('movements').insert({ shop_id: shopId, unit_id: null, action: `count_fix:undo=${saved.length}` })
}

/** "4821-091 to 4821-100" style summary of tag codes, for messages and history. */
export function shortList(codes: string[]): string {
  if (codes.length === 0) return ''
  if (codes.length <= 3) return codes.join(', ')
  return `${codes[0]} … ${codes[codes.length - 1]} (${codes.length})`
}
