import Shortcuts from '../components/Shortcuts'
import { abc } from '../lib/settings'
import { Fragment, useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import SavedNote, { type JustSaved } from '../components/SavedNote'
import { money, photoUrls } from '../lib/data'
import { useSession } from '../lib/session'
import { loadStock, margin, shelfPrice, type StockRow } from '../lib/stock'
import StockFilters from '../components/StockFilters'
import { activeKeys, clearKey, isList, labelOf, matches, NO_FILTERS, norm, searchHit, searchText, summary, type Filters, type StockView } from '../lib/stockFilters'
import { downloadFile, toCsv } from '../lib/csv'
import { tap } from '../lib/feedback'
import CategoryRail from '../components/CategoryRail'
import Sheet from '../components/Sheet'
import DamageQtySheet, { type DamageLine } from '../components/DamageQtySheet'
import CountFixSheet from '../components/CountFixSheet'
import BulkEditSheet from '../components/BulkEditSheet'
import MoreActions from '../components/ActionSheet'
import Icon from '../components/Icon'
import StockQuickView from '../components/StockQuickView'
import MoveToBinSheet from '../components/MoveToBinSheet'
import CameraScanner from '../components/CameraScanner'
import { isBinCode, normalizeBinCode } from '../lib/locations'
import { localDay } from '../lib/dates'
import { isFree, showLive } from '../lib/liveNumbers'
import { useToast } from '../lib/toast'
import { CHANNELS, loadOnlineLink, setChannelMany, type Channel } from '../lib/onlineStore'

type Sort = 'newest' | 'oldest' | 'name' | 'name_za' | 'live' | 'price_hi' | 'price_lo' | 'stock_hi' | 'stock_lo' | 'value' | 'margin'
const SORTS: { key: Sort; label: string }[] = [
  { key: 'newest', label: 'Newest first' },
  { key: 'oldest', label: 'Oldest first' },
  { key: 'name', label: 'Name A to Z' },
  { key: 'name_za', label: 'Name Z to A' },
  { key: 'live', label: 'Live # low to high' },
  { key: 'price_hi', label: 'Price high to low' },
  { key: 'price_lo', label: 'Price low to high' },
  { key: 'stock_hi', label: 'Most in stock' },
  { key: 'stock_lo', label: 'Fewest in stock' },
  { key: 'value', label: 'Shelf value (price × stock)' },
  { key: 'margin', label: 'Best profit margin' },
]
/** Columns a seller can turn on or off in the computer list. */
type ColKey = 'price' | 'cost' | 'profit' | 'stock' | 'bin' | 'age' | 'category' | 'color' | 'supplier' | 'weight' | 'sku'
const COLS: { key: ColKey; label: string }[] = [
  { key: 'price', label: 'Price' }, { key: 'cost', label: 'Cost' }, { key: 'profit', label: 'Profit each' }, { key: 'stock', label: 'Stock' }, { key: 'bin', label: 'Bin' }, { key: 'age', label: 'Age' },
  { key: 'category', label: 'Category' }, { key: 'color', label: 'Color' }, { key: 'supplier', label: 'Supplier' }, { key: 'weight', label: 'Weight' }, { key: 'sku', label: 'SKU' },
]
const FIRST_COLS: ColKey[] = ['price', 'stock', 'bin', 'age']
const readCols = (): ColKey[] => { try { const x = JSON.parse(localStorage.getItem('invCols') ?? ''); return Array.isArray(x) ? COLS.map(c => c.key).filter(k => x.includes(k)) : FIRST_COLS } catch { return FIRST_COLS } }

/** Filters and search stay put while you open an item and come back, until the app is closed. */
const KEPT = 'invFilters'
function keptFilters(shopId?: string): { q: string; f: Filters } {
  const start = { q: '', f: { ...NO_FILTERS, stock: remember<StockView>('invStock', 'in') } }
  try { const x = JSON.parse(sessionStorage.getItem(KEPT) ?? ''); return x?.shop === shopId ? { q: x.q ?? '', f: { ...start.f, ...x.f } } : start } catch { return start }
}

const remember = <T extends string>(key: string, fallback: T): T => { try { return (localStorage.getItem(key) as T) || fallback } catch { return fallback } }
const save = (key: string, v: string) => { try { localStorage.setItem(key, v) } catch { /* private mode */ } }
/** True on phone-size screens, and keeps up when the window is resized. */
function usePhone() {
  const q = '(max-width: 640px)'
  const [on, setOn] = useState(() => typeof window !== 'undefined' && !!window.matchMedia?.(q).matches)
  useEffect(() => {
    const m = window.matchMedia?.(q); if (!m) return
    const fn = () => setOn(m.matches); m.addEventListener('change', fn); return () => m.removeEventListener('change', fn)
  }, [])
  return on
}
export default function Inventory() {
  const { settings, shop, isTeam } = useSession()
  const toast = useToast()
  const phone = usePhone()
  // Website shop: only the founder shop's owner gets Put on website / Take off website. Never team members or other sellers.
  const [hasWebsite, setHasWebsite] = useState(false)
  useEffect(() => {
    if (shop?.plan === 'founder' && !isTeam) loadOnlineLink(shop.id).then(l => setHasWebsite(!!l))
    else setHasWebsite(false)
  }, [shop?.id, shop?.plan, isTeam])
  // Just saved a new product on Receive items (no printing)? Show the green Saved note once.
  const location = useLocation()
  const go = useNavigate()
  const [justSaved, setJustSaved] = useState<JustSaved | null>(() => (location.state as { saved?: JustSaved } | null)?.saved ?? null)
  useEffect(() => { if (justSaved) go('/inventory', { replace: true, state: null }) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const [rows, setRows] = useState<StockRow[] | null>(null)
  const [urls, setUrls] = useState<Record<string, string>>({})
  const [err, setErr] = useState('')
  const [q, setQ] = useState(() => (location.search ? '' : keptFilters(shop?.id).q))
  const [sort, setSort] = useState<Sort>(() => remember('invSort', 'newest'))
  const [view, setView] = useState<'list' | 'grid'>(() => remember('invView', 'list'))
  // A bin's "Fill from Stock" link starts with a clean list; otherwise pick up where you left off.
  const [f, setF] = useState<Filters>(() => (location.search ? NO_FILTERS : keptFilters(shop?.id).f))
  const [cols, setCols] = useState<ColKey[]>(readCols)
  const [pickCols, setPickCols] = useState(false)
  const [sel, setSel] = useState<Set<string>>(new Set())
  const [damage, setDamage] = useState<DamageLine[] | null>(null)
  const [fixing, setFixing] = useState<DamageLine[] | null>(null)
  const [edit, setEdit] = useState<StockRow[] | null>(null)
  const [quickId, setQuickId] = useState<string | null>(null)
  const [scanning, setScanning] = useState(false)
  const [openOne, setOpenOne] = useState(false)
  const [moving, setMoving] = useState<StockRow[] | null>(null)
  // Coming from a bin's page ("Fill this bin from Stock"): the bin is ready and waiting in Move to bin.
  const fillBin = new URLSearchParams(location.search).get('fill')
  const fillCode = new URLSearchParams(location.search).get('code')

  useEffect(() => save('invStock', f.stock), [f.stock])
  useEffect(() => { try { sessionStorage.setItem(KEPT, JSON.stringify({ shop: shop?.id, q, f })) } catch { /* private mode */ } }, [shop?.id, q, f])
  useEffect(() => save('invCols', JSON.stringify(cols)), [cols])
  useEffect(() => save('invSort', sort), [sort])
  useEffect(() => save('invView', view), [view])

  const load = useCallback(() => {
    loadStock()
      .then(async list => {
        setRows(list)
        setUrls(await photoUrls([...new Set(list.map(r => r.item.photo).filter(Boolean) as string[])]))
      })
      .catch(e => { setErr(e.message); setRows([]) })
  }, [])
  useEffect(() => { load() }, [load])

  const all = useMemo(() => rows ?? [], [rows])
  const oldDays = settings.oldStockDays
  const shown = useMemo(() => {
    const words = searchText(q).split(/\s+/).filter(Boolean)
    const list = all.filter(r => matches(r, f, oldDays) && searchHit(r, words))
    const by: Record<Sort, (a: StockRow, b: StockRow) => number> = {
      newest: (a, b) => b.item.created_at.localeCompare(a.item.created_at),
      oldest: (a, b) => b.ageDays - a.ageDays,
      name: (a, b) => abc(a.item.name, b.item.name),
      name_za: (a, b) => abc(b.item.name, a.item.name),
      live: (a, b) => a.live_number.localeCompare(b.live_number),
      price_hi: (a, b) => (b.price ?? -1) - (a.price ?? -1),
      price_lo: (a, b) => (a.price ?? Infinity) - (b.price ?? Infinity),
      stock_hi: (a, b) => b.inStock - a.inStock,
      stock_lo: (a, b) => a.inStock - b.inStock,
      value: (a, b) => b.inStock * shelfPrice(b) - a.inStock * shelfPrice(a),
      margin: (a, b) => (margin(b) ?? -9) - (margin(a) ?? -9),
    }
    // Rank whole items by their best variation so an item's sizes and colors stay side by side.
    const rank = new Map<string, number>()
    list.slice().sort((a, b) => by[sort](a, b) || abc(a.item.name, b.item.name)).forEach((r, i) => { if (!rank.has(r.item.id)) rank.set(r.item.id, i) })
    return list.sort((a, b) => (rank.get(a.item.id)! - rank.get(b.item.id)!) || a.label.localeCompare(b.label, undefined, { numeric: true }))
  }, [all, q, f, sort, oldDays])

  const catStats = useMemo(() => {
    const m = new Map<string, { pieces: number; value: number; photo: string | null }>()
    for (const c of settings.categories) m.set(c, { pieces: 0, value: 0, photo: null })
    for (const r of all) { if (!r.item.category) continue; const x = m.get(r.item.category) ?? { pieces: 0, value: 0, photo: null }; x.pieces += r.inStock; x.value += r.inStock * shelfPrice(r); if (!x.photo && r.item.photo && urls[r.item.photo]) x.photo = urls[r.item.photo]; m.set(r.item.category, x) }
    return [...m].map(([name, v]) => ({ name, ...v })).sort((a, b) => abc(a.name, b.name))
  }, [all, settings.categories, urls])

  const quick = quickId ? all.find(r => r.id === quickId) ?? null : null
  // After a scan (or Enter) that finds exactly one piece, open it straight away.
  useEffect(() => { if (openOne && rows) { if (shown.length === 1) setQuickId(shown[0].id); setOpenOne(false) } }, [openOne, rows, shown])
  const tidy = useMemo(() => {
    const live = all.filter(r => r.inStock > 0)
    return { bin: live.filter(r => r.bins.length === 0).length, price: live.filter(r => r.price == null).length }
  }, [all])
  function onScanned(code: string) {
    setScanning(false)
    // A scan looks through everything, so a filter left on can't hide the piece in your hand.
    if (isBinCode(code)) { setQ(''); showOnly({ bin: [norm(normalizeBinCode(code) ?? code)] }) }
    else { setQ(code); setF({ ...NO_FILTERS, stock: 'all' }); setOpenOne(true) }
  }
  /** Enter in the search box: a scanned tag or bin label acts like a scan; typed words just open a single match. */
  function onTyped(text: string) {
    if (isBinCode(text) || /^\d{4}(-\d{1,4})?$/.test(text.trim())) onScanned(text.trim())
    else setOpenOne(true)
  }
  const toggle = (id: string) => { tap(); setSel(s => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n }) }
  const allShownOn = shown.length > 0 && shown.every(r => sel.has(r.id))
  const selectShown = (on: boolean) => setSel(s => { const n = new Set(s); shown.forEach(r => (on ? n.add(r.id) : n.delete(r.id))); return n })
  const picked = all.filter(r => sel.has(r.id))
  const pieces = shown.reduce((s, r) => s + r.inStock, 0)
  const value = shown.reduce((s, r) => s + r.inStock * shelfPrice(r), 0)
  const active = activeKeys(f)
  const anyFilter = active.length > 0 || !!q
  const showOnly = (patch: Partial<Filters>) => setF({ ...NO_FILTERS, ...patch })
  const cat = f.category.length === 1 ? settings.categories.find(c => norm(c) === f.category[0]) ?? catStats.find(c => norm(c.name) === f.category[0])?.name ?? '' : f.category.length ? '__several' : ''

  function exportCsv() {
    const list = picked.length ? picked : shown
    const head = ['Item name', 'Variation', 'Live #', 'In stock', 'Price', 'Sale price', 'Cost', 'Brand', 'Category', 'Condition', 'Department', 'Color', 'Material', 'Season', 'Supplier', 'Bought on', 'Weight (lb)', 'Bin code', 'Tags', 'SKU', 'UPC', 'Days in stock', 'Notes']
    const body = list.map(r => [r.item.name, r.label, r.live_number, r.inStock, r.price, r.sale_price, r.cost, r.item.brand, r.item.category, r.item.condition, r.item.department, r.item.color, r.item.material, r.item.season, r.item.supplier, r.item.purchased_on, r.weight_lb, r.bins.join(' '), r.item.tags.join('; '), r.sku, r.upc, r.ageDays, r.item.description])
    downloadFile(`inventory-${localDay()}.csv`, toCsv([head, ...body]) + '\r\n')
    // A finished action clears the ticks, so the next job starts fresh.
    if (picked.length) setSel(new Set())
  }
  /** After a bulk action on the ticked rows succeeds: untick everything and reload. */
  const doneWithSelection = () => { setSel(new Set()); load() }
  // Sales channels for the ticked pieces: each channel can stay as it is, go on, or come off.
  const [channels, setChannels] = useState<Record<Channel, 'keep' | 'on' | 'off'> | null>(null)
  /** Apply the Sales channels choices. Free items and pieces with no price never go on a channel. */
  async function applyChannels() {
    if (!channels) return
    const sellable = picked.filter(r => !isFree(r.live_number) && r.price != null && r.price > 0)
    const notes: string[] = []
    try {
      for (const c of CHANNELS) {
        const want = channels[c.k]
        if (want === 'keep') continue
        const list = want === 'on' ? sellable : picked
        const n = await setChannelMany(list.map(r => r.id), c.k, want === 'on')
        notes.push(`${n} ${want === 'on' ? 'added to' : 'taken off'} the ${c.label.toLowerCase()}`)
      }
      const skipped = picked.length - sellable.length
      if (!notes.length) { toast('Nothing to change: pick On or Off for a channel', { kind: 'bad' }); return }
      toast(`${notes.join(', ')}${skipped && Object.values(channels).includes('on') ? `. ${skipped} skipped: free or no price yet` : ''}`, { kind: 'ok' })
      setChannels(null); doneWithSelection()
    } catch (e: any) { toast(e.message ?? 'Could not change the sales channels', { kind: 'bad' }) }
  }

  const ids = [...sel].join(',')
  const price = (r: StockRow) => isFree(r.live_number) ? <span className="free-badge">🎁 FREE</span> : r.sale_price != null && r.price != null && r.sale_price < r.price
    ? <><s className="muted">{money(r.price)}</s> <b className="sale-text">{money(r.sale_price)}</b></>
    : money(r.price) || <span className="muted">—</span>

  /** One cell of the computer list, for each column the seller turned on. */
  function cell(r: StockRow, k: ColKey) {
    const none = <span className="muted">—</span>
    switch (k) {
      case 'price': return <td>{price(r)}</td>
      case 'cost': return <td>{r.cost == null ? none : money(r.cost)}</td>
      case 'profit': { const m = r.price == null || r.cost == null ? null : shelfPrice(r) - Number(r.cost); return <td>{m == null ? none : <span className={m < 0 ? 'danger-text' : 'ok-text'}>{money(m)}</span>}</td> }
      case 'stock': return <td className={r.inStock ? '' : 'muted'}>{r.inStock}</td>
      case 'bin': return <td>{r.bins.length ? <span className="muted">{r.bins.join(', ')}</span> : r.inStock ? <span className="bin-pill none">No bin</span> : none}</td>
      case 'age': return <td className={r.ageDays >= oldDays && r.inStock ? 'warn-text' : 'muted'}>{r.ageDays}d</td>
      case 'category': return <td>{r.item.category ?? none}</td>
      case 'color': return <td>{r.item.color ?? none}</td>
      case 'supplier': return <td>{r.item.supplier ?? none}</td>
      case 'weight': return <td>{r.weight_lb == null ? none : `${r.weight_lb} lb`}</td>
      case 'sku': return <td>{r.sku ?? none}</td>
    }
  }

  return (
    <div className="stack inv">
      <div className="page-head">
        <div><h1>Inventory</h1></div>
        <div className="page-actions">
          <MoreActions label={phone ? '' : 'More'} className={phone ? 'btn ghost icon-only' : 'btn ghost'} title="More for your stock" items={[
            { label: 'Scan a tag or bin', hint: 'Look up an item, or put items away', icon: 'scan', to: '/scan' },
            { label: 'Bulk upload a CSV', hint: 'Add lots of items at once from a spreadsheet', icon: 'upload', to: '/receive/bulk' },
            { label: 'Download this list', hint: `A spreadsheet of the ${shown.length} variation${shown.length === 1 ? '' : 's'} showing now`, icon: 'download', onClick: exportCsv, disabled: !shown.length },
            { label: 'Print bin labels', hint: 'Labels for your shelves and bins', icon: 'print', to: '/bin-labels' },
          ]} />
          <Link to="/intake" className="btn primary"><Icon name="plus" size={18} />{phone ? 'Add' : 'Add item'}</Link>
        </div>
      </div>
      {justSaved && <SavedNote saved={justSaved} onClose={() => setJustSaved(null)} />}
      <Shortcuts area="stock" title="Your stock tools" slim />
      {all.length > 0 && <CategoryRail cats={catStats} active={cat} onPick={c => setF(x => ({ ...x, category: c ? [norm(c)] : [] }))} money={money} compact={phone} />}

      <div className="search-scan">
        <input type="search" className="search" placeholder={phone ? 'Search or scan a tag' : 'Search name, Live #, brand, color, bin… or scan a tag'} value={q}
          onChange={e => setQ(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') onTyped(e.currentTarget.value) }} aria-label="Search inventory" enterKeyHint="search" />
        <button type="button" className="search-scan-btn" onClick={() => setScanning(true)} aria-label="Scan a tag with the camera"><Icon name="scan" size={22} /></button>
      </div>
      {all.length > 0 && <StockFilters rows={all} f={f} onChange={setF} oldDays={oldDays} showing={shown.length} />}
      {active.length > 0 && (
        <div className="chip-list filter-chips">
          {active.flatMap(k => isList(k)
            ? f[k].map(v => <button key={k + v} className="chip-mini removable" onClick={() => setF(x => ({ ...x, [k]: x[k].filter(y => y !== v) }))}>{labelOf(all, k, v)} ×</button>)
            : [<button key={k} className="chip-mini removable" onClick={() => setF(x => clearKey(x, k))}>{summary(all, f, k, oldDays)} ×</button>])}
          <button className="link-btn small" onClick={() => setF(NO_FILTERS)}>Clear all</button>
        </div>
      )}
      {all.length > 0 && (
        <div className="sort-quick">
          <span className="label-text">Sort</span>
          <div className="seg" role="group" aria-label="Sort the list">
            <button className={sort === 'newest' ? 'on' : ''} aria-pressed={sort === 'newest'} onClick={() => setSort('newest')}>Last added</button>
            <button className={sort === 'name' ? 'on' : ''} aria-pressed={sort === 'name'} onClick={() => setSort('name')}>A to Z</button>
          </div>
          <select className={`sort-more${sort !== 'newest' && sort !== 'name' ? ' on' : ''}`} aria-label="More ways to sort" value={sort === 'newest' || sort === 'name' ? '' : sort} onChange={e => setSort((e.target.value || 'newest') as Sort)}>
            <option value="">More sorts</option>
            {SORTS.filter(x => x.key !== 'newest' && x.key !== 'name').map(x => <option key={x.key} value={x.key}>{x.label}</option>)}
          </select>
          <div className="seg sort-layout" role="group" aria-label="Layout">
            <button className={view === 'list' ? 'on' : ''} aria-pressed={view === 'list'} onClick={() => setView('list')}>List</button>
            <button className={view === 'grid' ? 'on' : ''} aria-pressed={view === 'grid'} onClick={() => setView('grid')}>Photos</button>
          </div>
          {!phone && view === 'list' && <button type="button" className="btn ghost small" onClick={() => setPickCols(true)}>Columns</button>}
        </div>
      )}

      {fillBin && (
        <div className="card fill-bin-note">
          <span><Icon name="box" size={20} /> <b>Filling {fillCode ?? 'your bin'}.</b> Tick the pieces that go in it (use <b>Select all</b> or a filter like <i>Not in a bin</i>), then tap <b>Move to bin</b>.</span>
          <Link className="link-btn" to="/inventory">Stop</Link>
        </div>
      )}

      {!anyFilter && (tidy.bin > 0 || tidy.price > 0) && (
        <div className="tidy-line">
          <span className="tidy-label"><Icon name="sparkle" size={18} />Tidy up</span>
          {tidy.bin > 0 && <button className="tidy-chip" onClick={() => showOnly({ missing: ['bin'] })}>{tidy.bin} need{tidy.bin === 1 ? 's' : ''} a bin</button>}
          {tidy.price > 0 && <button className="tidy-chip" onClick={() => showOnly({ missing: ['price'] })}>{tidy.price} need{tidy.price === 1 ? 's' : ''} a price</button>}
        </div>
      )}

      {err && <p className="danger-text">{err}</p>}
      {!rows ? <div className="skeleton-list"><div /><div /><div /></div> : shown.length === 0 ? (
        <div className="empty card"><b>{all.length ? 'Nothing matches' : 'No inventory yet'}</b>
          <span className="muted">{all.length ? 'Try fewer filters, another word, or a 4-digit Live Number.' : 'Receive your first item to get Live Numbers and tags.'}</span>
          {all.length > 0 && anyFilter && <button className="btn outline-gold self-center" onClick={() => { setF({ ...NO_FILTERS, stock: 'all' }); setQ('') }}>Show everything</button>}
          {!all.length && <div className="row-gap"><Link to="/intake" className="btn primary">Add an item</Link><Link to="/receive/bulk" className="btn outline-gold">Bulk upload CSV</Link></div>}
        </div>
      ) : (
        <>
          <div className="row-between inv-summary">
            <label className="check-line"><input type="checkbox" checked={allShownOn} onChange={e => selectShown(e.target.checked)} /> Select all {shown.length}</label>
            <span className="muted small">{pieces} piece{pieces === 1 ? '' : 's'} · {money(value)}{phone ? '' : ' on the shelf'}</span>
          </div>

          {view === 'list' && phone ? (
            <ul className="inv-cards">
              {shown.map(r => (
                <li key={r.id} className={`inv-rowcard${sel.has(r.id) ? ' selected' : ''}${r.inStock ? '' : ' out'}`}>
                  <button className="inv-rowcard-check" aria-pressed={sel.has(r.id)} aria-label={`Select #${showLive(r.live_number)}`} onClick={() => toggle(r.id)}>{sel.has(r.id) ? '✓' : ''}</button>
                  <button className="inv-rowcard-main" onClick={() => setQuickId(r.id)}>
                    <span className="inv-rowcard-photo">{r.item.photo && urls[r.item.photo] ? <img src={urls[r.item.photo]} alt="" /> : <Icon name="tag" size={22} />}</span>
                    <span className="inv-rowcard-text">
                      <span className="inv-rowcard-top"><span className="inv-rowcard-live">#{showLive(r.live_number)}</span><span className="inv-rowcard-price">{r.price == null ? <span className="no-price">No price</span> : price(r)}</span></span>
                      <b>{r.item.name}</b>
                      {([r.label !== 'One size' ? r.label : '', r.item.brand].filter(Boolean).join(' · ')) && <span className="muted small">{[r.label !== 'One size' ? r.label : '', r.item.brand].filter(Boolean).join(' · ')}</span>}
                      <span className="inv-rowcard-meta"><span className={`stock-pill${r.inStock ? '' : ' out'}`}>{r.inStock ? `${r.inStock} in stock` : 'Sold out'}</span><span className={`bin-pill${r.bins.length ? '' : ' none'}`}>{r.bins.length ? r.bins[0] + (r.bins.length > 1 ? ` +${r.bins.length - 1}` : '') : r.inStock ? 'No bin' : ''}</span></span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : view === 'list' ? (
            <div className="table-box">
              <table className="data-table clickable inv-table">
                <thead><tr>
                  <th className="check-col"><input type="checkbox" aria-label="Select all shown" checked={allShownOn} onChange={e => selectShown(e.target.checked)} /></th>
                  <th>Item</th><th>Live #</th>{COLS.filter(c => cols.includes(c.key)).map(c => <th key={c.key}>{c.label}</th>)}
                </tr></thead>
                <tbody>
                  {shown.map(r => (
                    <tr key={r.id} className={sel.has(r.id) ? 'selected' : ''} onClick={() => setQuickId(r.id)} tabIndex={0} onKeyDown={e => { if (e.key === 'Enter') setQuickId(r.id) }}>
                      <td className="check-col" onClick={e => { e.stopPropagation(); toggle(r.id) }}><input type="checkbox" aria-label={`Select #${showLive(r.live_number)}`} checked={sel.has(r.id)} onChange={() => {}} /></td>
                      <td>
                        <div className="cell-item">
                          <span className="mini-photo">{r.item.photo && urls[r.item.photo] ? <img src={urls[r.item.photo]} alt="" /> : null}</span>
                          <div className="cell-item-text">
                            <b>{r.item.name}</b>
                            <span className="muted small">{[r.label !== 'One size' ? r.label : '', r.item.brand, r.item.condition].filter(Boolean).join(' · ') || r.item.category || ''}</span>
                          </div>
                        </div>
                      </td>
                      <td className="gold strong">{showLive(r.live_number)}</td>
                      {cols.map(k => <Fragment key={k}>{cell(r, k)}</Fragment>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="inv-grid">
              {shown.map(r => (
                <div key={r.id} className={`inv-card ${sel.has(r.id) ? 'selected' : ''}`}>
                  <button className="inv-card-check" aria-pressed={sel.has(r.id)} aria-label={`Select #${showLive(r.live_number)}`} onClick={() => toggle(r.id)}>{sel.has(r.id) ? '✓' : ''}</button>
                  <button type="button" onClick={() => setQuickId(r.id)} className="inv-card-link">
                    <span className="inv-card-photo">{r.item.photo && urls[r.item.photo] ? <img src={urls[r.item.photo]} alt="" /> : <span className="muted small">No photo</span>}</span>
                    <span className="inv-card-live">#{showLive(r.live_number)}</span>
                    <b className="inv-card-name">{r.item.name}</b>
                    <span className="muted small">{r.label !== 'One size' ? r.label : (r.item.brand ?? '')}</span>
                    <span className="row-between"><span>{price(r)}</span><span className={r.inStock ? 'small' : 'muted small'}>{r.inStock} in stock</span></span>
                  </button>
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {sel.size > 0 && (
        <div className="action-bar floating inv-actions">
          <span><b className="gold">{sel.size}</b> selected{sel.size < shown.length && !allShownOn ? <> · <button className="link-btn" onClick={() => selectShown(true)}>Select all {shown.length}</button></> : null} · <button className="link-btn" onClick={() => setSel(new Set())}>Clear</button></span>
          <div className="row-gap">
            <button className={`btn ${fillBin ? 'gold' : 'outline-gold'}`} onClick={() => setMoving(picked)}><Icon name="box" size={18} />Move to bin</button>
            <Link className={`btn ${fillBin ? 'outline-gold' : 'gold'}`} to={`/labels?variants=${ids}`}><Icon name="print" size={18} />Print tags</Link>
            <button className="btn outline-gold" onClick={() => setEdit(picked)}>Edit {sel.size > 1 ? 'all' : 'it'}</button>
            <MoreActions title={`${sel.size} selected`} items={[
              { label: 'Print yellow sale tags', hint: 'Tags that show the sale price', icon: 'tag', tone: 'sale', to: `/labels?variants=${ids}&style=sale` },
              ...(hasWebsite ? [
                { label: 'Sales channels', hint: 'Website shop, VIP store, or both', icon: 'cart', onClick: () => setChannels({ web: 'keep', vip: 'keep' }) },
              ] : []),
              { label: 'Download as a spreadsheet', hint: 'A CSV of just these items', icon: 'download', onClick: exportCsv },
              { label: 'Fix the count', hint: 'Type how many you really have. Never counts as damage', icon: 'audit', onClick: () => setFixing(picked.map(r => ({ variantId: r.id, itemId: r.item.id, name: r.item.name, label: r.label, live: r.live_number, inStock: r.inStock }))) },
              { label: 'Damage out', hint: 'Take broken or missing pieces out of stock', icon: 'damaged', tone: 'danger', onClick: () => setDamage(picked.map(r => ({ variantId: r.id, itemId: r.item.id, name: r.item.name, label: r.label, live: r.live_number, inStock: r.inStock }))) },
            ]} />
          </div>
        </div>
      )}

      <Sheet open={!!channels} onClose={() => setChannels(null)} title={`Sales channels · ${picked.length} selected`}>
        {channels && <div className="stack">
          <p className="muted">Choose where these pieces sell. Pick one channel, or both.</p>
          {CHANNELS.map(c => (
            <div key={c.k} className="sheet-section"><span className="sheet-label">{c.label}</span>
              <span className="muted small">{c.hint}</span>
              <div className="chips">
                {([['keep', 'Leave as is'], ['on', 'Sell here'], ['off', 'Stop selling here']] as const).map(([k, l]) => (
                  <button key={k} className={`chip ${channels[c.k] === k ? 'on' : ''}`} aria-pressed={channels[c.k] === k} onClick={() => setChannels(x => x && { ...x, [c.k]: k })}>{l}</button>))}
              </div>
            </div>
          ))}
          <button className="btn primary big" onClick={applyChannels}>Save sales channels</button>
        </div>}
      </Sheet>

      <Sheet open={pickCols} onClose={() => setPickCols(false)} title="Choose your columns">
        <div className="stack">
          <p className="muted small">Tick what you want to see in the list. The app remembers it on this computer.</p>
          <div className="filter-options">
            {COLS.map(c => { const on = cols.includes(c.key); return <button key={c.key} type="button" className={`filter-option${on ? ' on' : ''}`} aria-pressed={on} onClick={() => setCols(x => COLS.map(k => k.key).filter(k => (k === c.key ? !on : x.includes(k))))}><span className="filter-tick">{on ? '✓' : ''}</span><b>{c.label}</b></button> })}
          </div>
          <div className="filter-foot"><button type="button" className="btn ghost" onClick={() => setCols(FIRST_COLS)}>Start over</button><button type="button" className="btn primary" onClick={() => setPickCols(false)}>Done</button></div>
        </div>
      </Sheet>
      <DamageQtySheet lines={damage} onClose={() => setDamage(null)} onChanged={doneWithSelection} />
      <CountFixSheet lines={fixing} onClose={() => setFixing(null)} onChanged={doneWithSelection} />
      <MoveToBinSheet rows={moving} presetBin={fillBin} onClose={() => setMoving(null)}
        onDone={() => { setMoving(null); doneWithSelection() }} />
      <BulkEditSheet rows={edit} onClose={() => setEdit(null)} onChanged={doneWithSelection} />
      <StockQuickView row={quick} photo={quick?.item.photo ? urls[quick.item.photo] : undefined} onClose={() => setQuickId(null)} onChanged={load}
        onFix={r => { setQuickId(null); setFixing([{ variantId: r.id, itemId: r.item.id, name: r.item.name, label: r.label, live: r.live_number, inStock: r.inStock }]) }}
        onDamage={r => { setQuickId(null); setDamage([{ variantId: r.id, itemId: r.item.id, name: r.item.name, label: r.label, live: r.live_number, inStock: r.inStock }]) }} />
      <Sheet open={scanning} onClose={() => setScanning(false)} title="Scan a tag or bin">
        <div className="stack">
          <p className="muted">Point your camera at a Live # tag to open it, or at a bin label to see what's inside.</p>
          {scanning && <CameraScanner onCode={onScanned} />}
        </div>
      </Sheet>
    </div>
  )
}
