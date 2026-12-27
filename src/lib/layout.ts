import { supabase } from './supabase'
import { allPages, batches, isSimpleBin, withRetry, type Bin } from './locations'

/* The room builder: a picture of the seller's own space, seen from above, measured in feet.
   A room holds pieces (shelves, racks, tables, the door), and bins sit on the pieces.

   No database update is needed. It all lives in `locations`, which has had map columns from day one:
     room   kind 'zone', code "map:room:0:<id>",        map_w × map_h = its size in feet
     piece  kind 'zone', code "map:<type>:<levels>:<id>", parent = the room, map_x/map_y = its top left corner
     bin    kind 'bin' (unchanged),                     parent = the piece, map_y = shelf level (0 = bottom), map_x = order
   Rooms and pieces are 'zone' rows on purpose: every bin list in the app (older iPhone builds too) skips zones. */

export type PieceType = 'shelf' | 'rack' | 'table' | 'drawers' | 'floor' | 'pack' | 'door' | 'wall' | 'other'
export const PIECE_TYPES: { type: PieceType; label: string; hint: string; w: number; h: number; levels: number; holds: boolean }[] = [
  { type: 'shelf', label: 'Shelving unit', hint: 'Shelves with bins or tubs', w: 4, h: 2, levels: 4, holds: true },
  { type: 'rack', label: 'Clothing rack', hint: 'Anything that hangs', w: 5, h: 2, levels: 1, holds: true },
  { type: 'drawers', label: 'Drawers or cabinet', hint: 'Jewelry, small pieces', w: 3, h: 2, levels: 3, holds: true },
  { type: 'table', label: 'Table', hint: 'Bins on or under it', w: 5, h: 3, levels: 1, holds: true },
  { type: 'floor', label: 'Floor spot', hint: 'Totes stacked on the floor', w: 3, h: 3, levels: 1, holds: true },
  { type: 'pack', label: 'Packing table', hint: 'Where orders get boxed', w: 5, h: 3, levels: 1, holds: false },
  { type: 'door', label: 'Door', hint: 'So helpers get their bearings', w: 3, h: 1, levels: 1, holds: false },
  { type: 'wall', label: 'Wall', hint: 'Or a corner you can\'t use', w: 6, h: 1, levels: 1, holds: false },
  { type: 'other', label: 'Something else', hint: 'Stairs, desk, washer…', w: 3, h: 3, levels: 1, holds: false },
]
export const pieceInfo = (t: PieceType) => PIECE_TYPES.find(p => p.type === t)!

export type Room = { id: string; name: string; w: number; h: number }
export type Piece = { id: string; roomId: string; type: PieceType; name: string; levels: number; x: number; y: number; w: number; h: number }
export type PlacedBin = Bin & { pieceId: string | null; level_no: number; order: number }
export type Layout = { rooms: Room[]; pieces: Piece[]; bins: PlacedBin[] }

export const MIN_ROOM = 4, MAX_ROOM = 80, MAX_LEVELS = 12
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'
/** Shelf A is the bottom one, the same way aisle bins are lettered. */
export const levelName = (n: number) => LETTERS[n] ?? String(n + 1)

const key = () => crypto.getRandomValues(new Uint32Array(2)).reduce((s, n) => s + n.toString(36), '')
const roomCode = () => `map:room:0:${key()}`
const pieceCode = (type: PieceType, levels: number, k = key()) => `map:${type}:${levels}:${k}`
const COLS = 'id,code,name,kind,aisle,section,level,bin_no,parent_id,map_x,map_y,map_w,map_h'
type Row = Bin & { kind: string; parent_id: string | null; map_x: number | null; map_y: number | null; map_w: number | null; map_h: number | null }

const byBin = (a: PlacedBin, b: PlacedBin) => a.order - b.order || a.code.localeCompare(b.code, undefined, { numeric: true })

/** Turns the shop's location rows into rooms, pieces and bins. Anything half-made (a piece whose room is gone) is left out. */
export function readLayout(rows: Row[]): Layout {
  const rooms: Room[] = [], found: Piece[] = [], raw: Row[] = []
  for (const r of rows) {
    const m = r.code.match(/^map:([a-z]+):(\d+):/)
    if (!m) { if (r.kind !== 'zone') raw.push(r); continue }
    const n = (v: number | null, d: number) => (v == null ? d : Number(v))
    if (m[1] === 'room') rooms.push({ id: r.id, name: r.name, w: n(r.map_w, 12), h: n(r.map_h, 12) })
    else if (r.parent_id && PIECE_TYPES.some(p => p.type === m[1])) {
      found.push({ id: r.id, roomId: r.parent_id, type: m[1] as PieceType, name: r.name, levels: Math.min(MAX_LEVELS, Math.max(1, Number(m[2]))), x: n(r.map_x, 0), y: n(r.map_y, 0), w: n(r.map_w, 2), h: n(r.map_h, 2) })
    }
  }
  const pieces = found.filter(p => rooms.some(r => r.id === p.roomId))
  const levels = new Map(pieces.map(p => [p.id, p.levels]))
  const bins = raw.map(r => {
    const top = r.parent_id ? levels.get(r.parent_id) : undefined
    // A shelf that lost its top level keeps its bins: they show on the highest level it still has.
    return { id: r.id, code: r.code, name: r.name, aisle: r.aisle, section: r.section, level: r.level, bin_no: r.bin_no, pieceId: top ? r.parent_id : null, level_no: top ? Math.min(top - 1, Math.max(0, Number(r.map_y ?? 0))) : 0, order: Number(r.map_x ?? 0) }
  }).sort(byBin)
  return { rooms, pieces, bins }
}

export async function loadLayout(shopId: string): Promise<Layout> {
  const { data, error } = await allPages<Row>(() => supabase.from('locations').select(COLS).eq('shop_id', shopId).order('created_at').order('id'))
  if (error) throw error
  return readLayout(data)
}

export const binsOn = (l: Layout, pieceId: string) => l.bins.filter(b => b.pieceId === pieceId)

/** Where a bin is on the map, in words a helper can follow: "Shelf 2, level B, in Basement". */
export function whereIs(l: Layout, bin: PlacedBin): { room: Room; piece: Piece; text: string } | null {
  const piece = l.pieces.find(p => p.id === bin.pieceId)
  const room = piece && l.rooms.find(r => r.id === piece.roomId)
  if (!piece || !room) return null
  return { room, piece, text: `${piece.name}${piece.levels > 1 ? `, level ${levelName(bin.level_no)}` : ''}${l.rooms.length > 1 ? `, in ${room.name}` : ''}` }
}

/** The smallest a room can be without cutting off something in it. */
export function roomFloor(pieces: Piece[]) {
  return { w: Math.max(MIN_ROOM, ...pieces.map(p => p.x + p.w)), h: Math.max(MIN_ROOM, ...pieces.map(p => p.y + p.h)) }
}

export function clampPiece<T extends Pick<Piece, 'x' | 'y' | 'w' | 'h'>>(p: T, room: Room): T {
  const w = Math.min(room.w, Math.max(1, p.w)), h = Math.min(room.h, Math.max(1, p.h))
  return { ...p, w, h, x: Math.min(room.w - w, Math.max(0, p.x)), y: Math.min(room.h - h, Math.max(0, p.y)) }
}

/** The first open spot for a new piece, reading the room left to right. Falls back to the corner when it's packed. */
export function openSpot(room: Room, pieces: Piece[], w: number, h: number): { x: number; y: number } {
  const hit = (x: number, y: number, gap: number) => pieces.some(p => x < p.x + p.w + gap && x + w + gap > p.x && y < p.y + p.h + gap && y + h + gap > p.y)
  for (const gap of [1, 0]) for (let y = 0; y + h <= room.h; y++) for (let x = 0; x + w <= room.w; x++) if (!hit(x, y, gap)) return { x, y }
  return { x: 0, y: 0 }
}

/** "Shelf 1", "Shelf 2"… so every new piece has a name without typing one. */
export function nextName(type: PieceType, pieces: Piece[]) {
  const base = { shelf: 'Shelf', rack: 'Rack', drawers: 'Drawers', table: 'Table', floor: 'Floor spot', pack: 'Packing table', door: 'Door', wall: 'Wall', other: 'Spot' }[type]
  const same = pieces.filter(p => p.type === type)
  if (!pieceInfo(type).holds) return same.length ? `${base} ${same.length + 1}` : base
  let max = 0
  for (const p of same) { const m = p.name.match(new RegExp(`^${base} (\\d+)$`)); if (m) max = Math.max(max, Number(m[1])) }
  return `${base} ${max + 1}`
}

/* ---------- Saving ---------- */

export async function addRoom(shopId: string, name: string, w: number, h: number): Promise<Room> {
  const { data, error } = await supabase.from('locations').insert({ shop_id: shopId, kind: 'zone', code: roomCode(), name, map_x: 0, map_y: 0, map_w: w, map_h: h }).select('id').single()
  if (error) throw error
  return { id: (data as { id: string }).id, name, w, h }
}

export const saveRoom = (r: Room) => withRetry(() => supabase.from('locations').update({ name: r.name, map_w: r.w, map_h: r.h }).eq('id', r.id))

const pieceRow = (shopId: string, p: Omit<Piece, 'id'>) => ({ shop_id: shopId, kind: 'zone', code: pieceCode(p.type, p.levels), name: p.name, parent_id: p.roomId, map_x: p.x, map_y: p.y, map_w: p.w, map_h: p.h })

export async function addPieces(shopId: string, list: Omit<Piece, 'id'>[]): Promise<Piece[]> {
  const rows = list.map(p => pieceRow(shopId, p))
  const { data, error } = await supabase.from('locations').insert(rows).select('id,code')
  if (error) throw error
  const idOf = new Map((data as { id: string; code: string }[]).map(d => [d.code, d.id]))
  return list.map((p, i) => ({ ...p, id: idOf.get(rows[i].code)! }))
}

export const savePiece = (p: Piece) => withRetry(() => supabase.from('locations').update({ name: p.name, code: pieceCode(p.type, p.levels, p.id), map_x: p.x, map_y: p.y, map_w: p.w, map_h: p.h }).eq('id', p.id))

/** Takes pieces off the map. Their bins are never deleted: the database lets go of them, so they're "not on the map yet". */
export async function removePieces(ids: string[]) {
  for (const g of batches(ids)) await withRetry(() => supabase.from('locations').delete().eq('kind', 'zone').in('id', g))
}

export async function removeRoom(room: Room, pieces: Piece[]) {
  await removePieces(pieces.filter(p => p.roomId === room.id).map(p => p.id))
  await removePieces([room.id])
}

type Spot = { bin: Pick<PlacedBin, 'id' | 'code' | 'name'>; pieceId: string; level: number; order: number }
/** Saves where many bins sit in one go (one request per 150 bins, not one per bin). Only the spot changes. */
async function saveSpots(shopId: string, spots: Spot[]) {
  for (const g of batches(spots)) {
    await withRetry(() => supabase.from('locations').upsert(g.map(s => ({ id: s.bin.id, shop_id: shopId, kind: 'bin', code: s.bin.code, name: s.bin.name, parent_id: s.pieceId, map_y: s.level, map_x: s.order }))))
  }
}

/** Puts bins on a piece, on one shelf level, after whatever is already there. */
export const placeBins = (shopId: string, bins: Spot['bin'][], pieceId: string, level: number, startOrder: number) =>
  saveSpots(shopId, bins.map((bin, i) => ({ bin, pieceId, level, order: startOrder + i })))

export async function unplaceBins(ids: string[]) {
  for (const g of batches(ids)) await withRetry(() => supabase.from('locations').update({ parent_id: null, map_x: null, map_y: null }).in('id', g))
}

/** Aisle bins already say where they are, so the map can draw itself: one shelving unit per aisle section,
    a row per aisle, with a walkway between rows. Gives back the room size, the units, and which bins go on each. */
export function planFromAisles(bins: PlacedBin[]) {
  const aisles = [...new Set(bins.filter(b => !isSimpleBin(b)).map(b => b.aisle!))].sort((a, b) => a - b)
  const W = 4, D = 2, WALK = 3
  const units = aisles.flatMap((aisle, row) => {
    const mine = bins.filter(b => b.aisle === aisle)
    return [...new Set(mine.map(b => b.section ?? 1))].sort((a, b) => a - b).map((section, col) => {
      const here = mine.filter(b => (b.section ?? 1) === section)
      const lv = (b: PlacedBin) => Math.min(MAX_LEVELS - 1, Math.max(0, LETTERS.indexOf(b.level ?? 'A')))
      return { name: `Aisle ${aisle} · Section ${section}`, x: 1 + col * W, y: 1 + row * (D + WALK), w: W, h: D, levels: Math.max(...here.map(lv)) + 1, bins: here.map(b => ({ bin: b, level: lv(b), order: b.bin_no ?? 0 })) }
    })
  })
  const size = { w: Math.max(12, ...units.map(u => u.x + u.w + 1)), h: Math.max(10, ...units.map(u => u.y + u.h + WALK)) }
  return { units, ...size, fits: size.w <= MAX_ROOM && size.h <= MAX_ROOM }
}

export async function drawFromAisles(shopId: string, roomId: string, plan: ReturnType<typeof planFromAisles>) {
  const made = await addPieces(shopId, plan.units.map(u => ({ roomId, type: 'shelf' as const, name: u.name, levels: u.levels, x: u.x, y: u.y, w: u.w, h: u.h })))
  await saveSpots(shopId, plan.units.flatMap((u, i) => u.bins.map(({ bin, level, order }) => ({ bin, pieceId: made[i].id, level, order }))))
}

/** Which bins hold a Live # right now, for "where is it?" on the map. */
export async function binsWithLive(shopId: string, live: string): Promise<string[]> {
  const { data, error } = await supabase.from('units').select('location_id, variant:variants!inner(live_number)').eq('shop_id', shopId).eq('status', 'in_stock').eq('variant.live_number', live).not('location_id', 'is', null).limit(1000)
  if (error) throw error
  return [...new Set((data as { location_id: string }[]).map(u => u.location_id))]
}
