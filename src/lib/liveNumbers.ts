import { supabase } from './supabase'
import { selectAll } from './selectAll'

/**
 * Live Numbers are 4 digits, one per variation, never shared by two different
 * variations in the same shop. Sellers can leave the box blank (the app picks a
 * random free number) or type a number they already gave the item.
 */

/** Turns what the seller typed into a 4-digit Live Number. '' = blank (pick for me), null = not a valid number. */
export function cleanLiveNumber(raw: string): string | null {
  const t = raw.trim().replace(/^#/, '')
  if (t === '') return ''
  if (!/^\d{1,4}$/.test(t)) return null
  return t.padStart(4, '0')
}

export const BAD_LIVE_NUMBER = 'A Live Number is 1 to 4 digits, like 4821. Leave the box empty and the app will pick one for you.'

export type LiveNumberOwner = { variantId: string; itemId: string; itemName: string; label: string }

/** Who already uses this Live Number in this shop, or null if it's free. */
export async function liveNumberOwner(shopId: string, live: string, exceptVariantId?: string): Promise<LiveNumberOwner | null> {
  if (live === '0100') return null // Live # 100 is shared by every free item
  const { data, error } = await supabase
    .from('variants')
    .select('id,label,item:items!inner(id,name)')
    .eq('shop_id', shopId)
    .eq('live_number', live)
    .maybeSingle()
  if (error) throw error
  if (!data || data.id === exceptVariantId) return null
  const item = (data as any).item
  return { variantId: data.id, itemId: item?.id ?? '', itemName: item?.name ?? 'another item', label: data.label }
}

/** Friendly words for a taken number. */
export function takenMessage(live: string, owner: LiveNumberOwner, canLeaveBlank = true) {
  const what = owner.label && owner.label !== 'Default' && owner.label !== 'One size' ? `${owner.itemName} (${owner.label})` : owner.itemName
  return `Live # ${live} is already on ${what}. Each item and variation needs its own number, so pick a different one${canLeaveBlank ? ', or leave the box empty and the app will pick one for you' : ''}.`
}

/** True when a database error is the "this Live Number is already used" rule. */
export function isLiveNumberClash(message: string | undefined) {
  return !!message && /live_number/i.test(message) && /duplicate|unique/i.test(message)
}

/** The comment bot's claims follow the item to its new Live #, so a shopper who already claimed it keeps their spot. */
async function moveClaims(variantId: string, live: string) {
  // Best effort: shops without the bot have no claims to move.
  await supabase.from('live_claims').update({ live_number: live }).eq('variant_id', variantId)
}

/**
 * Changes a variation's Live Number and renames its tags to match
 * (4821-001 becomes 1234-001), so scanning keeps working once the new tags are printed.
 */
export async function changeLiveNumber(shopId: string, variantId: string, newLive: string): Promise<{ renamed: number }> {
  if (isFree(newLive)) throw new Error(FREE_TYPED)
  const owner = await liveNumberOwner(shopId, newLive, variantId)
  if (owner) throw new Error(takenMessage(newLive, owner, false))
  const { error } = await supabase.from('variants').update({ live_number: newLive }).eq('id', variantId)
  if (error) throw new Error(isLiveNumberClash(error.message) ? `Live # ${newLive} was just taken by another item. Pick a different number.` : error.message)
  await moveClaims(variantId, newLive)
  const { data: units, error: uErr } = await supabase.from('units').select('id,tag_code').eq('variant_id', variantId)
  if (uErr) throw uErr
  let renamed = 0
  for (const u of units ?? []) {
    const suffix = String(u.tag_code).split('-')[1] ?? '001'
    const tag_code = `${newLive}-${suffix}`
    if (tag_code === u.tag_code) continue
    const up = await supabase.from('units').update({ tag_code }).eq('id', u.id)
    if (up.error) throw up.error
    renamed++
  }
  return { renamed }
}

// ---------- Free items: Live # 100 ----------
// Every free item shares Live # 100 (stored as 0100, like every number under 1000). Many products can have it at
// once: the seller watches the replay to see who won which free piece, then picks it for that buyer.

/** The one Live # every free item shares. */
export const FREE_LIVE = '0100'
export const isFree = (live: string | null | undefined) => (live ?? '').trim().padStart(4, '0') === FREE_LIVE
/** How a Live # reads on screen: 100 for free items, the usual 4 digits for everything else. */
export const showLive = (live: string | null | undefined) => (isFree(live) ? '100' : (live ?? ''))
/** What an order line says until the seller picks which free piece the buyer gets. */
export const FREE_LINE = 'Free item: pick which one from the replay'
export const FREE_TYPED = 'Live # 100 is saved for free items. Tap 🎁 Make it free instead, or pick a different number.'
export const FREE_NEEDS_UPDATE = 'Free items need a quick database update first (supabase/024_free_items.sql). Until it runs, only one product can have Live # 100.'

/** Next free tag numbers. Free tags count up across every free item in the shop (0100-001, 0100-002…),
    so no two free pieces ever share a tag, even though they share Live # 100. */
export async function nextFreeTags(shopId: string, count: number): Promise<string[]> {
  const data = await selectAll<{ tag_code: string }>((from, to) => supabase.from('units').select('tag_code').eq('shop_id', shopId).like('tag_code', `${FREE_LIVE}-%`).order('id').range(from, to))
  let max = 0
  for (const u of data ?? []) {
    const n = parseInt(String(u.tag_code).split('-')[1] ?? '0', 10)
    if (n > max) max = n
  }
  return Array.from({ length: count }, (_, i) => `${FREE_LIVE}-${String(max + i + 1).padStart(3, '0')}`)
}

/** A random 4-digit Live # nobody in the shop uses (never 100). */
export async function pickOpenNumber(shopId: string): Promise<string> {
  const data = await selectAll<{ live_number: string }>((from, to) => supabase.from('variants').select('live_number').eq('shop_id', shopId).order('id').range(from, to))
  const used = new Set((data ?? []).map(v => v.live_number))
  used.add(FREE_LIVE)
  if (used.size >= 10000) throw new Error('All 10,000 Live Numbers are in use.')
  for (;;) {
    const n = String(Math.floor(Math.random() * 10000)).padStart(4, '0')
    if (!used.has(n)) return n
  }
}

/** True when a save failed because the database still allows only one product per Live # (update 024 not run). */
export const needsFreeUpdate = (message: string | undefined) => isLiveNumberClash(message)

/**
 * Makes variations free: price $0, no sale price, Live # 100. Their tags are renamed to free tag numbers
 * (0100-001 and up), so print new tags afterwards. Returns how many tags were renamed.
 */
export async function makeFree(shopId: string, variantIds: string[]): Promise<{ renamed: number }> {
  let renamed = 0
  for (const id of variantIds) {
    const { error } = await supabase.from('variants').update({ price: 0, sale_price: null, live_number: FREE_LIVE }).eq('id', id)
    if (error) throw new Error(needsFreeUpdate(error.message) ? FREE_NEEDS_UPDATE : error.message)
    await moveClaims(id, FREE_LIVE)
    const { data: units, error: uErr } = await supabase.from('units').select('id,tag_code').eq('variant_id', id).order('tag_code')
    if (uErr) throw uErr
    const mine = (units ?? []).filter(u => !String(u.tag_code).startsWith(`${FREE_LIVE}-`))
    if (!mine.length) continue
    const codes = await nextFreeTags(shopId, mine.length)
    for (let i = 0; i < mine.length; i++) {
      const up = await supabase.from('units').update({ tag_code: codes[i] }).eq('id', mine[i].id)
      if (up.error) throw up.error
      renamed++
    }
  }
  return { renamed }
}

/** Takes a variation off the free list: gives it its own Live # again (typed, or picked for you) and a price. */
export async function stopFree(shopId: string, variantId: string, price: number | null, typed = ''): Promise<{ live: string; renamed: number }> {
  const live = typed || await pickOpenNumber(shopId)
  if (isFree(live)) throw new Error('Pick a number other than 100 for a paid item.')
  const owner = await liveNumberOwner(shopId, live, variantId)
  if (owner) throw new Error(takenMessage(live, owner, true))
  const { error } = await supabase.from('variants').update({ live_number: live, price }).eq('id', variantId)
  if (error) throw new Error(isLiveNumberClash(error.message) ? `Live # ${live} was just taken by another item. Try again.` : error.message)
  const { data: units, error: uErr } = await supabase.from('units').select('id,tag_code').eq('variant_id', variantId).order('tag_code')
  if (uErr) throw uErr
  let renamed = 0
  for (const [i, u] of (units ?? []).entries()) {
    const tag_code = `${live}-${String(i + 1).padStart(3, '0')}`
    if (tag_code === u.tag_code) continue
    const up = await supabase.from('units').update({ tag_code }).eq('id', u.id)
    if (up.error) throw up.error
    renamed++
  }
  return { live, renamed }
}
