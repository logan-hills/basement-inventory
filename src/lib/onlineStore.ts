import { supabase } from './supabase'

/** The shop's link to its online store (GoDaddy, dynamicdazzle.com). Founder shops only; null for everyone else. */
export type OnlineLink = {
  shop_id: string; provider: string; store_id: string; enabled: boolean
  last_run_at: string | null; last_ok_at: string | null; last_error: string | null
  last_report: { ordersAdded?: number; created?: number; stockMoves?: number; skippedNoPrice?: number; errors?: string[] } | null
}
export type OnlineListing = { variant_id: string; sku_id: string | null; last_qty: number | null; last_synced_at: string | null; last_error: string | null }

/** Null when this shop has no online store (every shop but the founder's) or the database update isn't run yet. */
export async function loadOnlineLink(shopId: string): Promise<OnlineLink | null> {
  const { data, error } = await supabase.from('online_store_links').select('*').eq('shop_id', shopId).maybeSingle()
  if (error) return null
  return (data as OnlineLink) ?? null
}

export async function loadOnlineListings(variantIds: string[]): Promise<Record<string, OnlineListing>> {
  if (!variantIds.length) return {}
  const { data } = await supabase.from('online_listings').select('variant_id,sku_id,last_qty,last_synced_at,last_error').in('variant_id', variantIds)
  return Object.fromEntries((data ?? []).map((l: any) => [l.variant_id, l as OnlineListing]))
}

/** Switch a variation on or off for the online shop. The next sync (within 5 minutes) does the rest. */
export async function setSellOnline(variantId: string, on: boolean) {
  const { error } = await supabase.from('variants').update({ sell_online: on }).eq('id', variantId)
  if (error) throw error
}

/** Sales channels a variation can sell on (founder shop owner only): the public website and the VIP store. */
export type Channel = 'web' | 'vip'
export const CHANNELS: { k: Channel; col: 'sell_online' | 'sell_vip'; label: string; hint: string }[] = [
  { k: 'web', col: 'sell_online', label: 'Website shop', hint: 'Anyone can buy it at dynamicdazzle.com' },
  { k: 'vip', col: 'sell_vip', label: 'VIP store', hint: 'Only VIP Blacq members see it, behind their login' },
]

/** Turn one channel on or off for many variations at once. Returns how many changed. */
export async function setChannelMany(variantIds: string[], ch: Channel, on: boolean) {
  if (!variantIds.length) return 0
  const col = ch === 'web' ? 'sell_online' : 'sell_vip'
  const { error } = await supabase.from('variants').update({ [col]: on }).in('id', variantIds)
  if (error) throw error
  return variantIds.length
}

/** Switch many variations on or off at once (Stock page action bar). Returns how many changed. */
export async function setSellOnlineMany(variantIds: string[], on: boolean) {
  if (!variantIds.length) return 0
  const { error } = await supabase.from('variants').update({ sell_online: on }).in('id', variantIds)
  if (error) throw error
  return variantIds.length
}

/** Ask the sync to run now instead of waiting for the next 5-minute turn. */
export async function syncNow() {
  const { data, error } = await supabase.functions.invoke('online-store-sync', { body: {} })
  if (error) throw error
  return data as { ok: boolean; error?: string; results?: unknown[] }
}

export const ago = (iso: string | null) => {
  if (!iso) return 'not yet'
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000)
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} hr ago` : new Date(iso).toLocaleDateString()
}
