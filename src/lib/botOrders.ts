// Turning the comment bot's winning claims into orders for Pick and pack.
import { supabase } from './supabase'
import { recomputeOrderTotal } from './orders'
import { findCustomer, loadShopCustomers, saveLink, type LinkCustomer } from './buyerLink'
import { buyerKey, splitCommentId, type Allocation } from './livebot'
import { FREE_LINE, isFree } from './liveNumbers'
import { localDay } from './dates'
import type { Live } from './lives'
import type { Product } from './liveStock'

const nameKey = (a: Allocation) => a.claim.buyer_name.trim().toLowerCase()

/** One group per buyer. A claim added by hand joins the same order as that person's comment claims. */
export function groupBuyers(list: Allocation[]): Map<string, Allocation[]> {
  const fbByName = new Map(list.filter(a => a.claim.buyer_fb_id).map(a => [nameKey(a), buyerKey(a.claim)]))
  const groups = new Map<string, Allocation[]>()
  for (const a of list) {
    const k = a.claim.buyer_fb_id ? buyerKey(a.claim) : fbByName.get(nameKey(a)) ?? buyerKey(a.claim)
    groups.set(k, [...(groups.get(k) ?? []), a])
  }
  return groups
}

/** They asked for 2 and got 1: order the one they won, and keep them in line for the other. */
async function splitClaim(a: Allocation, shopId: string, liveId: string) {
  const c = a.claim
  const { data: kin } = c.comment_id
    ? await supabase.from('live_claims').select('comment_id').eq('live_id', liveId).eq('live_number', c.live_number).eq('buyer_name', c.buyer_name)
    : { data: [] }
  const { data: cut, error } = await supabase.from('live_claims').update({ qty: a.won }).eq('id', c.id).eq('qty', c.qty).is('order_id', null).select('id')
  if (error) throw error
  if (!cut?.length) return // another device already did
  const { error: e } = await supabase.from('live_claims').insert({
    shop_id: shopId, live_id: liveId, variant_id: c.variant_id, live_number: c.live_number, buyer_fb_id: c.buyer_fb_id, buyer_name: c.buyer_name,
    qty: a.waiting, commented_at: c.commented_at, ...(c.created_at ? { created_at: c.created_at } : {}), comment_text: c.comment_text, comment_id: splitCommentId(c.comment_id, (kin ?? []).map(k => k.comment_id)), source: c.source,
  })
  if (e) { await supabase.from('live_claims').update({ qty: c.qty }).eq('id', c.id); throw e }
}

export type MadeOrders = { ids: string[]; /** Claims whose sale was already on an order from the live's sales sheet. */ already: number }

/**
 * Makes (or adds to) one order per buyer. Safe to tap twice or on two devices at once: each claim is taken by exactly
 * one order. `made` fills in as it goes, so if the internet drops halfway the seller still hears how far it got.
 */
export async function makeOrders(shopId: string, live: Live, products: Map<string, Product>, list: Allocation[], picked: Map<string, string>, made: MadeOrders): Promise<void> {
  const custs = await loadShopCustomers(shopId)
  const day = localDay(live.starts_at)
  for (const group of groupBuyers(list).values()) {
    const c0 = (group.find(a => a.claim.buyer_fb_id) ?? group[0]).claim
    const name = c0.buyer_name.trim()
    const who = { fbId: c0.buyer_fb_id, name, key: buyerKey(c0) }
    let cust: LinkCustomer | undefined = findCustomer(who, custs, picked)?.cust
    if (!cust) {
      const { data, error } = await supabase.from('customers').insert({ shop_id: shopId, name, handle: name, facebook_id: c0.buyer_fb_id }).select('id').single()
      if (error) throw error
      cust = { id: data.id, name, handle: name, facebook_id: c0.buyer_fb_id, email: null, phone: null, address1: null, city: null, state: null, zip: null }
      custs.push(cust)
    } else {
      const err = await saveLink(who, cust, custs)
      if (err) throw new Error(err)
    }
    for (const a of group) if (a.waiting > 0) await splitClaim(a, shopId, live.id)

    // The same sale can already be on an order from a sales sheet for this live: tie the claim to it, never sell it twice.
    const { data: theirs, error: tErr } = await supabase.from('orders').select('id,status,live_id,live_date,source, lines:order_lines(id,live_number,variant_id,qty)')
      .eq('customer_id', cust.id).neq('status', 'cancelled')
      // A wall drop never shares a sales sheet with a live, so only its own orders count.
      .or(live.kind === 'wall' ? `live_id.eq.${live.id}` : `live_id.eq.${live.id},live_date.eq.${day}`).order('created_at')
    if (tErr) throw tErr
    const orders = ((theirs ?? []) as any[]).filter(o => o.source !== 'online' && (!o.live_id || o.live_id === live.id))
    const { data: tied } = orders.length ? await supabase.from('live_claims').select('order_id,live_number,qty').in('order_id', orders.map(o => o.id)).eq('state', 'active') : { data: [] }
    const spare = (o: any, a: Allocation) =>
      o.lines.filter((l: any) => (a.claim.variant_id ? l.variant_id === a.claim.variant_id : l.live_number === a.claim.live_number)).reduce((n: number, l: any) => n + l.qty, 0)
      - ((tied ?? []) as any[]).filter(t => t.order_id === o.id && t.live_number === a.claim.live_number).reduce((n, t) => n + t.qty, 0)
    const fresh: Allocation[] = []
    for (const a of group) {
      const on = orders.find(o => spare(o, a) >= a.won)
      if (!on) { fresh.push(a); continue }
      const { data: ok, error } = await supabase.from('live_claims').update({ order_id: on.id }).eq('id', a.claim.id).is('order_id', null).select('id')
      if (error) throw error
      if (ok?.length) { made.already++; (tied as any[])?.push({ order_id: on.id, live_number: a.claim.live_number, qty: a.won }) }
    }
    if (!fresh.length) continue

    // Bought more from the replay? If their order from this live isn't picked yet, it joins that same box.
    let orderId: string | undefined = orders.find(o => o.status === 'open')?.id
    const isNew = !orderId
    if (!orderId) {
      const { data, error } = await supabase.from('orders').insert({ shop_id: shopId, customer_id: cust.id, live_id: live.id, live_date: day, source: 'live_bot', total: 0 }).select('id').single()
      if (error) throw error
      orderId = data.id as string
    }
    // Take the claims first. If someone on another device just ordered them, there's nothing left to add here.
    const { data: took, error: cErr } = await supabase.from('live_claims').update({ order_id: orderId }).in('id', fresh.map(a => a.claim.id)).is('order_id', null).eq('state', 'active').select('id')
    const mine = new Set((took ?? []).map(t => t.id as string))
    const lines = fresh.filter(a => mine.has(a.claim.id)).map(a => {
      const p = products.get(a.claim.live_number)
      return {
        shop_id: shopId, order_id: orderId, variant_id: p?.variantId || null, live_number: a.claim.live_number, qty: a.won, price: p?.price ?? null,
        description: isFree(a.claim.live_number) ? FREE_LINE : p ? `${p.name}${p.label && p.label !== 'One size' ? ` - ${p.label}` : ''}` : a.claim.comment_text,
      }
    })
    const { error: lErr } = cErr || !lines.length ? { error: cErr } : await supabase.from('order_lines').insert(lines)
    if (lErr || !lines.length) {
      if (mine.size) await supabase.from('live_claims').update({ order_id: null }).in('id', [...mine])
      if (isNew) await supabase.from('orders').delete().eq('id', orderId)
      if (lErr) throw lErr
      continue
    }
    if (!made.ids.includes(orderId)) made.ids.push(orderId)
    // Total from every line on the order, so replay sales add to the live's sales exactly once.
    await recomputeOrderTotal(orderId)
  }
}
