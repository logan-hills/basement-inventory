import { useEffect, useMemo, useState } from 'react'
import { abc } from '../lib/settings'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import Sheet from '../components/Sheet'
import { supabase } from '../lib/supabase'
import { useSession } from '../lib/session'
import { useToast } from '../lib/toast'
import { money, photoUrls } from '../lib/data'
import { tap } from '../lib/feedback'
import { useCart } from '../lib/cart'
import { loadLives, liveWhen, type Live } from '../lib/lives'
import { loadStock, margin, shelfPrice, type StockRow } from '../lib/stock'
import { loadOrderUse, loadWallHeld } from '../lib/liveStock'
import CategoryRail from '../components/CategoryRail'
import Icon from '../components/Icon'
import LiveForm from '../components/LiveForm'
import ReadyBar from '../components/ReadyBar'
import { readyState, READY_STEPS } from '../lib/ready'
import type { Plan } from '../lib/planner'

type Sort = 'newest' | 'oldest' | 'margin' | 'price_hi' | 'price_lo' | 'stock'

/** Get ready for live. With no live chosen it asks "Which live?" first; picking items happens inside that live's steps. */
export default function LivePrep() {
  const [params] = useSearchParams()
  if (!params.get('for') && !params.get('sale') && !params.get('pick')) return <ReadyChooser />
  return <PickItems />
}

/** Step 0: choose the live to get ready for, or plan a new one. Big cards, one tap each. */
function ReadyChooser() {
  const navigate = useNavigate()
  const { settings } = useSession()
  const [lives, setLives] = useState<(Live & { plan?: Plan })[] | null>(null)
  const [form, setForm] = useState(false)
  const [old, setOld] = useState(0)
  useEffect(() => {
    const now = new Date(); now.setHours(0, 0, 0, 0)
    supabase.from('lives').select('id,title,theme,starts_at,duration_min,host,notes,status,plan, items:live_items(qty,sale_price, variant:variants(price,sale_price))')
      .gte('starts_at', now.toISOString()).eq('status', 'planned').order('starts_at').limit(12)
      .then(({ data }) => setLives((data ?? []) as any))
    loadStock().then(list => setOld(list.filter(r => r.inStock > 0 && r.ageDays >= settings.oldStockDays).length)).catch(() => {})
  }, [settings.oldStockDays])

  return (
    <div className="stack wide-gap">
      <div className="page-head">
        <div><span className="script">Seven easy steps</span><h1>Get ready for live</h1><p className="lede">Which live are you getting ready for? Tap it and we'll go one step at a time.</p></div>
        <button className="btn gold big" onClick={() => setForm(true)}><Icon name="plus" size={20} />Plan a new live</button>
      </div>
      {lives === null ? <div className="skeleton-list"><div /><div /></div> : lives.length === 0 ? (
        <div className="empty card"><b>No lives planned yet</b><span className="muted">Plan your first one and the steps start right away.</span><button className="btn gold big" onClick={() => setForm(true)}>Plan a new live</button></div>
      ) : (
        <div className="ready-choose">
          {lives.map(l => {
            const st = readyState(l.plan ?? {}, (l.items ?? []).reduce((a, i) => a + i.qty, 0), settings.checklist)
            const d = new Date(l.starts_at)
            return (
              <Link key={l.id} to={`/lives/${l.id}/ready`} className="ready-live">
                <span className="ready-date"><small>{d.toLocaleDateString(undefined, { weekday: 'short' }).toUpperCase()}</small><b>{d.getDate()}</b><small>{d.toLocaleDateString(undefined, { month: 'short' })}</small></span>
                <span className="grow stack tight-gap">
                  <b className="ready-live-title">{l.title}</b>
                  <span className="muted small">{liveWhen(l)}</span>
                  <span className="ready-meter small-meter"><span style={{ width: `${(st.count / st.total) * 100}%` }} /></span>
                  <span className="small">{st.count === st.total ? <b className="ok-text">✓ Ready to go live</b> : <>{st.count} of {st.total} steps done · next: <b>{READY_STEPS.find(s => s.key === st.next)?.title}</b></>}</span>
                </span>
                <span className="btn gold">{st.count ? 'Keep going' : 'Start'} ›</span>
              </Link>
            )
          })}
        </div>
      )}
      <div className="ready-extras">
        <Link to="/live?pick=1" className="hub-row"><span className="action-ico"><Icon name="cart" size={22} /></span><span className="action-text"><b>Just browse my shelves</b><small>Fill a cart now, choose the live at checkout</small></span><Icon name="chevron" size={20} className="action-chev" /></Link>
        {old > 0 && <Link to="/live?sale=1" className="hub-row"><span className="action-ico"><Icon name="clock" size={22} /></span><span className="action-text"><b>Run a sale on old stock</b><small>{old} item{old === 1 ? ' has' : 's have'} been sitting {settings.oldStockDays}+ days</small></span><Icon name="chevron" size={20} className="action-chev" /></Link>}
      </div>
      <LiveForm open={form} onClose={() => setForm(false)} onSaved={id => navigate(`/lives/${id}/ready`)} />
    </div>
  )
}

function PickItems() {
  const [params, setParams] = useSearchParams()
  const forLive = params.get('for')
  const navigate = useNavigate()
  const { shop, settings } = useSession()
  const toast = useToast()
  const cart = useCart()
  const [rows, setRows] = useState<StockRow[] | null>(null)
  const [urls, setUrls] = useState<Record<string, string>>({})
  const [err, setErr] = useState('')
  const [q, setQ] = useState('')
  const [cat, setCat] = useState('')
  const [tag, setTag] = useState('')
  const [showSort, setShowSort] = useState(false)
  const [sort, setSort] = useState<Sort>(params.get('sale') ? 'oldest' : 'newest')
  const [oldOnly, setOldOnly] = useState(!!params.get('sale'))
  const [showCart, setShowCart] = useState(false)
  const [lives, setLives] = useState<Live[]>([])
  const [target, setTarget] = useState(forLive ?? '')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    Promise.all([loadStock(), loadOrderUse().then(u => u.promised, () => new Map<string, number>()), loadWallHeld()]).then(async ([all, promised, held]) => {
      for (const [id, n] of held) promised.set(id, (promised.get(id) ?? 0) + n)
      // Pieces sold on another live, a wall drop or the website that aren't packed yet are still on the shelf, but they're spoken for.
      const list = all.map(r => (promised.has(r.id) ? { ...r, inStock: Math.max(0, r.inStock - promised.get(r.id)!) } : r))
      setRows(list)
      // Damaged, missing or sold since it went in the cart: only what's still on the shelf can go to a live.
      const byId = new Map(list.map(r => [r.id, r.inStock]))
      let dropped = 0
      for (const l of cart.lines) {
        const left = byId.get(l.variantId) ?? 0
        if (l.qty > left) { dropped += l.qty - left; cart.set(l.variantId, { qty: left, inStock: left }) }
      }
      if (dropped) toast(`Took ${dropped} piece${dropped === 1 ? '' : 's'} out of your cart: damaged, missing or sold since you added ${dropped === 1 ? 'it' : 'them'}`, { kind: 'ok' })
      setUrls(await photoUrls([...new Set(list.map(r => r.item.photo).filter(Boolean) as string[])]))
    }).catch(e => { setErr(e.message); setRows([]) })
    const now = new Date(); now.setHours(0, 0, 0, 0)
    loadLives(now).then(l => setLives(l.filter(x => x.status === 'planned'))).catch(() => {})
  }, [])
  useEffect(() => { if (!target && lives[0]) setTarget(lives[0].id) }, [lives, target])

  const oldDays = settings.oldStockDays
  const catStats = useMemo(() => {
    const m = new Map<string, { pieces: number; value: number; photo: string | null }>()
    for (const c of settings.categories) m.set(c, { pieces: 0, value: 0, photo: null })
    for (const r of rows ?? []) { if (r.inStock <= 0 || !r.item.category) continue; const x = m.get(r.item.category) ?? { pieces: 0, value: 0, photo: null }; x.pieces += r.inStock; x.value += r.inStock * (r.price ?? 0); if (!x.photo && r.item.photo && urls[r.item.photo]) x.photo = urls[r.item.photo]; m.set(r.item.category, x) }
    return [...m].map(([name, v]) => ({ name, ...v })).sort((a, b) => abc(a.name, b.name))
  }, [rows, settings.categories, urls])
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase()
    const list = (rows ?? []).filter(r => r.inStock > 0 &&
      (!s || r.item.name.toLowerCase().includes(s) || r.live_number.includes(s) || (r.item.brand ?? '').toLowerCase().includes(s) || r.label.toLowerCase().includes(s)) &&
      (!cat || r.item.category === cat) && (!tag || r.item.tags.includes(tag)) && (!oldOnly || r.ageDays >= oldDays))
    const by: Record<Sort, (a: StockRow, b: StockRow) => number> = {
      newest: (a, b) => a.ageDays - b.ageDays,
      oldest: (a, b) => b.ageDays - a.ageDays,
      margin: (a, b) => (margin(b) ?? -9) - (margin(a) ?? -9),
      price_hi: (a, b) => (b.price ?? 0) - (a.price ?? 0),
      price_lo: (a, b) => (a.price ?? 0) - (b.price ?? 0),
      stock: (a, b) => b.inStock - a.inStock,
    }
    // Rank whole items by their best variation, then keep that item's variations together, side by side.
    const rank = new Map<string, number>()
    list.slice().sort(by[sort]).forEach((r, i) => { if (!rank.has(r.item.id)) rank.set(r.item.id, i) })
    return list.sort((a, b) => (rank.get(a.item.id)! - rank.get(b.item.id)!) || a.label.localeCompare(b.label, undefined, { numeric: true }))
  }, [rows, q, cat, tag, sort, oldOnly, oldDays])

  const oldCount = (rows ?? []).filter(r => r.inStock > 0 && r.ageDays >= oldDays).length
  const inCart = (id: string) => cart.lines.find(l => l.variantId === id)?.qty ?? 0
  const targetLive = lives.find(l => l.id === target)

  function runSale() {
    setOldOnly(true); setSort('oldest'); setCat(''); setTag(''); setQ('')
    setParams(p => { p.set('sale', '1'); return p }, { replace: true })
    tap()
  }
  function addAllShown() {
    shown.forEach(r => { if (!inCart(r.id)) cart.add(cartLine(r), r.inStock, r.inStock) })
    toast(`Added ${shown.length} variations, every piece on the shelf`, { kind: 'ok' })
  }
  const cartLine = (r: StockRow) => ({ variantId: r.id, name: r.item.name, label: r.label, live: r.live_number, price: r.price == null ? null : shelfPrice(r), cost: r.cost, inStock: r.inStock })

  async function checkout() {
    if (!shop || !target || !cart.lines.length) return
    setBusy(true)
    const { data: existing } = await supabase.from('live_items').select('variant_id,qty,sort').eq('live_id', target)
    const have = new Map((existing ?? []).map((e: any) => [e.variant_id, e]))
    let sort = (existing ?? []).reduce((m: number, e: any) => Math.max(m, e.sort), 0)
    // Adding more of something already on this live never lists more than you have on the shelf.
    const shelf = new Map((rows ?? []).map(r => [r.id, r.inStock]))
    let over = 0
    const qtyFor = (l: (typeof cart.lines)[number]) => {
      const already: number = (have.get(l.variantId) as any)?.qty ?? 0
      const qty = Math.max(already, Math.min(already + l.qty, shelf.get(l.variantId) ?? l.inStock ?? already + l.qty))
      over += already + l.qty - qty
      return qty
    }
    const rowsToSave = cart.lines.map(l => ({
      shop_id: shop.id, live_id: target, variant_id: l.variantId,
      qty: qtyFor(l), sale_price: l.salePrice,
      sort: (have.get(l.variantId) as any)?.sort ?? ++sort,
    }))
    const { error } = await supabase.from('live_items').upsert(rowsToSave, { onConflict: 'live_id,variant_id' })
    setBusy(false)
    if (error) { toast(error.message.includes('live_items') ? 'Lives need a quick database update first.' : error.message, { kind: 'bad' }); return }
    cart.clear(); setShowCart(false)
    toast(over ? `Added to ${targetLive?.title ?? 'the live'}. ${over} extra left off: the live already lists all you have in stock.` : `Added to ${targetLive?.title ?? 'the live'}`, { kind: 'ok' })
    navigate(`/lives/${target}/ready`)
  }

  return (
    <div className="stack wide-gap">
      {forLive && <ReadyBar liveId={forLive} step="items" onNext={cart.count ? () => setShowCart(true) : () => navigate(`/lives/${forLive}/ready`)} />}
      <div className="page-head">
        <div><h1>{forLive ? "Pick what you'll sell" : 'Get ready for live'}</h1>{forLive && targetLive ? <span className="muted">Picking items for {targetLive.title}</span> : <span className="muted">Add the pieces you want to sell to your cart, then check out to a live.</span>}</div>
        <button className="btn gold" onClick={() => setShowCart(true)}><Icon name="cart" size={18} />Cart · {cart.count}</button>
      </div>

      {oldCount > 0 && !oldOnly && (
        <div className="alert-card">
          <div><b>{oldCount} item{oldCount === 1 ? ' has' : 's have'} been sitting {oldDays}+ days.</b><span className="muted small">Move them before they collect dust.</span></div>
          <button className="btn gold" onClick={runSale}>Run a sale</button>
        </div>
      )}
      {oldOnly && (
        <div className="alert-card sale">
          <div><b>Sale mode: oldest stock first</b><span className="muted small">Showing items {oldDays}+ days old. Add them to your cart, then set a live price at checkout.</span></div>
          <div className="row-gap">
            {shown.length > 0 && <button className="btn gold" onClick={addAllShown}>Add all {shown.length}</button>}
            <button className="link-btn" onClick={() => { setOldOnly(false); setSort('newest'); setParams(p => { p.delete('sale'); return p }, { replace: true }) }}>Show everything</button>
          </div>
        </div>
      )}

      {rows && rows.length > 0 && <CategoryRail cats={catStats} active={cat} onPick={setCat} money={money} />}
      <div className="toolbar-simple">
        <input type="search" className="search" placeholder="Search name, brand or Live #" value={q} onChange={e => setQ(e.target.value)} />
        <button className={`btn ${tag ? 'gold' : 'ghost'}`} onClick={() => setShowSort(true)}><Icon name="filter" size={18} />Sort and filter{tag ? ' · 1' : ''}</button>
      </div>
      {tag && <div className="chip-list"><button className="chip-mini removable" onClick={() => setTag('')}>Tag: {tag} ×</button></div>}
      <Sheet open={showSort} onClose={() => setShowSort(false)} title="Sort and filter">
        <div className="stack">
          <label>Sort by
            <select value={sort} onChange={e => setSort(e.target.value as Sort)}>
              <option value="newest">Newest first</option><option value="oldest">Oldest first</option><option value="margin">Best profit margin</option>
              <option value="price_hi">Price: high to low</option><option value="price_lo">Price: low to high</option><option value="stock">Most in stock</option>
            </select>
          </label>
          <div className="sheet-section"><span className="sheet-label">Item tag</span>
            <div className="chips">{['', ...settings.itemTags].map(t => <button key={t || 'all'} className={`chip ${tag === t ? 'on' : ''}`} onClick={() => setTag(t)}>{t || 'All tags'}</button>)}</div>
          </div>
          <button className="btn primary big" onClick={() => setShowSort(false)}>Show {shown.length}</button>
        </div>
      </Sheet>
      {err && <p className="danger-text">{err}</p>}

      {!rows ? <div className="skeleton-list"><div /><div /><div /></div> : shown.length === 0 ? (
        <div className="empty card"><b>Nothing matches</b><span className="muted">Try another filter, or receive more items.</span></div>
      ) : (
        <div className="shop-grid">
          {shown.map(r => {
            const m = margin(r), n = inCart(r.id)
            return (
              <div key={r.id} className={`shop-card ${n ? 'in-cart' : ''}`}>
                <Link to={`/item/${r.item.id}`} className="shop-photo">
                  {r.item.photo && urls[r.item.photo] ? <img src={urls[r.item.photo]} alt="" loading="lazy" /> : <span className="muted small">No photo</span>}
                  <span className="shop-live"><small>LIVE #</small>{r.live_number}</span>
                  {r.ageDays >= oldDays && <span className="shop-age">{r.ageDays} days</span>}
                </Link>
                <div className="shop-body">
                  <b className="shop-name">{r.item.name}</b>
                  {r.label !== 'One size' && <span className="variant-badge">{r.label}</span>}
                  <span className="muted small">{[r.item.brand, r.item.category].filter(Boolean).join(' · ')}</span>
                  <div className="shop-money">
                    <span className="gold shop-price">{money(r.price)}</span>
                    {m != null && <span className={`margin-pill ${m >= 0.5 ? 'good' : m >= 0.25 ? 'ok' : 'low'}`}>{Math.round(m * 100)}%</span>}
                  </div>
                  <span className="small"><b className="shelf-count">{r.inStock} on shelf</b></span>
                  {n ? (
                    <div className="qty-box">
                      <div className="stepper qty-type">
                        <button onClick={() => cart.set(r.id, { qty: n - 1 })} aria-label="One less">−</button>
                        <TypedQty value={n} max={r.inStock} label={`How many of #${r.live_number} in the cart`} onChange={q => cart.set(r.id, { qty: q })} />
                        <button onClick={() => cart.set(r.id, { qty: Math.min(r.inStock, n + 1) })} disabled={n >= r.inStock} aria-label="One more">+</button>
                      </div>
                      <span className="qty-note">✓ {n} of {r.inStock} in cart</span>
                    </div>
                  ) : (
                    <AddQty max={r.inStock} live={r.live_number} onAdd={q => { cart.add(cartLine(r), q, r.inStock); tap() }} />
                  )}
                </div>
              </div>
            )
          })}
        </div>
      )}

      {cart.count > 0 && !showCart && (
        <button className="cart-fab" onClick={() => setShowCart(true)}>Cart · {cart.count} · {money(cart.total)}</button>
      )}

      <Sheet open={showCart} onClose={() => setShowCart(false)} title={`Cart for a live · ${cart.count} item${cart.count === 1 ? '' : 's'}`}>
        <div className="stack">
          {cart.lines.length === 0 && <p className="muted">Your cart is empty. Tap Add to cart on the items you want to sell.</p>}
          {cart.lines.map(l => (
            <div key={l.variantId} className="cart-line">
              <span className="live-num small-live">#{l.live}</span>
              <div className="hit-text grow"><b>{l.name}</b><span className="muted small">{l.label !== 'One size' ? `${l.label} · ` : ''}<b className="shelf-count">{l.inStock ?? '?'} on shelf</b> · sells for {money(l.price)}</span></div>
              <label className="mini-field">Qty<TypedQty value={l.qty} max={l.inStock ?? 99999} label={`How many of #${l.live}`} onChange={q => cart.set(l.variantId, { qty: q })} /></label>
              <label className="mini-field">Live price<input inputMode="decimal" defaultValue={l.salePrice ?? ''} placeholder={l.price != null ? Number(l.price).toFixed(2) : ''} onBlur={e => { const v = e.target.value.trim(); cart.set(l.variantId, { salePrice: v === '' || Number.isNaN(Number(v)) ? null : Number(v) }) }} /></label>
              <button className="icon-btn" aria-label="Remove" onClick={() => cart.remove(l.variantId)}>×</button>
            </div>
          ))}
          {cart.lines.length > 0 && (
            <>
              <div className="row-between total-row"><span>If everything sells</span><b className="gold">{money(cart.total)}</b></div>
              <span className="eyebrow">Checkout</span>
              {forLive && targetLive ? <p className="ready-adding">Adding to <b>{targetLive.title}</b> · {liveWhen(targetLive)}</p> : lives.length === 0 ? (
                <p className="muted">No planned lives yet. <Link className="link-text" to="/calendar">Schedule one on the calendar</Link>, then come back. Your cart stays here.</p>
              ) : (
                <label>Link this cart to a live
                  <select value={target} onChange={e => setTarget(e.target.value)}>
                    {lives.map(l => <option key={l.id} value={l.id}>{l.title} · {liveWhen(l)}</option>)}
                  </select>
                </label>
              )}
              <button className="btn primary big" disabled={busy || !target} onClick={checkout}>{busy ? 'Saving…' : forLive ? 'Add these to my live' : 'Check out to this live'}</button>
              <p className="muted small">Next you'll check prices, make your poster and load your bot, one step at a time.</p>
              <button className="link-btn self-start" onClick={() => cart.clear()}>Empty cart</button>
            </>
          )}
        </div>
      </Sheet>
    </div>
  )
}

/** A quantity box you can type into (24, not 24 taps on +). Saves when you leave the box or press Enter. */
function TypedQty({ value, max, label, onChange }: { value: number; max: number; label: string; onChange: (q: number) => void }) {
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

/** Before it's in the cart: type how many (it starts at all of them), then Add to cart. */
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
