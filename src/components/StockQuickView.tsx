import { spotText, useLayout } from '../lib/useLayout'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import Sheet from './Sheet'
import Icon from './Icon'
import { addUnits, money, setVariationPhoto, uploadPhotos, variationPhotosReady } from '../lib/data'
import { loadBins, loadSiblings, moveUnitsTogether, type Bin, binLabel } from '../lib/locations'
import { useSession } from '../lib/session'
import { supabase } from '../lib/supabase'
import { useToast } from '../lib/toast'
import type { StockRow } from '../lib/stock'
import { isFree, makeFree, showLive } from '../lib/liveNumbers'
import { readMoney, renameVariation } from '../lib/editStock'

/** The everyday jobs for one Live #, in one pop-up: how many, where it lives, print tags.
    Opens when a seller taps a row on Stock, so they don't have to dig through the full item page. */
export default function StockQuickView({ row, photo, onClose, onChanged, onDamage, onFix }: {
  row: StockRow | null; photo?: string; onClose: () => void; onChanged: () => void; onDamage: (r: StockRow) => void; onFix: (r: StockRow) => void
}) {
  const { shop } = useSession()
  const toast = useToast()
  const [add, setAdd] = useState(1)
  const [busy, setBusy] = useState(false)
  const [newTags, setNewTags] = useState<string[]>([])
  const [bins, setBins] = useState<Bin[] | null>(null)
  const [bin, setBin] = useState('')
  const layout = useLayout()
  const [draft, setDraft] = useState({ label: '', price: '', sale: '', cost: '' })
  const [freeAsk, setFreeAsk] = useState(false)
  const [freeTags, setFreeTags] = useState(false)

  // Fresh start each time a different piece opens.
  useEffect(() => { setAdd(1); setNewTags([]); setBin(''); setBusy(false); setFreeAsk(false); setFreeTags(false) }, [row?.id])
  const saved = { label: row?.label ?? '', price: row?.price == null ? '' : String(row.price), sale: row?.sale_price == null ? '' : String(row.sale_price), cost: row?.cost == null ? '' : String(row.cost) }
  // Show what is saved, and catch up if it changes, but never wipe something half typed.
  useEffect(() => { setDraft(saved) }, [row?.id, saved.label, saved.price, saved.sale, saved.cost]) // eslint-disable-line react-hooks/exhaustive-deps
  const edited = (Object.keys(saved) as (keyof typeof saved)[]).some(k => draft[k].trim() !== saved[k])
  useEffect(() => { if (row && bins === null) loadBins().then(setBins, () => setBins([])) }, [row, bins])

  if (!row) return <Sheet open={false} onClose={onClose} title="">{null}</Sheet>
  const r = row
  const onSale = r.sale_price != null && r.price != null && r.sale_price < r.price

  async function addPieces() {
    if (!shop || add < 1) return
    setBusy(true)
    try {
      const codes = await addUnits(shop.id, r, add)
      setNewTags(codes)
      toast(`Added ${add} to #${showLive(r.live_number)}. Now print ${add === 1 ? 'its tag' : 'their tags'}.`, { kind: 'ok' })
      setAdd(1)
      onChanged()
    } catch (e: any) { toast(e.message ?? 'Could not add them. Try again.', { kind: 'bad' }) }
    setBusy(false)
  }

  /** A photo from the pop-up: this variation's own photo, or the product photo for a one-size item. */
  async function addPhoto(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0]; e.target.value = ''
    if (!shop || !f) return
    setBusy(true)
    try {
      if (r.label !== 'One size' && await variationPhotosReady()) await setVariationPhoto(shop.id, r.item.id, r.id, f)
      else await uploadPhotos(shop.id, r.item.id, [f], 1000)
      toast(`Photo saved for #${showLive(r.live_number)}`, { kind: 'ok' })
      onChanged()
    } catch (err: any) { toast(err?.message ?? 'Could not save that photo. Try again.', { kind: 'bad' }) }
    setBusy(false)
  }

  async function saveEdits() {
    const label = draft.label.trim()
    const price = readMoney(draft.price), sale = readMoney(draft.sale), cost = readMoney(draft.cost)
    if (!label) { toast('Give it a name, like Medium or Red. One size is fine too.', { kind: 'bad' }); return }
    if (price === undefined || sale === undefined || cost === undefined) { toast('Type a price, like 12 or 12.50', { kind: 'bad' }); return }
    setBusy(true)
    try {
      if (label !== r.label) await renameVariation(r.id, label)
      const { error } = await supabase.from('variants').update({ cost, ...(isFree(r.live_number) ? {} : { price, sale_price: sale }) }).eq('id', r.id)
      if (error) throw error
      toast(`#${showLive(r.live_number)} saved`, { kind: 'ok' })
      onChanged()
    } catch (e: any) { toast(e.message ?? 'Could not save that. Try again.', { kind: 'bad' }) }
    setBusy(false)
  }

  /** Makes this one free: $0 and Live # 100, the number every free item shares. */
  async function goFree() {
    if (!shop) return
    setBusy(true)
    try {
      const { renamed } = await makeFree(shop.id, [r.id])
      toast(renamed ? `Free now, #100. Print ${renamed === 1 ? 'its new tag' : `its ${renamed} new tags`}.` : 'Free now, Live # 100.', { kind: 'ok' })
      setFreeAsk(false); setFreeTags(renamed > 0)
      onChanged()
    } catch (e: any) { toast(e.message ?? 'Could not make it free. Try again.', { kind: 'bad' }) }
    setBusy(false)
  }

  async function putAway() {
    if (!shop || !bin) return
    setBusy(true)
    try {
      const units = await loadSiblings(r.id)
      await moveUnitsTogether(shop.id, units, bin)
      const code = bins?.find(b => b.id === bin)?.code ?? 'the bin'
      toast(`All ${units.length} of #${showLive(r.live_number)} are in ${code}`, { kind: 'ok' })
      setBin('')
      onChanged()
    } catch (e: any) { toast(e.message ?? 'Could not move them. Try again.', { kind: 'bad' }) }
    setBusy(false)
  }

  return (
    <Sheet open onClose={onClose} title={r.item.name}>
      <div className="stack qv">
        <div className="qv-top">
          <span className="qv-photo">{photo ? <img src={photo} alt="" /> : <Icon name="tag" size={30} />}</span>
          <div className="qv-facts">
            <span className="qv-live">#{showLive(r.live_number)}</span>
            {r.label !== 'One size' && <b>{r.label}</b>}
            <span className="qv-price">{isFree(r.live_number) ? <span className="free-badge">🎁 FREE</span> : r.price == null ? <span className="muted">No price yet</span> : onSale ? <><s className="muted">{money(r.price)}</s> <b className="sale-text">{money(r.sale_price)}</b></> : money(r.price)}</span>
          </div>
        </div>

        <div className="qv-stats">
          <div><span className="qv-big">{r.inStock}</span><span className="muted small">in stock</span></div>
          <div><span className="qv-big qv-bin">{r.bins.length ? r.bins.join(', ') : '—'}</span><span className="muted small">{r.bins.length > 1 ? 'bins' : 'bin'}</span></div>
          <div><span className="qv-big">{r.ageDays}</span><span className="muted small">{r.ageDays === 1 ? 'day' : 'days'} on the shelf</span></div>
        </div>
        {r.bins.map(code => ({ code, at: spotText(layout, code), id: layout?.bins.find(b => b.code === code)?.id })).filter(x => x.at).slice(0, 4).map(x => (
          <Link key={x.code} className="lm-hit" to={`/layout?bin=${x.id}`}><b className="gold mono">{x.code}</b><span>{x.at}</span></Link>
        ))}

        <div className="qv-actions">
          <Link className="btn gold big" to={`/labels?variant=${r.id}`}><Icon name="print" size={20} />Print tags</Link>
          <Link className="btn outline-gold" to={`/item/${r.item.id}`}>Edit details</Link>
        </div>

        {(freeAsk || freeTags) && (
          <section className="qv-box free-line">
            {freeTags ? <>
              <h3>🎁 It's free now</h3>
              <p className="muted small">Its tags got free tag numbers. Print them and swap them on, so they scan.</p>
              <Link className="btn gold big" to={`/labels?variant=${r.id}`}><Icon name="print" size={20} />Print the new tags</Link>
            </> : <>
              <h3>🎁 Make it free?</h3>
              <p className="muted small">The price becomes $0 and the Live # becomes 100, the number all your free items share. You watch the replay and pick which free piece each "sold 100" buyer gets.</p>
              <div className="qv-stepper-row">
                <button className="btn primary big" disabled={busy} onClick={goFree}>Yes, make it free</button>
                <button className="btn ghost big" disabled={busy} onClick={() => setFreeAsk(false)}>Cancel</button>
              </div>
            </>}
          </section>
        )}

        <section className={`qv-box${r.price == null ? ' qv-attn' : ''}`}>
          <h3>{r.price == null ? 'Add a price' : 'Quick edit'}</h3>
          <div className="qv-edit">
            {!isFree(r.live_number) && <>
              <label>Price<input inputMode="decimal" placeholder="0.00" value={draft.price} onChange={e => setDraft(d => ({ ...d, price: e.target.value }))} onKeyDown={e => { if (e.key === 'Enter') saveEdits() }} /></label>
              <label>Sale price<input inputMode="decimal" placeholder="None" value={draft.sale} onChange={e => setDraft(d => ({ ...d, sale: e.target.value }))} onKeyDown={e => { if (e.key === 'Enter') saveEdits() }} /></label>
            </>}
            <label>Cost (paid)<input inputMode="decimal" placeholder="0.00" value={draft.cost} onChange={e => setDraft(d => ({ ...d, cost: e.target.value }))} onKeyDown={e => { if (e.key === 'Enter') saveEdits() }} /></label>
            <label>Size or variation<input value={draft.label} maxLength={80} onChange={e => setDraft(d => ({ ...d, label: e.target.value }))} onKeyDown={e => { if (e.key === 'Enter') saveEdits() }} /></label>
          </div>
          <button className="btn primary" disabled={busy || !edited} onClick={saveEdits}>{edited ? 'Save changes' : 'Nothing changed yet'}</button>
        </section>

        {(!photo || (!r.ownPhoto && r.label !== 'One size')) && (
          <section className="qv-box">
            <h3>{photo ? `Give ${r.label} its own photo` : 'Add a photo'}</h3>
            <p className="muted small">{photo ? `Right now #${showLive(r.live_number)} shows the product photo. A photo of this exact one helps you grab the right one when packing.` : 'A photo helps you and your helpers spot it fast on the shelf and when packing.'}</p>
            <div className="var-photo-btns">
              <label className={`btn outline-gold var-photo-btn${busy ? ' disabled' : ''}`}>📷 Take photo<input type="file" accept="image/*" capture="environment" hidden disabled={busy} onChange={addPhoto} /></label>
              <label className={`btn ghost var-photo-btn${busy ? ' disabled' : ''}`}>🖼️ From my photos<input type="file" accept="image/*" hidden disabled={busy} onChange={addPhoto} /></label>
            </div>
          </section>
        )}

        <section className="qv-box">
          <h3>Got more of these?</h3>
          <p className="muted small">Add the new pieces here. Each one gets its own tag with this Live #.</p>
          <div className="qv-stepper-row">
            <div className="stepper" role="group" aria-label="How many to add">
              <button type="button" onClick={() => setAdd(n => Math.max(1, n - 1))} aria-label="One less" disabled={add <= 1}>−</button>
              <input inputMode="numeric" value={add} aria-label="How many to add" onChange={e => setAdd(Math.min(500, Math.max(1, parseInt(e.target.value.replace(/\D/g, '') || '1', 10))))} />
              <button type="button" onClick={() => setAdd(n => Math.min(500, n + 1))} aria-label="One more">+</button>
            </div>
            <button className="btn primary" disabled={busy} onClick={addPieces}>Add {add}</button>
          </div>
          {newTags.length > 0 && (
            <Link className="btn gold qv-newtags" to={`/labels?tags=${newTags.join(',')}`}><Icon name="print" size={18} />Print the {newTags.length} new tag{newTags.length === 1 ? '' : 's'}</Link>
          )}
          <button type="button" className="link-btn self-start" onClick={() => onFix(r)}>Count is wrong? <b>Fix the count</b></button>
        </section>

        {r.inStock > 0 && (
          <section className="qv-box">
            <h3>Put them in a bin</h3>
            <p className="muted small">Moves all {r.inStock} piece{r.inStock === 1 ? '' : 's'} of #{showLive(r.live_number)} into one bin.</p>
            {bins && bins.length === 0 ? (
              <Link className="btn ghost" to="/locations">Set up your bins first</Link>
            ) : (
              <div className="qv-stepper-row">
                <select value={bin} onChange={e => setBin(e.target.value)} aria-label="Choose a bin">
                  <option value="">Choose a bin…</option>
                  {(bins ?? []).map(b => <option key={b.id} value={b.id}>{binLabel(b)}</option>)}
                </select>
                <button className="btn primary" disabled={!bin || busy} onClick={putAway}>Move</button>
              </div>
            )}
            <span className="muted small">Have a scanner? On <Link to="/scan">Scan</Link>, scan one tag, then the bin label.</span>
          </section>
        )}

        <div className="qv-foot">
          <Link className="link-btn" to={`/labels?variant=${r.id}&style=sale`}><Icon name="tag" size={16} /> Yellow sale tags</Link>
          {!isFree(r.live_number) && !freeAsk && <button className="link-btn" onClick={() => setFreeAsk(true)}>🎁 Make it free</button>}
          {r.inStock > 0 && <button className="link-btn danger-text" onClick={() => onDamage(r)}><Icon name="damaged" size={16} /> Some are damaged or missing</button>}
        </div>
        <button type="button" className="btn ghost big" onClick={onClose}>✓ Done, back to Stock</button>
      </div>
    </Sheet>
  )
}
