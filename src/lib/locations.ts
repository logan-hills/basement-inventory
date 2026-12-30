import { supabase } from './supabase'

export type Bin = {
  id: string
  code: string
  name: string
  aisle: number | null
  section: number | null
  level: string | null
  bin_no: number | null
}

/** e.g. aisle 3, section 2, level C, bin 1 → "A3-S2-C-01" */
export function binCode(aisle: number, section: number, level: string, bin: number) {
  return `A${aisle}-S${section}-${level.toUpperCase()}-${String(bin).padStart(2, '0')}`
}

export function binName(aisle: number, section: number, level: string, bin: number) {
  return `Aisle ${aisle} · Section ${section} · Level ${level.toUpperCase()} · Bin ${bin}`
}

export const BIN_CODE_RE = /^(A\d+-S\d+-[A-Z]-\d+|BIN-\d+)$/

/** A bin with no aisle address: the seller just names it (a tote, a rack, a corner), and the label says BIN-007. */
export function simpleBinCode(n: number) {
  return `BIN-${String(n).padStart(3, '0')}`
}

/** Is this one of the "just name it" bins (no aisle, section, level)? */
export const isSimpleBin = (b: Pick<Bin, 'aisle'>) => b.aisle == null

/** What to show in a bin picker: the code, plus the seller's own name for no-aisle bins. */
export function binLabel(b: Pick<Bin, 'code' | 'name' | 'aisle'>) {
  return isSimpleBin(b) && b.name && b.name !== b.code ? `${b.code} · ${b.name}` : b.code
}

/** The next free BIN-### number for this shop. */
export function nextSimpleBinNumber(bins: Pick<Bin, 'code'>[]) {
  let max = 0
  for (const b of bins) { const m = b.code.match(/^BIN-(\d+)$/); if (m) max = Math.max(max, Number(m[1])) }
  return max + 1
}

/** Scanners set to a non-US keyboard can turn the dashes into other symbols (A1?S1?B?02), and some add
    spaces or prefixes. This reads the bin out of whatever came through and gives back the clean code. */
const LOOSE_BIN_RE = /^\W*A\s*(\d+)\W*S\s*(\d+)\W*([A-Z])\W*(\d+)\W*$/
type Parsed = { simple: false; aisle: number; section: number; level: string; bin: number } | { simple: true; n: number }
/** Reads a bin out of whatever a scanner typed. Scanners vary a lot: some add a prefix (]C1, ]Q1), some turn the
    dash into another symbol or into "SS" (a German keyboard's ß, upper-cased), some add spaces. So we drop
    everything that isn't a letter or digit and look for BIN + number, or the aisle address, at the end. */
function parseBin(code: string): Parsed | null {
  const c = code.trim().toUpperCase().replace(/^\][A-Z]\d/, '')
  const flat = c.replace(/[^A-Z0-9]/g, '')
  const s = flat.match(/BIN(?:SS)?0*(\d{1,5})$/)
  if (s && Number(s[1]) > 0) return { simple: true, n: Number(s[1]) }
  const m = c.match(LOOSE_BIN_RE) ?? flat.match(/^A(\d+)(?:SS)?S(\d+)(?:SS)?([A-Z])(?:SS)?(\d+)$/)
  return m ? { simple: false, aisle: Number(m[1]), section: Number(m[2]), level: m[3], bin: Number(m[4]) } : null
}
export function normalizeBinCode(code: string): string | null {
  const p = parseBin(code)
  if (!p) return null
  return p.simple ? simpleBinCode(p.n) : binCode(p.aisle, p.section, p.level, p.bin)
}

export function isBinCode(code: string) {
  return normalizeBinCode(code) != null
}

/** A printed bin label whose bin isn't in this shop yet (say, it was cleared out): add it so the label works. */
export async function createBinFromCode(shopId: string, code: string): Promise<Bin | null> {
  const p = parseBin(code)
  if (!p) return null
  const row: { code: string } & Record<string, unknown> = p.simple
    ? { shop_id: shopId, kind: 'bin', code: simpleBinCode(p.n), name: `Bin ${p.n}` }
    : { shop_id: shopId, kind: 'bin', aisle: p.aisle, section: p.section, level: p.level, bin_no: p.bin, code: binCode(p.aisle, p.section, p.level, p.bin), name: binName(p.aisle, p.section, p.level, p.bin) }
  const { data, error } = await supabase.from('locations').insert(row).select('id,code,name,aisle,section,level,bin_no').single()
  if (error) return findBin(row.code, shopId)
  return data as Bin
}

/** Aisle bins in address order, then the no-aisle bins by number (BIN-002 before BIN-010). */
export async function loadBins(): Promise<Bin[]> {
  const { data, error } = await supabase
    .from('locations')
    .select('id,code,name,aisle,section,level,bin_no')
    .neq('kind', 'zone') // the shown-on-live box (SHOWN) is a spot, not a bin
    .order('aisle').order('section').order('level').order('bin_no')
  if (error) throw error
  const all = (data ?? []) as Bin[]
  const simple = all.filter(isSimpleBin).sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }))
  return [...all.filter(b => !isSimpleBin(b)), ...simple]
}

/** Makes `count` new no-aisle bins with the seller's name for them. Gives back the new bins.
    `numberFrom` always numbers the names from there ("Shelf 1 bin 4"), for adding to a spot that already has some. */
export async function createSimpleBins(shopId: string, existing: Pick<Bin, 'code'>[], name: string, count: number, numberFrom?: number): Promise<Bin[]> {
  const start = nextSimpleBinNumber(existing)
  const base = name.trim()
  const rows = Array.from({ length: count }, (_, i) => {
    const n = start + i
    return { shop_id: shopId, kind: 'bin', code: simpleBinCode(n), name: base ? (count > 1 || numberFrom ? `${base} ${(numberFrom ?? 1) + i}` : base) : `Bin ${n}` }
  })
  const { data, error } = await supabase.from('locations').insert(rows).select('id,code,name,aisle,section,level,bin_no')
  if (error) throw error
  return (data ?? []) as Bin[]
}

export async function renameBin(id: string, name: string) {
  const { error } = await supabase.from('locations').update({ name: name.trim() }).eq('id', id)
  if (error) throw error
}

/** Finds a bin by its label code in this shop. Pass the shop so a person who belongs to two shops gets the right one. */
export async function findBin(code: string, shopId?: string): Promise<Bin | null> {
  let q = supabase.from('locations').select('id,code,name,aisle,section,level,bin_no').eq('code', normalizeBinCode(code) ?? code.trim().toUpperCase())
  if (shopId) q = q.eq('shop_id', shopId)
  const { data, error } = await q.limit(1)
  if (error) throw error
  return ((data ?? [])[0] as Bin) ?? null
}

const flat = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '')

/** Last resort for a scan that matched nothing: find the bin whose code shows up inside what the scanner typed,
    ignoring every symbol and space (and a German keyboard's ß, which upper-cases to SS). Longest code wins. */
export async function matchBinLoose(shopId: string, scanned: string): Promise<Bin | null> {
  const raw = flat(scanned)
  const forms = [raw, raw.replace(/SS/g, '')]
  if (raw.length < 4) return null
  const { data, error } = await supabase.from('locations').select('id,code,name,aisle,section,level,bin_no').eq('shop_id', shopId).neq('kind', 'zone')
  if (error) throw error
  let best: Bin | null = null
  for (const b of (data ?? []) as Bin[]) {
    const c = flat(b.code)
    if (c.length >= 4 && forms.some(f => f.includes(c)) && (!best || c.length > flat(best.code).length)) best = b
  }
  return best
}

/** Puts a tag into a bin and records the move. Returns the previous bin id for undo. */
export async function moveUnit(shopId: string, unitId: string, toBin: string | null): Promise<string | null> {
  const { data: before } = await supabase.from('units').select('location_id').eq('id', unitId).single()
  const from = (before as any)?.location_id ?? null
  const { error } = await supabase.from('units').update({ location_id: toBin }).eq('id', unitId)
  if (error) throw error
  await supabase.from('movements').insert({ shop_id: shopId, unit_id: unitId, from_location: from, to_location: toBin, action: 'move' })
  return from
}

export type Sibling = { id: string; tag_code: string; location_id: string | null; location: { code: string } | null }

/** The database hands back at most 1,000 rows per ask, and a web address can only hold a few hundred ids.
    So big jobs go in pages and batches: these sizes stay well inside both limits. */
const PAGE = 1000
const BATCH = 150
const SIBLING_SEL = 'id,tag_code,location_id,location:locations(code)'

export function batches<T>(list: T[], size = BATCH): T[][] {
  const out: T[][] = []
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size))
  return out
}

/** Tries a database step again (up to 3 times, waiting a little longer each time) so one bad wifi blip
    in the middle of a 2,000-piece move doesn't stop the whole job. */
export async function withRetry<T>(step: () => PromiseLike<{ data?: T; error: any }>, tries = 3): Promise<T> {
  let last: any
  for (let i = 0; i < tries; i++) {
    try {
      const { data, error } = await step()
      if (!error) return data as T
      last = error
    } catch (e) { last = e }
    if (i < tries - 1) await new Promise(r => setTimeout(r, 400 * (i + 1) ** 2))
  }
  throw last instanceof Error ? last : new Error(last?.message ?? 'The connection dropped. Try again.')
}

/** Reads every row a query matches, 1,000 at a time, so big shops and full bins are never cut short.
    `make` builds the query fresh each time; give it a stable order. */
export async function allPages<T = any>(make: () => any): Promise<{ data: T[]; error: any }> {
  const data: T[] = []
  for (let from = 0; ; from += PAGE) {
    const { data: page, error } = await make().range(from, from + PAGE - 1)
    if (error) return { data, error }
    data.push(...((page ?? []) as T[]))
    if ((page ?? []).length < PAGE) return { data, error: null }
  }
}

/** Every in-stock tag of these variations, page by page, so 5,000 tags come back as 5,000 (not the first 1,000). */
export async function loadInStockUnits(variantIds: string[]): Promise<Sibling[]> {
  const out: Sibling[] = []
  for (const ids of batches([...new Set(variantIds)], 50)) {
    for (let from = 0; ; from += PAGE) {
      const page = await withRetry<Sibling[]>(() => supabase.from('units').select(SIBLING_SEL)
        .in('variant_id', ids).eq('status', 'in_stock').order('id').range(from, from + PAGE - 1) as any)
      out.push(...(page ?? []))
      if ((page ?? []).length < PAGE) break
    }
  }
  return out
}

/** Every in-stock tag of one variation (all the 4821-xxx tags), for putting them away together. */
export async function loadSiblings(variantId: string): Promise<Sibling[]> {
  return (await loadInStockUnits([variantId])).sort((a, b) => a.tag_code.localeCompare(b.tag_code, undefined, { numeric: true }))
}

/** A big move that stopped partway: says how many made it, and can undo just those. */
export class PartialMoveError extends Error {
  moved: number; total: number; undo: () => Promise<void>
  constructor(moved: number, total: number, undo: () => Promise<void>, cause: unknown) {
    super(`Moved ${moved} of ${total}, then the connection dropped${cause instanceof Error && cause.message ? ` (${cause.message})` : ''}. Tap Move again to finish the rest.`)
    this.moved = moved; this.total = total; this.undo = undo
  }
}

/** Sends tags back to where each one was, in batches. */
async function putBack(shopId: string, moved: Sibling[], fromBin: string | null) {
  const byFrom = new Map<string | null, string[]>()
  for (const u of moved) byFrom.set(u.location_id, [...(byFrom.get(u.location_id) ?? []), u.id])
  for (const [from, all] of byFrom) {
    for (const ids of batches(all)) {
      await withRetry(() => supabase.from('units').update({ location_id: from }).in('id', ids))
      await withRetry(() => supabase.from('movements').insert(ids.map(id => ({ shop_id: shopId, unit_id: id, from_location: fromBin, to_location: from, action: 'move' }))))
    }
  }
}

/** Puts several tags (any number, even thousands) into one bin and records each move, in safe batches with retries.
    Returns an undo that sends each back where it was. If it stops partway it throws PartialMoveError,
    which can undo the part that moved, and running it again simply finishes the rest. */
export async function moveUnitsTogether(shopId: string, units: Sibling[], toBin: string | null, onProgress?: (done: number, total: number) => void): Promise<() => Promise<void>> {
  const seen = new Set<string>()
  const moving = units.filter(u => u.location_id !== toBin && !seen.has(u.id) && seen.add(u.id))
  const done: Sibling[] = []
  onProgress?.(0, moving.length)
  for (const group of batches(moving)) {
    try {
      await withRetry(() => supabase.from('units').update({ location_id: toBin }).in('id', group.map(u => u.id)))
    } catch (e) {
      if (!done.length) throw e
      throw new PartialMoveError(done.length, moving.length, () => putBack(shopId, done, toBin), e)
    }
    done.push(...group)
    // The history line is nice to have: a hiccup there never undoes a move that already happened.
    await withRetry(() => supabase.from('movements').insert(group.map(u => ({ shop_id: shopId, unit_id: u.id, from_location: u.location_id, to_location: toBin, action: 'move' })))).catch(() => null)
    onProgress?.(done.length, moving.length)
  }
  return () => putBack(shopId, done, toBin)
}

/** What's inside a set of bins right now: every in-stock tag, read in batches so big bins are never cut short. */
export async function loadBinUnits(shopId: string, binIds: string[]): Promise<Sibling[]> {
  const out: Sibling[] = []
  for (const ids of batches(binIds, 100)) {
    const { data, error } = await allPages<Sibling>(() => supabase.from('units').select(SIBLING_SEL)
      .eq('shop_id', shopId).in('location_id', ids).eq('status', 'in_stock').order('id'))
    if (error) throw error
    out.push(...data)
  }
  return out
}

/** Deletes bins for good. The pieces inside are never deleted: they go to `toBin`, or, with null, they're left with
    no bin (Stock lists them under "need a bin"). The contents are read again right here, so a piece put away a
    second ago is moved too. If it stops partway, the bins are still there and running it again finishes the job. */
export async function deleteBins(shopId: string, bins: Pick<Bin, 'id' | 'code'>[], toBin: string | null, onProgress?: (done: number, total: number) => void): Promise<{ pieces: number }> {
  const ids = bins.map(b => b.id)
  if (toBin && ids.includes(toBin)) throw new Error('Pick a bin you are keeping.')
  const units = await loadBinUnits(shopId, ids)
  if (toBin) await moveUnitsTogether(shopId, units, toBin, onProgress)
  else {
    // The bin row is about to go, so the history line keeps its code in words.
    const codeOf = new Map(bins.map(b => [b.id, b.code]))
    let done = 0
    for (const group of batches(units)) {
      await withRetry(() => supabase.from('units').update({ location_id: null }).in('id', group.map(u => u.id)))
      await withRetry(() => supabase.from('movements').insert(group.map(u => ({ shop_id: shopId, unit_id: u.id, from_location: u.location_id, to_location: null, action: `bin_deleted:${codeOf.get(u.location_id ?? '') ?? ''}` })))).catch(() => null)
      onProgress?.(done += group.length, units.length)
    }
  }
  for (const group of batches(ids)) await withRetry(() => supabase.from('locations').delete().eq('shop_id', shopId).eq('kind', 'bin').in('id', group))
  return { pieces: units.length }
}
