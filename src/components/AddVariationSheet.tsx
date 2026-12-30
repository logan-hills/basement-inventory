import { useEffect, useMemo, useRef, useState } from 'react'
import Sheet from './Sheet'
import VariationPhoto from './VariationPhoto'
import { supabase } from '../lib/supabase'
import { useSession } from '../lib/session'
import { addUnits, compressImage, setVariationPhoto, uploadPhotos, variationPhotosReady } from '../lib/data'
import { loadBins, binLabel, type Bin } from '../lib/locations'
import { fieldError } from '../lib/itemFields'
import { BAD_LIVE_NUMBER, cleanLiveNumber, FREE_LIVE, FREE_NEEDS_UPDATE, FREE_TYPED, isFree, isLiveNumberClash, liveNumberOwner, takenMessage } from '../lib/liveNumbers'
import { cursorReady } from '../lib/keyboard'

export type AddVariationItem = {
  id: string
  name: string
  variants: { id: string; label: string; live_number: string; price: number | null; cost: number | null }[]
}

export type AddedVariation = { id: string; label: string; live_number: string; tags: string[] }

type LiveCheck = { state: 'checking' | 'free' | 'taken' | 'bad'; text: string }

/**
 * Add a new variation (a new size, color or scent) to an item that is already in stock.
 * For the day a seller gets more of the same product, but in a variation she didn't have before.
 * The new variation gets its own Live # and its own tags, and stays part of the same item.
 */
export default function AddVariationSheet({ item, open, productPhoto, onClose, onAdded }: {
  item: AddVariationItem
  open: boolean
  /** The product photo, shown faded until the new variation gets its own. */
  productPhoto?: string | null
  onClose: () => void
  onAdded: (v: AddedVariation) => void
}) {
  const { shop } = useSession()
  // A free item (every variation is Live # 100) gets free variations too.
  const free = item.variants.length > 0 && item.variants.every(v => isFree(v.live_number))
  const last = item.variants[item.variants.length - 1]
  const onlyOneSize = item.variants.length === 1 && item.variants[0].label.trim().toLowerCase() === 'one size'

  const [label, setLabel] = useState('')
  const [oldLabel, setOldLabel] = useState('')
  const [price, setPrice] = useState('')
  const [cost, setCost] = useState('')
  const [qty, setQty] = useState('1')
  const [live, setLive] = useState('')
  const [check, setCheck] = useState<LiveCheck | null>(null)
  const [photo, setPhoto] = useState<File | null>(null)
  const [bins, setBins] = useState<Bin[]>([])
  const [binId, setBinId] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const timer = useRef<number | undefined>(undefined)

  // Fresh form each time it opens, with the last variation's price and cost already filled in.
  useEffect(() => {
    if (!open) return
    setLabel(''); setOldLabel(''); setQty('1'); setLive(''); setCheck(null); setPhoto(null); setMsg(''); setBusy(false)
    setPrice(last?.price != null && !free ? String(last.price) : '')
    setCost(last?.cost != null ? String(last.cost) : '')
    loadBins().then(setBins).catch(() => {})
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps

  const preview = useMemo(() => (photo ? URL.createObjectURL(photo) : null), [photo])
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview) }, [preview])

  const taken = (name: string, exceptId?: string) => item.variants.some(v => v.id !== exceptId && v.label.trim().toLowerCase() === name.trim().toLowerCase())

  function checkLive(raw: string) {
    window.clearTimeout(timer.current)
    const n = cleanLiveNumber(raw)
    if (n === '') { setCheck(null); return }
    if (n === null) { setCheck({ state: 'bad', text: BAD_LIVE_NUMBER }); return }
    if (n === FREE_LIVE) { setCheck({ state: 'bad', text: FREE_TYPED }); return }
    setCheck({ state: 'checking', text: 'Checking…' })
    timer.current = window.setTimeout(async () => {
      if (!shop) return
      try {
        const owner = await liveNumberOwner(shop.id, n)
        setCheck(owner ? { state: 'taken', text: takenMessage(n, owner) } : { state: 'free', text: `Live # ${n} is open. It's yours.` })
      } catch { setCheck(null) }
    }, 400)
  }

  async function save() {
    if (!shop) return
    const name = label.trim()
    if (!name) { setMsg('Give the new variation a name, like Medium, Red or Lavender.'); return }
    if (taken(name)) { setMsg(`${item.name} already has a variation called ${name}. Use a different name, or add more pieces to that one instead.`); return }
    const renameTo = onlyOneSize ? oldLabel.trim() : ''
    if (renameTo && renameTo.toLowerCase() === name.toLowerCase()) { setMsg('The new one and the one you already have need different names.'); return }
    const n = free ? FREE_LIVE : cleanLiveNumber(live)
    if (n === null) { setMsg(BAD_LIVE_NUMBER); return }
    if (!free && n === FREE_LIVE) { setMsg(FREE_TYPED); return }
    const p = free ? 0 : price.trim() ? Number(price) : null
    if (p != null && Number.isNaN(p)) { setMsg('Type a price, like 12 or 12.50.'); return }
    const c = cost.trim() ? Number(cost) : null
    if (c != null && Number.isNaN(c)) { setMsg('Type what you paid, like 4 or 4.50.'); return }
    const count = Math.min(500, parseInt(qty, 10) || 0)

    setBusy(true); setMsg('')
    try {
      if (n && !free) {
        const owner = await liveNumberOwner(shop.id, n)
        if (owner) { setMsg(takenMessage(n, owner)); setBusy(false); return }
      }
      const { data: v, error } = await supabase
        .from('variants')
        .insert({ shop_id: shop.id, item_id: item.id, label: name, price: p, cost: c, ...(n ? { live_number: n } : {}) })
        .select('id,label,live_number')
        .single()
      if (error) {
        if (free && isLiveNumberClash(error.message)) throw new Error(FREE_NEEDS_UPDATE)
        if (isLiveNumberClash(error.message)) throw new Error('That Live Number was just used by another item. Pick a different number, or leave the box empty.')
        throw error
      }
      // Give the "One size" a real name now that there are two.
      if (renameTo) await supabase.from('variants').update({ label: renameTo }).eq('id', item.variants[0].id)
      const tags = await addUnits(shop.id, v, count, binId || null)
      if (photo) {
        if (await variationPhotosReady()) await setVariationPhoto(shop.id, item.id, v.id, await compressImage(photo))
        else await uploadPhotos(shop.id, item.id, [photo], 1000)
      }
      onAdded({ id: v.id, label: v.label, live_number: v.live_number, tags })
    } catch (err: any) {
      setMsg(fieldError(err?.message ?? 'That didn\'t save. Try again.'))
      setBusy(false)
    }
  }

  const cantSave = busy || !label.trim() || (!free && (check?.state === 'taken' || check?.state === 'bad'))

  return (
    <Sheet open={open} onClose={() => { if (!busy) onClose() }} title="Add a new variation">
      {open && (
        <div className="stack">
          <p className="muted small">Got <b>{item.name}</b> in a new size, color or scent? Add it here so it stays the same product. It gets its own Live # and its own tags.</p>

          {onlyOneSize && (
            <label>What is the one you already have? <span className="muted small">(optional)</span>
              <input value={oldLabel} onChange={e => setOldLabel(e.target.value)} placeholder="e.g. Black" />
              <span className="muted small">Right now it's called One size. Name it so buyers and helpers can tell the two apart. Its Live # and tags stay the same.</span>
            </label>
          )}

          <label>New variation
            <input autoFocus={cursorReady()} value={label} onChange={e => { setLabel(e.target.value); setMsg('') }} placeholder="e.g. Large / Red" />
          </label>

          <div className="row3">
            {free ? <label>Price<input value="FREE" readOnly aria-readonly="true" className="free-price" /></label>
              : <label>Price<input inputMode="decimal" value={price} placeholder="0.00" onChange={e => setPrice(e.target.value.replace(/[^0-9.]/g, ''))} /></label>}
            <label>Cost (paid)<input inputMode="decimal" value={cost} placeholder="Paid" onChange={e => setCost(e.target.value.replace(/[^0-9.]/g, ''))} /></label>
            <label>How many<input inputMode="numeric" value={qty} onChange={e => setQty(e.target.value.replace(/\D/g, ''))} /></label>
          </div>

          {free ? <div className="live-own"><span className="live-own-note free-text">🎁 Live # 100 · free item, like the rest of {item.name}</span></div> : (
            <div className="live-own">
              <label><span>Live # <span className="muted small">(optional)</span></span>
                <input inputMode="numeric" maxLength={5} value={live} placeholder="Pick for me"
                  onChange={e => { const x = e.target.value.replace(/[^0-9#]/g, ''); setLive(x); checkLive(x) }} />
              </label>
              {check
                ? <span className={`live-own-note ${check.state === 'free' ? 'ok-text' : check.state === 'checking' ? 'muted' : 'danger-text'}`} role="status">{check.state === 'free' ? '✓ ' : check.state === 'checking' ? '' : '✗ '}{check.text}</span>
                : <span className="live-own-note muted small">Empty = the app picks a random open number.</span>}
            </div>
          )}

          {bins.length > 0 && (
            <label>Put in bin (optional)
              <select value={binId} onChange={e => setBinId(e.target.value)}>
                <option value="">No bin yet</option>
                {bins.map(b => <option key={b.id} value={b.id}>{binLabel(b)}</option>)}
              </select>
            </label>
          )}

          <VariationPhoto name={label || 'the new variation'} own={preview} fallback={productPhoto ?? null} onPick={setPhoto} onRemove={() => setPhoto(null)} />

          {msg && <p className="danger-text" role="status">{msg}</p>}
          <button type="button" className="btn primary big" disabled={cantSave} onClick={save}>
            {busy ? 'Saving…' : `Add ${label.trim() || 'variation'}${(parseInt(qty, 10) || 0) > 0 ? ` · ${parseInt(qty, 10)} tag${parseInt(qty, 10) === 1 ? '' : 's'}` : ''}`}
          </button>
          <button type="button" className="btn ghost big" disabled={busy} onClick={onClose}>Cancel</button>
        </div>
      )}
    </Sheet>
  )
}
