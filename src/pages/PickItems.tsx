import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import CameraScanner from '../components/CameraScanner'
import CategoryRail from '../components/CategoryRail'
import Icon from '../components/Icon'
import KeyCategories from '../components/KeyCategories'
import LineupCard from '../components/LineupCard'
import { PieceCard, ProductCard, ProductLine, ProductSheet, TypedQty, type PickTools } from '../components/PickProduct'
import ReadyBar from '../components/ReadyBar'
import Sheet from '../components/Sheet'
import StockFilters from '../components/StockFilters'
import { useCart } from '../lib/cart'
import { findUnit, money, photoUrls } from '../lib/data'
import { feedbackBad, feedbackOk, tap } from '../lib/feedback'
import { showLive } from '../lib/liveNumbers'
import { loadOrderUse, loadWallHeld } from '../lib/liveStock'
import { loadLives, liveWhen, type Live } from '../lib/lives'
import { isBinCode, normalizeBinCode } from '../lib/locations'
import { buildRacks, byLabel, GROUPS, lineup, loadHistory, NO_HISTORY, TIERS, toProducts, toSections, type GroupBy, type History, type PickSort, type RackKey, type Section, type TierKey } from '../lib/pickItems'
import { saveCategories } from '../lib/planner'
import { useSession } from '../lib/session'
import { abc } from '../lib/settings'
import { loadStock, shelfPrice, type StockRow } from '../lib/stock'
import { activeKeys, clearKey, isList, labelOf, matches, NO_FILTERS, norm, searchHit, searchText, summary, type Filters } from '../lib/stockFilters'
import { supabase } from '../lib/supabase'
import { recommend } from '../lib/themeMatch'
import { useToast } from '../lib/toast'

const SORTS: { key: PickSort; label: string }[] = [
  { key: 'newest', label: 'Newest first' }, { key: 'oldest', label: 'Oldest first' }, { key: 'sold', label: 'Best sellers' }, { key: 'margin', label: 'Best profit margin' },
  { key: 'stock', label: 'Most in stock' }, { key: 'price_lo', label: 'Price: low to high' }, { key: 'price_hi', label: 'Price: high to low' }, { key: 'name', label: 'Name A to Z' },
]
const recall = <T extends string>(key: string, ok: readonly T[], fallback: T): T => { try { const v = localStorage.getItem(key) as T; return ok.includes(v) ? v : fallback } catch { return fallback } }
const keep = (key: string, v: string) => { try { localStorage.setItem(key, v) } catch { /* private mode */ } }
/** With no groups, or inside an opened one, this many products show before "Show more". */
const PAGE = 40
/** With this many groups (bins, brands), they start closed: a tidy list to open one at a time. */
const MANY = 12

/** Step 2 of Get ready: shop your own shelves for one live. Built to stay calm with thousands of pieces. */
export default function PickItems() {
  const [params, setParams] = useSearchParams()
  const forLive = params.get('for')
  const navigate = useNavigate()
  const { shop, settings } = useSession()
  const toast = useToast()
  const cart = useCart()
  const [rows, setRows] = useState<StockRow[] | null>(null)
  const [urls, setUrls] = useState<Record<string, string>>({})
  const [history, setHistory] = useState<History>(NO_HISTORY)
  const [onLive, setOnLive] = useState<Map<string, { qty: number; price: number | null }>>(new Map())
  const [err, setErr] = useState('')
  const [q, setQ] = useState('')
  const [f, setF] = useState<Filters>(NO_FILTERS)
  const [rack, setRack] = useState<RackKey | ''>(params.get('sale') ? 'old' : '')
  const [sort, setSort] = useState<PickSort>(params.get('sale') ? 'oldest' : 'newest')
  const [group, setGroup] = useState<GroupBy>(() => recall('pickGroup', GROUPS.map(g => g.key), 'price'))
  const [view, setView] = useState<'photos' | 'list'>(() => recall('pickView', ['photos', 'list'] as const, window.matchMedia?.('(max-width: 640px)').matches ? 'list' : 'photos'))
  /** The entire list: one long page with a card for every size, for sellers who'd rather scroll it all. */
  const [whole, setWhole] = useState(() => !params.get('sale') && recall('pickWhole', ['yes', 'no'] as const, 'no') === 'yes')
  const [hidePicked, setHidePicked] = useState(false)
  const [look, setLook] = useState<string | null>(null)
  const [scanning, setScanning] = useState(false)
  const [showCart, setShowCart] = useState(false)
  /** Key categories saved on this live. Undefined = the theme decides. */
  const [keyCats, setKeyCats] = useState<string[] | undefined>(undefined)
  const [choosing, setChoosing] = useState(false)
  const [lives, setLives] = useState<Live[]>([])
  const [target, setTarget] = useState(forLive ?? '')
  const [busy, setBusy] = useState(false)
  const list = useRef<HTMLDivElement>(null)
  useEffect(() => keep('pickGroup', group), [group])
  useEffect(() => keep('pickView', view), [view])
  useEffect(() => keep('pickWhole', whole ? 'yes' : 'no'), [whole])

  useEffect(() => {
    Promise.all([loadStock(), loadOrderUse().then(u => u.promised, () => new Map<string, number>()), loadWallHeld()]).then(async ([all, promised, held]) => {
      for (const [id, n] of held) promised.set(id, (promised.get(id) ?? 0) + n)
      // Pieces sold on another live, a wall drop or the website that aren't packed yet are still on the shelf, but they're spoken for.
      const free = all.map(r => (promised.has(r.id) ? { ...r, inStock: Math.max(0, r.inStock - promised.get(r.id)!) } : r))
      setRows(free)
      // Damaged, missing or sold since it went in the cart: only what's still on the shelf can go to a live.
      const byId = new Map(free.map(r => [r.id, r.inStock]))
      let dropped = 0
      for (const l of cart.lines) {
        const left = byId.get(l.variantId) ?? 0
        if (l.qty > left) { dropped += l.qty - left; cart.set(l.variantId, { qty: left, inStock: left }) }
      }
      if (dropped) toast(`Took ${dropped} piece${dropped === 1 ? '' : 's'} out of your cart: damaged, missing or sold since you added ${dropped === 1 ? 'it' : 'them'}`, { kind: 'ok' })
      setUrls(await photoUrls([...new Set(free.filter(r => r.inStock > 0).map(r => r.item.photo).filter(Boolean) as string[])]))
    }).catch(e => { setErr(e.message); setRows([]) })
    const now = new Date(); now.setHours(0, 0, 0, 0)
    loadLives(now).then(l => setLives(l.filter(x => x.status === 'planned'))).catch(() => {})
    // Only for the quick picks and the little notes: without it, picking still works.
    loadHistory(forLive).then(setHistory).catch(() => {})
    if (forLive) supabase.from('lives').select('plan').eq('id', forLive).maybeSingle()
      .then(({ data }) => setKeyCats((data?.plan as { categories?: string[] } | null)?.categories))
    if (forLive) supabase.from('live_items').select('variant_id,qty,sale_price').eq('live_id', forLive)
      .then(({ data }) => setOnLive(new Map((data ?? []).map(i => [i.variant_id, { qty: i.qty, price: i.sale_price }]))))
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!target && lives[0]) setTarget(lives[0].id) }, [lives, target])

  const oldDays = settings.oldStockDays
  const targetLive = lives.find(l => l.id === target)
  const theme = forLive && targetLive ? targetLive.theme || targetLive.title : ''
  const all = useMemo(() => (rows ?? []).filter(r => r.inStock > 0), [rows])
  const rec = useMemo(() => (forLive && targetLive ? recommend(all, targetLive, keyCats, oldDays) : null), [all, forLive, targetLive, keyCats, oldDays])
  const racks = useMemo(() => buildRacks(all, history, rec, oldDays), [all, history, rec, oldDays])
  const activeRack = racks.find(x => x.key === rack)
  const inCart = useMemo(() => new Map(cart.lines.map(l => [l.variantId, l.qty])), [cart.lines])
  /** How many of this piece can still go in the cart: what's free, less what this live already lists. */
  const room = (r: StockRow) => Math.max(0, r.inStock - (onLive.get(r.id)?.qty ?? 0))

  const catStats = useMemo(() => {
    const m = new Map<string, { pieces: number; value: number; photo: string | null }>()
    for (const c of settings.categories) m.set(c, { pieces: 0, value: 0, photo: null })
    for (const r of all) { if (!r.item.category) continue; const x = m.get(r.item.category) ?? { pieces: 0, value: 0, photo: null }; x.pieces += r.inStock; x.value += r.inStock * shelfPrice(r); m.set(r.item.category, x) }
    return [...m].map(([name, v]) => ({ name, ...v })).sort((a, b) => abc(a.name, b.name))
  }, [all, settings.categories])
  const cat = f.category.length === 1 ? catStats.find(c => norm(c.name) === f.category[0])?.name ?? '' : f.category.length ? '__several' : ''

  const shown = useMemo(() => {
    const words = searchText(q).split(/\s+/).filter(Boolean)
    return all.filter(r => (!activeRack || activeRack.ids.has(r.id)) && matches(r, f, oldDays) && searchHit(r, words)
      && (!hidePicked || (!inCart.has(r.id) && !onLive.has(r.id))))
  }, [all, activeRack, q, f, oldDays, hidePicked, hidePicked ? inCart : null, onLive]) // eslint-disable-line react-hooks/exhaustive-deps
  // Searching looks for one thing, so the answer comes back as one short list.
  const sections = useMemo(() => toSections(shown, q.trim() ? 'none' : group, oldDays), [shown, q, group, oldDays])
  const products = useMemo(() => new Set(shown.map(r => r.item.id)).size, [shown])
  const active = activeKeys(f)
  const narrowed = active.length > 0 || !!rack || !!q || hidePicked
  // Before she narrows anything, the pieces that suit this live come first.
  const recRows = useMemo(() => (rec ? all.filter(r => rec.score.has(r.id) && r.inStock > (onLive.get(r.id)?.qty ?? 0)) : []), [rec, all, onLive])
  const showRec = !!rec && !whole && !active.length && !rack && !q

  // Tonight's table: what's in the cart plus what this live already has.
  const table = useMemo(() => {
    const byId = new Map(all.map(r => [r.id, r]))
    return lineup([
      ...cart.lines.map(l => ({ live: l.live, qty: l.qty, price: l.salePrice ?? l.price })),
      ...[...onLive].flatMap(([id, x]) => { const r = byId.get(id); return r ? [{ live: r.live_number, qty: x.qty, price: x.price ?? (r.price == null ? null : shelfPrice(r)) }] : [] }),
    ])
  }, [cart.lines, onLive, all])

  const cartLine = (r: StockRow) => ({ variantId: r.id, name: r.item.name, label: r.label, live: r.live_number, price: r.price == null ? null : shelfPrice(r), cost: r.cost, inStock: r.inStock })
  /** Puts every free piece of these in the cart. */
  function addAll(list: StockRow[], what: string) {
    const add = list.filter(r => room(r) > (inCart.get(r.id) ?? 0))
    if (!add.length) { toast('Those are already in your cart or on this live'); return }
    const n = add.reduce((s, r) => s + room(r) - (inCart.get(r.id) ?? 0), 0), was = cart.lines
    cart.fill(add.map(r => ({ line: cartLine(r), qty: room(r) })))
    tap()
    toast(`Added ${n} piece${n === 1 ? '' : 's'}: ${what}`, { kind: 'ok', undo: () => cart.restore(was) })
  }
  const tools: PickTools = {
    urls, oldDays, history, room,
    inCart: r => inCart.get(r.id) ?? 0,
    onLive: r => onLive.get(r.id)?.qty ?? 0,
    set: (r, n) => { if (inCart.has(r.id)) cart.set(r.id, { qty: n }); else cart.add(cartLine(r), n, room(r)); tap() },
    addAll: list => addAll(list, list[0].item.name),
    look: r => setLook(r.item.id),
  }

  /** On a small screen the pieces can sit below the tiles: slide down so a tap always shows what it found. */
  const reveal = () => requestAnimationFrame(() => {
    if ((list.current?.getBoundingClientRect().top ?? 0) > window.innerHeight * .55) document.querySelector('.pick-find')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  })
  function pickRack(key: RackKey | '') {
    tap()
    const next = racks.find(x => x.key === key && key !== rack)
    setRack(next?.key ?? ''); setSort(next?.sort ?? 'newest')
    if (next) reveal()
    if (params.get('sale') && next?.key !== 'old') setParams(p => { p.delete('sale'); if (!forLive) p.set('pick', '1'); return p }, { replace: true })
  }
  function showWhole(on: boolean) {
    if (rack) pickRack(''); else tap()
    if (on) { setF(NO_FILTERS); setQ(''); setHidePicked(false) }
    setWhole(on)
  }
  async function changeCats(next: string[]) {
    const was = keyCats
    setKeyCats(next)
    try { await saveCategories(forLive!, next) } catch { setKeyCats(was); toast('That didn\'t save. Check your internet and try again.', { kind: 'bad' }) }
  }
  function showTier(key: TierKey) {
    const t = TIERS.find(x => x.key === key)!
    tap(); setQ(''); setF({ ...NO_FILTERS, min: t.min, max: t.max })
    list.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }
  function showEverything() { setF(NO_FILTERS); setQ(''); setHidePicked(false); if (rack) pickRack('') }

  /** A scanned tag goes straight in the cart, so you can walk the shelves and scan. A bin label shows that bin. */
  async function onScanned(raw: string) {
    const code = raw.trim()
    if (isBinCode(code)) { setScanning(false); setRack(''); setQ(''); setF({ ...NO_FILTERS, bin: [norm(normalizeBinCode(code) ?? code)] }); feedbackOk(); return }
    let row: StockRow | undefined
    try {
      if (/^\d{4}\D+\d{3,4}$/.test(code)) {
        const live = code.slice(0, 4)
        // Free items all share #100, so the tag has to say which one it is.
        const id = showLive(live) === '100' ? (await findUnit(code))?.variant.id : undefined
        row = (rows ?? []).find(r => (id ? r.id === id : showLive(live) !== '100' && r.live_number === live))
      } else {
        const same = (rows ?? []).filter(r => r.upc && r.upc.replace(/^0+/, '') === code.replace(/^0+/, ''))
        if (same.length > 1) { setScanning(false); setQ(code); feedbackOk(); return } // one barcode, several sizes: show them all to choose from
        row = same[0]
      }
    } catch { feedbackBad(); toast('Could not look that up. Check your internet and scan again.', { kind: 'bad' }); return }
    setQ('')
    if (!row) { feedbackBad(); toast(`${code} isn't one of your tags`, { kind: 'bad' }); return }
    const name = `#${showLive(row.live_number)} ${row.item.name}${row.label !== 'One size' ? `, ${row.label}` : ''}`
    if (inCart.has(row.id)) { feedbackOk(); toast(`${name} is already in your cart`); return }
    if (!room(row)) { feedbackBad(); toast(onLive.has(row.id) ? `${name} is already on this live` : `${name} has none free to sell`, { kind: 'bad' }); return }
    feedbackOk(); addAll([row], name)
  }
  const looksScanned = (t: string) => isBinCode(t) || /^\d{4}\D+\d{3,4}$/.test(t.trim()) || /^\d{8,14}$/.test(t.trim())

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

  const lookRows = look ? all.filter(r => r.item.id === look).sort(byLabel) : []

  const recWhy = rec && (
    <div className="pick-rec-why">
      <span className="muted small">{rec.looking.length ? `Looking for: ${rec.looking.join(', ')}.${rec.near ? ' Some cost a little more, but you\'d still profit at tonight\'s price.' : ''}` : 'Choose key categories and we\'ll recommend pieces for this live.'}</span>
      <button type="button" className="link-btn" onClick={() => setChoosing(true)}>{keyCats?.length ? 'Change categories' : 'Choose categories'}</button>
    </div>
  )

  return (
    <div className="stack wide-gap pick-page">
      {forLive && <ReadyBar liveId={forLive} step="items" onNext={cart.count ? () => setShowCart(true) : () => navigate(`/lives/${forLive}/ready`)} />}
      <div className="page-head">
        <div><h1>{forLive ? "Pick what you'll sell" : 'Get ready for live'}</h1>{forLive && targetLive ? <span className="muted">Picking items for {targetLive.title}</span> : <span className="muted">Add the pieces you want to sell to your cart, then check out to a live.</span>}</div>
        <button className="btn gold pick-cart" onClick={() => setShowCart(true)}><Icon name="cart" size={18} />Cart · {cart.count}</button>
      </div>
      {err && <p className="danger-text">{err}</p>}

      <div className="pick-layout">
        <div className="stack pick-main">
          {all.length > 0 && (
            <div className="pick-mode">
              <b>{whole ? 'Entire list' : 'Shop by'}</b>
              <button type="button" className="btn ghost small" onClick={() => showWhole(!whole)}>{whole ? 'Back to quick picks' : 'View entire list'}</button>
            </div>
          )}
          {!whole && racks.length > 0 && (
            <div className="pick-racks" role="group" aria-label="Quick picks">
              {racks.map(x => (
                <button key={x.key} type="button" className={`pick-rack rack-${x.key}${rack === x.key ? ' on' : ''}`} aria-pressed={rack === x.key} onClick={() => pickRack(x.key)}>
                  <span className="pick-rack-ico"><Icon name={x.icon} size={20} /></span>
                  <span className="pick-rack-text"><b>{x.title}</b><small>{x.ids.size.toLocaleString()} Live #{x.ids.size === 1 ? '' : 's'}</small></span>
                </button>
              ))}
            </div>
          )}
          {all.length > 0 && <CategoryRail cats={catStats} active={cat} onPick={c => { setF(x => ({ ...x, category: c ? [norm(c)] : [] })); if (c) reveal() }} money={money} compact />}

          {all.length > 0 && <>
            <div className="pick-find">
              <div className="search-scan">
                <input type="search" className="search" placeholder="Search, or scan tags to add" aria-label="Search your stock, or scan tags to add them" value={q} enterKeyHint="search"
                  onChange={e => setQ(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && looksScanned(e.currentTarget.value)) { e.preventDefault(); onScanned(e.currentTarget.value) } }} />
                <button type="button" className="search-scan-btn" onClick={() => setScanning(true)} aria-label="Scan tags with the camera"><Icon name="scan" size={22} /></button>
              </div>
              <StockFilters slim rows={all} f={f} onChange={setF} oldDays={oldDays} showing={shown.length} />
            </div>
            <div className="pick-view">
              {!whole && <label>Group by<select value={group} onChange={e => setGroup(e.target.value as GroupBy)}>{GROUPS.map(g => <option key={g.key} value={g.key}>{g.label}</option>)}</select></label>}
              <label>Sort<select value={sort} onChange={e => setSort(e.target.value as PickSort)}>{rec && rec.score.size > 0 && <option value="match">Best match</option>}{SORTS.map(s => <option key={s.key} value={s.key}>{s.label}</option>)}</select></label>
              {!whole && <div className="seg" role="group" aria-label="Layout">
                <button className={view === 'photos' ? 'on' : ''} aria-pressed={view === 'photos'} onClick={() => setView('photos')}>Photos</button>
                <button className={view === 'list' ? 'on' : ''} aria-pressed={view === 'list'} onClick={() => setView('list')}>List</button>
              </div>}
              {(cart.lines.length > 0 || onLive.size > 0) && <button type="button" className={`btn small ${hidePicked ? 'gold' : 'ghost'}`} aria-pressed={hidePicked} onClick={() => { tap(); setHidePicked(!hidePicked) }}>{hidePicked ? '✓ Picked ones hidden' : 'Hide what I picked'}</button>}
              {(whole || (sections.length === 1 && !sections[0].title)) && <span className="muted small pick-total">{products.toLocaleString()} product{products === 1 ? '' : 's'}</span>}
            </div>
          </>}

          <div ref={list} className="pick-anchor" />
          {activeRack && (
            <div className="alert-card sale">
              <div><b>{activeRack.title}</b><span className="muted small">{activeRack.hint}.</span></div>
              <div className="row-gap">
                {shown.length > 0 && <button className={`btn ${shown.length > 60 ? 'outline-gold' : 'gold'}`} onClick={() => addAll(shown, activeRack.title.toLowerCase())}>Add all {shown.length}</button>}
                <button className="link-btn" onClick={() => pickRack('')}>Show everything</button>
              </div>
            </div>
          )}
          {active.length > 0 && (
            <div className="chip-list filter-chips">
              {active.flatMap(k => isList(k)
                ? f[k].map(v => <button key={k + v} className="chip-mini removable" onClick={() => setF(x => ({ ...x, [k]: x[k].filter(y => y !== v) }))}>{labelOf(all, k, v)} ×</button>)
                : [<button key={k} className="chip-mini removable" onClick={() => setF(x => clearKey(x, k))}>{summary(all, f, k, oldDays)} ×</button>])}
              <button className="link-btn small" onClick={() => setF(NO_FILTERS)}>Clear all</button>
            </div>
          )}

          {!rows ? <div className="skeleton-list"><div /><div /><div /></div> : shown.length === 0 ? (
            <div className="empty card"><b>{all.length ? 'Nothing matches' : 'Nothing on your shelves yet'}</b>
              <span className="muted">{all.length ? 'Try another quick pick, fewer filters, or another word.' : 'Receive some items first, then come back to pick.'}</span>
              {narrowed && all.length > 0 && <button className="btn outline-gold self-center" onClick={showEverything}>Show everything</button>}
              {!all.length && <Link className="btn primary self-center" to="/intake">Add an item</Link>}
            </div>
          ) : whole ? <WholeList rows={shown} sort={sort} score={rec?.score} tools={tools} /> : (
            <>
              {showRec && (
                <div className="pick-rec">
                  {recRows.length > 0
                    ? <Group s={{ key: 'rec', title: `Recommended for ${targetLive!.title}`, rows: hidePicked ? recRows.filter(r => !inCart.has(r.id)) : recRows }} sort="match" score={rec!.score} view={view} tools={tools} many={false} alone={false} onAddAll={() => addAll(recRows, 'recommended')}>{recWhy}</Group>
                    : <div><b>{rec!.score.size ? 'Every recommended piece is on this live' : `Nothing on your shelves matches ${targetLive!.title} yet`}</b>{recWhy}</div>}
                </div>
              )}
              {sections.map(s => <Group key={`${group}:${s.key}:${rack}`} s={s} sort={sort} score={rec?.score} view={view} tools={tools} many={sections.length > MANY} alone={sections.length === 1} onAddAll={() => addAll(s.rows, s.title)} />)}
            </>
          )}
        </div>

        <aside className="pick-side">
          <LineupCard table={table} theme={theme} already={[...onLive.values()].reduce((s, x) => s + x.qty, 0)} onTier={showTier} />
          {cart.lines.length > 0 && (
            <div className="card pick-basket">
              <span className="eyebrow">In your cart</span>
              {forLive && targetLive && <button className="btn primary" disabled={busy} onClick={checkout}>{busy ? 'Saving…' : `Add ${cart.count} to my live`}</button>}
              <button className={`btn ${forLive ? 'ghost' : 'gold'}`} onClick={() => setShowCart(true)}>Review cart · {cart.count}</button>
              {cart.lines.slice(-5).reverse().map(l => <div key={l.variantId} className="pick-basket-line"><b className="gold">#{showLive(l.live)}</b><span>{l.name}{l.label !== 'One size' ? `, ${l.label}` : ''}</span><b>× {l.qty}</b></div>)}
              {cart.lines.length > 5 && <span className="muted small">and {cart.lines.length - 5} more</span>}
            </div>
          )}
        </aside>
      </div>

      {cart.count > 0 && !showCart && !look && !scanning && (
        <button className="cart-fab pick-fab" onClick={() => setShowCart(true)}>Cart · {cart.count}<span> · {money(cart.total)}</span></button>
      )}

      <ProductSheet rows={lookRows} tools={tools} onClose={() => setLook(null)} />

      <Sheet open={scanning} onClose={() => setScanning(false)} title="Scan to add">
        <div className="stack">
          <p className="muted">Walk your shelves and scan one tag of each piece you want. Every one you have of that Live # goes in the cart. Scan a bin label to see what's in that bin.</p>
          {scanning && <CameraScanner onCode={onScanned} />}
          <button className="btn primary big" onClick={() => setScanning(false)}>Done · {cart.count} in cart</button>
        </div>
      </Sheet>

      <Sheet open={choosing} onClose={() => setChoosing(false)} title="What is this live about?">
        <div className="stack">
          <KeyCategories on={choosing} theme={`${targetLive?.theme ?? ''} ${targetLive?.title ?? ''}`} value={keyCats} onChange={changeCats} />
          <button className="btn primary big" onClick={() => setChoosing(false)}>Show {recRows.length} recommended</button>
        </div>
      </Sheet>

      <Sheet open={showCart} onClose={() => setShowCart(false)} title={`Your cart · ${cart.count} piece${cart.count === 1 ? '' : 's'}`} wide>
        {cart.lines.length === 0 ? <p className="muted">Your cart is empty. Tap Add on the items you want to sell.</p> : (
          <div className="stack cart-sheet">
            {forLive && targetLive ? <p className="ready-adding">Going on <b>{targetLive.title}</b> · {liveWhen(targetLive)}</p> : lives.length === 0 ? (
              <p className="muted">No planned lives yet. <Link className="link-text" to="/calendar">Schedule one on the calendar</Link>, then come back. Your cart stays here.</p>
            ) : (
              <label>Which live is this for?
                <select value={target} onChange={e => setTarget(e.target.value)}>
                  {lives.map(l => <option key={l.id} value={l.id}>{l.title} · {liveWhen(l)}</option>)}
                </select>
              </label>
            )}
            <div className="row-between">
              <span className="muted small">Change amounts or prices if you like.</span>
              <button className="link-btn cart-empty" onClick={() => { const was = cart.lines; cart.clear(); toast('Cart emptied', { undo: () => cart.restore(was) }) }}>Empty cart</button>
            </div>
            <div className="cart-lines">
              {cart.lines.slice().reverse().map(l => (
                <div key={l.variantId} className="cart-line cart-row">
                  <div className="cart-row-name"><b>{l.name}</b><span className="muted small"><b className="gold">#{showLive(l.live)}</b>{l.label !== 'One size' ? ` · ${l.label}` : ''} · {l.inStock ?? '?'} on shelf</span></div>
                  <label className="mini-field">Qty<TypedQty value={l.qty} max={l.inStock ?? 99999} label={`How many of #${showLive(l.live)}`} onChange={n => cart.set(l.variantId, { qty: n })} /></label>
                  <label className="mini-field">Live price<input inputMode="decimal" defaultValue={l.salePrice ?? ''} placeholder={l.price != null ? Number(l.price).toFixed(2) : ''} onBlur={e => { const v = e.target.value.trim(); cart.set(l.variantId, { salePrice: v === '' || Number.isNaN(Number(v)) ? null : Number(v) }) }} /></label>
                  <button className="icon-btn" aria-label={`Remove ${l.name}`} onClick={() => cart.remove(l.variantId)}>×</button>
                </div>
              ))}
            </div>
            <div className="cart-foot">
              <span><small>If it all sells</small><b className="gold">{money(cart.total)}</b></span>
              <button className="btn primary big" disabled={busy || !target} onClick={checkout}>{busy ? 'Saving…' : forLive ? `Add ${cart.count} to my live` : 'Check out to this live'}</button>
            </div>
          </div>
        )}
      </Sheet>
    </div>
  )
}

/** Every size on its own card, sizes of one product side by side. More cards load as you scroll, so thousands stay quick. */
function WholeList({ rows, sort, score, tools }: { rows: StockRow[]; sort: PickSort; score?: Map<string, number>; tools: PickTools }) {
  const pieces = useMemo(() => toProducts(rows, sort, score).flatMap(p => p.rows), [rows, sort, score])
  const [limit, setLimit] = useState(PAGE)
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!end.current) return
    const o = new IntersectionObserver(([e]) => { if (e.isIntersecting) setLimit(n => n + PAGE) }, { rootMargin: '1200px' })
    o.observe(end.current)
    return () => o.disconnect()
  }, [limit, pieces])
  return (
    <>
      <div className="shop-grid">{pieces.slice(0, limit).map(r => <PieceCard key={r.id} r={r} t={tools} />)}</div>
      {limit < pieces.length && <div ref={end} className="muted small self-center">Loading more…</div>}
    </>
  )
}

/** How many cards fit side by side, so a closed group shows whole rows and never a half-empty one. */
function useAcross(view: 'photos' | 'list') {
  const ref = useRef<HTMLDivElement>(null)
  const [n, setN] = useState(4)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const measure = () => setN(Math.max(1, getComputedStyle(el).gridTemplateColumns.split(' ').length))
    measure()
    const o = new ResizeObserver(measure); o.observe(el)
    return () => o.disconnect()
  }, [view])
  return { ref, n }
}

/** One group ("Under $10", "BIN-004"): a peek at what's inside, Add all, and See all to open it. */
function Group({ s, sort, score, view, tools, many, alone, onAddAll, children }: { s: Section; sort: PickSort; score?: Map<string, number>; view: 'photos' | 'list'; tools: PickTools; many: boolean; alone: boolean; onAddAll: () => void; children?: ReactNode }) {
  const [open, setOpen] = useState(false)
  const [limit, setLimit] = useState(PAGE)
  const { ref, n } = useAcross(view)
  const products = useMemo(() => toProducts(s.rows, sort, score), [s.rows, sort, score])
  const peek = view === 'list' ? Math.max(4, n * 2) : n >= 3 ? n : n * 2
  const full = open || alone
  const showing = full ? products.slice(0, limit) : many ? [] : products.slice(0, peek)
  const pieces = s.rows.reduce((a, r) => a + r.inStock, 0)
  const Card = view === 'photos' ? ProductCard : ProductLine
  return (
    <section className="pick-group" aria-label={s.title || 'Items'}>
      {s.title && (
        <div className="pick-group-head">
          <button type="button" className="pick-group-title" aria-expanded={full} disabled={alone} onClick={() => { tap(); setOpen(!open) }}>
            <Icon name="chevron" size={18} className={`pick-group-chev${full ? ' open' : ''}`} />
            <span><b>{s.title}</b>{s.note && <em>{s.note}</em>}<small>{products.length.toLocaleString()} product{products.length === 1 ? '' : 's'} · {pieces.toLocaleString()} pieces</small></span>
          </button>
          <button type="button" className="btn ghost small" onClick={onAddAll} aria-label={`Add everything in ${s.title}`}>Add all</button>
        </div>
      )}
      {children}
      <div ref={ref} className={view === 'photos' ? 'pick-grid' : 'pick-lines'}>{showing.map(p => <Card key={p.key} p={p} t={tools} />)}</div>
      {full
        ? products.length > limit && <button type="button" className="btn ghost self-center" onClick={() => setLimit(limit + PAGE)}>Show {Math.min(PAGE, products.length - limit)} more of {products.length - limit}</button>
        : !many && products.length > peek && <button type="button" className="btn ghost self-center" onClick={() => { tap(); setOpen(true) }}>See all {products.length}</button>}
    </section>
  )
}
