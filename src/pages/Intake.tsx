import { canPrintLabels } from '../lib/device'
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { loadBins, type Bin, binLabel } from '../lib/locations'
import { supabase } from '../lib/supabase'
import { useSession } from '../lib/session'
import { addUnits, compressImage, setVariationPhoto, uploadPhotos, sharePhotoWith, variationPhotosReady } from '../lib/data'
import VariationPhoto from '../components/VariationPhoto'
import type { JustSaved } from '../components/SavedNote'
import { CategorySelect, TagPicker } from '../components/Pickers'
import { EXTRA_FIELDS, fieldError, type ItemExtra } from '../lib/itemFields'
import { BAD_LIVE_NUMBER, cleanLiveNumber, FREE_LIVE, FREE_NEEDS_UPDATE, FREE_TYPED, isLiveNumberClash, liveNumberOwner, takenMessage } from '../lib/liveNumbers'

type Row = { key: number; label: string; price: string; cost: string; qty: string; live: string; photo: File | null }
type LiveCheck = { state: 'checking' | 'free' | 'taken' | 'bad'; text: string }

let nextKey = 1
const newRow = (label = '', price = '', cost = ''): Row => ({ key: nextKey++, label, price, cost, qty: '1', live: '', photo: null })

export default function Intake() {
  // Labels print from a laptop or computer only. On a phone or tablet there is just Save.
  const printHere = canPrintLabels()
  const { shop, settings } = useSession()
  const [tags, setTags] = useState<string[]>([])
  const navigate = useNavigate()
  const [name, setName] = useState('')
  const [brand, setBrand] = useState('')
  const [category, setCategory] = useState('')
  const [description, setDescription] = useState('')
  const [extra, setExtra] = useState<ItemExtra>({})
  const [rows, setRows] = useState<Row[]>([newRow('One size')])
  const [photos, setPhotos] = useState<File[]>([])
  const [busy, setBusy] = useState(false)
  // A free item: $0 and Live # 100, which every free item shares.
  const [free, setFree] = useState(false)
  const [msg, setMsg] = useState('')
  const [bins, setBins] = useState<Bin[]>([])
  const [binId, setBinId] = useState('')
  useEffect(() => { loadBins().then(setBins).catch(() => {}) }, [])
  // Already have this product? Point the seller at adding a new variation to it instead of a second item.
  const [match, setMatch] = useState<{ id: string; name: string; brand: string | null } | null>(null)
  useEffect(() => {
    const typed = name.trim()
    if (!shop || typed.length < 3) { setMatch(null); return }
    const t = window.setTimeout(async () => {
      // Same name, any capitals. % and _ are matched as plain letters.
      const { data } = await supabase.from('items').select('id,name,brand').eq('shop_id', shop.id).ilike('name', typed.replace(/[\\%_]/g, c => `\\${c}`)).limit(5)
      const b = brand.trim().toLowerCase()
      const hit = (data ?? []).find(i => !b || !i.brand || i.brand.trim().toLowerCase() === b)
      setMatch(hit ? { id: hit.id, name: hit.name, brand: hit.brand } : null)
    }, 500)
    return () => window.clearTimeout(t)
  }, [name, brand, shop])
  const [checks, setChecks] = useState<Record<number, LiveCheck>>({})
  const timers = useRef<Record<number, number>>({})

  /** Checks a typed Live Number as the seller types, so a taken number shows up right away. */
  function checkLive(key: number, raw: string) {
    window.clearTimeout(timers.current[key])
    const live = cleanLiveNumber(raw)
    if (live === '') { setChecks(c => { const n = { ...c }; delete n[key]; return n }); return }
    if (live === null) { setChecks(c => ({ ...c, [key]: { state: 'bad', text: BAD_LIVE_NUMBER } })); return }
    if (live === FREE_LIVE) { setChecks(c => ({ ...c, [key]: { state: 'bad', text: FREE_TYPED } })); return }
    setChecks(c => ({ ...c, [key]: { state: 'checking', text: 'Checking…' } }))
    timers.current[key] = window.setTimeout(async () => {
      if (!shop) return
      try {
        const owner = await liveNumberOwner(shop.id, live)
        setChecks(c => ({ ...c, [key]: owner ? { state: 'taken', text: takenMessage(live, owner) } : { state: 'free', text: `Live # ${live} is open. It's yours.` } }))
      } catch { setChecks(c => { const n = { ...c }; delete n[key]; return n }) }
    }, 400)
  }

  // Copy the picked files out first: clearing the picker (so the same photo can be picked again)
  // empties its file list, and React reads the list later than this line.
  function addPhotos(e: React.ChangeEvent<HTMLInputElement>) {
    const picked = Array.from(e.target.files ?? [])
    e.target.value = ''
    if (picked.length) setPhotos(p => [...p, ...picked])
  }
  const previews = useMemo(() => photos.map(f => URL.createObjectURL(f)), [photos])
  // Preview links for each variation's own photo. Rows sharing one photo share one link.
  const rowPhotoKey = rows.map(r => r.photo ? `${r.photo.name}:${r.photo.size}:${r.photo.lastModified}` : '').join('|')
  const rowPreviews = useMemo(() => {
    const m = new Map<File, string>()
    for (const r of rows) if (r.photo && !m.has(r.photo)) m.set(r.photo, URL.createObjectURL(r.photo))
    return m
  }, [rowPhotoKey]) // eslint-disable-line react-hooks/exhaustive-deps
  const rowsWithPhoto = rows.filter(r => r.photo).length
  const cantSave = busy || !name.trim() || (!free && Object.values(checks).some(c => c.state === 'taken' || c.state === 'bad'))
  const totalTags = rows.reduce((s, r) => s + (parseInt(r.qty, 10) || 0), 0)

  function update(key: number, patch: Partial<Row>) {
    setRows(rs => rs.map(r => (r.key === key ? { ...r, ...patch } : r)))
  }

  async function save(e: FormEvent) {
    e.preventDefault()
    if (!shop) return
    // Two buttons share this form. Only "Save and print" goes to printing. The plain Save button,
    // the Enter key and the Dazzle keyboard's green key all just save.
    const submitter = (e.nativeEvent as SubmitEvent).submitter as HTMLElement | null
    const andPrint = submitter?.dataset.print === 'yes'
    const labels = rows.map(r => r.label.trim() || 'One size')
    if (new Set(labels.map(l => l.toLowerCase())).size !== labels.length) {
      setMsg('Two variations have the same name. Give each one a different name.')
      return
    }
    const lives = rows.map(r => (free ? FREE_LIVE : cleanLiveNumber(r.live)))
    if (lives.some(l => l === null)) { setMsg(BAD_LIVE_NUMBER); return }
    if (!free && lives.includes(FREE_LIVE)) { setMsg(FREE_TYPED); return }
    const typed = free ? [] : lives.filter(Boolean) as string[]
    if (new Set(typed).size !== typed.length) {
      setMsg('Two variations have the same Live Number. Each variation needs its own number.')
      return
    }
    setBusy(true); setMsg('')
    try {
      // Make sure every number the seller typed is still free before saving anything.
      for (const live of typed) {
        const owner = await liveNumberOwner(shop.id, live)
        if (owner) { setMsg(takenMessage(live, owner)); setBusy(false); return }
      }
      const { data: item, error } = await supabase
        .from('items')
        .insert({ shop_id: shop.id, name: name.trim(), brand: brand.trim() || null, category: category.trim() || null, description: description.trim() || null, ...(tags.length ? { tags } : {}), ...Object.fromEntries(Object.entries(extra).filter(([, v]) => v && String(v).trim()).map(([k, v]) => [k, String(v).trim()])) })
        .select('id')
        .single()
      if (error) throw error

      const { data: variants, error: vErr } = await supabase
        .from('variants')
        .insert(rows.map((r, i) => ({ shop_id: shop.id, item_id: item.id, label: labels[i], price: free ? 0 : r.price ? Number(r.price) : null, cost: r.cost ? Number(r.cost) : null, ...(lives[i] ? { live_number: lives[i] } : {}) })))
        .select('id,label,live_number')
      if (vErr) {
        // Don't leave a half-saved item behind if a number was grabbed a moment ago.
        await supabase.from('items').delete().eq('id', item.id)
        if (free && isLiveNumberClash(vErr.message)) throw new Error(FREE_NEEDS_UPDATE)
        if (isLiveNumberClash(vErr.message)) throw new Error('One of those Live Numbers was just used by another item. Pick a different number and save again.')
        throw vErr
      }

      for (const v of variants ?? []) {
        const row = rows[labels.indexOf(v.label)]
        await addUnits(shop.id, v, parseInt(row?.qty ?? '0', 10) || 0, binId || null)
      }

      if (photos.length) await uploadPhotos(shop.id, item.id, photos)
      // Each variation's own photo. One picture used for several variations is stored once.
      const byFile = new Map<File, string[]>()
      for (const v of variants ?? []) {
        const f = rows[labels.indexOf(v.label)]?.photo
        if (f) byFile.set(f, [...(byFile.get(f) ?? []), v.id])
      }
      if (byFile.size) {
        if (await variationPhotosReady()) {
          for (const [f, ids] of byFile) {
            const path = await setVariationPhoto(shop.id, item.id, ids[0], await compressImage(f))
            if (ids.length > 1) await sharePhotoWith(shop.id, item.id, ids, path)
          }
        } else {
          // Database not updated yet: keep the pictures as product photos so nothing is lost.
          await uploadPhotos(shop.id, item.id, [...byFile.keys()], photos.length)
        }
      }
      if (andPrint) { navigate(`/labels?item=${item.id}`); return }
      // Plain Save: back to Stock, where the green Saved note offers to print now or add another.
      const saved: JustSaved = { id: item.id, name: name.trim(), lives: (variants ?? []).map(v => v.live_number as string), tags: totalTags }
      navigate('/inventory', { state: { saved } })
    } catch (err: any) {
      setMsg(fieldError(err?.message ?? 'Something went wrong saving this item.'))
      setBusy(false)
    }
  }

  return (
    <form onSubmit={save} className="stack">
      <div className="page-head"><div><h1>Receive items</h1></div><Link to="/receive/bulk" className="btn outline-gold">Bulk receive from CSV</Link></div>

      <section className="card stack">
        <label>Item name<input required value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Nike Air Max 90" /></label>
        {match && (
          <div className="same-item-note" role="status">
            <b>You already have {match.brand ? `${match.brand} ` : ''}{match.name} in stock.</b>
            <span className="muted small">Got it in a new size, color or scent? Add it to that item as a new variation, so it stays one product. A brand new item is only for a different product.</span>
            <Link className="btn gold" to={`/item/${match.id}?add=variation`}>+ Add a new variation to it</Link>
          </div>
        )}
        <div className="row2">
          <label>Brand<input value={brand} onChange={e => setBrand(e.target.value)} /></label>
          <label>Category<CategorySelect value={category} onChange={setCategory} options={settings.categories} /></label>
        </div>
        {bins.length > 0 && (
          <label>Put in bin (optional)
            <select value={binId} onChange={e => setBinId(e.target.value)}>
              <option value="">No bin yet</option>
              {bins.map(b => <option key={b.id} value={b.id}>{binLabel(b)}</option>)}
            </select>
          </label>
        )}
        <div className="stack tight-gap"><span className="label-text">Tags</span><TagPicker value={tags} onChange={setTags} options={settings.itemTags} /></div>
        <label>Notes<textarea rows={2} value={description} onChange={e => setDescription(e.target.value)} /></label>
        <details className="more-details">
          <summary><b>More details</b> <span className="muted small">Optional: condition, color, supplier and more, for sorting and filtering later.</span></summary>
          <div className="row2">
            {EXTRA_FIELDS.map(f => (
              <label key={f.key}>{f.label}
                {f.options ? (
                  <select value={extra[f.key] ?? ''} onChange={e => setExtra(x => ({ ...x, [f.key]: e.target.value }))}>
                    <option value="">Not set</option>
                    {f.options.map(o => <option key={o} value={o}>{o}</option>)}
                  </select>
                ) : (
                  <input type={f.type} value={extra[f.key] ?? ''} placeholder={f.placeholder ?? 'Optional'} list={f.suggest ? `in-sug-${f.key}` : undefined} onChange={e => setExtra(x => ({ ...x, [f.key]: e.target.value }))} />
                )}
                {f.suggest && <datalist id={`in-sug-${f.key}`}>{f.suggest.map(o => <option key={o} value={o} />)}</datalist>}
              </label>
            ))}
          </div>
        </details>
      </section>

      <section className="card stack">
        <h2>{rows.length > 1 ? 'Product photos' : 'Photos'}</h2>
        {rows.length > 1 && <p className="muted small">Photos of the whole product. Every variation without its own photo shows these. Add a photo of each scent, size or color under Variations below.</p>}
        <div className="var-photo-btns">
          <label className="btn outline-gold var-photo-btn">📷 Take photo
            <input type="file" accept="image/*" capture="environment" hidden onChange={addPhotos} />
          </label>
          <label className="btn ghost var-photo-btn">🖼️ From my photos
            <input type="file" accept="image/*" multiple hidden onChange={addPhotos} />
          </label>
        </div>
        {photos.length > 0 && <p className="muted small">{photos.length === 1 ? '1 photo ready.' : `${photos.length} photos ready.`} They save with the item when you tap Save.</p>}
        {previews.length > 0 && (
          <div className="thumbs">
            {previews.map((src, i) => (
              <div key={src} className="thumb">
                <img src={src} alt="" />
                <button type="button" onClick={() => setPhotos(p => p.filter((_, j) => j !== i))} aria-label="Remove photo">×</button>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className={`card stack free-pick${free ? ' on' : ''}`}>
        <button type="button" className={`free-toggle${free ? ' on' : ''}`} aria-pressed={free} onClick={() => setFree(f => !f)}>
          <span className="free-toggle-box" aria-hidden="true">{free ? '✓' : ''}</span>
          <span className="free-toggle-text"><b>🎁 Make it free</b><span>Price $0 and Live # 100, the number all your free items share.</span></span>
        </button>
        {free && <p className="free-note">Every free item is <b>#100</b>. When buyers type "sold 100", the app holds a free spot for them. You watch the replay and pick which free piece goes to each buyer.</p>}
      </section>

      <section className="card stack">
        <h2>Variations</h2>
        <p className="muted small">Each variation (size, color…) gets its own Live Number. Leave Live # empty and the app picks one, or type the number you already gave it. Cost is what you paid, so the app can show your profit. Quantity is how many pieces you have (one tag each).</p>
        {rows.map(r => (
          <div key={r.key} className="variant-block">
          <div className="variant-row">
            <label>Variation<input value={r.label} onChange={e => update(r.key, { label: e.target.value })} placeholder="Large / Red" /></label>
            {free ? <label>Price<input value="FREE" readOnly aria-readonly="true" className="free-price" /></label> : <label>Price<input inputMode="decimal" value={r.price} onChange={e => update(r.key, { price: e.target.value.replace(/[^0-9.]/g, '') })} placeholder="0.00" /></label>}
            <label>Cost<input inputMode="decimal" value={r.cost} onChange={e => update(r.key, { cost: e.target.value.replace(/[^0-9.]/g, '') })} placeholder="Paid" /></label>
            <label>Qty<input inputMode="numeric" value={r.qty} onChange={e => update(r.key, { qty: e.target.value.replace(/\D/g, '') })} /></label>
            {rows.length > 1 && <button type="button" className="icon-btn" onClick={() => setRows(rs => rs.filter(x => x.key !== r.key))} aria-label="Remove variation">×</button>}
          </div>
          {free ? <div className="live-own"><span className="live-own-note free-text">🎁 Live # 100 · free item</span></div> : <div className="live-own">
            <label><span>Live # <span className="muted small">(optional)</span></span>
              <input inputMode="numeric" maxLength={5} value={r.live} placeholder="Pick for me"
                onChange={e => { const v = e.target.value.replace(/[^0-9#]/g, ''); update(r.key, { live: v }); checkLive(r.key, v) }} />
            </label>
            {checks[r.key]
              ? <span className={`live-own-note ${checks[r.key].state === 'free' ? 'ok-text' : checks[r.key].state === 'checking' ? 'muted' : 'danger-text'}`} role="status">{checks[r.key].state === 'free' ? '✓ ' : checks[r.key].state === 'checking' ? '' : '✗ '}{checks[r.key].text}</span>
              : <span className="live-own-note muted small">Empty = the app picks a random open number.</span>}
          </div>}
          {rows.length > 1 && <VariationPhoto name={r.label || 'this variation'} own={r.photo ? rowPreviews.get(r.photo) ?? null : null} fallback={previews[0] ?? null}
            onPick={f => update(r.key, { photo: f })} onRemove={() => update(r.key, { photo: null })}>
            {r.photo && rows.length > 1 && rows.some(x => x.photo !== r.photo) && (
              <button type="button" className="btn gold var-photo-all" onClick={() => setRows(rs => rs.map(x => ({ ...x, photo: r.photo })))}>Use for all {rows.length} variations</button>
            )}
          </VariationPhoto>}
          </div>
        ))}
        {rows.length > 1 && <p className="muted small">{rowsWithPhoto === 0 ? 'Tip: a photo of each scent, size or color helps you and your helpers grab the right one when packing.' : `${rowsWithPhoto} of ${rows.length} variations have their own photo.`}</p>}
        <button type="button" className="btn dashed" onClick={() => setRows(rs => [...rs, newRow('', rs[rs.length - 1]?.price ?? '', rs[rs.length - 1]?.cost ?? '')])}>+ Add variation</button>
      </section>

      {msg && <p className="danger-text">{msg}</p>}
      <div className="save-pair">
        {/* Plain Save comes first, so Enter and the keyboard's green key do the plain save. */}
        <button className="btn primary big" data-print="no" disabled={cantSave}>
          {busy ? 'Saving…' : 'Save'}
        </button>
        {printHere && (
          <button className="btn outline-gold big" data-print="yes" disabled={cantSave}>
            {busy ? 'Saving…' : `Save and print ${totalTags} tag${totalTags === 1 ? '' : 's'}`}
          </button>
        )}
      </div>
      <p className="muted small center-text">{printHere
        ? 'Save keeps the product in your stock without printing. You\'ll go back to Stock, where you can print its tags now or later.'
        : 'Save keeps the product in your stock. Print its tags later from your laptop or computer: labels print from a computer only.'}</p>
    </form>
  )
}
