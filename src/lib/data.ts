import { supabase } from './supabase'
import { selectAll } from './selectAll'
import { FREE_LIVE, isFree, nextFreeTags } from './liveNumbers'

export type Variant = {
  id: string
  item_id: string
  label: string
  live_number: string
  price: number | null
  weight_lb?: number | null
  in_stock?: number
}

export type Item = {
  id: string
  name: string
  brand: string | null
  category: string | null
  description: string | null
  created_at: string
  variants: Variant[]
  photos: Photo[]
}

/** A stored photo. variant_id set = this variation's own photo; null = a photo of the whole product. */
export type Photo = { id?: string; path: string; sort: number; variant_id?: string | null }

export type Unit = {
  id: string
  tag_code: string
  status: string
  variant_id: string
}

const PHOTO_BUCKET = 'item-photos'

/** Shrinks a phone photo to at most 1600px on the long side, JPEG ~80%. */
export async function compressImage(file: File, maxSide = 1600): Promise<Blob> {
  const bitmap = await createImageBitmap(file)
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(bitmap.width * scale)
  canvas.height = Math.round(bitmap.height * scale)
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  return new Promise((resolve, reject) =>
    canvas.toBlob(b => (b ? resolve(b) : reject(new Error('Could not process photo'))), 'image/jpeg', 0.8),
  )
}

export async function uploadPhotos(shopId: string, itemId: string, files: File[], startSort = 0) {
  for (let i = 0; i < files.length; i++) {
    const blob = await compressImage(files[i])
    const path = `${shopId}/${itemId}/${crypto.randomUUID()}.jpg`
    const up = await supabase.storage.from(PHOTO_BUCKET).upload(path, blob, { contentType: 'image/jpeg' })
    if (up.error) throw up.error
    const ins = await supabase.from('item_photos').insert({ shop_id: shopId, item_id: itemId, path, sort: startSort + i })
    if (ins.error) throw ins.error
  }
}

// ---------- Variation photos ----------
// Each variation (scent, size, color…) can have its own photo. Until supabase/023_variation_photos.sql
// has been run the column is missing, so every query asks photoSel() which columns are safe to read.
let ready: Promise<boolean> | null = null
export function variationPhotosReady(): Promise<boolean> {
  if (!ready) {
    ready = Promise.resolve(supabase.from('item_photos').select('variant_id').limit(1)).then(r => !r.error, () => false)
    ready.then(ok => { if (!ok) ready = null }) // check again next time, in case the update was just run
  }
  return ready
}
/** Columns to read from item_photos: adds variant_id once the database has it. */
export async function photoSel(base = 'id,path,sort'): Promise<string> {
  return (await variationPhotosReady()) ? `${base},variant_id` : base
}

/** Product photos only (not tied to one variation), in order. */
export function productPhotos<T extends Photo>(photos: T[] | null | undefined): T[] {
  return [...(photos ?? [])].filter(p => !p.variant_id).sort((a, b) => a.sort - b.sort)
}
/** This variation's own photo, if it has one. */
export function ownPhoto<T extends Photo>(photos: T[] | null | undefined, variantId: string | null | undefined): T | null {
  if (!variantId) return null
  return [...(photos ?? [])].filter(p => p.variant_id === variantId).sort((a, b) => b.sort - a.sort)[0] ?? null
}
/** The best photo to show for a variation: its own photo, else the product's first photo, else any photo. */
export function bestPhoto(photos: Photo[] | null | undefined, variantId?: string | null): string | null {
  return ownPhoto(photos, variantId)?.path ?? productPhotos(photos)[0]?.path
    ?? [...(photos ?? [])].sort((a, b) => a.sort - b.sort)[0]?.path ?? null
}

/** Gives one variation its own photo (replacing any it had). Returns the stored path. */
export async function setVariationPhoto(shopId: string, itemId: string, variantId: string, file: File | Blob): Promise<string> {
  if (!(await variationPhotosReady())) throw new Error(VARIATION_PHOTOS_NEED_UPDATE)
  const blob = file instanceof File ? await compressImage(file) : file
  const path = `${shopId}/${itemId}/${crypto.randomUUID()}.jpg`
  const up = await supabase.storage.from(PHOTO_BUCKET).upload(path, blob, { contentType: 'image/jpeg' })
  if (up.error) throw up.error
  await sharePhotoWith(shopId, itemId, [variantId], path)
  return path
}

/** Points variations at a photo that is already stored (used by "Use this photo for all variations"). */
export async function sharePhotoWith(shopId: string, itemId: string, variantIds: string[], path: string) {
  if (variantIds.length === 0) return
  const old = await supabase.from('item_photos').select('id,path').in('variant_id', variantIds)
  if (old.error) throw old.error
  const del = await supabase.from('item_photos').delete().in('variant_id', variantIds)
  if (del.error) throw del.error
  const sort = Date.now() % 1_000_000_000
  const ins = await supabase.from('item_photos').insert(variantIds.map(v => ({ shop_id: shopId, item_id: itemId, variant_id: v, path, sort })))
  if (ins.error) throw ins.error
  await dropUnusedFiles((old.data ?? []).map(r => r.path).filter(p => p !== path))
}

/** Takes a variation's own photo off, so it shows the product photo again. */
export async function clearVariationPhoto(variantId: string) {
  const old = await supabase.from('item_photos').select('path').eq('variant_id', variantId)
  const { error } = await supabase.from('item_photos').delete().eq('variant_id', variantId)
  if (error) throw error
  await dropUnusedFiles((old.data ?? []).map(r => r.path))
}

/** Removes one product photo. */
export async function removePhoto(photoId: string, path: string) {
  const { error } = await supabase.from('item_photos').delete().eq('id', photoId)
  if (error) throw error
  await dropUnusedFiles([path])
}

/** Deletes stored files that no photo row points at any more (shared files stay). */
export async function dropUnusedFiles(paths: string[]) {
  const uniq = [...new Set(paths)]
  if (uniq.length === 0) return
  const { data } = await supabase.from('item_photos').select('path').in('path', uniq)
  const still = new Set((data ?? []).map(r => r.path))
  const gone = uniq.filter(p => !still.has(p))
  if (gone.length) await supabase.storage.from(PHOTO_BUCKET).remove(gone)
}

export const VARIATION_PHOTOS_NEED_UPDATE = 'Variation photos need a quick database update first (supabase/023_variation_photos.sql).'

export async function photoUrls(paths: string[]): Promise<Record<string, string>> {
  if (paths.length === 0) return {}
  const { data } = await supabase.storage.from(PHOTO_BUCKET).createSignedUrls(paths, 60 * 60)
  const out: Record<string, string> = {}
  for (const row of data ?? []) if (row.path && row.signedUrl) out[row.path] = row.signedUrl
  return out
}

/** Creates `count` new tag rows for a variation, numbered after any existing tags (e.g. 4821-001). */
export async function addUnits(shopId: string, variant: { id: string; live_number: string }, count: number, locationId: string | null = null): Promise<string[]> {
  if (count <= 0) return []
  if (isFree(variant.live_number)) {
    // Free items share Live # 100, so their tags count up across the whole shop: 0100-001, 0100-002…
    const codes = await nextFreeTags(shopId, count)
    const ins = await supabase.from('units').insert(codes.map(tag_code => ({ shop_id: shopId, variant_id: variant.id, tag_code, location_id: locationId })))
    if (ins.error) throw ins.error
    return codes
  }
  const existing = await selectAll<{ tag_code: string }>((from, to) => supabase.from('units').select('tag_code').eq('variant_id', variant.id).order('id').range(from, to))
  let max = 0
  for (const u of existing ?? []) {
    const n = parseInt(String(u.tag_code).split('-')[1] ?? '0', 10)
    if (n > max) max = n
  }
  const rows = Array.from({ length: count }, (_, i) => ({
    shop_id: shopId,
    variant_id: variant.id,
    tag_code: `${variant.live_number}-${String(max + i + 1).padStart(3, '0')}`,
    location_id: locationId,
  }))
  const ins = await supabase.from('units').insert(rows)
  if (ins.error) throw ins.error
  return rows.map(r => r.tag_code)
}

export async function loadItems(): Promise<Item[]> {
  const sel = `id,name,brand,category,description,created_at, variants(id,item_id,label,live_number,price,weight_lb, units(status)), photos:item_photos(${await photoSel()})`
  const data = await selectAll<any>((from, to) => supabase.from('items').select(sel).order('created_at', { ascending: false }).order('id').range(from, to))
  return (data ?? []).map((it: any) => ({
    ...it,
    photos: [...(it.photos ?? [])].sort((a: any, b: any) => a.sort - b.sort),
    variants: (it.variants ?? []).map((v: any) => ({
      ...v,
      in_stock: (v.units ?? []).filter((u: any) => u.status === 'in_stock').length,
    })),
  }))
}

export function money(n: number | null | undefined) {
  return n == null ? '' : `$${Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

export const DAMAGE_REASONS = ['Damaged', 'Stained', 'Missing', 'Defective', 'Other'] as const

export type UnitInfo = {
  id: string
  tag_code: string
  status: string
  removed_reason: string | null
  variant: { id: string; label: string; live_number: string; price: number | null; item: { id: string; name: string } }
  location: { code: string; name: string } | null
}

export const UNIT_SELECT = 'id, tag_code, status, removed_reason, variant:variants!inner(id,label,live_number,price, item:items!inner(id,name)), location:locations(code,name)'

/** Finds a tag by its barcode (e.g. 4821-001). */
export async function findUnit(code: string): Promise<UnitInfo | null> {
  // Scanners on a non-US keyboard setting can send 2447?001 or 2447 001 instead of 2447-001.
  const clean = code.trim().toUpperCase().replace(/^(\d{4})[^0-9A-Z]+(\d{3,4})$/, '$1-$2')
  const { data, error } = await supabase.from('units').select(UNIT_SELECT).eq('tag_code', clean).maybeSingle()
  if (error) throw error // weak internet isn't the same as "not one of your tags"
  return (data as any) ?? null
}

/** Finds a variation by Live Number (e.g. 4821). */
export async function findByLiveNumber(live: string) {
  if (live === FREE_LIVE) return null // many free items share 100: scan the tag to know which one
  const { data, error } = await supabase.from('variants').select('id,label,live_number,price,item:items!inner(id,name)').eq('live_number', live).maybeSingle()
  if (error) throw error
  return (data as any) ?? null
}

export async function damageOut(shopId: string, unitId: string, reason: string, note: string) {
  const { error } = await supabase.from('units').update({
    status: 'removed', removed_reason: reason, removed_note: note || null, removed_at: new Date().toISOString(),
  }).eq('id', unitId)
  if (error) throw error
  await supabase.from('movements').insert({ shop_id: shopId, unit_id: unitId, action: `damage_out:${reason}` })
}

export async function restoreUnit(shopId: string, unitId: string) {
  const { error } = await supabase.from('units').update({
    status: 'in_stock', removed_reason: null, removed_note: null, removed_at: null,
  }).eq('id', unitId)
  if (error) throw error
  await supabase.from('movements').insert({ shop_id: shopId, unit_id: unitId, action: 'restore' })
}
