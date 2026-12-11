import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import Sheet from './Sheet'
import { useSession } from '../lib/session'
import { useToast } from '../lib/toast'
import { feedbackOk } from '../lib/feedback'
import { buyLabel, getRates, lbToOz, loadShipFrom, serviceName, type Rate } from '../lib/shipping'
import type { Order } from '../lib/orders'

/** Buy one shipping label for an order: weight, box size, see prices, pick one, buy, then print.
    For a return label, the buyer's address and the seller's swap and the order stays as it is. */
export default function BuyLabel({ order, weightLb, isReturn, open, onClose, onBought }: {
  order: Order | null; weightLb: number | null; isReturn?: boolean; open: boolean; onClose: () => void; onBought: () => void
}) {
  const { shop } = useSession()
  const toast = useToast()
  const nav = useNavigate()
  const [lb, setLb] = useState('')
  const [oz, setOz] = useState('')
  const [dims, setDims] = useState({ l: '', w: '', h: '' })
  const [rates, setRates] = useState<{ shipment_id: string; rates: Rate[]; messages: string[] } | null>(null)
  const [pick, setPick] = useState('')
  const [busy, setBusy] = useState('')
  const [err, setErr] = useState('')

  useEffect(() => {
    if (!open) return
    setRates(null); setPick(''); setErr('')
    const total = lbToOz(weightLb)
    setLb(total ? String(Math.floor(total / 16)) : ''); setOz(total ? String(Math.round((total % 16) * 10) / 10) : '')
    if (shop) loadShipFrom(shop.id).then(f => setDims({ l: f.parcel_length, w: f.parcel_width, h: f.parcel_height })).catch(() => {})
  }, [open, order?.id, weightLb, shop])

  const weightOz = (Number(lb) || 0) * 16 + (Number(oz) || 0)
  const box = (['l', 'w', 'h'] as const).map(k => Number(dims[k]) || 0)
  const boxOk = box.every(v => v > 0)

  async function seePrices() {
    if (!order) return
    if (weightOz <= 0) { setErr('Add the package weight first. Weigh the packed box on a postal scale.'); return }
    setBusy('rates'); setErr(''); setRates(null); setPick('')
    try {
      const r = await getRates(shop?.id, { order_id: order.id, weight_oz: weightOz, ...(boxOk ? { length: box[0], width: box[1], height: box[2] } : {}), is_return: isReturn })
      setRates(r); setPick(r.rates[0]?.id ?? '')
      if (!r.rates.length) setErr(r.messages[0] ?? 'No prices came back for this package. Check the address and weight.')
    } catch (e: any) { setErr(e.message) }
    setBusy('')
  }

  async function buy() {
    if (!order || !rates || !pick) return
    setBusy('buy'); setErr('')
    try {
      const { label } = await buyLabel(shop?.id, { order_id: order.id, shipment_id: rates.shipment_id, rate_id: pick, is_return: isReturn })
      feedbackOk()
      toast(isReturn ? 'Return label bought' : `Label bought. ${order.code} is marked shipped.`, { kind: 'ok' })
      onBought()
      nav(`/shipping/labels?labels=${label.id}`)
    } catch (e: any) { setErr(e.message) }
    setBusy('')
  }

  const chosen = rates?.rates.find(r => r.id === pick)
  const c = order?.customer

  return (
    <Sheet open={open} onClose={onClose} title={isReturn ? 'Make a return label' : 'Buy a shipping label'} wide>
      {order && (
        <div className="stack buy-label">
          <p className="muted small">{isReturn ? <>From <b>{c?.name ?? 'the buyer'}</b> back to you. The postage is paid from your wallet when you buy it, so make one only once you've agreed to a return. Send the label picture to the buyer to print.</> : <>To <b>{c?.name ?? 'the buyer'}</b>, {[c?.city, c?.state].filter(Boolean).join(', ') || 'no address yet'} · order <span className="mono">{order.code}</span></>}</p>

          <fieldset className="cust-group">
            <legend>Package weight</legend>
            <div className="cust-two">
              <label>Pounds<input value={lb} onChange={e => { setLb(e.target.value); setRates(null) }} inputMode="numeric" placeholder="0" /></label>
              <label>Ounces<input value={oz} onChange={e => { setOz(e.target.value); setRates(null) }} inputMode="decimal" placeholder="0" /></label>
            </div>
            <span className="muted small">{weightLb ? 'Filled in from the item weights. Weigh the packed box to be sure.' : 'Weigh the packed box on a postal scale.'}</span>
          </fieldset>

          <fieldset className="cust-group">
            <legend>Box size <span className="muted small">(inches, leave blank for a poly mailer)</span></legend>
            <div className="cust-three">
              <label>Length<input value={dims.l} onChange={e => { setDims(d => ({ ...d, l: e.target.value })); setRates(null) }} inputMode="decimal" /></label>
              <label>Width<input value={dims.w} onChange={e => { setDims(d => ({ ...d, w: e.target.value })); setRates(null) }} inputMode="decimal" /></label>
              <label>Height<input value={dims.h} onChange={e => { setDims(d => ({ ...d, h: e.target.value })); setRates(null) }} inputMode="decimal" /></label>
            </div>
          </fieldset>

          {!rates && <button className="btn primary big" disabled={busy === 'rates'} onClick={seePrices}>{busy === 'rates' ? 'Getting prices…' : 'See prices'}</button>}

          {rates && rates.rates.length > 0 && (
            <div className="stack">
              <span className="label-text">Pick a service</span>
              <div className="rate-list" role="radiogroup" aria-label="Shipping service">
                {rates.rates.map((r, i) => (
                  <button key={r.id} type="button" role="radio" aria-checked={pick === r.id} className={`rate-tile ${pick === r.id ? 'on' : ''}`} onClick={() => setPick(r.id)}>
                    <span className="rate-words"><b>{serviceName(r.carrier, r.service)}</b><small>{r.days ? `About ${r.days} day${r.days === 1 ? '' : 's'}` : 'Delivery time varies'}{i === 0 ? ' · Cheapest' : ''}</small></span>
                    <b className="rate-price">${r.rate.toFixed(2)}</b>
                  </button>
                ))}
              </div>
              <button className="btn primary big" disabled={!chosen || busy === 'buy'} onClick={buy}>{busy === 'buy' ? 'Buying…' : chosen ? `Buy label · $${chosen.rate.toFixed(2)}` : 'Pick a service'}</button>
              <p className="muted small">Paid from your shipping wallet. Bought by mistake? You can void an unused label from the order page and get the postage back.</p>
            </div>
          )}

          {err && (
            <div className="warn-box stack">
              <span>{err}</span>
              {/wallet|card/i.test(err) && <Link to="/shipping/wallet" className="btn ghost small self-start">Open Shipping wallet</Link>}
            </div>
          )}
        </div>
      )}
    </Sheet>
  )
}
