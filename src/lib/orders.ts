import { supabase } from './supabase'
import { FREE_LINE, isFree } from './liveNumbers'

export const ORDER_CODE_RE = /^DD-[2-9A-HJ-NP-Z]{6}$/
export const isOrderCode = (s: string) => ORDER_CODE_RE.test(s.trim().toUpperCase())

export type Customer = {
  id: string; name: string; handle: string | null; email: string | null; phone: string | null
  /** Added in Supabase 026. Older shops may not have them yet, so read them through nameParts(). */
  first_name?: string | null; last_name?: string | null
  address1: string | null; address2: string | null; city: string | null; state: string | null; zip: string | null; country: string | null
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
  lines: OrderLine[]
}

export const ORDER_SELECT = 'id,code,status,live_date,external_ref,total,tracking,carrier,created_at, customer:customers(*), lines:order_lines(id,order_id,variant_id,live_number,description,qty,price,picked,short, variant:variants(id,label,live_number, item:items(id,name)))'

export async function loadOrders(filter?: { ids?: string[]; status?: string[] }): Promise<Order[]> {
  let q = supabase.from('orders').select(ORDER_SELECT).order('created_at', { ascending: false })
  if (filter?.ids) q = q.in('id', filter.ids)
  if (filter?.status) q = q.in('status', filter.status)
  const { data, error } = await q
  if (error) throw error
  return (data ?? []) as any
}

export async function loadOrderByCode(code: string): Promise<Order | null> {
  const { data } = await supabase.from('orders').select(ORDER_SELECT).eq('code', code.trim().toUpperCase()).maybeSingle()
  return (data as any) ?? null
}

export const lineRemaining = (l: OrderLine) => Math.max(0, l.qty - l.picked - l.short)
export const orderUnits = (o: Order) => o.lines.reduce((s, l) => s + l.qty, 0)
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
