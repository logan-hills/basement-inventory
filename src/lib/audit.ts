import { allPages } from './locations'
import { supabase } from './supabase'
import { bestPhoto, photoSel, photoUrls, UNIT_SELECT, type UnitInfo } from './data'
import type { Bin } from './locations'

/* Bin audit (a "cycle count", the way big warehouses check their shelves): open one bin, scan every tag in it,
   and the app shows what's found, what's missing and what doesn't belong. The finished count is kept as a row in
   `movements` (action "audit:…", to_location = the bin, no tag), so no database update is needed. */

/** A bin is due for a count after this many days (or if it's never been counted). */
export const AUDIT_EVERY_DAYS = 30

/** One tag the app expects to find in the bin. */
export type AuditUnit = {
  id: string
  tag_code: string
  variant: { id: string; label: string; live_number: string; price: number | null; item: { id: string; name: string } }
}

/** All the tags of one Live # in the bin, for the "3 of 4 found" cards. */
export type AuditGroup = { variantId: string; live: string; name: string; label: string; itemId: string; price: number | null; photo: string | null; units: AuditUnit[] }

/** A tag scanned in this bin that isn't on its list: it lives in another bin, has no bin, or isn't in stock. */
export type AuditExtra = UnitInfo & { location_id: string | null }

export type AuditResult = { expected: number; found: number; missing: number; extra: number; movedIn: number; markedMissing: number; markedDamaged: number }
export type LastAudit = { at: string; result: Partial<AuditResult> }

/** What should be in the bin: every in-stock tag, grouped by Live #, with a photo of each item when there is one. */
export async function loadBinContents(binId: string): Promise<AuditGroup[]> {
  const { data, error } = await allPages(() => supabase.from('units')
    .select('id,tag_code, variant:variants!inner(id,label,live_number,price, item:items!inner(id,name))')
    .eq('location_id', binId).eq('status', 'in_stock').order('tag_code').order('id'))
  if (error) throw error
  const units = (data ?? []) as unknown as AuditUnit[]
  const groups = new Map<string, AuditGroup>()
  for (const u of units) {
    const g = groups.get(u.variant.id) ?? { variantId: u.variant.id, live: u.variant.live_number, name: u.variant.item.name, label: u.variant.label, itemId: u.variant.item.id, price: u.variant.price, photo: null, units: [] }
    g.units.push(u)
    groups.set(u.variant.id, g)
  }
  const list = [...groups.values()].sort((a, b) => a.name.localeCompare(b.name) || a.label.localeCompare(b.label))
  // Photos help the counter know what she's looking for. If they don't load, the count still works.
  try {
    const ids = list.map(g => g.variantId)
    if (ids.length) {
      const ph = await photoSel('path,sort')
      const { data: vs } = await supabase.from('variants').select(`id, item:items(photos:item_photos(${ph}))`).in('id', ids)
      const pick = (v: any) => bestPhoto(v.item?.photos, v.id)
      const urls = await photoUrls([...new Set(((vs ?? []) as any[]).map(pick).filter(Boolean))] as string[])
      const byVariant = Object.fromEntries(((vs ?? []) as any[]).map(v => [v.id, urls[pick(v) ?? ''] ?? null]))
      for (const g of list) g.photo = byVariant[g.variantId] ?? null
    }
  } catch { /* no photos is fine */ }
  return list
}

/** Looks up a scanned tag in this shop. Scanners on a non-US keyboard can send 2447?001 for 2447-001. */
export async function findShopUnit(shopId: string, code: string): Promise<AuditExtra | null> {
  const clean = code.trim().toUpperCase().replace(/^(\d{4})[^0-9A-Z]+(\d{3,4})$/, '$1-$2')
  const { data, error } = await supabase.from('units').select(`${UNIT_SELECT}, location_id`).eq('shop_id', shopId).eq('tag_code', clean).limit(1)
  if (error) throw error
  return ((data ?? [])[0] as any) ?? null
}

function encode(r: AuditResult) {
  return 'audit:' + Object.entries(r).map(([k, v]) => `${k}=${v}`).join(';')
}
function decode(action: string): Partial<AuditResult> {
  const out: Record<string, number> = {}
  for (const part of action.replace(/^audit:?/, '').split(';')) {
    const [k, v] = part.split('=')
    if (k && v != null && !Number.isNaN(Number(v))) out[k] = Number(v)
  }
  return out as Partial<AuditResult>
}

/** Saves a finished count on the bin's history. */
export async function saveAudit(shopId: string, binId: string, r: AuditResult) {
  const { error } = await supabase.from('movements').insert({ shop_id: shopId, unit_id: null, from_location: null, to_location: binId, action: encode(r) })
  if (error) throw error
}

/** The latest count of every bin that has been counted: bin id → when, and what it found. */
export async function loadLastAudits(): Promise<Record<string, LastAudit>> {
  const { data, error } = await supabase.from('movements').select('to_location,action,created_at')
    .like('action', 'audit%').not('to_location', 'is', null).order('created_at', { ascending: false }).limit(3000)
  if (error) return {}
  const out: Record<string, LastAudit> = {}
  for (const row of (data ?? []) as any[]) if (!out[row.to_location]) out[row.to_location] = { at: row.created_at, result: decode(row.action) }
  return out
}

/** Past counts for one bin, newest first. */
export async function loadBinAudits(binId: string, limit = 5): Promise<LastAudit[]> {
  const { data } = await supabase.from('movements').select('action,created_at').eq('to_location', binId).like('action', 'audit%')
    .order('created_at', { ascending: false }).limit(limit)
  return ((data ?? []) as any[]).map(r => ({ at: r.created_at, result: decode(r.action) }))
}

export const daysSince = (iso: string, now = Date.now()) => Math.max(0, Math.floor((now - new Date(iso).getTime()) / 86_400_000))

/** Is the bin due for a count? Never counted, or counted AUDIT_EVERY_DAYS or more days ago. */
export function isDue(last: LastAudit | undefined, now = Date.now()) {
  return !last || daysSince(last.at, now) >= AUDIT_EVERY_DAYS
}

/** "Counted today", "Counted 3 days ago", "Never counted". */
export function countedWhen(last: LastAudit | undefined, now = Date.now()) {
  if (!last) return 'Never counted'
  const d = daysSince(last.at, now)
  return d === 0 ? 'Counted today' : d === 1 ? 'Counted yesterday' : `Counted ${d} days ago`
}

/** The next date a bin is due, in the seller's own time zone, like "Jan 10". */
export function nextDue(at: string) {
  const d = new Date(new Date(at).getTime() + AUDIT_EVERY_DAYS * 86_400_000)
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

/** Bins to count next: never counted first, then the longest ago. Empty bins that were never counted go last. */
export function auditOrder(bins: Bin[], last: Record<string, LastAudit>, counts: Record<string, number>) {
  const age = (b: Bin) => (last[b.id] ? daysSince(last[b.id].at) : Number.POSITIVE_INFINITY)
  return [...bins].sort((a, b) => {
    const ea = (counts[a.id] ?? 0) === 0 && !last[a.id], eb = (counts[b.id] ?? 0) === 0 && !last[b.id]
    if (ea !== eb) return ea ? 1 : -1
    return age(b) - age(a) || a.code.localeCompare(b.code, undefined, { numeric: true })
  })
}

// ---------- A count in progress survives a reload or a phone call ----------
type Saved = { found: string[]; extras: string[]; at: number }
const key = (binId: string) => `binAudit:${binId}`
export function loadProgress(binId: string): Saved | null {
  try {
    const s = JSON.parse(localStorage.getItem(key(binId)) ?? 'null') as Saved | null
    // Anything older than a day is stale: the bin has probably changed since.
    return s && Date.now() - s.at < 86_400_000 ? s : null
  } catch { return null }
}
export function saveProgress(binId: string, found: string[], extras: string[]) {
  try { localStorage.setItem(key(binId), JSON.stringify({ found, extras, at: Date.now() })) } catch { /* ignore */ }
}
export function clearProgress(binId: string) {
  try { localStorage.removeItem(key(binId)) } catch { /* ignore */ }
}
