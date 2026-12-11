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

/** Makes `count` new no-aisle bins with the seller's name for them. Gives back the new bins. */
export async function createSimpleBins(shopId: string, existing: Pick<Bin, 'code'>[], name: string, count: number): Promise<Bin[]> {
  const start = nextSimpleBinNumber(existing)
  const base = name.trim()
  const rows = Array.from({ length: count }, (_, i) => {
    const n = start + i
    return { shop_id: shopId, kind: 'bin', code: simpleBinCode(n), name: base ? (count > 1 ? `${base} ${i + 1}` : base) : `Bin ${n}` }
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
  const { data } = await q.limit(1)
  return ((data ?? [])[0] as Bin) ?? null
}

const flat = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '')

/** Last resort for a scan that matched nothing: find the bin whose code shows up inside what the scanner typed,
    ignoring every symbol and space (and a German keyboard's ß, which upper-cases to SS). Longest code wins. */
export async function matchBinLoose(shopId: string, scanned: string): Promise<Bin | null> {
  const raw = flat(scanned)
  const forms = [raw, raw.replace(/SS/g, '')]
  if (raw.length < 4) return null
  const { data } = await supabase.from('locations').select('id,code,name,aisle,section,level,bin_no').eq('shop_id', shopId).neq('kind', 'zone')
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

/** Every in-stock tag of one variation (all the 4821-xxx tags), for putting them away together. */
export async function loadSiblings(variantId: string): Promise<Sibling[]> {
  const { data } = await supabase.from('units').select('id,tag_code,location_id,location:locations(code)')
    .eq('variant_id', variantId).eq('status', 'in_stock').order('tag_code')
  return (data as any) ?? []
}

/** Puts several tags into one bin and records each move. Returns an undo that sends each back where it was. */
export async function moveUnitsTogether(shopId: string, units: Sibling[], toBin: string): Promise<() => Promise<void>> {
  const moving = units.filter(u => u.location_id !== toBin)
  if (moving.length) {
    const { error } = await supabase.from('units').update({ location_id: toBin }).in('id', moving.map(u => u.id))
    if (error) throw error
    await supabase.from('movements').insert(moving.map(u => ({ shop_id: shopId, unit_id: u.id, from_location: u.location_id, to_location: toBin, action: 'move' })))
  }
  return async () => {
    const byFrom = new Map<string | null, string[]>()
    for (const u of moving) byFrom.set(u.location_id, [...(byFrom.get(u.location_id) ?? []), u.id])
    for (const [from, ids] of byFrom) {
      await supabase.from('units').update({ location_id: from }).in('id', ids)
      await supabase.from('movements').insert(ids.map(id => ({ shop_id: shopId, unit_id: id, from_location: toBin, to_location: from, action: 'move' })))
    }
  }
}
