import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useToast } from '../lib/toast'
import { feedbackOk } from '../lib/feedback'
import { batchesOf, boxCodeOf, loadOpenBoxes, orderUnits, loadOrders, type OpenBox, type Order } from '../lib/orders'
import { downloadFile, toCsv } from '../lib/csv'
import { localDay } from '../lib/dates'
import { auditedWhen, isClean, loadBoxAudits, type LastBoxAudit } from '../lib/boxAudit'

export default function Shipping() {
  const toast = useToast()
  const [tab, setTab] = useState<'ready' | 'shipped'>('ready')
  const [orders, setOrders] = useState<Order[] | null>(null)
  const [weights, setWeights] = useState<Record<string, number | null>>({})
  const [tracking, setTracking] = useState<Record<string, string>>({})
  const [sel, setSel] = useState<Set<string>>(new Set())
  const [audits, setAudits] = useState<Record<string, LastBoxAudit>>({})
  const [boxes, setBoxes] = useState<Map<string, OpenBox>>(new Map())

  const load = useCallback(async () => {
    setOrders(null); setSel(new Set())
    const list = await loadOrders({ status: tab === 'ready' ? ['packed'] : ['shipped'] })
    setOrders(tab === 'shipped' ? list.slice(0, 100) : list)
    if (tab === 'ready') { loadBoxAudits().then(setAudits); loadOpenBoxes(list.map(o => o.customer?.id)).then(setBoxes) }
    const vids = [...new Set(list.flatMap(o => o.lines.map(l => l.variant_id).filter(Boolean)))] as string[]
    const data: any[] = []
    for (const some of batchesOf(vids)) data.push(...((await supabase.from('variants').select('id,weight_lb').in('id', some)).data ?? []))
    const w = new Map(data.map((v: any) => [v.id, v.weight_lb]))
    const out: Record<string, number | null> = {}
    for (const o of list) {
      let total = 0, known = true
      for (const l of o.lines) { const per = l.variant_id ? w.get(l.variant_id) : null; if (per == null) known = false; else total += Number(per) * (l.picked || l.qty) }
      out[o.id] = known ? total : (total || null)
    }
    setWeights(out)
  }, [tab])
  useEffect(() => { load() }, [load])

  const list = orders ?? []
  // One box per customer until it ships: her packed orders from different lives ship together, under her one label.
  const groups = useMemo(() => {
    if (tab !== 'ready') return list.map(o => ({ o, all: [o], code: o.code }))
    const by = new Map<string, Order[]>()
    for (const o of list) { const k = o.customer?.id ?? o.id; by.set(k, [...(by.get(k) ?? []), o]) }
    return [...by.values()].map(all => {
      const sorted = [...all].sort((a, b) => a.created_at.localeCompare(b.created_at))
      return { o: sorted[0], all: sorted, code: boxCodeOf(sorted[0], boxes) }
    }).sort((a, b) => list.indexOf(a.o) - list.indexOf(b.o))
  }, [list, tab, boxes])
  type Group = (typeof groups)[number]
  const chosen = useMemo(() => groups.filter(g => sel.has(g.o.id)), [groups, sel])
  const gUnits = (g: Group) => g.all.reduce((n, o) => n + orderUnits(o), 0)
  const gWeight = (g: Group) => g.all.reduce((n, o) => n + (weights[o.id] ?? 0), 0)
  /** Items of hers still being picked from another live (they'd need a second box if you ship now). */
  const stillPicking = (g: Group) => { const b = g.o.customer ? boxes.get(g.o.customer.id) : undefined; return b ? b.orderIds.filter(id => !g.all.some(o => o.id === id)).length : 0 }

  function pirateShipCsv() {
    const use = chosen.length ? chosen : groups
    const rows = [['Order ID', 'Name', 'Address', 'Address Line 2', 'City', 'State', 'Zipcode', 'Country', 'Email', 'Phone', 'Pounds', 'Ounces', 'Items'],
      ...use.map(g => {
        const c = g.o.customer, lb = gWeight(g)
        const whole = Math.floor(lb), oz = Math.round((lb - whole) * 16 * 10) / 10
        return [g.code, c?.name, c?.address1, c?.address2, c?.city, c?.state, c?.zip, c?.country || 'US', c?.email, c?.phone, lb ? whole : '', lb ? oz : '', gUnits(g)]
      })]
    downloadFile(`pirate-ship-${localDay()}.csv`, toCsv(rows) + '\r\n')
  }

  async function ship(g: Group) {
    const t = (tracking[g.o.id] ?? '').trim()
    if (!t) return
    const ids = g.all.map(o => o.id)
    const { error } = await supabase.from('orders').update({ status: 'shipped', tracking: t, updated_at: new Date().toISOString() }).in('id', ids)
    if (error) { toast(error.message, { kind: 'bad' }); return }
    await supabase.from('units').update({ status: 'shipped' }).in('order_id', ids)
    feedbackOk()
    setOrders(l => (l ?? []).filter(x => !ids.includes(x.id)))
    toast(`${g.code} shipped${ids.length > 1 ? ` (${ids.length} lives, one box)` : ''}`, { kind: 'ok', undo: async () => { await supabase.from('orders').update({ status: 'packed' }).in('id', ids); await supabase.from('units').update({ status: 'packed' }).in('order_id', ids); load() } })
  }

  const missingAddr = groups.filter(g => !g.o.customer?.address1 || !g.o.customer?.zip).length

  return (
    <div className="stack wide-gap">
      <div className="page-head">
        <div><h1>Shipping</h1></div>
        {tab === 'ready' && (
          <div className="row-gap">
            <Link className="btn outline-gold" to="/box-audit">Box audit</Link>
            <button className="btn primary" disabled={!list.length} onClick={pirateShipCsv}>Download for Pirate Ship{chosen.length ? ` (${chosen.length})` : ''}</button>
          </div>
        )}
      </div>
      <div className="seg" role="tablist">
        <button role="tab" aria-selected={tab === 'ready'} className={tab === 'ready' ? 'on' : ''} onClick={() => setTab('ready')}>Ready to ship</button>
        <button role="tab" aria-selected={tab === 'shipped'} className={tab === 'shipped' ? 'on' : ''} onClick={() => setTab('shipped')}>Shipped</button>
      </div>
      {tab === 'ready' && (
        <ol className="how-list muted small">
          <li>Download the file and import it at Pirate Ship (Ship → Import Spreadsheet). Weights come from each item's weight.</li>
          <li>Buy the labels there, then paste each tracking number here and tap Shipped.</li>
          <li>Nervous about a box? Tap Audit box first (optional) to scan what's inside before you tape it.</li>
        </ol>
      )}
      {tab === 'ready' && missingAddr > 0 && <p className="warn-box">{missingAddr} order{missingAddr === 1 ? ' is' : 's are'} missing an address. Open the order to check it.</p>}

      {!orders ? <div className="skeleton-list"><div /><div /></div> : groups.length === 0 ? (
        <div className="empty card"><b>{tab === 'ready' ? 'Nothing waiting to ship' : 'Nothing shipped yet'}</b><span className="muted">Orders show up here once every item is picked into its box.</span><Link to="/orders" className="btn ghost">Pick and pack</Link></div>
      ) : (
        <div className="stack">
          {groups.map(g => { const o = g.o; const code = g.code; const units = gUnits(g); const lb = tab === 'ready' ? gWeight(g) : weights[o.id]; const more = tab === 'ready' ? stillPicking(g) : 0; return (
            <div key={o.id} className="card ship-row">
              {tab === 'ready' && <input type="checkbox" aria-label={`Select ${o.code}`} checked={sel.has(o.id)} onChange={() => setSel(s => { const n = new Set(s); if (n.has(o.id)) n.delete(o.id); else n.add(o.id); return n })} />}
              <div className="hit-text grow">
                <Link to={`/order/${o.code}`} className="mono gold">{code}</Link>
                <b>{o.customer?.name ?? '—'}</b>
                {g.all.length > 1 && <span className="muted small">One box, {g.all.length} lives: {g.all.map(x => x.code).join(' + ')}</span>}
                {more > 0 && <span className="warn-text small">She still has {more === 1 ? 'an order' : `${more} orders`} from another live being picked. Ship now and that gets a new box and label, or wait and ship together.</span>}
                {tab === 'ready' && (() => {
                  const a = audits[code] ?? audits[o.code]
                  if (!a) return <Link className="ship-audit todo self-start" to={`/box-audit/${code}`}>Audit box (optional)</Link>
                  return <Link className={`ship-audit self-start ${isClean(a) ? '' : 'warn'}`} to={`/box-audit/${code}`}>{isClean(a) ? `✓ Box audited · ${auditedWhen(a.at).replace('Audited ', '')}` : `! Audit found ${a.result.missing ?? 0} missing, ${a.result.extra ?? 0} extra · audit again`}</Link>
                })()}
                <span className="muted small">{[o.customer?.city, o.customer?.state].filter(Boolean).join(', ') || 'No address'} · {units} item{units === 1 ? '' : 's'}{lb ? ` · ${lb.toFixed(1)} lb` : ''}</span>
              </div>
              {tab === 'ready' ? (
                <form className="input-suffix ship-track" onSubmit={e => { e.preventDefault(); ship(g) }}>
                  <input placeholder="Tracking number" value={tracking[o.id] ?? ''} onChange={e => setTracking(t => ({ ...t, [o.id]: e.target.value }))} />
                  <button className="btn primary small" disabled={!(tracking[o.id] ?? '').trim()}>Shipped</button>
                </form>
              ) : <span className="mono muted small">{o.tracking}</span>}
            </div>
          ) })}
        </div>
      )}
    </div>
  )
}
