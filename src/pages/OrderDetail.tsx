import { useCallback, useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useToast } from '../lib/toast'
import FreeChooser from '../components/FreeChooser'
import { addressLines, boxCodeOf, cancelOrder, loadOpenBoxes, type OpenBox, isOpenFreeLine, lineRemaining, unchooseFreeItem, loadOrderByCode, orderRemaining, orderUnits, STATUS_LABEL, type Order, type OrderLine } from '../lib/orders'
import { money } from '../lib/data'
import { isFree, showLive } from '../lib/liveNumbers'
import CustomerEditor from '../components/CustomerEditor'
import { addressBlock, customerMissing } from '../lib/customers'

export default function OrderDetail() {
  const { code } = useParams()
  const toast = useToast()
  const [order, setOrder] = useState<Order | null | undefined>(undefined)
  const [units, setUnits] = useState<any[]>([])
  const [tracking, setTracking] = useState('')
  const [choosing, setChoosing] = useState<OrderLine | null>(null)
  const [editCust, setEditCust] = useState(false)
  const [boxes, setBoxes] = useState<Map<string, OpenBox>>(new Map())

  const load = useCallback(async () => {
    const o = await loadOrderByCode(code!)
    setOrder(o)
    if (o?.customer) loadOpenBoxes([o.customer.id]).then(setBoxes)
    setTracking(o?.tracking ?? '')
    if (o) {
      const { data } = await supabase.from('units').select('id,tag_code,order_line_id,status').eq('order_id', o.id).order('tag_code')
      setUnits(data ?? [])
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

  async function cancel() {
    if (!order) return
    const inBox = order.lines.reduce((n, l) => n + l.picked, 0)
    if (!window.confirm(`Cancel order ${order.code}? ${inBox ? `${inBox} packed piece${inBox === 1 ? ' goes' : 's go'} back in stock with no bin, so take ${inBox === 1 ? 'it' : 'them'} out of the box. ` : ''}If anyone is waiting in line for ${orderUnits(order) === 1 ? 'this piece' : 'these pieces'} on the comment bot, they’re next.`)) return
    try {
      const { claims, pieces, undo } = await cancelOrder(order)
      const did = [pieces && `${pieces} piece${pieces === 1 ? '' : 's'} back in stock, ready to put away`, claims && 'the comment bot let go of their claim, so the next in line is up'].filter(Boolean).join('; ')
      toast(`Order ${order.code} cancelled${did ? `: ${did}` : ''}`, { kind: 'ok', undo: async () => { await undo(); load() } })
    } catch (e: any) { toast(e.message ?? String(e), { kind: 'bad' }) }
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

  if (order === undefined) return <p className="muted">Loading…</p>
  if (order === null) return <div className="empty card"><b>No order with ID {code}</b><Link to="/orders" className="btn ghost">All orders</Link></div>

  const left = orderRemaining(order)
  const c = order.customer
  // She keeps one box label until it ships: a later live's order goes in the box she already has.
  const boxCode = boxCodeOf(order, boxes)

  return (
    <div className="stack wide-gap">
      <Link to="/orders" className="back-link">‹ Orders</Link>
      <div className="page-head">
        <div><span className="eyebrow">Order · {order.live_date ? `Live ${new Date(order.live_date + 'T12:00').toLocaleDateString()}` : 'Live sale'}{order.external_ref ? ` · Bot #${order.external_ref}` : ''}</span><h1 className="mono">{order.code}</h1>{c?.label_code && <p className="ok-text small">{c.name}'s label for life: <b className="mono">{c.label_code}</b>. It covers every live she buys from, so this order goes in her one box.</p>}{!c?.label_code && boxCode !== order.code && <p className="ok-text small">Goes in {c?.name ?? 'her'}'s open box <Link className="mono" to={`/order/${boxCode}`}>{boxCode}</Link> from an earlier live. Same box label, no new one.</p>}</div>
        <div className="row-gap">
          <span className={`status-pill ${order.status}`}>{STATUS_LABEL[order.status]}</span>
          <Link className="btn ghost" to={`/box-labels?ids=${order.id}`}>Print customer label</Link>
          <Link className="btn ghost" to={`/order/${order.code}/receipt`}>Print receipt</Link>
          {left > 0 && order.status !== 'cancelled' && <Link className="btn gold" to={`/pick?orders=${order.id}`}>Pick this order</Link>}
          {order.status !== 'shipped' && order.status !== 'cancelled' && order.lines.some(l => l.picked > 0) && <Link className="btn outline-gold" to={`/box-audit/${order.code}`}>Audit this box</Link>}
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
            <label>Tracking number (from Pirate Ship)
              <input value={tracking} onChange={e => setTracking(e.target.value)} placeholder="9400 1000 0000 0000 0000 00" />
            </label>
            <div className="row-gap">
              {order.status !== 'shipped' && <button className="btn primary" disabled={!tracking.trim()} onClick={() => setStatus('shipped', { tracking: tracking.trim() })}>Mark shipped</button>}
              {order.status === 'shipped' && tracking !== (order.tracking ?? '') && <button className="btn ghost" onClick={() => setStatus('shipped', { tracking: tracking.trim() })}>Save tracking</button>}
              {order.status !== 'cancelled' && order.status !== 'shipped' && <button className="link-btn danger-text" onClick={cancel}>Cancel order</button>}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
