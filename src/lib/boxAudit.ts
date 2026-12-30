import { supabase } from './supabase'
import { bestPhoto, photoSel, photoUrls, UNIT_SELECT, type UnitInfo } from './data'
import { isCustomerCode, lineRemaining, ORDER_SELECT, type Order, type OrderLine } from './orders'

/* Box audit (optional): before a customer's box is taped and shipped, scan every tag inside it and check it against
   what she bought, across every live she bought from. Nothing about it is required: it's a "double check" button.
   A finished audit is kept as one `movements` row per order (action "boxaudit:DD-XXXXXX;expected=..;found=..",
   no tag, no bin), so no database update is needed. */

/** Orders that can still be audited: anything packed or part-packed that hasn't shipped. */
export const AUDITABLE = ['open', 'picking', 'packed']

/** One piece the app expects to find in the box. */
export type BoxUnit = { id: string; tag_code: string; order_id: string; order_line_id: string | null }

/** Every piece of one Live # in the box, for the "1 of 2 found" cards. */
export type BoxGroup = {
  variantId: string; live: string; name: string; label: string; price: number | null; photo: string | null
  /** The order (box label) and live this piece was bought in. */
  orderCode: string; liveDate: string | null
  units: BoxUnit[]
}

/** A tag scanned that isn't on this box's list, with whose box it belongs in (if anyone's). */
export type BoxExtra = UnitInfo & { location_id: string | null; order_id: string | null; owner?: { code: string; name: string; status: string } | null }

export type BoxAuditResult = { expected: number; found: number; missing: number; extra: number; repick: number; short: number; added: number }
export type LastBoxAudit = { at: string; result: Partial<BoxAuditResult> }

/** The customer's box: every order of hers that isn't shipped yet (one box can hold several lives). */
export async function loadCustomerBox(code: string): Promise<{ orders: Order[]; first: Order } | null> {
  // Her label ID for life (CU-…): the box is every unshipped order of hers.
  if (isCustomerCode(code)) {
    const { data: c } = await supabase.from('customers').select('id').eq('label_code', code.trim().toUpperCase()).maybeSingle()
    if (!c) return null
    const { data: all } = await supabase.from('orders').select(ORDER_SELECT).eq('customer_id', (c as any).id).in('status', AUDITABLE).order('created_at')
    const orders = (all ?? []) as unknown as Order[]
    return orders.length ? { orders, first: orders[0] } : null
  }
  const { data } = await supabase.from('orders').select(ORDER_SELECT).eq('code', code.trim().toUpperCase()).maybeSingle()
  const first = data as unknown as Order | null
  if (!first) return null
  if (!first.customer) return { orders: [first], first }
  const { data: all } = await supabase.from('orders').select(ORDER_SELECT).eq('customer_id', first.customer.id).in('status', AUDITABLE).order('created_at')
  const orders = ((all ?? []) as unknown as Order[])
  if (!orders.some(o => o.id === first.id)) orders.unshift(first)
  return { orders, first }
}

/** What should be in the box: every packed tag on these orders, grouped by Live # (and by live), with a photo. */
export async function loadBoxContents(orders: Order[]): Promise<BoxGroup[]> {
  const ids = orders.map(o => o.id)
  if (!ids.length) return []
  const { data, error } = await supabase.from('units')
    .select('id,tag_code,order_id,order_line_id, variant:variants!inner(id,label,live_number,price, item:items!inner(id,name))')
    .in('order_id', ids).in('status', ['packed', 'picked']).order('tag_code')
  if (error) throw error
  const byId = new Map(orders.map(o => [o.id, o]))
  const groups = new Map<string, BoxGroup>()
  for (const u of (data ?? []) as any[]) {
    const o = byId.get(u.order_id)
    const key = `${u.order_id}:${u.variant.id}`
    const g = groups.get(key) ?? {
      variantId: u.variant.id, live: u.variant.live_number, name: u.variant.item.name, label: u.variant.label, price: u.variant.price, photo: null,
      orderCode: o?.code ?? '', liveDate: o?.live_date ?? null, units: [] as BoxUnit[],
    }
    g.units.push({ id: u.id, tag_code: u.tag_code, order_id: u.order_id, order_line_id: u.order_line_id })
    groups.set(key, g)
  }
  const list = [...groups.values()].sort((a, b) => (a.liveDate ?? '').localeCompare(b.liveDate ?? '') || a.name.localeCompare(b.name))
  // Photos help her know what she's looking for. If they don't load, the audit still works.
  try {
    const vids = [...new Set(list.map(g => g.variantId))]
    if (vids.length) {
      const ph = await photoSel('path,sort')
      const { data: vs } = await supabase.from('variants').select(`id, item:items(photos:item_photos(${ph}))`).in('id', vids)
      const pick = (v: any) => bestPhoto(v.item?.photos, v.id)
      const urls = await photoUrls([...new Set(((vs ?? []) as any[]).map(pick).filter(Boolean))] as string[])
      const byVariant = Object.fromEntries(((vs ?? []) as any[]).map(v => [v.id, urls[pick(v) ?? ''] ?? null]))
      for (const g of list) g.photo = byVariant[g.variantId] ?? null
    }
  } catch { /* no photos is fine */ }
  return list
}

/** Lines she bought that aren't in the box yet (still to pick), so the audit can say so. */
export function notPackedYet(orders: Order[]): { order: Order; line: OrderLine; left: number }[] {
  return orders.flatMap(o => o.lines.filter(l => lineRemaining(l) > 0).map(line => ({ order: o, line, left: lineRemaining(line) })))
}

/** Looks up a scanned tag, and if it's packed for someone, whose box it belongs in. */
export async function findBoxUnit(shopId: string, code: string): Promise<BoxExtra | null> {
  const clean = code.trim().toUpperCase().replace(/^(\d{4})[^0-9A-Z]+(\d{3,4})$/, '$1-$2')
  const { data, error } = await supabase.from('units').select(`${UNIT_SELECT}, location_id, order_id`).eq('shop_id', shopId).eq('tag_code', clean).limit(1)
  if (error) throw error
  const u = ((data ?? [])[0] as any) as BoxExtra | undefined
  if (!u) return null
  if (u.order_id) {
    const { data: o } = await supabase.from('orders').select('code,status, customer:customers(name)').eq('id', u.order_id).maybeSingle()
    u.owner = o ? { code: (o as any).code, status: (o as any).status, name: (o as any).customer?.name ?? (o as any).code } : null
  }
  return u
}

const PREFIX = 'boxaudit:'
function encode(code: string, r: BoxAuditResult) {
  return PREFIX + code + ';' + Object.entries(r).map(([k, v]) => `${k}=${v}`).join(';')
}
export function decodeBoxAudit(action: string): { code: string; result: Partial<BoxAuditResult> } {
  const [code, ...parts] = action.slice(PREFIX.length).split(';')
  const out: Record<string, number> = {}
  for (const part of parts) {
    const [k, v] = part.split('=')
    if (k && v != null && !Number.isNaN(Number(v))) out[k] = Number(v)
  }
  return { code, result: out as Partial<BoxAuditResult> }
}

/** Saves a finished audit on each order in the box. */
export async function saveBoxAudit(shopId: string, codes: string[], r: BoxAuditResult) {
  const { error } = await supabase.from('movements').insert(codes.map(code => ({ shop_id: shopId, unit_id: null, from_location: null, to_location: null, action: encode(code, r) })))
  if (error) throw error
}

/** The latest audit of each order that has one: order code → when, and what it found. */
export async function loadBoxAudits(): Promise<Record<string, LastBoxAudit>> {
  const { data, error } = await supabase.from('movements').select('action,created_at')
    .like('action', `${PREFIX}%`).order('created_at', { ascending: false }).limit(2000)
  if (error) return {}
  const out: Record<string, LastBoxAudit> = {}
  for (const row of (data ?? []) as any[]) {
    const { code, result } = decodeBoxAudit(row.action)
    if (code && !out[code]) out[code] = { at: row.created_at, result }
  }
  return out
}

/** "Audited today", "Audited yesterday", "Audited Dec 9". */
export function auditedWhen(at: string, now = Date.now()) {
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const diff = Math.round((day(new Date(now)) - day(new Date(at))) / 86_400_000)
  return diff <= 0 ? 'Audited today' : diff === 1 ? 'Audited yesterday' : `Audited ${new Date(at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`
}

/** An audit only counts if it was clean (nothing missing, nothing extra). */
export const isClean = (a?: LastBoxAudit) => !!a && !a.result.missing && !a.result.extra

// ---------- An audit in progress survives a reload or a phone call ----------
type Saved = { found: string[]; extras: string[]; at: number }
const key = (code: string) => `boxAudit:${code}`
export function loadBoxProgress(code: string): Saved | null {
  try {
    const s = JSON.parse(localStorage.getItem(key(code)) ?? 'null') as Saved | null
    return s && Date.now() - s.at < 86_400_000 ? s : null
  } catch { return null }
}
export function saveBoxProgress(code: string, found: string[], extras: string[]) {
  try { localStorage.setItem(key(code), JSON.stringify({ found, extras, at: Date.now() })) } catch { /* ignore */ }
}
export function clearBoxProgress(code: string) {
  try { localStorage.removeItem(key(code)) } catch { /* ignore */ }
}
