import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { loadBins, type Bin, binLabel } from '../lib/locations'
import { supabase } from '../lib/supabase'
import { useSession } from '../lib/session'
import { addUnits, uploadPhotos } from '../lib/data'
import { CategorySelect, TagPicker } from '../components/Pickers'
import { EXTRA_FIELDS, fieldError, type ItemExtra } from '../lib/itemFields'
import { BAD_LIVE_NUMBER, cleanLiveNumber, isLiveNumberClash, liveNumberOwner, takenMessage } from '../lib/liveNumbers'

type Row = { key: number; label: string; price: string; cost: string; qty: string; live: string }
type LiveCheck = { state: 'checking' | 'free' | 'taken' | 'bad'; text: string }

let nextKey = 1
const newRow = (label = '', price = '', cost = ''): Row => ({ key: nextKey++, label, price, cost, qty: '1', live: '' })

export default function Intake() {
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
  const [msg, setMsg] = useState('')
  const [saved, setSaved] = useState<{ id: string; name: string; lives: string[]; tags: number } | null>(null)
  const [bins, setBins] = useState<Bin[]>([])
  const [binId, setBinId] = useState('')
  useEffect(() => { loadBins().then(setBins).catch(() => {}) }, [])
  const [checks, setChecks] = useState<Record<number, LiveCheck>>({})
  const timers = useRef<Record<number, number>>({})

  /** Checks a typed Live Number as the seller types, so a taken number shows up right away. */
  function checkLive(key: number, raw: string) {
    window.clearTimeout(timers.current[key])
    const live = cleanLiveNumber(raw)
    if (live === '') { setChecks(c => { const n = { ...c }; delete n[key]; return n }); return }
    if (live === null) { setChecks(c => ({ ...c, [key]: { state: 'bad', text: BAD_LIVE_NUMBER } })); return }
    setChecks(c => ({ ...c, [key]: { state: 'checking', text: 'Checking…' } }))
    timers.current[key] = window.setTimeout(async () => {
      if (!shop) return
      try {
        const owner = await liveNumberOwner(shop.id, live)
        setChecks(c => ({ ...c, [key]: owner ? { state: 'taken', text: takenMessage(live, owner) } : { state: 'free', text: `Live # ${live} is free. It's yours.` } }))
      } catch { setChecks(c => { const n = { ...c }; delete n[key]; return n }) }
    }, 400)
  }

  const previews = useMemo(() => photos.map(f => URL.createObjectURL(f)), [photos])
  const cantSave = busy || !name.trim() || Object.values(checks).some(c => c.state === 'taken' || c.state === 'bad')
  const totalTags = rows.reduce((s, r) => s + (parseInt(r.qty, 10) || 0), 0)

  function update(key: number, patch: Partial<Row>) {
    setRows(rs => rs.map(r => (r.key === key ? { ...r, ...patch } : r)))
  }

  /** Clears the form for the next product. The bin stays picked, since a batch usually goes in one bin. */
  function startFresh() {
    setName(''); setBrand(''); setCategory(''); setDescription(''); setExtra({}); setTags([])
    setRows([newRow('One size')]); setPhotos([]); setChecks({}); setMsg('')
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
    const lives = rows.map(r => cleanLiveNumber(r.live))
    if (lives.some(l => l === null)) { setMsg(BAD_LIVE_NUMBER); return }
    const typed = lives.filter(Boolean) as string[]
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
        .insert(rows.map((r, i) => ({ shop_id: shop.id, item_id: item.id, label: labels[i], price: r.price ? Number(r.price) : null, cost: r.cost ? Number(r.cost) : null, ...(lives[i] ? { live_number: lives[i] } : {}) })))
        .select('id,label,live_number')
      if (vErr) {
        // Don't leave a half-saved item behind if a number was grabbed a moment ago.
        await supabase.from('items').delete().eq('id', item.id)
        if (isLiveNumberClash(vErr.message)) throw new Error('One of those Live Numbers was just used by another item. Pick a different number and save again.')
        throw vErr
      }

      for (const v of variants ?? []) {
        const row = rows[labels.indexOf(v.label)]
        await addUnits(shop.id, v, parseInt(row?.qty ?? '0', 10) || 0, binId || null)
      }

      if (photos.length) await uploadPhotos(shop.id, item.id, photos)
      if (andPrint) { navigate(`/labels?item=${item.id}`); return }
      setSaved({ id: item.id, name: name.trim(), lives: (variants ?? []).map(v => v.live_number as string), tags: totalTags })
      startFresh()
      setBusy(false)
      window.scrollTo({ top: 0, behavior: 'smooth' })
    } catch (err: any) {
      setMsg(fieldError(err?.message ?? 'Something went wrong saving this item.'))
      setBusy(false)
    }
  }

  return (
    <form onSubmit={save} className="stack">
      <div className="page-head"><div><h1>Receive items</h1></div><Link to="/receive/bulk" className="btn outline-gold">Bulk receive from CSV</Link></div>

      {saved && (
        <section className="card stack success-card saved-note" role="status">
          <b className="big-text">✓ Saved: {saved.name}</b>
          <span>Live # {saved.lives.join(', ')} {saved.lives.length === 1 ? 'is' : 'are'} in your stock. No tags printed yet. Print them now or any time from the item's page.</span>
          <div className="save-pair">
            <Link className="btn gold big" to={`/labels?item=${saved.id}`}>Print {saved.tags === 1 ? 'its tag' : `its ${saved.tags} tags`} now</Link>
            <Link className="btn ghost big" to={`/item/${saved.id}`}>See the item</Link>
          </div>
          <span className="muted small">The form below is clear and ready for your next product.</span>
        </section>
      )}

      <section className="card stack">
        <label>Item name<input required value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Nike Air Max 90" /></label>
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
        <h2>Photos</h2>
        <label className="photo-pick">
          <input type="file" accept="image/*" capture="environment" multiple
            onChange={e => { setPhotos(p => [...p, ...Array.from(e.target.files ?? [])]); e.target.value = '' }} />
          <span>📷 Take or add photos</span>
        </label>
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

      <section className="card stack">
        <h2>Variations</h2>
        <p className="muted small">Each variation (size, color…) gets its own Live Number. Leave Live # empty and the app picks one, or type the number you already gave it. Cost is what you paid, so the app can show your profit. Quantity is how many pieces you have (one tag each).</p>
        {rows.map(r => (
          <div key={r.key} className="variant-block">
          <div className="variant-row">
            <label>Variation<input value={r.label} onChange={e => update(r.key, { label: e.target.value })} placeholder="Large / Red" /></label>
            <label>Price<input inputMode="decimal" value={r.price} onChange={e => update(r.key, { price: e.target.value.replace(/[^0-9.]/g, '') })} placeholder="0.00" /></label>
            <label>Cost<input inputMode="decimal" value={r.cost} onChange={e => update(r.key, { cost: e.target.value.replace(/[^0-9.]/g, '') })} placeholder="Paid" /></label>
            <label>Qty<input inputMode="numeric" value={r.qty} onChange={e => update(r.key, { qty: e.target.value.replace(/\D/g, '') })} /></label>
            {rows.length > 1 && <button type="button" className="icon-btn" onClick={() => setRows(rs => rs.filter(x => x.key !== r.key))} aria-label="Remove variation">×</button>}
          </div>
          <div className="live-own">
            <label><span>Live # <span className="muted small">(optional)</span></span>
              <input inputMode="numeric" maxLength={5} value={r.live} placeholder="Pick for me"
                onChange={e => { const v = e.target.value.replace(/[^0-9#]/g, ''); update(r.key, { live: v }); checkLive(r.key, v) }} />
            </label>
            {checks[r.key]
              ? <span className={`live-own-note ${checks[r.key].state === 'free' ? 'ok-text' : checks[r.key].state === 'checking' ? 'muted' : 'danger-text'}`} role="status">{checks[r.key].state === 'free' ? '✓ ' : checks[r.key].state === 'checking' ? '' : '✗ '}{checks[r.key].text}</span>
              : <span className="live-own-note muted small">Empty = the app picks a random free number.</span>}
          </div>
          </div>
        ))}
        <button type="button" className="btn dashed" onClick={() => setRows(rs => [...rs, newRow('', rs[rs.length - 1]?.price ?? '', rs[rs.length - 1]?.cost ?? '')])}>+ Add variation</button>
      </section>

      {msg && <p className="danger-text">{msg}</p>}
      <div className="save-pair">
        {/* Plain Save comes first, so Enter and the keyboard's green key do the plain save. */}
        <button className="btn primary big" data-print="no" disabled={cantSave}>
          {busy ? 'Saving…' : 'Save'}
        </button>
        <button className="btn outline-gold big" data-print="yes" disabled={cantSave}>
          {busy ? 'Saving…' : `Save and print ${totalTags} tag${totalTags === 1 ? '' : 's'}`}
        </button>
      </div>
      <p className="muted small center-text">Save keeps the product in your stock without printing. You can print its tags later from the item's page.</p>
    </form>
  )
}
