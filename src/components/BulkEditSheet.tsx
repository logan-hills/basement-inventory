import { useEffect, useState } from 'react'
import Sheet from './Sheet'
import { supabase } from '../lib/supabase'
import { selectAll } from '../lib/selectAll'
import { useSession } from '../lib/session'
import { useToast } from '../lib/toast'
import { loadBins, type Bin, binLabel } from '../lib/locations'
import { EXTRA_FIELDS, fieldError } from '../lib/itemFields'
import { readMoney } from '../lib/editStock'
import { sortCategories } from '../lib/settings'
import type { StockRow } from '../lib/stock'
import { isFree, makeFree } from '../lib/liveNumbers'
import { cursorReady } from '../lib/keyboard'

const KEEP = '__keep'
const CLEAR = '__clear'
const NEW_TAG = '__new'

type SaleMode = 'keep' | 'set' | 'pct' | 'clear' | 'free'
type PriceMode = 'keep' | 'set' | 'up' | 'down' | 'clear'
const PRICE_MODES: { key: PriceMode; label: string }[] = [
  { key: 'keep', label: 'Leave as is' }, { key: 'set', label: 'Same price for all' }, { key: 'up', label: 'Raise by dollars' }, { key: 'down', label: 'Lower by dollars' }, { key: 'clear', label: 'Clear the price' },
]

/** Change details on many items at once. Only the fields you touch are changed. */
export default function BulkEditSheet({ rows, onClose, onChanged }: { rows: StockRow[] | null; onClose: () => void; onChanged: () => void }) {
  const { shop, settings, updateSettings } = useSession()
  const toast = useToast()
  const [vals, setVals] = useState<Record<string, string>>({})
  const [addTag, setAddTag] = useState('')
  const [removeTag, setRemoveTag] = useState('')
  const [sale, setSale] = useState<SaleMode>('keep')
  const [saleVal, setSaleVal] = useState('')
  const [priceMode, setPriceMode] = useState<PriceMode>('keep')
  const [priceVal, setPriceVal] = useState('')
  const [cost, setCost] = useState('')
  const [weight, setWeight] = useState('')
  const [newTag, setNewTag] = useState('')
  const [bins, setBins] = useState<Bin[]>([])
  const [bin, setBin] = useState('')
  const [busy, setBusy] = useState(false)
  const open = !!rows && rows.length > 0

  useEffect(() => {
    if (!open) return
    setVals({}); setAddTag(''); setRemoveTag(''); setSale('keep'); setSaleVal(''); setBin(''); setPriceMode('keep'); setPriceVal(''); setCost(''); setWeight(''); setNewTag('')
    loadBins().then(setBins).catch(() => setBins([]))
  }, [open])

  const itemIds = [...new Set((rows ?? []).map(r => r.item.id))]
  const v = (k: string) => vals[k] ?? KEEP
  const setV = (k: string, x: string) => setVals(s => ({ ...s, [k]: x }))
  const usedTags = [...new Set((rows ?? []).flatMap(r => r.item.tags))]

  async function apply() {
    if (!shop || !rows) return
    // Check every typed number first, so nothing is half saved over a typo.
    const amount = readMoney(priceVal), costTo = readMoney(cost), pounds = weight.trim() === '' ? null : Number(weight)
    if (priceMode !== 'keep' && priceMode !== 'clear' && amount == null) { toast('Type a price, like 12 or 12.50', { kind: 'bad' }); return }
    if (costTo === undefined) { toast('Type what you paid, like 4 or 4.50', { kind: 'bad' }); return }
    if (pounds != null && (Number.isNaN(pounds) || pounds < 0)) { toast('Type a weight in pounds, like 1.2', { kind: 'bad' }); return }
    if (sale === 'pct' || sale === 'set') { const n = Number(saleVal.replace(/[$,%\s]/g, '')); if (!saleVal || Number.isNaN(n) || n < 0) { toast('Enter a sale price or percent first.', { kind: 'bad' }); return } }
    const tagToAdd = addTag === NEW_TAG ? newTag.trim() : addTag
    if (addTag === NEW_TAG && !tagToAdd) { toast('Type the new tag first', { kind: 'bad' }); return }
    setBusy(true)
    const done: string[] = []
    try {
      // 1. Item details: category, brand and the optional extras.
      const patch: Record<string, unknown> = {}
      for (const k of ['category', 'brand', 'description', ...EXTRA_FIELDS.map(f => f.key)]) {
        const x = v(k)
        if (x === KEEP) continue
        patch[k] = x === CLEAR || x.trim() === '' ? null : x.trim()
      }
      if (Object.keys(patch).length) {
        const { error } = await supabase.from('items').update(patch).in('id', itemIds)
        if (error) throw error
        done.push(`${Object.keys(patch).length} detail${Object.keys(patch).length === 1 ? '' : 's'}`)
      }
      // 2. Tags.
      if (tagToAdd || removeTag) {
        if (addTag === NEW_TAG && !settings.itemTags.includes(tagToAdd)) await updateSettings({ itemTags: [...settings.itemTags, tagToAdd] })
        for (const id of itemIds) {
          const cur = rows.find(r => r.item.id === id)!.item.tags
          let next = cur.filter(t => t !== removeTag)
          if (tagToAdd && !next.includes(tagToAdd)) next = [...next, tagToAdd]
          if (next.join('|') === cur.join('|')) continue
          const { error } = await supabase.from('items').update({ tags: next }).eq('id', id)
          if (error) throw error
        }
        done.push('tags')
      }
      // 3. Price, cost and weight, per variation. Free items keep their $0.
      const paid = rows.filter(r => !isFree(r.live_number))
      const priceNow = new Map(rows.map(r => [r.id, r.price]))
      if (priceMode !== 'keep' && sale !== 'free') {
        for (const r of paid) {
          if ((priceMode === 'up' || priceMode === 'down') && r.price == null) continue
          const to = priceMode === 'clear' ? null : priceMode === 'set' ? amount! : Math.max(0, Math.round((Number(r.price) + (priceMode === 'up' ? amount! : -amount!)) * 100) / 100)
          const { error } = await supabase.from('variants').update({ price: to }).eq('id', r.id)
          if (error) throw error
          priceNow.set(r.id, to)
        }
        done.push('prices')
      }
      const each: Record<string, number> = {}
      if (costTo != null) each.cost = costTo
      if (pounds != null) each.weight_lb = pounds
      if (Object.keys(each).length) {
        for (let i = 0; i < rows.length; i += 150) {
          const { error } = await supabase.from('variants').update(each).in('id', rows.slice(i, i + 150).map(r => r.id))
          if (error) throw error
        }
        done.push([costTo != null ? 'cost' : '', pounds != null ? 'weight' : ''].filter(Boolean).join(' and '))
      }
      // 4. Sale price, per variation.
      if (sale === 'free') {
        // Free items: $0 and the shared Live # 100. Their tags get free tag numbers, so they need reprinting.
        const ids = rows.filter(r => !isFree(r.live_number)).map(r => r.id)
        const { renamed } = await makeFree(shop.id, ids)
        done.push(`${ids.length} made free (#100)${renamed ? `, print ${renamed} new tag${renamed === 1 ? '' : 's'}` : ''}`)
      } else if (sale !== 'keep') {
        const n = Number(saleVal.replace(/[$,%\s]/g, ''))
        if (sale !== 'clear' && (!saleVal || Number.isNaN(n) || n < 0)) throw new Error('Enter a sale price or percent first.')
        for (const r of rows) {
          const now = priceNow.get(r.id)
          const price = sale === 'clear' ? null : sale === 'set' ? n : now != null ? Math.round(now * (100 - Math.min(n, 100))) / 100 : null
          if (sale === 'pct' && now == null) continue
          const { error } = await supabase.from('variants').update({ sale_price: price }).eq('id', r.id)
          if (error) throw error
        }
        done.push(sale === 'clear' ? 'sale prices cleared' : 'sale prices')
      }
      // 5. Move everything in stock to one bin.
      if (bin) {
        const units: { id: string; location_id: string | null }[] = []
        for (let i = 0; i < rows.length; i += 150) {
          const ids = rows.slice(i, i + 150).map(r => r.id)
          units.push(...await selectAll<{ id: string; location_id: string | null }>((from, to) => supabase.from('units').select('id,location_id').in('variant_id', ids).eq('status', 'in_stock').order('id').range(from, to)))
        }
        const moving = units.filter(u => u.location_id !== bin)
        // Big moves go in chunks so the request never gets too long.
        for (let i = 0; i < moving.length; i += 200) {
          const part = moving.slice(i, i + 200)
          const up = await supabase.from('units').update({ location_id: bin }).in('id', part.map(u => u.id))
          if (up.error) throw up.error
          await supabase.from('movements').insert(part.map(u => ({ shop_id: shop.id, unit_id: u.id, from_location: u.location_id, to_location: bin, action: 'move' })))
        }
        done.push(`${moving.length} piece${moving.length === 1 ? '' : 's'} moved to ${bins.find(b => b.id === bin)?.code ?? 'the bin'}`)
      }
      if (!done.length) { toast('Nothing changed. Pick something to update first.'); setBusy(false); return }
      toast(`Updated ${rows.length} row${rows.length === 1 ? '' : 's'}: ${done.join(', ')}`, { kind: 'ok' })
      onChanged()
      onClose()
    } catch (e: any) {
      toast(fieldError(e.message ?? 'Could not save those changes'), { kind: 'bad' })
    } finally {
      setBusy(false)
    }
  }

  // Plain functions (not components) so inputs keep focus while typing.
  function pick(k: string, label: string, options: string[]) {
    return (
      <label key={k}>{label}
        <select value={v(k)} onChange={e => setV(k, e.target.value)}>
          <option value={KEEP}>Leave as is</option>
          {options.map(o => <option key={o} value={o}>{o}</option>)}
          <option value={CLEAR}>Clear it</option>
        </select>
      </label>
    )
  }
  function text(k: string, label: string, placeholder?: string) {
    const on = v(k) !== KEEP
    return (
      <label key={k}>{label}
        <input value={on && v(k) !== CLEAR ? v(k) : ''} placeholder={v(k) === CLEAR ? 'Will be cleared' : placeholder ?? 'Leave as is'} onChange={e => setV(k, e.target.value === '' ? KEEP : e.target.value)} />
      </label>
    )
  }

  return (
    <Sheet open={open} onClose={onClose} title={`Edit ${rows?.length ?? 0} selected`}>
      {open && (
        <div className="stack">
          <p className="muted small">Only what you change gets saved. Everything left as is stays the same. Item details apply to {itemIds.length} item{itemIds.length === 1 ? '' : 's'}.</p>
          <h3 className="sheet-label">Price and cost</h3>
          <div className="row2">
            <label>Regular price
              <select value={priceMode} disabled={sale === 'free'} onChange={e => setPriceMode(e.target.value as PriceMode)}>
                {PRICE_MODES.map(m => <option key={m.key} value={m.key}>{m.label}</option>)}
              </select>
            </label>
            {['set', 'up', 'down'].includes(priceMode) && <label>{priceMode === 'set' ? 'New price' : 'How many dollars'}<input inputMode="decimal" value={priceVal} placeholder="0.00" onChange={e => setPriceVal(e.target.value.replace(/[^0-9.]/g, ''))} /></label>}
            <label>Cost each (paid)<input inputMode="decimal" value={cost} placeholder="Leave as is" onChange={e => setCost(e.target.value.replace(/[^0-9.]/g, ''))} /></label>
            <label>Weight each (lb)<input inputMode="decimal" value={weight} placeholder="Leave as is" onChange={e => setWeight(e.target.value.replace(/[^0-9.]/g, ''))} /></label>
          </div>
          <div className="row2">
            <label>Sale price
              <select value={sale} onChange={e => setSale(e.target.value as SaleMode)}>
                <option value="keep">Leave as is</option>
                <option value="pct">Percent off the regular price</option>
                <option value="set">Same sale price for all</option>
                <option value="clear">Clear the sale price</option>
                <option value="free">🎁 Make them free (Live # 100)</option>
              </select>
            </label>
            {sale === 'free' && <p className="free-note">Each one becomes $0 with Live # 100, the number all free items share. Their tags get new free tag numbers, so print new tags after.</p>}
            {(sale === 'pct' || sale === 'set') && (
              <label>{sale === 'pct' ? 'Percent off' : 'Sale price'}
                <span className="input-suffix">
                  <input inputMode="decimal" value={saleVal} onChange={e => setSaleVal(e.target.value.replace(/[^0-9.]/g, ''))} placeholder={sale === 'pct' ? '30' : '10.00'} />
                  <span>{sale === 'pct' ? '% off' : '$'}</span>
                </span>
              </label>
            )}
          </div>
          <h3 className="sheet-label">Item details</h3>
          <div className="row2">
            {pick('category', 'Category', sortCategories(settings.categories))}
            {text('brand', 'Brand')}
          </div>
          <div className="row2">
            {EXTRA_FIELDS.map(f => f.type === 'date'
              ? <label key={f.key}>{f.label}<input type="date" value={v(f.key) === KEEP || v(f.key) === CLEAR ? '' : v(f.key)} onChange={e => setV(f.key, e.target.value || KEEP)} /></label>
              : f.options
              ? pick(f.key, f.label, f.options)
              : text(f.key, f.label, f.placeholder ? `Leave as is (e.g. ${f.placeholder.split(',')[0]})` : undefined))}
            {text('description', 'Notes (replaces the old notes)')}
          </div>
          <div className="row2">
            <label>Add a tag
              <select value={addTag} onChange={e => setAddTag(e.target.value)}>
                <option value="">No</option>
                {settings.itemTags.map(t => <option key={t} value={t}>{t}</option>)}
                <option value={NEW_TAG}>+ Add a new tag…</option>
              </select>
            </label>
            {addTag === NEW_TAG && <label>New tag<input value={newTag} maxLength={40} autoFocus={cursorReady()} onChange={e => setNewTag(e.target.value)} placeholder="Like: Plus size" /></label>}
            <label>Remove a tag
              <select value={removeTag} onChange={e => setRemoveTag(e.target.value)}>
                <option value="">No</option>
                {usedTags.map(t => <option key={t} value={t}>{t}</option>)}
              </select>
            </label>
          </div>
          {bins.length > 0 && (
            <label>Move everything in stock to a bin
              <select value={bin} onChange={e => setBin(e.target.value)}>
                <option value="">Don't move</option>
                {bins.map(b => <option key={b.id} value={b.id}>{binLabel(b)}</option>)}
              </select>
            </label>
          )}
          <button className="btn primary big" disabled={busy} onClick={apply}>{busy ? 'Saving…' : 'Save changes'}</button>
        </div>
      )}
    </Sheet>
  )
}
