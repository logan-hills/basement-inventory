import Shortcuts from '../components/Shortcuts'
import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { loadOrders, notOnFilePlan, orderPicked, orderRemaining, orderUnits, removeNotOnFile, STATUS_LABEL, type Order } from '../lib/orders'
import { showLive } from '../lib/liveNumbers'
import Sheet from '../components/Sheet'
import { useToast } from '../lib/toast'
import { money } from '../lib/data'
import { customerMissing, nameParts } from '../lib/customers'
import { loadWaitingDrops, type WaitingDrop } from '../lib/wallWaiting'

const SORTS = {
  name: { label: 'Customer A–Z', by: (a: Order, b: Order) => (a.customer?.name ?? '~').localeCompare(b.customer?.name ?? '~', undefined, { sensitivity: 'base' }) },
  last: { label: 'Last name A–Z', by: (a: Order, b: Order) => { const x = nameParts(a.customer), y = nameParts(b.customer); return (x.last || x.first || '~').localeCompare(y.last || y.first || '~', undefined, { sensitivity: 'base' }) || x.first.localeCompare(y.first) } },
  newest: { label: 'Newest first', by: (a: Order, b: Order) => b.created_at.localeCompare(a.created_at) },
  oldest: { label: 'Oldest first', by: (a: Order, b: Order) => a.created_at.localeCompare(b.created_at) },
  most: { label: 'Most items first', by: (a: Order, b: Order) => orderUnits(b) - orderUnits(a) },
  code: { label: 'Order ID', by: (a: Order, b: Order) => a.code.localeCompare(b.code) },
} as const
type SortKey = keyof typeof SORTS

const TABS = [
  { key: 'todo', label: 'To be filled', status: ['open', 'picking'] },
  { key: 'packed', label: 'Packed', status: ['packed'] },
  { key: 'shipped', label: 'Shipped', status: ['shipped'] },
  { key: 'all', label: 'All', status: undefined },
] as const

export default function Orders() {
  const navigate = useNavigate()
  const [tab, setTab] = useState<typeof TABS[number]['key']>('todo')
  const [orders, setOrders] = useState<Order[] | null>(null)
  const [sel, setSel] = useState<Set<string>>(new Set())
  const [q, setQ] = useState('')
  const toast = useToast()
  const [cleanOpen, setCleanOpen] = useState(false)
  const [cleaning, setCleaning] = useState(false)
  const [reload, setReload] = useState(0)
  // Wall drop sales nobody has put on an order yet.
  const [waiting, setWaiting] = useState<WaitingDrop[]>([])
  useEffect(() => { loadWaitingDrops().then(setWaiting, () => setWaiting([])) }, [reload])
  // How the list is sorted. Picking and box labels follow the same order, so labels come out in the order you see.
  const [sort, setSort] = useState<SortKey>(() => { try { const v = localStorage.getItem('ordersSort') as SortKey; return v && v in SORTS ? v : 'name' } catch { return 'name' } })
  useEffect(() => { try { localStorage.setItem('ordersSort', sort) } catch { /* ignore */ } }, [sort])

  useEffect(() => {
    setOrders(null); setSel(new Set())
    const t = TABS.find(x => x.key === tab)!
    loadOrders({ status: t.status ? [...t.status] : undefined }).then(setOrders)
  }, [tab, reload])
  // Claims for Live #s that aren't in your inventory: not real sales, so they come off the orders.
  const ghost = useMemo(() => notOnFilePlan(orders ?? []), [orders])

  async function cleanUp() {
    setCleaning(true)
    try {
      const gone = await removeNotOnFile(orders ?? [])
      toast(`Removed ${ghost.hits.length} claim${ghost.hits.length === 1 ? '' : 's'} for numbers not on file${ghost.emptied.length ? `, ${ghost.emptied.length} empty order${ghost.emptied.length === 1 ? '' : 's'}` : ''}${gone ? ` and ${gone} customer${gone === 1 ? '' : 's'} with nothing else` : ''}.`, { kind: 'ok' })
      setCleanOpen(false); setReload(r => r + 1)
    } catch (e: any) { toast(e.message ?? 'That didn’t work. Try again.', { kind: 'bad' }) }
    setCleaning(false)
  }

  const shown = useMemo(() => {
    const s = q.trim().toLowerCase()
    return (orders ?? []).filter(o => !s || o.code.toLowerCase().includes(s) || (o.customer?.name ?? '').toLowerCase().includes(s) ||
      (o.customer?.handle ?? '').toLowerCase().includes(s) || (o.external_ref ?? '').toLowerCase().includes(s)).sort(SORTS[sort].by)
  }, [orders, q, sort])

  const allSel = shown.length > 0 && shown.every(o => sel.has(o.id))
  const toggle = (id: string) => setSel(s => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n })
  // Ticked orders, in the order they show on screen.
  const ids = shown.filter(o => sel.has(o.id)).map(o => o.id).concat([...sel].filter(id => !shown.some(o => o.id === id)))
  const chosen = (orders ?? []).filter(o => sel.has(o.id))
  const missingCount = chosen.filter(o => !o.customer || customerMissing(o.customer).length).length

  return (
    <div className="stack wide-gap">
      <div className="page-head">
        <div><h1>Pick and pack</h1></div>
        <div className="row-gap">
          <Link to="/orders/upload" className="btn primary">Upload live sales</Link>
        </div>
      </div>

      <Shortcuts area="orders" title="After the pick" />

      {ghost.hits.length > 0 && (
        <div className="warn-box row-between wrap-gap">
          <span><b>{ghost.hits.length} claim{ghost.hits.length === 1 ? ' is' : 's are'} for a number not on file.</b> Those Live #s aren't in your inventory, so they aren't real sales.</span>
          <button className="btn gold" onClick={() => setCleanOpen(true)}>Review and remove</button>
        </div>
      )}
      <Sheet open={cleanOpen} onClose={() => setCleanOpen(false)} title="Remove claims not on file">
        <div className="stack">
          <p className="muted">These numbers aren't in your inventory. Removing them takes them off the orders and pick list. Nothing in your stock changes.</p>
          <ul className="plain-list">
            {ghost.hits.map(({ order, line }) => (
              <li key={line.id}><b className="gold">#{line.live_number ? showLive(line.live_number) : '—'}</b> {line.description ?? ''} · {order.customer?.name ?? order.code}{line.qty > 1 ? ` ×${line.qty}` : ''}</li>
            ))}
          </ul>
          {ghost.emptied.length > 0 && <p className="small warn-text">{ghost.emptied.length} order{ghost.emptied.length === 1 ? ' has' : 's have'} nothing else in {ghost.emptied.length === 1 ? 'it' : 'them'}, so {ghost.emptied.length === 1 ? 'it goes' : 'they go'} too ({ghost.emptied.map(o => o.customer?.name ?? o.code).join(', ')}). A buyer with no other orders comes off your customer list.</p>}
          <div className="row-gap">
            <button className="btn gold big" disabled={cleaning} onClick={cleanUp}>{cleaning ? 'Removing…' : `Remove ${ghost.hits.length}`}</button>
            <button className="btn ghost big" onClick={() => setCleanOpen(false)}>Keep them</button>
          </div>
        </div>
      </Sheet>

      <div className="row-gap">
        <div className="seg" role="tablist">
          {TABS.map(t => <button key={t.key} role="tab" aria-selected={tab === t.key} className={tab === t.key ? 'on' : ''} onClick={() => setTab(t.key)}>{t.label}</button>)}
        </div>
        <input type="search" className="search grow" placeholder="Search order ID, customer or bot order #" value={q} onChange={e => setQ(e.target.value)} />
        <select value={sort} onChange={e => setSort(e.target.value as SortKey)} aria-label="Sort orders">
          {(Object.keys(SORTS) as SortKey[]).map(k => <option key={k} value={k}>{SORTS[k].label}</option>)}
        </select>
      </div>

      {sel.size > 0 && (
        <div className="action-bar">
          <span><b className="gold">{sel.size}</b> selected</span>
          <div className="row-gap">
            {tab === 'todo' && <button className="btn gold" onClick={() => navigate(`/pick?orders=${ids.join(',')}`)}>Pick {sel.size === 1 ? 'this order' : `these ${sel.size} together`}</button>}
            {tab === 'todo' && sel.size > 1 && <button className="btn outline-gold" onClick={() => navigate(`/pick?orders=${ids.join(',')}&one=1`)}>One customer at a time</button>}
            <button className="btn ghost" onClick={() => navigate(`/box-labels?ids=${ids.join(',')}`)}>Print customer labels</button>
            <button className="link-btn" onClick={() => setSel(new Set())}>Clear</button>
          </div>
          {missingCount > 0 && <span className="small warn-text">{missingCount} of these {missingCount === 1 ? 'is' : 'are'} missing a name, address or email. Open the order and tap Add details.</span>}
        </div>
      )}

      {tab === 'todo' && waiting.map(d => (
        <div key={d.id} className="card row-between wrap-gap">
          <div className="stack tight-gap grow">
            <span className="eyebrow">Wall drop</span>
            <b>{d.title}</b>
            <span className="muted">{d.pieces} piece{d.pieces === 1 ? '' : 's'} sold to {d.buyers} buyer{d.buyers === 1 ? '' : 's'}, not on an order yet.{d.nameless > 0 ? ` ${d.nameless === d.pieces ? (d.pieces === 1 ? 'It needs' : 'They need') : `${d.nameless} need${d.nameless === 1 ? 's' : ''}`} the buyer's name first.` : ''}</span>
          </div>
          <Link className="btn gold" to={`/wall-drops/${d.id}`}>{d.nameless === d.pieces ? 'Add names' : 'Make orders'}</Link>
        </div>
      ))}

      {!orders ? <div className="skeleton-list"><div /><div /><div /></div> : shown.length === 0 ? (tab === 'todo' && !orders.length && waiting.length > 0 ? null :
        <div className="empty card"><b>{orders.length ? 'No orders match that search' : tab === 'todo' ? 'Nothing to fill right now' : 'No orders here yet'}</b>
          <span className="muted">After a live, upload the sales CSV from your bot. Wall drop sales show here by themselves. Each customer gets an order with its own ID, ready to pick and pack.</span>
          <Link to="/orders/upload" className="btn primary">Upload live sales</Link>
        </div>
      ) : (
        <>
          {tab === 'todo' && sel.size === 0 && (
            <div className="row-gap">
              <button className="btn gold" onClick={() => navigate(`/pick?orders=${shown.map(o => o.id).join(',')}`)}>Pick all {shown.length} together</button>
              {shown.length > 1 && <button className="btn outline-gold" onClick={() => navigate(`/pick?orders=${shown.map(o => o.id).join(',')}&one=1`)}>One customer at a time</button>}
              <button className="btn ghost" onClick={() => navigate(`/box-labels?ids=${shown.map(o => o.id).join(',')}`)}>Print customer labels for all {shown.length}</button>
              <span className="muted small">or tick just the orders you want</span>
            </div>
          )}
          <div className="table-box">
            <table className="data-table clickable">
              <thead><tr>
                <th><input type="checkbox" aria-label="Select all" checked={allSel} onChange={() => setSel(allSel ? new Set() : new Set(shown.map(o => o.id)))} /></th>
                <th>Order ID</th><th>Customer</th><th>Items</th><th className="hide-sm">Total</th><th className="hide-sm">Live</th><th>Status</th>
              </tr></thead>
              <tbody>
                {shown.map(o => {
                  const units = orderUnits(o), picked = orderPicked(o), left = orderRemaining(o)
                  return (
                    <tr key={o.id} onClick={() => navigate(`/order/${o.code}`)}>
                      <td onClick={e => e.stopPropagation()}><input type="checkbox" aria-label={`Select ${o.code}`} checked={sel.has(o.id)} onChange={() => toggle(o.id)} /></td>
                      <td className="mono gold">{o.code}{o.live?.kind === 'wall' && <span className="chip-mini">Wall drop</span>}</td>
                      <td>{o.customer?.name ?? <span className="warn-text">No customer</span>}{o.customer && customerMissing(o.customer).length > 0 && <span className="chip-mini warn hide-sm">Needs details</span>}{o.customer?.handle && o.customer.handle !== o.customer.name ? <span className="muted hide-sm"> · {o.customer.handle}</span> : null}</td>
                      <td>{o.status === 'open' || o.status === 'picking' ? `${picked}/${units}` : units}{left === 0 && units > 0 && o.status !== 'shipped' ? ' ✓' : ''}</td>
                      <td className="hide-sm">{money(o.total)}</td>
                      <td className="hide-sm muted">{o.live_date ? new Date(o.live_date + 'T12:00').toLocaleDateString() : ''}</td>
                      <td><span className={`status-pill ${o.status}`}>{STATUS_LABEL[o.status] ?? o.status}</span></td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  )
}
