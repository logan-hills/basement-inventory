import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import Sheet from '../components/Sheet'
import Icon from '../components/Icon'
import FloorMap from '../components/FloorMap'
import { useSession } from '../lib/session'
import { useToast } from '../lib/toast'
import { supabase } from '../lib/supabase'
import { cleanLiveNumber } from '../lib/liveNumbers'
import { allPages, binLabel, createSimpleBins, isSimpleBin } from '../lib/locations'
import {
  addPieces, addRoom, binsOn, binsWithLive, clampPiece, drawFromAisles, levelName, loadLayout, MAX_LEVELS, MAX_ROOM, nextName, openSpot,
  PIECE_TYPES, pieceInfo, placeBins, planFromAisles, removePieces, removeRoom, roomFloor, savePiece, saveRoom, unplaceBins, whereIs,
  type Layout, type Piece, type PieceType, type PlacedBin, type Room,
} from '../lib/layout'

const ROOM_STARTS = [
  { name: 'Closet', w: 8, h: 6 }, { name: 'Bedroom', w: 12, h: 10 }, { name: 'Garage', w: 20, h: 20 }, { name: 'Basement', w: 30, h: 20 },
]
const plural = (n: number, word: string) => `${n.toLocaleString()} ${word}${n === 1 ? '' : 's'}`

function Stepper({ label, value, set, min, max, step = 1, unit = '' }: { label: string; value: number; set: (n: number) => void; min: number; max: number; step?: number; unit?: string }) {
  return (
    <div className="lm-step">
      <span className="sheet-label">{label}</span>
      <div className="stepper" role="group" aria-label={label}>
        <button type="button" aria-label={`${label}: less`} disabled={value <= min} onClick={() => set(Math.max(min, value - step))}>−</button>
        <b>{value}{unit}</b>
        <button type="button" aria-label={`${label}: more`} disabled={value >= max} onClick={() => set(Math.min(max, value + step))}>+</button>
      </div>
    </div>
  )
}

/** Room builder: the seller draws their own space (rooms, shelves, racks, the door), then says which bins sit on which shelf. */
export default function LayoutMap() {
  const { shop } = useSession()
  const toast = useToast()
  const [params, setParams] = useSearchParams()
  const [layout, setLayout] = useState<Layout | null>(null)
  const [stock, setStock] = useState<Record<string, number>>({})
  const [loadError, setLoadError] = useState('')
  const [roomId, setRoomId] = useState<string | null>(null)
  const [editing, setEditing] = useState(false)
  const [selId, setSelId] = useState<string | null>(null)
  const [openId, setOpenId] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [roomSheet, setRoomSheet] = useState<'new' | 'edit' | null>(null)
  const [placing, setPlacing] = useState<{ pieceId: string | null; level: number; ticked: string[] } | null>(null)
  const [removing, setRemoving] = useState<Piece | null>(null)
  const [made, setMade] = useState<string[]>([])
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    if (!shop) return
    const l = await loadLayout(shop.id)
    setLayout(l); setLoadError('')
    return l
  }, [shop])
  const loadStock = useCallback(async () => {
    if (!shop) return
    const { data } = await allPages(() => supabase.from('units').select('location_id').eq('shop_id', shop.id).eq('status', 'in_stock').not('location_id', 'is', null).order('id'))
    const c: Record<string, number> = {}
    for (const u of data) c[u.location_id] = (c[u.location_id] ?? 0) + 1
    setStock(c)
  }, [shop])
  useEffect(() => { load().catch(e => setLoadError(e?.message ?? 'Could not open your map.')); loadStock().catch(() => null) }, [load, loadStock])

  // Arriving from a bin's page: light it up (?bin=), or start placing it (?place=).
  const [litBin, setLitBin] = useState<string | null>(params.get('bin'))
  const arrived = useRef(false)
  useEffect(() => {
    if (!layout || arrived.current) return
    arrived.current = true
    const at = layout.bins.find(b => b.id === litBin)
    const spot = at && whereIs(layout, at)
    if (spot) setRoomId(spot.room.id)
    const place = params.get('place')
    if (place && layout.pieces.some(p => pieceInfo(p.type).holds)) setPlacing({ pieceId: null, level: 0, ticked: [place] })
    if (params.size) setParams({}, { replace: true })
  }, [layout, litBin, params, setParams])

  const room = layout?.rooms.find(r => r.id === roomId) ?? layout?.rooms[0] ?? null
  const here = useMemo(() => (layout?.pieces ?? []).filter(p => p.roomId === room?.id), [layout, room])
  const sel = here.find(p => p.id === selId) ?? null
  const open = layout?.pieces.find(p => p.id === openId) ?? null
  const loose = useMemo(() => (layout?.bins ?? []).filter(b => !b.pieceId), [layout])
  const { binCount, pieceCount } = useMemo(() => {
    const b: Record<string, number> = {}, s: Record<string, number> = {}
    for (const x of layout?.bins ?? []) if (x.pieceId) { b[x.pieceId] = (b[x.pieceId] ?? 0) + 1; s[x.pieceId] = (s[x.pieceId] ?? 0) + (stock[x.id] ?? 0) }
    return { binCount: b, pieceCount: s }
  }, [layout, stock])

  /* ---- Saving moves. The newest version of each piece waits its turn, so quick drags never save out of order. ---- */
  const queue = useRef(new Map<string, Piece>())
  const running = useRef<Promise<void> | null>(null)
  const [saving, setSaving] = useState(false)
  const flush = () => (running.current ??= (async () => {
    setSaving(true)
    try {
      while (queue.current.size) {
        const [id, p] = queue.current.entries().next().value!
        queue.current.delete(id)
        await savePiece(p)
      }
    } catch (e: any) {
      queue.current.clear()
      toast(`${e?.message ?? 'That change did not save.'} Showing your last saved map.`, { kind: 'bad' })
      load().catch(() => null)
    }
    running.current = null
    setSaving(false)
  })())
  function change(p: Piece) {
    if (busy) return
    setLayout(l => l && { ...l, pieces: l.pieces.map(x => (x.id === p.id ? p : x)) })
    queue.current.set(p.id, p)
    flush()
  }

  /** Runs one save, shows what went wrong if it fails, and always redraws from what's really saved. */
  async function run(job: () => Promise<unknown>, ok?: string) {
    if (busy) return false
    setBusy(true)
    let good = true
    try { await running.current; await job(); if (ok) toast(ok, { kind: 'ok' }) }
    catch (e: any) { good = false; toast(e?.message ?? 'That did not save. Try again.', { kind: 'bad' }) }
    await load().catch(e => toast(e?.message ?? 'Could not refresh your map.', { kind: 'bad' }))
    setBusy(false)
    return good
  }

  async function add(type: PieceType) {
    if (!shop || !room) return
    const t = pieceInfo(type)
    const size = clampPiece({ x: 0, y: 0, w: t.w, h: t.h }, room)
    setAdding(false)
    await run(async () => {
      const [p] = await addPieces(shop.id, [{ roomId: room.id, type, name: nextName(type, layout!.pieces), levels: t.levels, w: size.w, h: size.h, ...openSpot(room, here, size.w, size.h) }])
      setSelId(p.id); setEditing(true)
    })
  }
  async function copy(p: Piece) {
    if (!shop || !room) return
    await run(async () => {
      const [n] = await addPieces(shop.id, [{ ...p, name: nextName(p.type, layout!.pieces), ...openSpot(room, here, p.w, p.h) }])
      setSelId(n.id)
    }, 'Copied. Drag it where it goes.')
  }

  /* ---- Find a bin or a Live # ---- */
  const [find, setFind] = useState('')
  const [liveBins, setLiveBins] = useState<{ q: string; ids: string[] } | null>(null)
  const q = find.trim()
  useEffect(() => {
    const live = q ? cleanLiveNumber(q) : null
    if (!shop || !live) { setLiveBins(null); return }
    const t = setTimeout(() => binsWithLive(shop.id, live).then(ids => setLiveBins({ q, ids }), () => setLiveBins({ q, ids: [] })), 300)
    return () => clearTimeout(t)
  }, [q, shop])
  const hits = useMemo<PlacedBin[]>(() => {
    if (!layout) return []
    if (!q) return layout.bins.filter(b => b.id === litBin)
    const s = q.toLowerCase()
    const byLive = new Set(liveBins?.q === q ? liveBins.ids : [])
    return layout.bins.filter(b => byLive.has(b.id) || b.code.toLowerCase().includes(s) || b.name.toLowerCase().includes(s))
  }, [layout, q, litBin, liveBins])
  const lit = useMemo(() => new Set(hits.flatMap(b => (b.pieceId ? [b.pieceId] : []))), [hits])

  if (loadError) return <div className="stack"><h1>Room builder</h1><p className="warn-box">{loadError}</p><button className="btn ghost self-start" onClick={() => load().catch(e => setLoadError(e?.message ?? 'Still no luck. Check your connection.'))}>Try again</button></div>
  if (!layout) return <p className="muted">Opening your map…</p>

  const aislePlan = planFromAisles(loose)

  return (
    <div className="stack wide-gap">
      <Link to="/locations" className="back-link">‹ Warehouse</Link>
      <div className="page-head">
        <div><h1>Room builder</h1></div>
        {room && <div className="row-gap">
          <button className="btn primary" onClick={() => setAdding(true)} disabled={busy}>+ Add a shelf</button>
          <button className={`btn ${editing ? 'gold' : 'ghost'}`} aria-pressed={editing} onClick={() => { setEditing(e => !e); setSelId(null) }}>{editing ? 'Done moving' : 'Move things'}</button>
        </div>}
      </div>

      {!room && (
        <div className="empty card wh-start">
          <b>Build your room</b>
          <span className="muted">Draw your space the way it really looks, seen from above. Add your shelves, racks and tables, then say which bins sit on each one. After that, the app can show you or a helper exactly where a piece is.</span>
          <button className="btn primary big" onClick={() => setRoomSheet('new')}>Build my first room</button>
        </div>
      )}

      {room && <>
        <div className="chips" role="group" aria-label="Rooms">
          {layout.rooms.length > 1 && layout.rooms.map(r => <button key={r.id} className={`chip${r.id === room.id ? ' on' : ''}`} aria-pressed={r.id === room.id} onClick={() => { setRoomId(r.id); setSelId(null) }}>{r.name}</button>)}
          <button className="chip" onClick={() => setRoomSheet('new')}>+ Room</button>
        </div>

        {!editing && layout.bins.length > 0 && (
          <div className="stack tight-gap">
            <input type="search" className="search" placeholder="Where is it? Type a bin or a Live #" aria-label="Find a bin or a Live number on the map" value={find} onChange={e => { setFind(e.target.value); setLitBin(null) }} />
            {(q || litBin) && <div className="stack tight-gap" role="status">
              {hits.slice(0, 5).map(b => {
                const at = whereIs(layout, b)
                return <button key={b.id} className="lm-hit" onClick={() => { if (at) { setRoomId(at.room.id); setOpenId(at.piece.id) } else setPlacing({ pieceId: null, level: 0, ticked: [b.id] }) }}><b className="gold mono">{b.code}</b><span>{at ? at.text : 'Not on the map yet. Tap to place it.'}</span></button>
              })}
              {hits.length > 5 && <span className="muted small">and {hits.length - 5} more, lit up on the map</span>}
              {q && !hits.length && <span className="muted">Nothing here matches “{q}”.</span>}
            </div>}
          </div>
        )}

        <div className="row-between">
          <h2>{room.name}</h2>
          <button className="link-btn" onClick={() => setRoomSheet('edit')}>Room name and size</button>
        </div>
        {editing && <p className="muted">Drag anything to move it. Tap it to change its size, name or shelves. <span role="status">{saving || busy ? 'Saving…' : 'All saved.'}</span></p>}
        <FloorMap room={room} pieces={here} binCount={binCount} pieceCount={pieceCount} lit={editing ? undefined : lit} selected={selId}
          onPiece={p => { if (editing) setSelId(p.id); else if (pieceInfo(p.type).holds) setOpenId(p.id); else { setEditing(true); setSelId(p.id) } }}
          onChange={editing && !busy ? p => { setSelId(p.id); change(p) } : undefined} />

        {here.length === 0 && (
          <div className="card stack">
            <b>Your room is empty</b>
            <span className="muted">Start with the door, so everything else has a reference. Then add your shelves one at a time.</span>
            <div className="row-gap"><button className="btn ghost" disabled={busy} onClick={() => add('door')}>Add the door</button><button className="btn primary" disabled={busy} onClick={() => setAdding(true)}>+ Add a shelf</button></div>
            {aislePlan.units.length > 0 && aislePlan.fits && <button className="link-btn self-start" disabled={busy} onClick={() => run(async () => {
              const r = { ...room, w: Math.max(room.w, aislePlan.w), h: Math.max(room.h, aislePlan.h) }
              await saveRoom(r)
              await drawFromAisles(shop!.id, r.id, aislePlan)
              setEditing(true)
            }, 'Drawn from your aisles. Drag the shelves to match your room.')}>You already have aisles. Draw {aislePlan.units.length === 1 ? 'the shelf' : `${aislePlan.units.length} shelves`} from them for me</button>}
          </div>
        )}

        {editing && sel && (
          <section className="card stack" aria-label={`Change ${sel.name}`}>
            <label>Name<input key={sel.id} defaultValue={sel.name} maxLength={40} onBlur={e => { const name = e.target.value.trim(); if (name && name !== sel.name) change({ ...sel, name }); else e.target.value = sel.name }} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }} /></label>
            <div className="lm-steps">
              <Stepper label="Wide" unit=" ft" step={0.5} min={1} max={room.w} value={sel.w} set={w => change(clampPiece({ ...sel, w }, room))} />
              <Stepper label="Deep" unit=" ft" step={0.5} min={1} max={room.h} value={sel.h} set={h => change(clampPiece({ ...sel, h }, room))} />
              {pieceInfo(sel.type).holds && <Stepper label="Shelf levels" min={1} max={MAX_LEVELS} value={sel.levels} set={levels => change({ ...sel, levels })} />}
            </div>
            <div className="row-gap">
              <button className="btn ghost" onClick={() => change(clampPiece({ ...sel, w: sel.h, h: sel.w }, room))}>Turn it</button>
              <button className="btn ghost" disabled={busy} onClick={() => copy(sel)}>Copy it</button>
              {pieceInfo(sel.type).holds && <button className="btn outline-gold" onClick={() => setOpenId(sel.id)}>Bins on it</button>}
              <button className="btn danger" disabled={busy} onClick={() => setRemoving(sel)}>Remove</button>
            </div>
          </section>
        )}

        {!editing && loose.length > 0 && here.some(p => pieceInfo(p.type).holds) && (
          <div className="card wh-layout-note">
            <div><b>{plural(loose.length, 'bin')} not on the map yet</b><span className="muted small">{loose.slice(0, 4).map(b => b.code).join(', ')}{loose.length > 4 ? '…' : ''}</span></div>
            <button className="btn ghost" onClick={() => setPlacing({ pieceId: null, level: 0, ticked: [] })}>Put them on shelves</button>
          </div>
        )}
      </>}

      <Sheet open={adding} onClose={() => setAdding(false)} title="What are you adding?">
        <div className="lm-types">
          {PIECE_TYPES.map(t => <button key={t.type} className="lm-type" onClick={() => add(t.type)}><i className={`t-${t.type}`} aria-hidden="true" /><span><b>{t.label}</b><small className="muted">{t.hint}</small></span></button>)}
        </div>
      </Sheet>

      <RoomSheet key={`${roomSheet}-${room?.id}`} mode={roomSheet} room={room} pieces={here} busy={busy} onClose={() => setRoomSheet(null)}
        onSave={async (name, w, h) => {
          const ok = await run(async () => {
            if (roomSheet === 'new') { const r = await addRoom(shop!.id, name, w, h); setRoomId(r.id); setSelId(null) }
            else await saveRoom({ ...room!, name, w, h })
          })
          if (ok) setRoomSheet(null)
        }}
        onRemove={async () => { if (await run(() => removeRoom(room!, layout.pieces), `${room!.name} removed. Your bins and pieces are safe.`)) { setRoomSheet(null); setRoomId(null); setSelId(null) } }} />

      <Sheet open={!!removing} onClose={() => setRemoving(null)} title={`Remove ${removing?.name ?? ''}?`}>
        {removing && <div className="stack">
          <p className="muted">{binCount[removing.id] ? `The ${plural(binCount[removing.id], 'bin')} on it ${binCount[removing.id] === 1 ? "isn't" : "aren't"} deleted. ${binCount[removing.id] === 1 ? 'It goes' : 'They go'} back to "not on the map yet", with everything still inside.` : 'It only comes off the map. No bins or pieces are touched.'}</p>
          <button className="btn danger big" disabled={busy} onClick={async () => { queue.current.delete(removing.id); if (await run(() => removePieces([removing.id]), `${removing.name} removed`)) { setRemoving(null); setSelId(null); setOpenId(null) } }}>Remove {removing.name}</button>
          <button className="btn ghost big" onClick={() => setRemoving(null)}>Keep it</button>
        </div>}
      </Sheet>

      <Sheet open={!!open && !placing} onClose={() => setOpenId(null)} title={open?.name ?? ''} wide>
        {open && <ShelfFront piece={open} bins={binsOn(layout, open.id)} stock={stock} lit={new Set(hits.map(b => b.id))} busy={busy}
          onAdd={level => setPlacing({ pieceId: open.id, level, ticked: [] })}
          onTakeOff={b => run(() => unplaceBins([b.id]), `${b.code} is off the map. Nothing inside it changed.`)} />}
      </Sheet>

      {placing && <PlaceSheet key={`${placing.pieceId}-${placing.level}`} layout={layout} start={placing} roomId={room?.id} busy={busy} onClose={() => setPlacing(null)}
        onPlace={async (bins, piece, level) => {
          const last = Math.max(0, ...binsOn(layout, piece.id).filter(b => b.level_no === level).map(b => b.order))
          if (await run(() => placeBins(shop!.id, bins, piece.id, level, last + 1), `${bins.length === 1 ? bins[0].code : plural(bins.length, 'bin')} on ${piece.name}`)) { setPlacing(null); setRoomId(piece.roomId); setOpenId(piece.id) }
        }}
        onMake={async (piece, levels, count) => {
          let made: string[] = []
          const ok = await run(async () => {
            const all: { code: string }[] = [...layout.bins]
            for (const lv of levels) {
              const on = binsOn(layout, piece.id).filter(b => b.level_no === lv)
              const base = piece.levels > 1 ? `${piece.name} level ${levelName(lv)} bin` : `${piece.name} bin`
              const used = layout.bins.filter(b => b.name.startsWith(`${base} `)).map(b => Number(b.name.slice(base.length + 1)) || 0)
              const bins = await createSimpleBins(shop!.id, all, base, count, Math.max(0, ...used) + 1)
              all.push(...bins); made = [...made, ...bins.map(b => b.id)]
              // The new bins come back in any order; their codes are in the order they were named.
              const sorted = [...bins].sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }))
              await placeBins(shop!.id, sorted, piece.id, lv, Math.max(0, ...on.map(b => b.order)) + 1)
            }
          }, `Made ${plural(levels.length * count, 'bin')} on ${piece.name}`)
          if (ok) { setPlacing(null); setRoomId(piece.roomId); setOpenId(piece.id); setMade(made) }
        }} />}
      <Sheet open={made.length > 0} onClose={() => setMade([])} title="Your new bins are ready">
        <div className="stack">
          <p className="ok-box">{plural(made.length, 'bin')} made and on the map.</p>
          <p className="muted">Print the labels, stick them on, and scan one on Scan to put pieces away there.</p>
          <Link className="btn primary big" to={`/bin-labels?ids=${made.join(',')}`}>Print {made.length === 1 ? 'its label' : `${made.length} labels`}</Link>
          <button className="btn ghost big" onClick={() => setMade([])}>Later</button>
        </div>
      </Sheet>
    </div>
  )
}

function RoomSheet({ mode, room, pieces, busy, onClose, onSave, onRemove }: {
  mode: 'new' | 'edit' | null; room: Room | null; pieces: Piece[]; busy: boolean; onClose: () => void; onSave: (name: string, w: number, h: number) => void; onRemove: () => void
}) {
  const edit = mode === 'edit' && room
  const [name, setName] = useState(edit ? room.name : '')
  const [w, setW] = useState(edit ? room.w : 12)
  const [h, setH] = useState(edit ? room.h : 10)
  const [sure, setSure] = useState(false)
  const min = edit ? roomFloor(pieces) : { w: 4, h: 4 }
  return (
    <Sheet open={!!mode} onClose={onClose} title={edit ? 'Room name and size' : 'New room'}>
      {sure ? (
        <div className="stack">
          <p className="muted">This takes {room!.name} and everything drawn in it off the map. Your bins and the pieces inside them are not deleted. They go back to "not on the map yet".</p>
          <button className="btn danger big" disabled={busy} onClick={onRemove}>Remove {room!.name}</button>
          <button className="btn ghost big" onClick={() => setSure(false)}>Keep it</button>
        </div>
      ) : (
        <div className="stack">
          {!edit && <div className="chips" role="group" aria-label="Start from a size">{ROOM_STARTS.map(s => <button key={s.name} type="button" className={`chip${name === s.name && w === s.w && h === s.h ? ' on' : ''}`} onClick={() => { setName(s.name); setW(s.w); setH(s.h) }}>{s.name}</button>)}</div>}
          <label>What do you call it?<input value={name} maxLength={40} placeholder="Like: Basement" onChange={e => setName(e.target.value)} /></label>
          <div className="lm-steps">
            <Stepper label="Side to side" unit=" ft" min={Math.ceil(min.w)} max={MAX_ROOM} value={w} set={setW} />
            <Stepper label="Front to back" unit=" ft" min={Math.ceil(min.h)} max={MAX_ROOM} value={h} set={setH} />
          </div>
          <p className="muted small">{edit ? 'A room can\'t get smaller than the things in it. Move them in first.' : 'A close guess is fine. You can change it anytime.'}</p>
          <button className="btn primary big" disabled={busy} onClick={() => onSave(name.trim() || 'My room', w, h)}>{busy ? 'Saving…' : edit ? 'Save room' : 'Make this room'}</button>
          {edit && <button className="link-btn danger-text self-start" onClick={() => setSure(true)}>Remove this room</button>}
        </div>
      )}
    </Sheet>
  )
}

/** One shelf seen from the front: top level first, the way it looks when you stand there. */
function ShelfFront({ piece, bins, stock, lit, busy, onAdd, onTakeOff }: {
  piece: Piece; bins: PlacedBin[]; stock: Record<string, number>; lit: Set<string>; busy: boolean; onAdd: (level: number) => void; onTakeOff: (b: PlacedBin) => void
}) {
  const [arranging, setArranging] = useState(false)
  return (
    <div className="stack">
      {piece.levels > 1 && <p className="muted small">Looking at it from the front. Level A is the bottom.</p>}
      <div className="lm-front">
        {Array.from({ length: piece.levels }, (_, i) => piece.levels - 1 - i).map(lv => (
          <div key={lv} className="lm-level">
            {piece.levels > 1 && <b className="lm-letter" aria-label={`Level ${levelName(lv)}`}>{levelName(lv)}</b>}
            <div className="lm-bins">
              {bins.filter(b => b.level_no === lv).map(b => {
                const inside = <><b className="mono">{b.code}</b>{isSimpleBin(b) && b.name !== b.code && <span>{b.name}</span>}<small>{stock[b.id] ? plural(stock[b.id], 'piece') : 'Empty'}</small></>
                return arranging
                  ? <button key={b.id} className="lm-bin off" disabled={busy} onClick={() => onTakeOff(b)} aria-label={`Take ${b.code} off ${piece.name}`}>{inside}<em>Take off ×</em></button>
                  : <Link key={b.id} className={`lm-bin${stock[b.id] ? ' full' : ''}${lit.has(b.id) ? ' lit' : ''}`} to={`/bin/${b.id}`}>{inside}</Link>
              })}
              {!arranging && <button className="lm-bin add" onClick={() => onAdd(lv)} aria-label={`Add bins${piece.levels > 1 ? ` to level ${levelName(lv)}` : ''}`}><Icon name="plus" size={18} />Add bins</button>}
            </div>
          </div>
        ))}
      </div>
      {bins.length > 0 && <button className="link-btn self-start" onClick={() => setArranging(a => !a)}>{arranging ? 'Done' : 'Take a bin off this map spot'}</button>}
    </div>
  )
}

/** Put bins on a shelf: tick ones that already exist, or make new ones right there. */
function PlaceSheet({ layout, start, roomId, busy, onClose, onPlace, onMake }: {
  layout: Layout; start: { pieceId: string | null; level: number; ticked: string[] }; roomId?: string; busy: boolean; onClose: () => void
  onPlace: (bins: PlacedBin[], piece: Piece, level: number) => void; onMake: (piece: Piece, levels: number[], count: number) => void
}) {
  const spots = layout.pieces.filter(p => pieceInfo(p.type).holds)
  const [pieceId, setPieceId] = useState(start.pieceId ?? spots.find(p => p.roomId === roomId)?.id ?? spots[0]?.id ?? '')
  const [level, setLevel] = useState(start.level)
  const [ticked, setTicked] = useState(() => new Set(start.ticked))
  const [find, setFind] = useState('')
  const [how, setHow] = useState<'have' | 'new'>(layout.bins.some(b => !b.pieceId) || start.ticked.length ? 'have' : 'new')
  const [count, setCount] = useState(3)
  const [every, setEvery] = useState(false)
  const piece = spots.find(p => p.id === pieceId)
  const lv = piece ? Math.min(level, piece.levels - 1) : 0
  const s = find.trim().toLowerCase()
  const list = layout.bins
    .filter(b => !(b.pieceId === pieceId && b.level_no === lv))
    .filter(b => !s || b.code.toLowerCase().includes(s) || b.name.toLowerCase().includes(s))
    .sort((a, b) => Number(!!a.pieceId) - Number(!!b.pieceId))
  const picked = layout.bins.filter(b => ticked.has(b.id) && !(b.pieceId === pieceId && b.level_no === lv))
  const toggle = (id: string) => setTicked(t => { const n = new Set(t); if (n.has(id)) n.delete(id); else n.add(id); return n })
  const total = count * (every && piece ? piece.levels : 1)
  return (
    <Sheet open onClose={() => { if (!busy) onClose() }} title={start.pieceId && piece ? `Bins for ${piece.name}` : 'Put bins on a shelf'}>
      {!piece ? <p className="muted">Add a shelf to your room first, then come back to place your bins.</p> : <div className="stack">
        {!start.pieceId && <label>Which shelf?<select value={pieceId} onChange={e => { setPieceId(e.target.value); setLevel(0) }}>{spots.map(p => <option key={p.id} value={p.id}>{p.name}{layout.rooms.length > 1 ? ` (${layout.rooms.find(r => r.id === p.roomId)?.name})` : ''}</option>)}</select></label>}
        {piece.levels > 1 && !(how === 'new' && every) && <div className="stack tight-gap"><span className="sheet-label">Which level? A is the bottom</span><div className="chips" role="group" aria-label="Shelf level">{Array.from({ length: piece.levels }, (_, i) => <button key={i} type="button" className={`chip${lv === i ? ' on' : ''}`} aria-pressed={lv === i} onClick={() => setLevel(i)}>{levelName(i)}</button>)}</div></div>}
        <div className="seg self-start" role="group" aria-label="Which bins">
          <button type="button" className={how === 'have' ? 'on' : ''} aria-pressed={how === 'have'} onClick={() => setHow('have')}>Bins I have</button>
          <button type="button" className={how === 'new' ? 'on' : ''} aria-pressed={how === 'new'} onClick={() => setHow('new')}>Make new bins</button>
        </div>
        {how === 'have' ? <>
          {layout.bins.length > 8 && <input type="search" className="search" placeholder="Find a bin by name or code" aria-label="Find a bin" value={find} onChange={e => setFind(e.target.value)} />}
          <div className="lm-ticks">
            {list.map(b => {
              const at = whereIs(layout, b)
              return <label key={b.id} className="check-row"><input type="checkbox" checked={ticked.has(b.id)} onChange={() => toggle(b.id)} /><span>{binLabel(b)}{at && <small className="muted"> · now on {at.text}</small>}</span></label>
            })}
            {!list.length && <p className="muted">{s ? 'No bin by that name.' : 'No other bins yet. Tap Make new bins.'}</p>}
          </div>
          <button className="btn primary big" disabled={busy || !picked.length} onClick={() => onPlace(picked, piece, lv)}>{busy ? 'Saving…' : picked.length ? `Put ${picked.length === 1 ? picked[0].code : plural(picked.length, 'bin')} here` : 'Tick the bins that sit here'}</button>
        </> : <>
          <Stepper label={every ? 'How many on each level?' : 'How many?'} min={1} max={20} value={count} set={setCount} />
          {piece.levels > 1 && <label className="check-row"><input type="checkbox" checked={every} onChange={e => setEvery(e.target.checked)} /> Do this on every level ({piece.levels} levels)</label>}
          <button className="btn primary big" disabled={busy} onClick={() => onMake(piece, every ? Array.from({ length: piece.levels }, (_, i) => i) : [lv], count)}>{busy ? 'Making…' : `Make ${plural(total, 'bin')}`}</button>
        </>}
      </div>}
    </Sheet>
  )
}
