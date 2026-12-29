import { useRef, useState, type PointerEvent as PE } from 'react'
import { Link } from 'react-router-dom'
import { clampPiece, pieceInfo, whereIs, type Layout, type Piece, type Room } from '../lib/layout'

const SNAP = 0.5
const snap = (n: number) => Math.round(n / SNAP) * SNAP

/** One room seen from above, drawn to scale. Pass `onChange` to let pieces be dragged, resized and nudged with the arrow keys. */
export default function FloorMap({ room, pieces, binCount, pieceCount, lit, selected, onPiece, onChange }: {
  room: Room; pieces: Piece[]
  /** How many bins, and how many pieces of stock, sit on each thing. */
  binCount?: Record<string, number>; pieceCount?: Record<string, number>
  /** Things to light up (search results, "where is this bin?"). Everything else dims. */
  lit?: Set<string>
  selected?: string | null
  onPiece?: (p: Piece) => void
  onChange?: (p: Piece) => void
}) {
  const box = useRef<HTMLDivElement>(null)
  const start = useRef<{ x: number; y: number; piece: Piece; size: boolean; moved: boolean } | null>(null)
  const dragged = useRef(false)
  const [ghost, setGhost] = useState<Piece | null>(null)

  function down(e: PE<HTMLElement>, piece: Piece, size: boolean) {
    if (!onChange || e.button !== 0) return
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    dragged.current = false
    start.current = { x: e.clientX, y: e.clientY, piece, size, moved: false }
  }
  function move(e: PE<HTMLElement>) {
    const s = start.current
    if (!s || !box.current) return
    const dx = e.clientX - s.x, dy = e.clientY - s.y
    // A shaky tap is still a tap.
    if (!s.moved && Math.hypot(dx, dy) < 6) return
    s.moved = true
    const foot = box.current.clientWidth / room.w
    const p = s.piece
    setGhost(s.size
      ? { ...p, w: Math.min(room.w - p.x, Math.max(1, snap(p.w + dx / foot))), h: Math.min(room.h - p.y, Math.max(1, snap(p.h + dy / foot))) }
      : clampPiece({ ...p, x: snap(p.x + dx / foot), y: snap(p.y + dy / foot) }, room))
  }
  function up() {
    if (start.current?.moved && ghost) { dragged.current = true; onChange?.(ghost) }
    start.current = null
    setGhost(null)
  }
  const cancel = () => { start.current = null; setGhost(null) }

  const pct = (n: number, of: number) => `${(n / of) * 100}%`
  return (
    <div className="fm-wrap" style={{ ['--ratio' as any]: room.w / room.h }}>
      <div ref={box} className={`fm-room${onChange ? ' editing' : ''}`} role="group" aria-label={`${room.name}, seen from above`}
        style={{ aspectRatio: `${room.w} / ${room.h}`, backgroundSize: `${pct(1, room.w)} ${pct(1, room.h)}` }}>
        {pieces.map(orig => {
          const p = ghost?.id === orig.id ? ghost : orig
          const bins = binCount?.[p.id] ?? 0, stock = pieceCount?.[p.id] ?? 0
          const holds = pieceInfo(p.type).holds
          const on = lit?.has(p.id)
          return (
            <div key={p.id} className={`fm-spot${p.h > p.w * 1.2 ? ' tall' : ''}`} style={{ left: pct(p.x, room.w), top: pct(p.y, room.h), width: pct(p.w, room.w), height: pct(p.h, room.h) }}>
              <button type="button" className={`fm-piece t-${p.type}${stock ? ' full' : ''}${on ? ' lit' : lit?.size ? ' dim' : ''}${selected === p.id ? ' sel' : ''}${ghost?.id === p.id ? ' dragging' : ''}`}
                aria-label={`${p.name}${holds ? `, ${bins} bin${bins === 1 ? '' : 's'}, ${stock} piece${stock === 1 ? '' : 's'}` : ''}`}
                aria-pressed={onChange ? selected === p.id : undefined}
                disabled={!onPiece} title={p.name}
                onPointerDown={e => down(e, orig, false)} onPointerMove={move} onPointerUp={up} onPointerCancel={cancel}
                onClick={() => { if (dragged.current) { dragged.current = false; return } onPiece?.(orig) }}
                onKeyDown={e => {
                  const d = ({ ArrowLeft: [-SNAP, 0], ArrowRight: [SNAP, 0], ArrowUp: [0, -SNAP], ArrowDown: [0, SNAP] } as Record<string, number[]>)[e.key]
                  if (!onChange || !d) return
                  e.preventDefault()
                  onChange(clampPiece({ ...orig, x: orig.x + d[0], y: orig.y + d[1] }, room))
                }}>
                <span className="fm-name">{p.name}</span>
                {holds && bins > 0 && <small>{bins} bin{bins === 1 ? '' : 's'}</small>}
              </button>
              {onChange && selected === p.id && (
                <span className="fm-grip" aria-hidden="true" onPointerDown={e => down(e, orig, true)} onPointerMove={move} onPointerUp={up} onPointerCancel={cancel} />
              )}
            </div>
          )
        })}
      </div>
      <span className="muted small fm-scale">{room.w} × {room.h} ft · each square is 1 foot</span>
    </div>
  )
}

/** "Where is this bin?": its room with its shelf lit up, and the spot in words. */
export function BinOnMap({ layout, binId, bare }: { layout: Layout; binId: string; bare?: boolean }) {
  const bin = layout.bins.find(b => b.id === binId)
  const at = bin && whereIs(layout, bin)
  if (!bin) return null
  if (!at) return bare ? null : <div className="card wh-layout-note"><div><b>Not on your room map yet</b><span className="muted small">Put it on a shelf so anyone can find it.</span></div><Link className="btn ghost" to={`/layout?place=${bin.id}`}>Put it on the map</Link></div>
  return (
    <section className={bare ? 'stack' : 'card stack'}>
      <div className="row-between"><div><span className="eyebrow">Where it is</span><b>{at.text}</b></div>{!bare && <Link to={`/layout?bin=${bin.id}`}>Open the map</Link>}</div>
      <FloorMap room={at.room} pieces={layout.pieces.filter(p => p.roomId === at.room.id)} lit={new Set([at.piece.id])} />
    </section>
  )
}
