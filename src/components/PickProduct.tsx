import { useState } from 'react'
import { Link } from 'react-router-dom'
import Icon from './Icon'
import Sheet from './Sheet'
import { money } from '../lib/data'
import { isFree, showLive } from '../lib/liveNumbers'
import type { History, Product } from '../lib/pickItems'
import { margin, shelfPrice, type StockRow } from '../lib/stock'

/** What the cards need to know and do, handed down from the Pick items page. */
export type PickTools = {
  urls: Record<string, string>; oldDays: number; history: History
  /** How many can still go in the cart (free on the shelf and not already on this live). */
  room: (r: StockRow) => number
  inCart: (r: StockRow) => number
  onLive: (r: StockRow) => number
  set: (r: StockRow, n: number) => void
  addAll: (list: StockRow[]) => void
  look: (r: StockRow) => void
}

const sum = (list: StockRow[], n: (r: StockRow) => number) => list.reduce((s, r) => s + n(r), 0)
const day = (at: number) => new Date(at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })

function priceText(rows: StockRow[]) {
  if (rows.every(r => isFree(r.live_number))) return 'Free'
  const p = rows.filter(r => r.price != null).map(shelfPrice)
  if (!p.length) return 'No price'
  const lo = Math.min(...p), hi = Math.max(...p)
  return lo === hi ? money(lo) : `${money(lo)} to ${money(hi)}`
}
/** What's inside, in a few words: "S, M, L" or "5 choices". */
function choices(rows: StockRow[]) {
  if (rows.length === 1) return rows[0].label === 'One size' ? '' : rows[0].label
  const names = rows.map(r => r.label).join(', ')
  return names.length <= 22 ? names : `${rows.length} choices`
}
/** Everything but the price and the button, shared by the photo card and the list line. */
function facts(p: Product, t: PickTools) {
  const age = Math.max(...p.rows.map(r => r.ageDays))
  const up = p.rows.map(r => t.history.upcoming.get(r.id)).filter(x => !!x).sort((a, b) => a.at - b.at)[0]
  const m = p.rows.length === 1 ? margin({ price: p.rows[0].price == null ? null : shelfPrice(p.rows[0]), cost: p.rows[0].cost }) : null
  return {
    photo: p.rows.map(r => r.item.photo && t.urls[r.item.photo]).find(Boolean),
    live: p.rows.length === 1 || p.rows.every(r => isFree(r.live_number)) ? `#${showLive(p.rows[0].live_number)}` : `${p.rows.length} Live #s`,
    free: sum(p.rows, r => r.inStock), old: age >= t.oldDays ? age : 0, m,
    also: up ? `Also on ${day(up.at)}'s live` : '',
  }
}

const Margin = ({ m }: { m: number | null }) => m == null ? null : <span className={`margin-pill ${m >= 0.5 ? 'good' : m >= 0.25 ? 'ok' : 'low'}`}>{Math.round(m * 100)}%</span>

export function ProductCard({ p, t }: { p: Product; t: PickTools }) {
  const x = facts(p, t), picked = sum(p.rows, t.inCart) > 0
  return (
    <div className={`shop-card pick-card${picked ? ' in-cart' : ''}`}>
      <button type="button" className="shop-photo" onClick={() => t.look(p.rows[0])} aria-label={`See ${p.item.name}`}>
        {x.photo ? <img src={x.photo} alt="" loading="lazy" /> : <Icon name="tag" size={30} />}
        <span className="shop-live">{x.live}</span>
        {x.old > 0 && <span className="shop-age">{x.old} days</span>}
      </button>
      <div className="shop-body">
        <b className="shop-name pick-name">{p.item.name}</b>
        {choices(p.rows) && <span className="muted small pick-choices">{choices(p.rows)}</span>}
        <div className="shop-money"><span className="gold shop-price">{priceText(p.rows)}</span><Margin m={x.m} /><span className="small pick-count">{x.free} on shelf</span></div>
        {x.also && <span className="small pick-also">{x.also}</span>}
        <Act p={p} t={t} />
      </div>
    </div>
  )
}

/** One size on its own card, for the entire list: type how many, then Add to cart. */
export function PieceCard({ r, t }: { r: StockRow; t: PickTools }) {
  const photo = r.item.photo && t.urls[r.item.photo], n = t.inCart(r), can = t.room(r)
  return (
    <div className={`shop-card pick-card${n ? ' in-cart' : ''}`}>
      <button type="button" className="shop-photo" onClick={() => t.look(r)} aria-label={`See ${r.item.name}`}>
        {photo ? <img src={photo} alt="" loading="lazy" /> : <Icon name="tag" size={30} />}
        <span className="shop-live"><small>LIVE #</small>{showLive(r.live_number)}</span>
        {r.ageDays >= t.oldDays && <span className="shop-age">{r.ageDays} days</span>}
      </button>
      <div className="shop-body">
        <b className="shop-name">{r.item.name}</b>
        {r.label !== 'One size' && <span className="variant-badge">{r.label}</span>}
        <span className="muted small">{[r.item.brand, r.item.category].filter(Boolean).join(' · ')}</span>
        <div className="shop-money"><span className="gold shop-price">{priceText([r])}</span><Margin m={margin({ price: r.price == null ? null : shelfPrice(r), cost: r.cost })} /></div>
        <b className="small shelf-count">{r.inStock} on shelf</b>
        {!can && !n ? <span className="pick-on">✓ On this live · {t.onLive(r)}</span> : n ? <Stepper r={r} t={t} /> : <AddQty max={can} live={showLive(r.live_number)} onAdd={q => t.set(r, q)} />}
      </div>
    </div>
  )
}

/** Type how many (it starts at all of them), then add. */
function AddQty({ max, live, onAdd }: { max: number; live: string; onAdd: (q: number) => void }) {
  const [text, setText] = useState(String(max))
  const q = Math.min(max, Math.max(0, parseInt(text || '0', 10) || 0))
  return (
    <form className="add-qty" onSubmit={e => { e.preventDefault(); if (q > 0) onAdd(q) }}>
      <label className="add-qty-row">
        <span>How many?</span>
        <input className="qty-type-num" inputMode="numeric" pattern="[0-9]*" aria-label={`How many of #${live} to add`} value={text}
          onFocus={e => e.target.select()} onChange={e => setText(e.target.value.replace(/\D/g, '').slice(0, 5))} />
      </label>
      <button className="btn outline-gold" disabled={q < 1}>Add {q || 0} to cart</button>
    </form>
  )
}

export function ProductLine({ p, t }: { p: Product; t: PickTools }) {
  const x = facts(p, t), picked = sum(p.rows, t.inCart) > 0
  return (
    <div className={`pick-line${picked ? ' in-cart' : ''}`}>
      <button type="button" className="pick-line-main" onClick={() => t.look(p.rows[0])} aria-label={`See ${p.item.name}`}>
        <span className="pick-line-photo">{x.photo ? <img src={x.photo} alt="" loading="lazy" /> : <Icon name="tag" size={20} />}</span>
        <span className="pick-line-text">
          <b>{p.item.name}</b>
          <small><b className="gold">{x.live}</b>{choices(p.rows) && ` · ${choices(p.rows)}`}</small>
          <small><b>{priceText(p.rows)}</b> · {x.free} left{x.old > 0 && <em> · {x.old} days</em>}</small>
          {x.also && <small className="pick-also">{x.also}</small>}
        </span>
      </button>
      <Act p={p} t={t} short />
    </div>
  )
}

/** The one button that matters: add it, or change how many. */
function Act({ p, t, short }: { p: Product; t: PickTools; short?: boolean }) {
  const n = sum(p.rows, t.inCart), can = sum(p.rows, t.room), listed = sum(p.rows, t.onLive), one = p.rows.length === 1 ? p.rows[0] : null
  if (!can && !n) return <span className="pick-on">✓ On this live{short ? '' : ` · ${listed}`}</span>
  if (n && one) return <Stepper r={one} t={t} />
  if (n) return <button type="button" className="btn outline-gold pick-act" onClick={() => t.look(p.rows[0])}>✓ {n} of {can}<small>Change</small></button>
  if (one) return <button type="button" className="btn outline-gold pick-act" onClick={() => t.set(one, can)}>Add {can}</button>
  return (
    <div className="pick-two">
      <button type="button" className="btn outline-gold pick-act" onClick={() => t.addAll(p.rows)}>Add {short ? '' : 'all '}{can}</button>
      <button type="button" className="btn ghost pick-act" onClick={() => t.look(p.rows[0])}>Choose</button>
    </div>
  )
}

function Stepper({ r, t }: { r: StockRow; t: PickTools }) {
  const n = t.inCart(r), max = t.room(r)
  return (
    <div className="qty-box">
      <div className="stepper qty-type">
        <button type="button" onClick={() => t.set(r, n - 1)} aria-label="One less">−</button>
        <TypedQty value={n} max={max} label={`How many of #${showLive(r.live_number)} in the cart`} onChange={q => t.set(r, q)} />
        <button type="button" onClick={() => t.set(r, Math.min(max, n + 1))} disabled={n >= max} aria-label="One more">+</button>
      </div>
      <span className="qty-note">✓ {n} of {max}</span>
    </div>
  )
}

/** One product up close, with every size, scent or color to choose from, without leaving the list. */
export function ProductSheet({ rows, tools: t, onClose }: { rows: StockRow[]; tools: PickTools; onClose: () => void }) {
  const r0 = rows[0]
  const last = Math.max(0, ...rows.map(r => t.history.last.get(r.id) ?? 0))
  const photo = rows.map(r => r.item.photo && t.urls[r.item.photo]).find(Boolean)
  const can = sum(rows, t.room), n = sum(rows, t.inCart)
  return (
    <Sheet open={rows.length > 0} onClose={onClose} title={r0?.item.name ?? ''} wide>
      {r0 && (
        <div className="stack">
          <div className="pick-look">
            <span className="pick-look-photo">{photo ? <img src={photo} alt="" /> : <Icon name="tag" size={34} />}</span>
            <div className="stack tight-gap">
              <span className="muted">{[r0.item.brand, r0.item.category, r0.item.color].filter(Boolean).join(' · ')}</span>
              <span>{t.history.last.size > 0 && (last ? `Last on a live ${day(last)}` : 'Never on a live yet')}</span>
              {r0.item.description && <span className="muted small pick-desc">{r0.item.description}</span>}
              <Link className="link-btn self-start" to={`/item/${r0.item.id}`}>Open the item page</Link>
            </div>
          </div>
          <div className="pick-options">
            {rows.map(r => (
              <div key={r.id} className="pick-option">
                <span className="hit-text grow">
                  <b>{r.label === 'One size' ? r.item.name : r.label}</b>
                  <span className="small"><b className="gold">#{showLive(r.live_number)}</b> · {priceText([r])} <Margin m={margin({ price: r.price == null ? null : shelfPrice(r), cost: r.cost })} /></span>
                  <span className="muted small">{r.inStock} on shelf{r.bins.length ? ` · ${r.bins.join(', ')}` : ''}{t.onLive(r) ? ` · ${t.onLive(r)} already on this live` : ''}</span>
                </span>
                {!t.room(r) && !t.inCart(r) ? <span className="pick-on">✓ On this live</span> : t.inCart(r) ? <Stepper r={r} t={t} /> : <button type="button" className="btn outline-gold" onClick={() => t.set(r, t.room(r))}>Add {t.room(r)}</button>}
              </div>
            ))}
          </div>
          <div className="filter-foot">
            {rows.length > 1 && n < can && <button type="button" className="btn outline-gold" onClick={() => t.addAll(rows)}>Add all {can}</button>}
            <button type="button" className="btn primary" onClick={onClose}>Done</button>
          </div>
        </div>
      )}
    </Sheet>
  )
}

/** A quantity box you can type into (24, not 24 taps on +). Saves when you leave the box or press Enter. */
export function TypedQty({ value, max, label, onChange }: { value: number; max: number; label: string; onChange: (q: number) => void }) {
  const [text, setText] = useState(String(value))
  const [was, setWas] = useState(value)
  if (was !== value) { setWas(value); setText(String(value)) }
  const commit = () => {
    const q = Math.min(max, Math.max(0, parseInt(text || '0', 10) || 0))
    setText(String(q || value))
    if (q !== value) onChange(q)
  }
  return (
    <input className="qty-type-num" inputMode="numeric" pattern="[0-9]*" aria-label={label} value={text}
      onFocus={e => e.target.select()} onChange={e => setText(e.target.value.replace(/\D/g, '').slice(0, 5))}
      onBlur={commit} onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }} />
  )
}
