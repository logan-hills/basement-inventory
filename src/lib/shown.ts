import { supabase } from './supabase'
import { UNIT_SELECT, type UnitInfo } from './data'
import type { Bin } from './locations'

/* "Show one, keep the rest shelved."
   For a live, the seller pulls ONE sample of each Live # to show on camera and leaves the rest in their bins.
   The sample goes in the shop's "shown box" (a special spot with the code SHOWN). After packing, the samples that
   didn't sell get scanned back into the bin they came from, one piece at a time.

   No database update is needed: the shown box is a location row (kind 'zone', so it never shows up as a bin),
   and every pull and put-back is a movements row:
     shown:<liveId>   from = the piece's bin, to = the shown box
     restock          from = the shown box (or wherever it was), to = its bin */

export const SHOWN_CODE = 'SHOWN'
export const SHOWN_NAME = 'Shown on live box'
export const isShownCode = (code: string | null | undefined) => code === SHOWN_CODE

/** How a location reads to a person: the shown box gets its friendly name. */
export const whereText = (code: string | null | undefined) => (isShownCode(code) ? 'your shown box' : code ?? 'no bin')

/** The shop's shown box. Made the first time it's needed. */
export async function getShownBox(shopId: string): Promise<{ id: string }> {
  const find = () => supabase.from('locations').select('id').eq('shop_id', shopId).eq('code', SHOWN_CODE).limit(1)
  const { data } = await find()
  if (data?.[0]) return data[0] as { id: string }
  const { data: made, error } = await supabase.from('locations').insert({ shop_id: shopId, kind: 'zone', code: SHOWN_CODE, name: SHOWN_NAME }).select('id').single()
  if (made) return made as { id: string }
  const again = await find()
  if (again.data?.[0]) return again.data[0] as { id: string }
  throw error ?? new Error('Could not set up the shown box')
}

export type ShopUnit = UnitInfo & { location_id: string | null }

/** A tag in this shop, by its code (scanners on other keyboards may send 2447?001). */
export async function findTag(shopId: string, code: string): Promise<ShopUnit | null> {
  const clean = code.trim().toUpperCase().replace(/^(\d{4})[^0-9A-Z]+(\d{3,4})$/, '$1-$2')
  const { data, error } = await supabase.from('units').select(`${UNIT_SELECT}, location_id`).eq('shop_id', shopId).eq('tag_code', clean).limit(1)
  if (error) throw error
  return ((data ?? [])[0] as any) ?? null
}

/** Moves ONE piece into the shown box for a live. Never touches the other tags of that Live #. Returns an undo. */
export async function pullSample(shopId: string, unit: ShopUnit, liveId: string, shownId: string): Promise<() => Promise<void>> {
  const from = unit.location_id
  const { error } = await supabase.from('units').update({ location_id: shownId }).eq('id', unit.id)
  if (error) throw error
  await supabase.from('movements').insert({ shop_id: shopId, unit_id: unit.id, from_location: from, to_location: shownId, action: `shown:${liveId}` })
  return async () => {
    await supabase.from('units').update({ location_id: from }).eq('id', unit.id)
    await supabase.from('movements').insert({ shop_id: shopId, unit_id: unit.id, from_location: shownId, to_location: from, action: 'move' })
  }
}

/** Puts ONE piece back in a bin (only this tag, never the rest of its Live #). Returns an undo. */
export async function putBack(shopId: string, unit: { id: string; location_id: string | null }, binId: string): Promise<() => Promise<void>> {
  const from = unit.location_id
  const { error } = await supabase.from('units').update({ location_id: binId }).eq('id', unit.id)
  if (error) throw error
  await supabase.from('movements').insert({ shop_id: shopId, unit_id: unit.id, from_location: from, to_location: binId, action: 'restock' })
  return async () => {
    await supabase.from('units').update({ location_id: from }).eq('id', unit.id)
    await supabase.from('movements').insert({ shop_id: shopId, unit_id: unit.id, from_location: binId, to_location: from, action: 'move' })
  }
}

/** Why we think a piece belongs in a bin, in plain words for the screen. */
export type HomeWhy = 'pulled' | 'never-moved' | 'history' | 'siblings'
export const HOME_WHY: Record<HomeWhy, string> = {
  pulled: 'This is the bin you pulled it from.',
  'never-moved': 'The app still has it in this bin.',
  history: 'This is the last bin it was in.',
  siblings: 'The rest of this Live # is in this bin.',
}

const BIN_COLS = 'id,code,name,aisle,section,level,bin_no'

/** Where a piece goes back to. In order: the bin it was pulled from, the bin it's still in, the last bin it was in,
    then the bin where the rest of its Live # sits. Null when nothing is known: the seller picks a bin. */
export async function homeBin(unit: { id: string; location_id: string | null; variant: { id: string } }, shownId: string | null):
  Promise<{ bin: Bin; why: HomeWhy } | null> {
  const real = (id: string | null | undefined): id is string => !!id && id !== shownId
  const getBin = async (id: string) => {
    const { data } = await supabase.from('locations').select(BIN_COLS).eq('id', id).maybeSingle()
    return (data as Bin) ?? null
  }
  const { data: moves } = await supabase.from('movements').select('from_location,to_location,action,created_at')
    .eq('unit_id', unit.id).order('created_at', { ascending: false }).limit(30)
  const list = (moves ?? []) as { from_location: string | null; to_location: string | null; action: string }[]
  // 1. The bin it was pulled from for a live.
  const pull = list.find(m => m.action.startsWith('shown:') && real(m.from_location))
  if (pull && !real(unit.location_id)) { const b = await getBin(pull.from_location!); if (b) return { bin: b, why: 'pulled' } }
  // 2. It never left a bin in the app (pulled by hand, without scanning).
  if (real(unit.location_id)) { const b = await getBin(unit.location_id); if (b) return { bin: b, why: 'never-moved' } }
  // 3. The last bin it was put in.
  const last = list.find(m => real(m.to_location)) ?? list.find(m => real(m.from_location))
  const lastId = last ? (real(last.to_location) ? last.to_location : last.from_location) : null
  if (lastId) { const b = await getBin(lastId); if (b) return { bin: b, why: 'history' } }
  // 4. Where the rest of this Live # lives.
  const { data: sibs } = await supabase.from('units').select('location_id').eq('variant_id', unit.variant.id).eq('status', 'in_stock').neq('id', unit.id)
  const tally = new Map<string, number>()
  for (const s of (sibs ?? []) as { location_id: string | null }[]) if (real(s.location_id)) tally.set(s.location_id, (tally.get(s.location_id) ?? 0) + 1)
  const top = [...tally.entries()].sort((a, b) => b[1] - a[1])[0]?.[0]
  if (top) { const b = await getBin(top); if (b) return { bin: b, why: 'siblings' } }
  return null
}

export type ShownPiece = ShopUnit & { pulledFor: string | null; fromCode: string | null }

/** Every in-stock piece sitting in the shown box, with the live it was pulled for and the bin it came from. */
export async function loadShownBox(shopId: string): Promise<{ shownId: string; pieces: ShownPiece[] }> {
  const box = await getShownBox(shopId)
  const { data } = await supabase.from('units').select(`${UNIT_SELECT}, location_id`).eq('shop_id', shopId).eq('location_id', box.id).eq('status', 'in_stock').order('tag_code')
  const units = (data ?? []) as any as ShopUnit[]
  const info = new Map<string, { live: string; from: string | null }>()
  if (units.length) {
    const { data: moves } = await supabase.from('movements').select('unit_id,action,from_location,created_at')
      .in('unit_id', units.map(u => u.id)).like('action', 'shown:%').order('created_at', { ascending: false })
    for (const m of (moves ?? []) as any[]) if (!info.has(m.unit_id)) info.set(m.unit_id, { live: m.action.slice(6), from: m.from_location })
  }
  const fromIds = [...new Set([...info.values()].map(v => v.from).filter(Boolean))] as string[]
  const codes: Record<string, string> = {}
  if (fromIds.length) {
    const { data: locs } = await supabase.from('locations').select('id,code').in('id', fromIds)
    for (const l of (locs ?? []) as any[]) codes[l.id] = l.code
  }
  return {
    shownId: box.id,
    pieces: units.map(u => ({ ...u, pulledFor: info.get(u.id)?.live ?? null, fromCode: codes[info.get(u.id)?.from ?? ''] ?? null })),
  }
}

/** Which variations already have a sample pulled for this live (still in the shown box, or sold). Variant id → tag code. */
export async function pulledForLive(liveId: string, shownId: string): Promise<Record<string, string>> {
  const { data } = await supabase.from('movements').select('unit_id, created_at, unit:units(variant_id,tag_code,status,location_id)')
    .eq('action', `shown:${liveId}`).order('created_at')
  const out: Record<string, string> = {}
  // Counts while it sits in the shown box, or once it sold. Undone or put back pieces don't count.
  for (const m of (data ?? []) as any[]) {
    const u = m.unit
    if (u && ((u.status === 'in_stock' && u.location_id === shownId) || ['reserved', 'picked', 'packed', 'shipped'].includes(u.status))) out[u.variant_id] = u.tag_code
  }
  return out
}
