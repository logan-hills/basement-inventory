import { supabase } from './supabase'
import { SITE_URL } from './site'

/* Buying shipping labels in the app (EasyPost, Logan's pick 2026-12-11).
   Each shop has its own shipping wallet: the seller adds her card on EasyPost's secure page, and postage is charged
   to her, never to the platform. Everything that touches EasyPost goes through the ship-labels server function
   (supabase/functions/ship-labels), so no key ever reaches the browser. Needs supabase/030_shipping_labels.sql. */

export type ShipStatus = { ready: boolean; connected: boolean; has_card: boolean; balance: string | null; from_ok: boolean; mode: 'test' | 'live'; plan_ok: boolean; owner: boolean }
export type Rate = { id: string; carrier: string; service: string; rate: number; days: number | null }
export type ShipLabel = {
  id: string; order_id: string | null; kind: 'outbound' | 'return'; shipment_id: string
  carrier: string | null; service: string | null; rate: number | null; tracking: string | null; label_url: string | null
  weight_oz: number | null; status: 'bought' | 'voided' | 'void_pending'; test: boolean; created_at: string
}
export type ShipFrom = {
  from_name: string; from_company: string; from_street1: string; from_street2: string
  from_city: string; from_state: string; from_zip: string; from_phone: string
  parcel_length: string; parcel_width: string; parcel_height: string
}

async function call<T>(shopId: string | undefined, action: string, body: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.functions.invoke('ship-labels', { body: { action, shop_id: shopId, ...body } })
  if (error) {
    // The function's own plain-words message is inside the response.
    let msg = error.message
    try { const j = await (error as any).context?.json?.(); if (j?.error) msg = j.error } catch { /* keep the first message */ }
    if (/Failed to send|not found|404/i.test(msg)) msg = 'In-app labels aren\'t switched on yet. Use the Pirate Ship download for now.'
    throw new Error(msg)
  }
  if (data?.error) throw new Error(data.error)
  return data as T
}

export const shipStatus = (shopId?: string) => call<ShipStatus>(shopId, 'status')
export const connectWallet = (shopId: string | undefined, name: string, phone: string) => call<{ ok: true }>(shopId, 'connect', { name, phone })
/** EasyPost's own secure page where the owner adds a card and money. It sends her back to Shipping wallet. */
export const walletLink = (shopId: string | undefined) => {
  // Capacitor's iPhone app runs on capacitor://, which EasyPost can't send people back to, so use the website there.
  const web = location.protocol === 'https:' ? `${location.origin}${location.pathname}` : SITE_URL
  return call<{ link: string }>(shopId, 'wallet', { return_url: `${web}#/shipping/wallet` })
}
export const getRates = (shopId: string | undefined, p: { order_id: string; weight_oz: number; length?: number; width?: number; height?: number; is_return?: boolean }) =>
  call<{ shipment_id: string; rates: Rate[]; messages: string[] }>(shopId, 'rates', p)
export const buyLabel = (shopId: string | undefined, p: { order_id: string; shipment_id: string; rate_id: string; is_return?: boolean }) =>
  call<{ label: ShipLabel }>(shopId, 'buy', p)
export const voidLabel = (shopId: string | undefined, label_id: string) => call<{ status: string }>(shopId, 'void', { label_id })
export const labelImage = (shopId: string | undefined, label_id: string) => call<{ data_url: string }>(shopId, 'image', { label_id })

export async function loadLabels(orderIds: string[]): Promise<ShipLabel[]> {
  if (!orderIds.length) return []
  const { data, error } = await supabase.from('shipping_labels').select('*').in('order_id', orderIds).order('created_at', { ascending: false })
  if (error) return [] // before 030 runs, there are simply no labels
  return (data ?? []) as ShipLabel[]
}

export async function loadShipFrom(shopId: string): Promise<ShipFrom> {
  const { data } = await supabase.from('ship_settings').select('*').eq('shop_id', shopId).maybeSingle()
  const d = (data ?? {}) as Record<string, any>
  const s = (k: string) => (d[k] == null ? '' : String(d[k]))
  return {
    from_name: s('from_name'), from_company: s('from_company'), from_street1: s('from_street1'), from_street2: s('from_street2'),
    from_city: s('from_city'), from_state: s('from_state'), from_zip: s('from_zip'), from_phone: s('from_phone'),
    parcel_length: s('parcel_length'), parcel_width: s('parcel_width'), parcel_height: s('parcel_height'),
  }
}

export async function saveShipFrom(shopId: string, f: ShipFrom) {
  const num = (v: string) => { const x = Number(v); return v.trim() && Number.isFinite(x) && x > 0 ? x : null }
  const row = {
    shop_id: shopId, updated_at: new Date().toISOString(),
    from_name: f.from_name.trim(), from_company: f.from_company.trim() || null, from_street1: f.from_street1.trim(), from_street2: f.from_street2.trim() || null,
    from_city: f.from_city.trim(), from_state: f.from_state.trim().toUpperCase(), from_zip: f.from_zip.trim(), from_phone: f.from_phone.trim() || null,
    parcel_length: num(f.parcel_length), parcel_width: num(f.parcel_width), parcel_height: num(f.parcel_height),
  }
  const { error } = await supabase.from('ship_settings').upsert(row)
  if (error) throw new Error(/relation|does not exist|schema cache/i.test(error.message) ? 'The shipping update (030) hasn\'t been run in Supabase yet.' : error.message)
}

/** "USPS GroundAdvantage" -> "USPS Ground Advantage" */
export const serviceName = (carrier: string | null, service: string | null) =>
  `${carrier ?? ''} ${(service ?? '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' ')}`.trim()

/** Carrier tracking page for a tracking number. */
export function trackingUrl(carrier: string | null, code: string | null) {
  if (!code) return null
  const c = (carrier ?? '').toUpperCase()
  if (c.includes('UPS')) return `https://www.ups.com/track?tracknum=${encodeURIComponent(code)}`
  if (c.includes('FEDEX')) return `https://www.fedex.com/fedextrack/?trknbr=${encodeURIComponent(code)}`
  if (c.includes('DHL')) return `https://www.dhl.com/us-en/home/tracking.html?tracking-id=${encodeURIComponent(code)}`
  return `https://tools.usps.com/go/TrackConfirmAction?tLabels=${encodeURIComponent(code)}`
}

/** Pounds (decimal) -> whole ounces, at least 1. */
export const lbToOz = (lb: number | null | undefined) => (lb && lb > 0 ? Math.max(1, Math.ceil(lb * 16 * 10) / 10) : 0)
