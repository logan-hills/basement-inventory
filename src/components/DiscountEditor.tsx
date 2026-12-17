import { useState } from 'react'
import { money } from '../lib/data'
import { discountMode, discountPatch, type DiscountFields, type DiscountMode, type DiscountPatch } from '../lib/stock'

const MODES: { key: DiscountMode; label: string }[] = [
  { key: 'none', label: 'None' },
  { key: 'pct', label: '% off' },
  { key: 'off', label: '$ off' },
  { key: 'price', label: 'Sale price' },
]

/** Discount for one variation: a percent off, dollars off, or a set sale price.
 *  The regular price is never changed, and a percent stays a percent when the price changes.
 *  Give it a key made from the saved values so it starts fresh after each save. */
export default function DiscountEditor({ v, onSave }: { v: DiscountFields; onSave: (p: DiscountPatch) => void }) {
  const [mode, setMode] = useState<DiscountMode>(discountMode(v))
  const startVal = () => (v.discount_kind ? String(Number(v.discount_value ?? '')) : v.sale_price != null ? Number(v.sale_price).toFixed(2) : '')
  const [val, setVal] = useState(startVal)

  const patch = discountPatch(mode, val, v.price)
  const sale = patch?.sale_price ?? null
  const price = v.price != null ? Number(v.price) : null
  const pctOff = sale != null && price ? Math.round((1 - sale / price) * 100) : null

  const pick = (m: DiscountMode) => {
    setMode(m)
    if (m === 'none') { setVal(''); if (discountMode(v) !== 'none') onSave({ discount_kind: null, discount_value: null, sale_price: null }); return }
    setVal('')
  }
  const commit = () => {
    if (!patch) return
    const same = patch.discount_kind === (v.discount_kind ?? null) && Number(patch.discount_value ?? -1) === Number(v.discount_value ?? -1)
      && Number(patch.sale_price ?? -1) === Number(v.sale_price ?? -1)
    if (!same) onSave(patch)
  }

  return (
    <div className="discount-box">
      <div className="row-between">
        <span className="label-text">Discount</span>
        <div className="seg" role="group" aria-label="Discount type">
          {MODES.map(m => <button key={m.key} type="button" className={mode === m.key ? 'on' : ''} onClick={() => pick(m.key)}>{m.label}</button>)}
        </div>
      </div>
      {mode !== 'none' && (
        <label>{mode === 'pct' ? 'Percent off' : mode === 'off' ? 'Dollars off' : 'Sale price'}
          <span className="input-suffix">
            {mode !== 'pct' && <span>$</span>}
            <input inputMode="decimal" value={val} autoFocus={val === ''} placeholder={mode === 'pct' ? '20' : mode === 'off' ? '5.00' : '10.00'}
              onChange={e => setVal(e.target.value.replace(/[^0-9.]/g, ''))} onBlur={commit} onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }} />
            {mode === 'pct' && <span>% off</span>}
          </span>
        </label>
      )}
      <p className="small muted">
        {mode === 'none' ? 'Sells at the regular price.'
          : price == null ? 'Add a regular price first.'
          : sale == null ? 'Type the discount, then tap away to save.'
          : sale >= price ? <span className="danger-text">That isn't lower than the regular price, so it sells at {money(price)}.</span>
          : <>Sells for <b className="sale-text">{money(sale)}</b> <s>{money(price)}</s>{pctOff ? ` · ${pctOff}% off` : ''}. {mode === 'price' ? 'Stays this price until you clear it.' : 'Stays on until you switch it to None, and keeps the same discount if you change the regular price.'}</>}
      </p>
    </div>
  )
}
