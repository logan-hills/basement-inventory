import { supabase } from './supabase'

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

/**
 * Changes a variation's Live Number and renames its tags to match
 * (4821-001 becomes 1234-001), so scanning keeps working once the new tags are printed.
 */
export async function changeLiveNumber(shopId: string, variantId: string, newLive: string): Promise<{ renamed: number }> {
  const owner = await liveNumberOwner(shopId, newLive, variantId)
  if (owner) throw new Error(takenMessage(newLive, owner, false))
  const { error } = await supabase.from('variants').update({ live_number: newLive }).eq('id', variantId)
  if (error) throw new Error(isLiveNumberClash(error.message) ? `Live # ${newLive} was just taken by another item. Pick a different number.` : error.message)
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
