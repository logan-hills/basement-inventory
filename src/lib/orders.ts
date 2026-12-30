import { supabase } from './supabase'
import { FREE_LINE, isFree } from './liveNumbers'
import { selectAll } from './selectAll'

export const ORDER_CODE_RE = /^DD-[2-9A-HJ-NP-Z]{6}$/
export const isOrderCode = (s: string) => ORDER_CODE_RE.test(s.trim().toUpperCase())
/** A customer's own label ID (Supabase 051): hers for life, never given to anyone else. */
export const CUSTOMER_CODE_RE = /^CU-[2-9A-HJ-NP-Z]{6}$/
export const isCustomerCode = (s: string) => CUSTOMER_CODE_RE.test(s.trim().toUpperCase())
/** Anything that can be on a customer's box: her lifelong label (CU-…) or an older order label (DD-…). */
export const isBoxCode = (s: string) => isOrderCode(s) || isCustomerCode(s)

export type Customer = {
  id: string; name: string; handle: string | null; email: string | null; phone: string | null
  /** Added in Supabase 026. Older shops may not have them yet, so read them through nameParts(). */
  first_name?: string | null; last_name?: string | null
  address1: string | null; address2: string | null; city: string | null; state: string | null; zip: string | null; country: string | null
  /** Her label ID for life, like CU-7K3P9Q (Supabase 051), and when it was last printed. */
  label_code?: string | null; label_printed_at?: string | null
}

export type OrderLine = {
  id: string; order_id: string; variant_id: string | null; live_number: string | null; description: string | null
  qty: number; price: number | null; picked: number; short: number
  variant?: { id: string; label: string; live_number: string; item: { id: string; name: string } } | null
}

export type Order = {
  id: string; code: string; status: string; live_date: string | null; external_ref: string | null; total: number | null
  tracking: string | null; carrier: string | null; created_at: string
  customer: Customer | null
  /** 'wall' when it came from a wall drop. */
  live?: { kind: string } | null
  lines: OrderLine[]
}

export const ORDER_SELECT = 'id,code,status,live_date,external_ref,total,tracking,carrier,created_at, customer:customers(*), live:lives(kind), lines:order_lines(id,order_id,variant_id,live_number,description,qty,price,picked,short, variant:variants(id,label,live_number, item:items(id,name)))'

export async function loadOrders(filter?: { ids?: string[]; status?: string[] }): Promise<Order[]> {
  // 1,000 rows at a time, so a busy shop sees every order. Ids go in small batches to keep the web address short.
  const get = (ids?: string[]) => selectAll<Order>((from, to) => {
    let q = supabase.from('orders').select(ORDER_SELECT).order('created_at', { ascending: false }).order('id')
    if (ids) q = q.in('id', ids)
    if (filter?.status) q = q.in('status', filter.status)
    return q.range(from, to)
  })
  if (!filter?.ids) return get()
  const out: Order[] = []
  for (const ids of batchesOf(filter.ids)) out.push(...await get(ids))
  return out.sort((a, b) => b.created_at.localeCompare(a.created_at))
}

/** Splits a long list of ids into groups that fit in one request. */
export function batchesOf<T>(list: T[], size = 150): T[][] {
  const out: T[][] = []
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size))
  return out
}

/**
 * These orders plus every other order still waiting to be picked for the same customers (Logan's rule): a buyer who
 * shopped two lives, or shows up on two sales sheets, is picked once, into one box, whichever list you start from.
 */
export async function loadOrdersWithBoxmates(ids: string[]): Promise<Order[]> {
  const list = await loadOrders({ ids })
  const custIds = [...new Set(list.map(o => o.customer?.id).filter(Boolean))] as string[]
  if (!custIds.length) return list
  const have = new Set(list.map(o => o.id))
  for (let i = 0; i < custIds.length; i += 150) {
    const { data } = await supabase.from('orders').select(ORDER_SELECT).in('customer_id', custIds.slice(i, i + 150)).in('status', ['open', 'picking'])
    for (const o of (data ?? []) as any[]) if (!have.has(o.id)) { have.add(o.id); list.push(o) }
  }
  return list
}

export async function loadOrderByCode(code: string): Promise<Order | null> {
  // Her CU-… label isn't an order's own code: open the oldest order in her box.
  if (isCustomerCode(code)) return (await loadBoxByLabel(code))[0] ?? null
  const { data } = await supabase.from('orders').select(ORDER_SELECT).eq('code', code.trim().toUpperCase()).maybeSingle()
  return (data as any) ?? null
}

export const lineRemaining = (l: OrderLine) => Math.max(0, l.qty - l.picked - l.short)
export const orderUnits = (o: Pick<Order, 'lines'>) => o.lines.reduce((s, l) => s + l.qty, 0)
export const orderPicked = (o: Order) => o.lines.reduce((s, l) => s + l.picked, 0)
export const orderRemaining = (o: Order) => o.lines.reduce((s, l) => s + lineRemaining(l), 0)

export function addressLines(c: Customer | null): string[] {
  if (!c) return []
  const cityLine = [c.city, [c.state, c.zip].filter(Boolean).join(' ')].filter(Boolean).join(', ')
  return [c.address1, c.address2, cityLine, c.country && c.country.toUpperCase() !== 'US' && c.country.toUpperCase() !== 'USA' ? c.country : null].filter(Boolean) as string[]
}

export const STATUS_LABEL: Record<string, string> = {
  open: 'Ready to pick', picking: 'Picking', packed: 'Packed', shipped: 'Shipped', cancelled: 'Cancelled',
}

/**
 * Adds to how many of a line are packed, counting from what's saved right now, not from what this screen last saw:
 * two helpers can be packing the same order at once. Never goes past what the buyer bought. Returns how many it added.
 * A negative number takes some back (undo).
 */
export async function addPicked(lineId: string, by: number): Promise<number> {
  for (let tries = 0; tries < 6; tries++) {
    const { data: l, error } = await supabase.from('order_lines').select('qty,picked,short').eq('id', lineId).maybeSingle()
    if (error) throw error
    if (!l) return 0
    const n = by > 0 ? Math.min(by, l.qty - l.picked - l.short) : Math.max(by, -l.picked)
    if (by > 0 ? n <= 0 : n >= 0) return 0
    const { data: saved, error: e } = await supabase.from('order_lines').update({ picked: l.picked + n }).eq('id', lineId).eq('picked', l.picked).select('id')
    if (e) throw e
    if (saved?.length) return n
  }
  throw new Error('Someone else is packing this same item. Try again.')
}

// ---------- Free items (#100) ----------
/** A free-item line that still needs the seller to pick which free piece the buyer gets. */
export const isOpenFreeLine = (l: OrderLine) => !l.variant_id && isFree(l.live_number) && lineRemaining(l) > 0

/**
 * Gives one piece of an open free line a real product. A line for 1 just gets the product;
 * a line for 2 or more splits off one piece, so each free piece the buyer won can be a different item.
 * Returns the line that now holds the product (ready to pick).
 */
export async function chooseFreeItem(shopId: string, line: OrderLine, variant: { id: string; name: string; label: string }): Promise<OrderLine> {
  const description = `Free: ${variant.name}${variant.label && variant.label !== 'One size' ? ` - ${variant.label}` : ''}`
  if (line.qty === 1) {
    const { error } = await supabase.from('order_lines').update({ variant_id: variant.id, description }).eq('id', line.id)
    if (error) throw error
    return { ...line, variant_id: variant.id, description }
  }
  const { error: e1 } = await supabase.from('order_lines').update({ qty: line.qty - 1 }).eq('id', line.id)
  if (e1) throw e1
  const { data, error } = await supabase.from('order_lines')
    .insert({ shop_id: shopId, order_id: line.order_id, variant_id: variant.id, live_number: line.live_number, description, qty: 1, price: 0 })
    .select('id,order_id,variant_id,live_number,description,qty,price,picked,short').single()
  if (error) {
    await supabase.from('order_lines').update({ qty: line.qty }).eq('id', line.id)
    throw error
  }
  return data as OrderLine
}

/** Puts a chosen free piece back to "pick from the replay" (undo). */
export async function unchooseFreeItem(line: OrderLine) {
  await supabase.from('order_lines').update({ variant_id: null, description: FREE_LINE }).eq('id', line.id)
}

/** Free items in stock to choose from: one row per free product, with how many are on the shelf. */
export async function loadFreeChoices(): Promise<{ id: string; name: string; label: string; inStock: number; photo: string | null }[]> {
  const { data, error } = await supabase.from('variants')
    .select('id,label, item:items!inner(name, photos:item_photos(path,sort)), units(status)')
    .eq('live_number', '0100')
  if (error) throw error
  return ((data ?? []) as any[]).map(v => ({
    id: v.id, label: v.label, name: v.item?.name ?? 'Free item',
    inStock: (v.units ?? []).filter((u: any) => u.status === 'in_stock').length,
    photo: [...(v.item?.photos ?? [])].sort((a: any, b: any) => a.sort - b.sort)[0]?.path ?? null,
  })).sort((a, b) => b.inStock - a.inStock || a.name.localeCompare(b.name))
}

// ---------- Claims for numbers not on file ----------
/** A line for a Live # that isn't in inventory (not a free #100 spot) and hasn't been packed: not a real sale. */
export const isNotOnFileLine = (l: OrderLine) => !l.variant_id && !isFree(l.live_number) && l.picked === 0

/** What a cleanup would remove from these orders: the lines, the orders left empty, and buyers left with no orders. */
export function notOnFilePlan(orders: Order[]) {
  const live = orders.filter(o => o.status === 'open' || o.status === 'picking')
  const hits = live.flatMap(o => o.lines.filter(isNotOnFileLine).map(l => ({ order: o, line: l })))
  const emptied = live.filter(o => o.lines.length > 0 && o.lines.every(isNotOnFileLine))
  return { hits, emptied }
}

/** Removes the not-on-file lines, fixes order totals, deletes orders left with nothing in them,
    and deletes a buyer whose only orders were those (they never bought anything real).
    Returns how many customers were removed. */
export async function removeNotOnFile(orders: Order[]): Promise<number> {
  const { hits, emptied } = notOnFilePlan(orders)
  if (!hits.length) return 0
  const { error } = await supabase.from('order_lines').delete().in('id', hits.map(h => h.line.id))
  if (error) throw error
  const touched = [...new Set(hits.map(h => h.order))]
  for (const o of touched) {
    if (emptied.includes(o)) continue
    const keep = o.lines.filter(l => !isNotOnFileLine(l))
    await supabase.from('orders').update({ total: keep.reduce((s, l) => s + Number(l.price ?? 0) * l.qty, 0), status: keep.every(l => lineRemaining(l) === 0) ? 'packed' : o.status }).eq('id', o.id)
  }
  if (emptied.length) {
    const { error: oErr } = await supabase.from('orders').delete().in('id', emptied.map(o => o.id))
    if (oErr) throw oErr
  }
  // A buyer whose every order is gone only ever claimed numbers that don't exist: take them off the customer list.
  const custIds = [...new Set(emptied.map(o => o.customer?.id).filter(Boolean))] as string[]
  let removed = 0
  for (const id of custIds) {
    const { count } = await supabase.from('orders').select('id', { count: 'exact', head: true }).eq('customer_id', id)
    if (count === 0) { const { error: cErr } = await supabase.from('customers').delete().eq('id', id); if (!cErr) removed++ }
  }
  return removed
}

/** Sets an order's total from its lines, so sales added later (replay claims, a re-upload) always add up exactly. */
export async function recomputeOrderTotal(orderId: string) {
  const { data } = await supabase.from('order_lines').select('qty,price').eq('order_id', orderId)
  const total = Math.round(((data ?? []) as any[]).reduce((s, l) => s + Number(l.price ?? 0) * (l.qty || 0), 0) * 100) / 100
  await supabase.from('orders').update({ total }).eq('id', orderId)
  return total
}

/**
 * Cancels an order all the way through. The comment bot lets go of its claims, so the next person in line can have the
 * pieces; anything already packed goes back in stock with no bin (put it away like new stock).
 * Returns how many claims and pieces that was, and an undo.
 */
export async function cancelOrder(order: Pick<Order, 'id' | 'status' | 'lines'>): Promise<{ claims: number; pieces: number; undo: () => Promise<void> }> {
  const must = <T,>(r: { data: T; error: { message: string } | null }) => { if (r.error) throw new Error(r.error.message); return r.data }
  const stamp = () => new Date().toISOString()
  must(await supabase.from('orders').update({ status: 'cancelled', updated_at: stamp() }).eq('id', order.id))
  // Best effort: shops without the bot have no claims.
  const { data: claims } = await supabase.from('live_claims').update({ state: 'cancelled' }).eq('order_id', order.id).eq('state', 'active').select('id')
  const units = must(await supabase.from('units').select('id,order_line_id').eq('order_id', order.id).eq('status', 'packed')) ?? []
  const ids = units.map(u => u.id as string)
  if (ids.length) must(await supabase.from('units').update({ status: 'in_stock', order_id: null, order_line_id: null, location_id: null }).in('id', ids))
  const picked = order.lines.filter(l => l.picked > 0)
  for (const l of picked) must(await supabase.from('order_lines').update({ picked: 0 }).eq('id', l.id))
  return {
    claims: claims?.length ?? 0, pieces: ids.length,
    undo: async () => {
      for (const u of units) await supabase.from('units').update({ status: 'packed', order_id: order.id, order_line_id: u.order_line_id, location_id: null }).eq('id', u.id).eq('status', 'in_stock')
      for (const l of picked) await supabase.from('order_lines').update({ picked: l.picked }).eq('id', l.id)
      if (claims?.length) await supabase.from('live_claims').update({ state: 'active' }).in('id', claims.map(c => c.id))
      must(await supabase.from('orders').update({ status: order.status, updated_at: stamp() }).eq('id', order.id))
    },
  }
}

// ---------- One box per customer until it ships ----------
/** Orders that are still in the customer's box: not shipped, not cancelled. */
export const OPEN_BOX = ['open', 'picking', 'packed']

/**
 * A customer's open box. Its label is her own label ID for life (CU-…) once Supabase 051 is run; before that it's
 * her OLDEST unshipped order's code. Either way, one label covers every live she buys from.
 * orderCode is that oldest order's code, so a DD-… label already stuck on a box keeps scanning.
 */
export type OpenBox = {
  code: string; orderCode: string; orderId: string; customerId: string; orderIds: string[]; units: number; lives: number; liveDate: string | null
  /** When her oldest unshipped order came in, and when her label was last printed (null = never, or before 051). */
  openedAt: string | null; labelPrintedAt: string | null
  /** Something is already packed in it, so the box (and its label) physically exists. */
  started: boolean
}

/**
 * Finds each customer's open box (Logan's rule): a buyer has ONE label and ONE box. New sales from a later live,
 * a second sales sheet or a replay stay their own order (so each live's totals stay right), but they go in the same
 * box under the same label, and they're picked in the same pass.
 */
export async function loadOpenBoxes(customerIds: (string | null | undefined)[]): Promise<Map<string, OpenBox>> {
  const ids = [...new Set(customerIds.filter(Boolean))] as string[]
  const out = new Map<string, OpenBox>()
  if (!ids.length) return out
  const base = 'id,code,status,customer_id,live_date,created_at, lines:order_lines(qty,picked)'
  const query = async (cols: string) => {
    const rows: any[] = []
    for (const some of batchesOf(ids)) rows.push(...await selectAll<any>((from, to) => supabase.from('orders').select(cols).in('customer_id', some).in('status', OPEN_BOX).order('created_at').order('code').range(from, to)))
    return rows
  }
  let data: any[]
  try { data = await query(`${base}, customer:customers(label_code,label_printed_at)`) }
  catch { try { data = await query(base) } catch { return out } } // before Supabase 051
  const lives = new Map<string, Set<string>>()
  for (const o of data) {
    let b = out.get(o.customer_id)
    if (!b) {
      b = { code: o.customer?.label_code || o.code, orderCode: o.code, orderId: o.id, customerId: o.customer_id, orderIds: [], units: 0, lives: 0, liveDate: o.live_date ?? null, openedAt: o.created_at ?? null, labelPrintedAt: o.customer?.label_printed_at ?? null, started: false }
      out.set(o.customer_id, b)
    }
    b.orderIds.push(o.id)
    if (o.status === 'packed' || ((o.lines ?? []) as { picked?: number }[]).some(l => (l.picked ?? 0) > 0)) b.started = true
    b.units += ((o.lines ?? []) as { qty: number }[]).reduce((s, l) => s + (l.qty ?? 0), 0)
    const ls = lives.get(o.customer_id) ?? new Set<string>()
    ls.add(o.live_date ?? o.id); lives.set(o.customer_id, ls); b.lives = ls.size
  }
  return out
}

/** The label code for this order's box: the customer's own label ID, her open box's code, or the order's own code. */
export const boxCodeOf = (o: Pick<Order, 'code' | 'customer' | 'status'>, boxes: Map<string, OpenBox>) =>
  o.customer?.label_code || (o.customer && OPEN_BOX.includes(o.status) && boxes.get(o.customer.id)?.code) || o.code

/** Does a scanned label belong on this order's box? Her CU-… label, or any DD-… label already on her box. */
export function labelFits(o: Pick<Order, 'code' | 'customer' | 'status'>, code: string, boxes: Map<string, OpenBox>) {
  const c = code.trim().toUpperCase()
  if (o.code === c || boxCodeOf(o, boxes) === c) return true
  const box = o.customer ? boxes.get(o.customer.id) : undefined
  return !!box && OPEN_BOX.includes(o.status) && box.orderCode === c
}

/** Her label is already on her open box: it was printed after that box was started, or items are already packed in it. */
export const boxIsLabeled = (box?: OpenBox) => !!box && (box.started || (!!box.labelPrintedAt && !!box.openedAt && box.labelPrintedAt >= box.openedAt))

/** Remembers that these customers' labels were printed (needs Supabase 051; quietly does nothing before). */
export async function markLabelsPrinted(customerIds: string[]) {
  const ids = [...new Set(customerIds.filter(Boolean))]
  if (!ids.length) return
  await supabase.from('customers').update({ label_printed_at: new Date().toISOString() }).in('id', ids)
}

/** Every open order in the customer's box, found from any label on it (CU-… or DD-…). */
export async function loadBoxByLabel(code: string): Promise<Order[]> {
  const c = code.trim().toUpperCase()
  let customerId: string | null = null
  if (isCustomerCode(c)) {
    const { data } = await supabase.from('customers').select('id').eq('label_code', c).maybeSingle()
    customerId = (data as any)?.id ?? null
  } else {
    const o = await loadOrderByCode(c)
    if (!o) return []
    if (!o.customer) return [o]
    customerId = o.customer.id
  }
  if (!customerId) return []
  const { data } = await supabase.from('orders').select(ORDER_SELECT).eq('customer_id', customerId).in('status', OPEN_BOX).order('created_at')
  return (data ?? []) as any
}
