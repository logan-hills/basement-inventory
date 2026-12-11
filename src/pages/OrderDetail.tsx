import { useCallback, useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useToast } from '../lib/toast'
import FreeChooser from '../components/FreeChooser'
import { addressLines, isOpenFreeLine, lineRemaining, unchooseFreeItem, loadOrderByCode, orderRemaining, STATUS_LABEL, type Order, type OrderLine } from '../lib/orders'
import { money } from '../lib/data'
import { isFree, showLive } from '../lib/liveNumbers'
import CustomerEditor from '../components/CustomerEditor'
import { addressBlock, customerMissing } from '../lib/customers'
import BuyLabel from '../components/BuyLabel'
import { useSession } from '../lib/session'
import { loadLabels, serviceName, trackingUrl, voidLabel, type ShipLabel } from '../lib/shipping'

export default function OrderDetail() {
  const { code } = useParams()
  const toast = useToast()
  const [order, setOrder] = useState<Order | null | undefined>(undefined)
  const [units, setUnits] = useState<any[]>([])
  const [tracking, setTracking] = useState('')
  const [choosing, setChoosing] = useState<OrderLine | null>(null)
  const [editCust, setEditCust] = useState(false)
  const { shop } = useSession()
  const [labels, setLabels] = useState<ShipLabel[]>([])
  const [weightLb, setWeightLb] = useState<number | null>(null)
  const [buying, setBuying] = useState<'out' | 'return' | null>(null)

  const load = useCallback(async () => {
    const o = await loadOrderByCode(code!)
    setOrder(o)
    setTracking(o?.tracking ?? '')
    if (o) {
      const { data } = await supabase.from('units').select('id,tag_code,order_line_id,status').eq('order_id', o.id).order('tag_code')
      setUnits(data ?? [])
      setLabels(await loadLabels([o.id]))
      // Package weight starts from the saved item weights (the seller can change it before buying).
      const vids = [...new Set(o.lines.map(l => l.variant_id).filter(Boolean))] as string[]
      const { data: vs } = vids.length ? await supabase.from('variants').select('id,weight_lb').in('id', vids) : { data: [] }
      const w = new Map((vs ?? []).map((v: any) => [v.id, Number(v.weight_lb) || 0]))
      setWeightLb(o.lines.reduce((sum, l) => sum + (l.variant_id ? (w.get(l.variant_id) ?? 0) : 0) * (l.picked || l.qty), 0) || null)
    }
  }, [code])
  useEffect(() => { load() }, [load])

  async function setStatus(status: string, extra: Record<string, unknown> = {}) {
    if (!order) return
    const { error } = await supabase.from('orders').update({ status, updated_at: new Date().toISOString(), ...extra }).eq('id', order.id)
    if (error) { toast(error.message, { kind: 'bad' }); return }
    if (status === 'shipped') await supabase.from('units').update({ status: 'shipped' }).eq('order_id', order.id)
    toast(`Order ${order.code}: ${STATUS_LABEL[status]}`, { kind: 'ok' })
    load()
  }

  async function customerSaved(saved: Record<string, any>) {
    // A brand-new customer gets tied to this order.
    if (order && !order.customer && saved.id) {
      const { error } = await supabase.from('orders').update({ customer_id: saved.id }).eq('id', order.id)
      if (error) toast(error.message, { kind: 'bad' })
    }
    setEditCust(false)
    load()
  }

  async function copyAddress() {
    if (!order?.customer) return
    try { await navigator.clipboard.writeText(addressBlock(order.customer, addressLines(order.customer))); toast('Address copied. Paste it into Pirate Ship.', { kind: 'ok' }) }
    catch { toast('Couldn’t copy on this device. Press and hold the address to copy it.', { kind: 'bad' }) }
  }

  async function voidIt(l: ShipLabel) {
    if (!window.confirm(`Void this ${serviceName(l.carrier, l.service)} label? Only do this if it hasn't been mailed. The postage goes back to your shipping wallet (the carrier can take up to a few weeks).`)) return
    try { const r = await voidLabel(shop?.id, l.id); toast(r.status === 'voided' ? 'Label voided. Postage is on its way back to your wallet.' : 'Void requested. The carrier confirms it in a few days.', { kind: 'ok' }); load() }
    catch (e: any) { toast(e.message, { kind: 'bad' }) }
  }

  if (order === undefined) return <p className="muted">Loading…</p>
  if (order === null) return <div className="empty card"><b>No order with ID {code}</b><Link to="/orders" className="btn ghost">All orders</Link></div>

  const left = orderRemaining(order)
  const c = order.customer

  return (
    <div className="stack wide-gap">
      <Link to="/orders" className="back-link">‹ Orders</Link>
      <div className="page-head">
        <div><span className="eyebrow">Order · {order.live_date ? `Live ${new Date(order.live_date + 'T12:00').toLocaleDateString()}` : 'Live sale'}{order.external_ref ? ` · Bot #${order.external_ref}` : ''}</span><h1 className="mono">{order.code}</h1></div>
        <div className="row-gap">
          <span className={`status-pill ${order.status}`}>{STATUS_LABEL[order.status]}</span>
          <Link className="btn ghost" to={`/box-labels?ids=${order.id}`}>Print box label</Link>
          <Link className="btn ghost" to={`/order/${order.code}/receipt`}>Print receipt</Link>
          {left > 0 && order.status !== 'cancelled' && <Link className="btn gold" to={`/pick?orders=${order.id}`}>Pick this order</Link>}
        </div>
      </div>

      <CustomerEditor open={editCust} customer={c} onClose={() => setEditCust(false)} onSaved={customerSaved} />
      <FreeChooser line={choosing} buyer={c?.name ?? 'this buyer'} onClose={() => setChoosing(null)} onChosen={() => { setChoosing(null); load() }} />

      <div className="detail-layout">
        <div className="stack">
          <div className="card stack">
            <span className="eyebrow">Items · {left === 0 ? 'all picked' : `${left} left to pick`}</span>
            {order.lines.map(l => {
              const tags = units.filter(u => u.order_line_id === l.id)
              const rem = lineRemaining(l)
              if (isOpenFreeLine(l)) return (
                <div key={l.id} className="order-line free-line">
                  <span className="live-num small-live">#100</span>
                  <div className="hit-text grow">
                    <b>🎁 Free item{l.qty > 1 ? ` × ${l.qty}` : ''}</b>
                    <span className="muted small">Watch the replay to see which free piece they won, then choose it here.</span>
                  </div>
                  <button className="btn gold" onClick={() => setChoosing(l)}>Choose the free item</button>
                </div>
              )
              return (
                <div key={l.id} className="order-line">
                  <span className={l.variant ? 'live-num small-live' : 'live-num small-live danger-text'}>#{l.live_number ? showLive(l.live_number) : '—'}</span>
                  <div className="hit-text grow">
                    <b>{l.variant ? `${l.variant.item.name} · ${l.variant.label}` : (l.description ?? 'Item not in inventory')}</b>
                    <span className="muted small">{l.qty} × {money(l.price)}{tags.length ? ` · tags ${tags.map(t => t.tag_code).join(', ')}` : ''}</span>
                  </div>
                  {l.variant_id && isFree(l.live_number) && l.picked === 0 && <button className="link-btn" onClick={async () => { await unchooseFreeItem(l); load() }}>Change</button>}
                  <span className={rem === 0 ? 'ok-text' : 'muted'}>{l.short ? `${l.short} short` : rem === 0 ? 'Picked' : `${l.picked}/${l.qty}`}</span>
                </div>
              )
            })}
            <div className="row-between total-row"><span>Total</span><b className="gold">{money(order.total)}</b></div>
          </div>
        </div>
        <div className="stack">
          <div className="card stack">
            <span className="eyebrow">Customer · ship to</span>
            {c ? (
              <>
                <b className="big-text">{c.name}</b>
                {c.handle && c.handle !== c.name && <span className="muted">Facebook: {c.handle}</span>}
                <div className="ship-to">{addressLines(c).length ? addressLines(c).map((a, i) => <span key={i}>{a}</span>) : <span className="muted">No address yet</span>}</div>
                {c.email && <a href={`mailto:${c.email}`}>{c.email}</a>}
                {c.phone && <a href={`tel:${c.phone}`}>{c.phone}</a>}
                {customerMissing(c).length > 0 && <p className="warn-box">Missing {customerMissing(c).join(', ')}. Add it before you ship.</p>}
                <div className="row-gap">
                  <button className="btn gold" onClick={() => setEditCust(true)}>{customerMissing(c).length ? 'Add details' : 'Edit details'}</button>
                  {addressLines(c).length > 0 && <button className="btn ghost" onClick={copyAddress}>Copy address</button>}
                </div>
              </>
            ) : (
              <>
                <p className="muted">No customer on this order yet.</p>
                <button className="btn gold self-start" onClick={() => setEditCust(true)}>+ Add customer</button>
              </>
            )}
          </div>
          <div className="card stack">
            <span className="eyebrow">Shipping</span>
            {labels.map(l => {
              const track = trackingUrl(l.carrier, l.tracking)
              return (
                <div key={l.id} className={`label-done ${l.status !== 'bought' ? 'voided' : ''}`}>
                  <b>{l.kind === 'return' ? 'Return label · ' : ''}{serviceName(l.carrier, l.service)}{l.rate ? ` · $${Number(l.rate).toFixed(2)}` : ''}{l.test ? ' · practice' : ''}</b>
                  {l.tracking && (track ? <a className="mono small" href={track} target="_blank" rel="noreferrer">{l.tracking}</a> : <span className="mono small">{l.tracking}</span>)}
                  {l.status === 'bought' ? (
                    <div className="row-gap">
                      <Link className="btn gold small" to={`/shipping/labels?labels=${l.id}`}>Print label</Link>
                      <button className="link-btn danger-text" onClick={() => voidIt(l)}>Void label</button>
                    </div>
                  ) : <span className="muted small">{l.status === 'voided' ? 'Voided. Postage refunded to your wallet.' : 'Void requested, waiting on the carrier.'}</span>}
                </div>
              )
            })}
            {order.status !== 'cancelled' && order.status !== 'shipped' && !labels.some(l => l.kind === 'outbound' && l.status === 'bought') && (
              <>
                <button className="btn primary big" onClick={() => setBuying('out')} disabled={!c}>Buy label</button>
                {!c && <span className="muted small">Add the customer first.</span>}
                {left > 0 && <span className="muted small">{left} item{left === 1 ? '' : 's'} still to pick. You can still buy the label now.</span>}
                <span className="muted small">USPS, UPS or FedEx, paid from your <Link to="/shipping/wallet">shipping wallet</Link>. Or buy it somewhere else and paste the tracking number below.</span>
              </>
            )}
            <label>Tracking number{labels.some(l => l.status === 'bought' && l.kind === 'outbound') ? '' : ' (if you bought the label somewhere else)'}
              <input value={tracking} onChange={e => setTracking(e.target.value)} placeholder="9400 1000 0000 0000 0000 00" />
            </label>
            <div className="row-gap">
              {order.status !== 'shipped' && <button className="btn ghost" disabled={!tracking.trim()} onClick={() => setStatus('shipped', { tracking: tracking.trim() })}>Mark shipped</button>}
              {order.status === 'shipped' && tracking !== (order.tracking ?? '') && <button className="btn ghost" onClick={() => setStatus('shipped', { tracking: tracking.trim() })}>Save tracking</button>}
              {order.status === 'shipped' && <button className="btn ghost" onClick={() => setBuying('return')}>Make a return label</button>}
              {order.status !== 'cancelled' && order.status !== 'shipped' && <button className="link-btn danger-text" onClick={() => setStatus('cancelled')}>Cancel order</button>}
            </div>
          </div>
          <BuyLabel order={order} weightLb={weightLb} isReturn={buying === 'return'} open={!!buying} onClose={() => setBuying(null)} onBought={() => { setBuying(null); load() }} />
        </div>
      </div>
    </div>
  )
}
