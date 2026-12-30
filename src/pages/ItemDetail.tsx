import { spotText, useLayout } from '../lib/useLayout'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useSession } from '../lib/session'
import { ago, loadOnlineLink, loadOnlineListings, setChannelMany, setSellOnline, type OnlineLink, type OnlineListing } from '../lib/onlineStore'
import { useToast } from '../lib/toast'
import { shelfPrice } from '../lib/stock'
import { addUnits, clearVariationPhoto, money, ownPhoto, photoSel, photoUrls, productPhotos, removePhoto, restoreUnit, setVariationPhoto, uploadPhotos, sharePhotoWith, type Photo } from '../lib/data'
import VariationPhoto from '../components/VariationPhoto'
import AddVariationSheet, { type AddedVariation } from '../components/AddVariationSheet'
import DamageSheet from '../components/DamageSheet'
import CountFixSheet from '../components/CountFixSheet'
import type { DamageLine } from '../components/DamageQtySheet'
import Icon from '../components/Icon'
import SwipeRow from '../components/SwipeRow'
import { CategorySelect, TagPicker } from '../components/Pickers'
import { EXTRA_FIELDS, fieldError, type ItemExtra } from '../lib/itemFields'
import MoveToBinSheet from '../components/MoveToBinSheet'
import DeleteStockSheet, { type DeleteTarget } from '../components/DeleteStockSheet'
import MoreActions from '../components/ActionSheet'
import type { Sibling } from '../lib/locations'
import { changeReceived, readMoney, renameVariation } from '../lib/editStock'
import { localDay } from '../lib/dates'
import { BAD_LIVE_NUMBER, changeLiveNumber, cleanLiveNumber, FREE_TYPED, isFree, liveNumberOwner, makeFree, showLive, stopFree, takenMessage } from '../lib/liveNumbers'
import { cursorReady } from '../lib/keyboard'

type UnitRow = { id: string; tag_code: string; status: string; removed_reason: string | null; location: { id: string; code: string; name: string } | null }
type VariantRow = { id: string; label: string; live_number: string; price: number | null; cost: number | null; weight_lb: number | null; upc?: string | null; sku?: string | null; sale_price?: number | null; sell_online?: boolean; sell_vip?: boolean; units: UnitRow[] }
type ItemRow = ItemExtra & { id: string; name: string; brand: string | null; category: string | null; description: string | null; tags?: string[]; created_at: string; variants: VariantRow[]; photos: (Photo & { id: string })[] }

/** Pieces shown per variation before Show all. */
const SHORT_LIST = 8

export default function ItemDetail() {
  const { id } = useParams()
  const { shop, settings, isTeam } = useSession()
  const toast = useToast()
  const [item, setItem] = useState<ItemRow | null>(null)
  const layout = useLayout()
  const [urls, setUrls] = useState<Record<string, string>>({})
  const [photo, setPhoto] = useState(0)
  const [reprint, setReprint] = useState<Set<string>>(new Set())
  const [bulk, setBulk] = useState<{ units: { id: string; tag_code: string; label: string }[]; choose: boolean } | null>(null)
  const toggleReprint = (code: string) => setReprint(s => { const n = new Set(s); if (n.has(code)) n.delete(code); else n.add(code); return n })
  const [damage, setDamage] = useState<{ id: string; tag_code: string; label: string } | null>(null)
  const [fixLine, setFixLine] = useState<DamageLine[] | null>(null)
  const [fixTags, setFixTags] = useState<{ id: string; tag_code: string }[] | null>(null)
  const [addQty, setAddQty] = useState<Record<string, number>>({})
  const [newTags, setNewTags] = useState<Record<string, string[]>>({})
  const [liveEdit, setLiveEdit] = useState<{ id: string; value: string; note: string; bad: boolean; busy: boolean } | null>(null)
  const [liveChanged, setLiveChanged] = useState<string | null>(null)
  // Making a variation free (price $0, Live # 100), or taking it back off the free list.
  const [freeEdit, setFreeEdit] = useState<{ id: string; mode: 'make' | 'stop'; price: string; live: string; note: string; busy: boolean } | null>(null)
  const [photoBusy, setPhotoBusy] = useState<string | null>(null)
  // Website shop (founder shop owner only, never team members): the link, and each variation's listing.
  const [online, setOnline] = useState<OnlineLink | null>(null)
  const [listings, setListings] = useState<Record<string, OnlineListing>>({})
  // Adding a new size, color or scent to this item later on. ?add=variation opens it right away.
  const [params, setParams] = useSearchParams()
  const [addVar, setAddVar] = useState(params.get('add') === 'variation')
  const [justAdded, setJustAdded] = useState<string | null>(null)

  // Moving exact pieces to a bin, deleting something made by mistake, and long tag lists.
  const [moveTags, setMoveTags] = useState<Sibling[] | null>(null)
  const [deleting, setDeleting] = useState<DeleteTarget | null>(null)
  const [allTags, setAllTags] = useState<Set<string>>(new Set())
  // Bumped when a typed value can't be saved, so the box goes back to what is really saved.
  const [redo, setRedo] = useState(0)
  const refuse = (msg: string) => { toast(msg, { kind: 'bad' }); setRedo(n => n + 1) }

  const [gone, setGone] = useState(false)
  const load = useCallback(async () => {
    setGone(false)
    const { data, error } = await supabase
      .from('items')
      .select(`*, variants(*, units(id,tag_code,status,removed_reason, location:locations(id,code,name))), photos:item_photos(${await photoSel()})`)
      .eq('id', id!)
      .single()
    if (error) {
      // no such item (deleted, or an old link): say so instead of loading forever
      if (error.code === 'PGRST116' || error.code === '22P02') setGone(true)
      else toast(error.message, { kind: 'bad' })
      return
    }
    const it = data as any as ItemRow
    it.photos.sort((a, b) => a.sort - b.sort)
    it.variants.sort((a, b) => a.label.localeCompare(b.label))
    it.variants.forEach(v => v.units.sort((a, b) => a.tag_code.localeCompare(b.tag_code)))
    setItem(it)
    setUrls(await photoUrls(it.photos.map(p => p.path)))
    if (shop?.plan === 'founder' && !isTeam) {
      const l = await loadOnlineLink(shop.id)
      setOnline(l)
      if (l) setListings(await loadOnlineListings(it.variants.map(v => v.id)))
    }
  }, [id, toast, shop?.id, shop?.plan, isTeam])

  async function toggleOnline(v: VariantRow, on: boolean) {
    try {
      await setSellOnline(v.id, on)
      setItem(it => it && { ...it, variants: it.variants.map(x => x.id === v.id ? { ...x, sell_online: on } : x) })
      toast(on ? 'It goes on your website within 5 minutes' : 'It comes off your website within 5 minutes', { kind: 'ok' })
    } catch (e: any) { toast(e.message, { kind: 'bad' }) }
  }

  async function toggleVip(v: VariantRow, on: boolean) {
    try {
      await setChannelMany([v.id], 'vip', on)
      setItem(it => it && { ...it, variants: it.variants.map(x => x.id === v.id ? { ...x, sell_vip: on } : x) })
      toast(on ? 'It shows in the VIP store now' : 'It is out of the VIP store', { kind: 'ok' })
    } catch (e: any) { toast(e.message, { kind: 'bad' }) }
  }

  useEffect(() => { load() }, [load])

  // Fields save as you leave them. "Save and back to Stock" finishes the box you're in,
  // waits for every save to land, then goes back to the Stock list.
  const navigate = useNavigate()
  const pending = useRef(new Set<Promise<unknown>>())
  const [leaving, setLeaving] = useState(false)
  function track<A extends unknown[]>(fn: (...a: A) => Promise<unknown>) {
    return (...a: A) => { const p = fn(...a); pending.current.add(p); p.finally(() => pending.current.delete(p)); return p }
  }
  async function saveAndBack() {
    setLeaving(true)
    ;(document.activeElement as HTMLElement | null)?.blur()
    await new Promise(res => setTimeout(res, 60))
    await Promise.allSettled([...pending.current])
    toast('All changes saved', { kind: 'ok' })
    navigate('/inventory')
  }

  const saveItem = track(async (patch: Record<string, unknown>, msg: string) => {
    if (!item) return
    setItem({ ...item, ...patch } as ItemRow)
    const { error } = await supabase.from('items').update(patch).eq('id', item.id)
    if (error) { toast(error.message.includes('tags') ? 'Tags need a quick database update first.' : fieldError(error.message), { kind: 'bad' }); load() }
    else toast(msg, { kind: 'ok' })
  })

  const saveMoney = track(async (v: VariantRow, field: 'price' | 'cost', raw: string) => {
    const val = readMoney(raw)
    if (val === undefined) { refuse('Type an amount, like 12 or 12.50'); return }
    if (val === v[field]) return
    const { error } = await supabase.from('variants').update({ [field]: val }).eq('id', v.id)
    if (error) toast(error.message, { kind: 'bad' })
    else { toast(`${field === 'price' ? 'Price' : 'Cost'} saved`, { kind: 'ok' }); load() }
  })

  const saveWeight = track(async (v: VariantRow, raw: string) => {
    const val = raw.trim() === '' ? null : Number(raw)
    if (val !== null && (Number.isNaN(val) || val < 0)) { refuse('Type a weight in pounds, like 1.2'); return }
    if (val === v.weight_lb) return
    const { error } = await supabase.from('variants').update({ weight_lb: val }).eq('id', v.id)
    if (error) toast(error.message, { kind: 'bad' })
    else { toast(val === null ? 'Weight cleared' : `Weight saved: ${val} lb`, { kind: 'ok' }); load() }
  })

  const saveUpc = track(async (v: VariantRow, raw: string) => {
    const val = raw.replace(/\s+/g, '') || null
    if (val === (v.upc ?? null)) return
    const { error } = await supabase.from('variants').update({ upc: val }).eq('id', v.id)
    if (error) toast(error.message, { kind: 'bad' })
    else { toast(val ? `UPC saved: ${val}` : 'UPC cleared', { kind: 'ok' }); load() }
  })

  const saveVariant = track(async (v: VariantRow, field: 'sku' | 'sale_price', raw: string) => {
    let val: string | number | null = raw.trim() === '' ? null : raw.trim()
    if (field === 'sale_price' && val !== null) { const n = readMoney(raw); if (n === undefined) { refuse('Type a sale price, like 9 or 9.99'); return } val = n }
    if (val === (v[field] ?? null)) return
    const { error } = await supabase.from('variants').update({ [field]: val }).eq('id', v.id)
    if (error) toast(fieldError(error.message), { kind: 'bad' })
    else { toast(field === 'sku' ? (val ? `SKU saved: ${val}` : 'SKU cleared') : (val == null ? 'Sale price cleared' : `Sale price saved: ${money(val as number)}`), { kind: 'ok' }); load() }
  })

  const saveLabel = track(async (v: VariantRow, raw: string) => {
    const label = raw.trim()
    if (label === v.label) return
    if (!label) { refuse('Give this one a name, like Medium or Red. One size is fine too.'); return }
    if (item?.variants.some(x => x.id !== v.id && x.label.trim().toLowerCase() === label.toLowerCase())) { refuse(`${item.name} already has a variation called ${label}.`); return }
    try { await renameVariation(v.id, label); toast(`Now called ${label}. Its Live # and tags stay the same.`, { kind: 'ok' }); load() }
    catch (e: any) { refuse(e?.message ?? 'Could not rename it. Try again.') }
  })

  const saveReceived = track(async (day: string) => {
    if (!item || !day || day === localDay(new Date(item.created_at))) return
    if (day > localDay()) { refuse('Pick today or an earlier day.'); return }
    try { await changeReceived(item, item.variants.map(v => v.id), day); toast('Received date saved', { kind: 'ok' }) }
    catch (e: any) { refuse(e?.message ?? 'Could not save the date. Try again.') }
    load()
  })

  /** Puts a product photo first, so it is the one Stock, labels and lives show. */
  async function makeMain(p: Photo & { id: string }) {
    const first = Math.min(...productPhotos(item?.photos).map(x => x.sort))
    const { error } = await supabase.from('item_photos').update({ sort: first - 1 }).eq('id', p.id)
    if (error) { toast(error.message, { kind: 'bad' }); return }
    setPhoto(0); toast('This is the main photo now', { kind: 'ok' }); load()
  }

  const pickedUnits = () => (item?.variants ?? []).flatMap(v => v.units.filter(u => u.status === 'in_stock' && reprint.has(u.tag_code)))
  const asTags = (us: UnitRow[]): Sibling[] => us.map(u => ({ id: u.id, tag_code: u.tag_code, location_id: u.location?.id ?? null, location: u.location ? { code: u.location.code } : null }))

  function saveText(field: string, raw: string, label: string) {
    if (!item) return
    const val = raw.trim() || null
    if (val === ((item as any)[field] ?? null)) return
    if (field === 'name' && !val) { refuse('Every item needs a name.'); return }
    saveItem({ [field]: val }, val ? `${label} saved` : `${label} cleared`)
  }

  async function addMore(v: VariantRow) {
    if (!shop) return
    const n = addQty[v.id] ?? 1
    if (n < 1) return
    const codes = await addUnits(shop.id, v, n)
    setAddQty(q => ({ ...q, [v.id]: 1 }))
    setNewTags(t => ({ ...t, [v.id]: codes }))
    toast(`Added ${n} to #${showLive(v.live_number)}. Now print ${n === 1 ? 'its tag' : 'their tags'}.`, { kind: 'ok' })
    load()
  }

  function onVariationAdded(v: AddedVariation) {
    setAddVar(false)
    if (params.get('add')) setParams({}, { replace: true })
    if (v.tags.length) setNewTags(t => ({ ...t, [v.id]: v.tags }))
    setJustAdded(v.id)
    toast(`${v.label} added as Live # ${showLive(v.live_number)}${v.tags.length ? ` with ${v.tags.length} tag${v.tags.length === 1 ? '' : 's'}. Print ${v.tags.length === 1 ? 'it' : 'them'} from a computer.` : '.'}`, { kind: 'ok' })
    load()
  }
  // Bring the new variation into view once it shows up.
  useEffect(() => {
    if (!justAdded || !item?.variants.some(v => v.id === justAdded)) return
    document.getElementById(`var-${justAdded}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }, [justAdded, item])

  async function saveLiveNumber(v: VariantRow) {
    if (!shop || !liveEdit) return
    const live = cleanLiveNumber(liveEdit.value)
    if (!live) { setLiveEdit({ ...liveEdit, note: live === '' ? 'Type the Live Number you want, like 4821.' : BAD_LIVE_NUMBER, bad: true }); return }
    if (live === v.live_number) { setLiveEdit(null); return }
    if (isFree(live)) { setLiveEdit({ ...liveEdit, note: FREE_TYPED, bad: true }); return }
    setLiveEdit({ ...liveEdit, busy: true, note: 'Checking…', bad: false })
    try {
      const owner = await liveNumberOwner(shop.id, live, v.id)
      if (owner) { setLiveEdit({ ...liveEdit, busy: false, note: takenMessage(live, owner, false), bad: true }); return }
      const { renamed } = await changeLiveNumber(shop.id, v.id, live)
      setLiveEdit(null)
      setLiveChanged(renamed > 0 ? v.id : null)
      toast(renamed > 0 ? `Live # is now ${live}. Print new tags for ${renamed === 1 ? 'this piece' : `these ${renamed} pieces`}.` : `Live # is now ${live}.`, { kind: 'ok' })
      load()
    } catch (err: any) {
      setLiveEdit({ ...liveEdit, busy: false, note: err?.message ?? 'Could not change the Live Number.', bad: true })
    }
  }

  async function confirmFree(v: VariantRow) {
    if (!shop || !freeEdit) return
    setFreeEdit({ ...freeEdit, busy: true, note: '' })
    try {
      if (freeEdit.mode === 'make') {
        const { renamed } = await makeFree(shop.id, [v.id])
        setLiveChanged(renamed > 0 ? v.id : null)
        toast(renamed > 0 ? `${v.label === 'One size' ? item?.name : v.label} is free now, #100. Print new tags for ${renamed === 1 ? 'this piece' : `these ${renamed} pieces`}.` : 'It\'s free now, Live # 100.', { kind: 'ok' })
      } else {
        const typed = cleanLiveNumber(freeEdit.live)
        if (typed === null) { setFreeEdit({ ...freeEdit, busy: false, note: BAD_LIVE_NUMBER }); return }
        if (typed === '0100') { setFreeEdit({ ...freeEdit, busy: false, note: 'Pick a number other than 100 for a paid item, or leave it empty.' }); return }
        const price = freeEdit.price.trim() ? Number(freeEdit.price.replace(/[$,\s]/g, '')) : null
        if (price != null && (Number.isNaN(price) || price < 0)) { setFreeEdit({ ...freeEdit, busy: false, note: 'Type a price, like 12 or 12.50.' }); return }
        const r = await stopFree(shop.id, v.id, price, typed)
        setLiveChanged(r.renamed > 0 ? v.id : null)
        toast(`Not free any more. Live # is now ${r.live}.${r.renamed > 0 ? ' Print new tags.' : ''}`, { kind: 'ok' })
      }
      setFreeEdit(null)
      load()
    } catch (err: any) {
      setFreeEdit({ ...freeEdit, busy: false, note: err?.message ?? 'That didn\'t save. Try again.' })
    }
  }

  const fixCount = (v: VariantRow, n: number) => setFixLine([{ variantId: v.id, itemId: item!.id, name: item!.name, label: v.label, live: showLive(v.live_number), inStock: n }])

  async function onPhotos(files: FileList | null) {
    if (!shop || !item || !files?.length) return
    toast('Uploading photos…')
    await uploadPhotos(shop.id, item.id, Array.from(files), productPhotos(item.photos).reduce((m, p) => Math.max(m, p.sort + 1), 0))
    load()
  }

  async function onVariationPhoto(v: VariantRow, file: File) {
    if (!shop || !item) return
    setPhotoBusy(v.id)
    try { await setVariationPhoto(shop.id, item.id, v.id, file); toast(`Photo saved for ${v.label}`, { kind: 'ok' }); await load() }
    catch (err: any) { toast(err?.message ?? 'Could not save that photo.', { kind: 'bad' }) }
    setPhotoBusy(null)
  }

  async function copyToAll(v: VariantRow, path: string) {
    if (!shop || !item) return
    const others = item.variants.filter(x => x.id !== v.id && ownPhoto(item.photos, x.id)?.path !== path).map(x => x.id)
    setPhotoBusy(v.id)
    try { await sharePhotoWith(shop.id, item.id, others, path); toast(`Every variation now shows the ${v.label} photo`, { kind: 'ok' }); await load() }
    catch (err: any) { toast(err?.message ?? 'Could not copy that photo.', { kind: 'bad' }) }
    setPhotoBusy(null)
  }

  async function onClearVariation(v: VariantRow) {
    setPhotoBusy(v.id)
    try { await clearVariationPhoto(v.id); toast(`${v.label} shows the product photo again`, { kind: 'ok' }); await load() }
    catch (err: any) { toast(err?.message ?? 'Could not remove that photo.', { kind: 'bad' }) }
    setPhotoBusy(null)
  }

  if (gone) return (
    <div className="card empty">
      <h2>This item isn't in your stock anymore</h2>
      <p className="muted">It may have been deleted, or the link is old.</p>
      <Link className="btn" to="/inventory">Back to Stock</Link>
    </div>
  )
  if (!item) return <p className="muted">Loading…</p>
  // The big gallery: product photos first, then each variation's own photo (named on its thumbnail).
  const product = productPhotos(item.photos)
  const labelOf = (vid?: string | null) => item.variants.find(v => v.id === vid)?.label
  const seenPaths = new Set(product.map(p => p.path))
  const gallery = [...product, ...item.variants.map(v => ownPhoto(item.photos, v.id)).filter((p): p is NonNullable<typeof p> => !!p && !seenPaths.has(p.path) && (seenPaths.add(p.path), true))]
  const mainPhoto = gallery[photo] ?? gallery[0]
  const productUrl = product[0] ? urls[product[0].path] ?? null : null

  return (
    <div className="detail-layout">
      <section className="detail-media">
        <div className="detail-top">
          <Link to="/inventory" className="back-link">‹ Inventory</Link>
          <button type="button" className="btn primary save-back-top" disabled={leaving} onClick={saveAndBack}>{leaving ? 'Saving…' : '✓ Save'}</button>
        </div>
        <div className="hero-photo">
          {mainPhoto && urls[mainPhoto.path] ? <img src={urls[mainPhoto.path]} alt={item.name} /> : <span className="muted">No photos yet</span>}
        </div>
        {mainPhoto && (mainPhoto.variant_id
          ? <span className="muted small">Photo of {labelOf(mainPhoto.variant_id)}{item.variants.filter(v => ownPhoto(item.photos, v.id)?.path === mainPhoto.path).length > 1 ? ' (and more variations)' : ''}</span>
          : <div className="row-gap">
            {product.length > 1 && product[0].id !== mainPhoto.id && <button className="link-btn" onClick={() => makeMain(mainPhoto as Photo & { id: string })}>Make this the main photo</button>}
            <button className="link-btn muted" onClick={async () => { await removePhoto(mainPhoto.id, mainPhoto.path); setPhoto(0); toast('Photo removed', { kind: 'ok' }); load() }}>Remove this photo</button>
          </div>)}
        <div className="thumb-strip">
          {gallery.map((p, i) => (
            <button key={p.id} className={`thumb-btn ${i === photo ? 'on' : ''}`} onClick={() => setPhoto(i)} aria-label={p.variant_id ? `Photo of ${labelOf(p.variant_id)}` : `Photo ${i + 1}`}>
              {urls[p.path] && <img src={urls[p.path]} alt="" />}
              {p.variant_id && <span className="var-thumb-name">{labelOf(p.variant_id)}</span>}
            </button>
          ))}
          <label className="thumb-btn add" aria-label="Add photos">
            <input type="file" accept="image/*" multiple hidden onChange={e => { onPhotos(e.target.files); e.target.value = '' }} />+
          </label>
        </div>
      </section>

      <section className="detail-info stack">
        <div>
          <span className="eyebrow">{[item.brand, item.category].filter(Boolean).join(' · ') || 'Item'}</span>
          <h1>{item.name}</h1>
          {item.description && <p className="muted">{item.description}</p>}
          <span className="muted small">Received {new Date(item.created_at).toLocaleDateString()} · {Math.floor((Date.now() - new Date(item.created_at).getTime()) / 86400000)} days in stock</span>
          <div className="row-gap" style={{ marginTop: 10 }}>
            {item.variants.length > 1 && <Link to={`/labels?item=${item.id}`} className="btn gold">Print all tags</Link>}
            <button type="button" className="btn outline-gold" onClick={() => setAddVar(true)}>+ Add a new variation</button>
          </div>
        </div>

        <div className="card stack">
          <div className="row2">
            <label>Item name<input key={`name-${redo}`} defaultValue={item.name} onBlur={e => saveText('name', e.target.value, 'Name')} /></label>
            <label>Brand<input defaultValue={item.brand ?? ''} placeholder="Optional" onBlur={e => saveText('brand', e.target.value, 'Brand')} /></label>
          </div>
          <div className="row2">
            <label>Category<CategorySelect value={item.category ?? ''} onChange={v => saveItem({ category: v || null }, 'Category saved')} options={settings.categories} /></label>
            <label>Received on<input key={`rec-${item.created_at}-${redo}`} type="date" max={localDay()} defaultValue={localDay(new Date(item.created_at))} onBlur={e => saveReceived(e.target.value)} /></label>
          </div>
          <div className="stack tight-gap"><span className="label-text">Tags</span><TagPicker value={item.tags ?? []} onChange={tags => saveItem({ tags }, 'Tags saved')} options={settings.itemTags} /></div>
        </div>

        <details className="card more-details" open={EXTRA_FIELDS.some(f => item[f.key])}>
          <summary><b>More details</b> <span className="muted small">Optional. Use them to sort, filter and find pieces faster.</span></summary>
          <div className="row2">
            {EXTRA_FIELDS.map(f => (
              <label key={f.key}>{f.label}
                {f.options ? (
                  <select defaultValue={item[f.key] ?? ''} onChange={e => saveText(f.key, e.target.value, f.label)}>
                    <option value="">Not set</option>
                    {[...f.options, ...(item[f.key] && !f.options.includes(item[f.key]!) ? [item[f.key]!] : [])].map(o => <option key={o} value={o}>{o}</option>)}
                  </select>
                ) : (
                  <input type={f.type} defaultValue={item[f.key] ?? ''} placeholder={f.placeholder ?? 'Optional'} list={f.suggest ? `sug-${f.key}` : undefined} onBlur={e => saveText(f.key, e.target.value, f.label)} />
                )}
                {f.suggest && <datalist id={`sug-${f.key}`}>{f.suggest.map(o => <option key={o} value={o} />)}</datalist>}
              </label>
            ))}
            <label>Notes<textarea rows={2} defaultValue={item.description ?? ''} onBlur={e => saveText('description', e.target.value, 'Notes')} /></label>
          </div>
        </details>

        {item.variants.map(v => {
          const inStock = v.units.filter(u => u.status === 'in_stock')
          const removed = v.units.filter(u => u.status !== 'in_stock')
          return (
            <div key={v.id} id={`var-${v.id}`} className={`card stack variant-card${justAdded === v.id ? ' just-added' : ''}`}>
              <div className="variant-head">
                <span className="live-num">#{showLive(v.live_number)}</span>
                <div className="hit-text"><b>{v.label}</b><span className="muted">{isFree(v.live_number) ? <span className="free-badge">🎁 FREE</span> : money(v.price)} · {inStock.length} in stock</span></div>
              </div>
              <div className="variant-actions">
                <Link to={`/labels?variant=${v.id}`} className="btn gold">Print tags</Link>
                <button type="button" className="btn outline-gold" disabled={!inStock.length} onClick={() => setMoveTags(asTags(inStock))}>Move to bin</button>
                <MoreActions title={`#${showLive(v.live_number)} · ${v.label}`} items={[
                  { label: 'Print yellow sale tags', hint: 'Tags that show the sale price', icon: 'tag', tone: 'sale', to: `/labels?variant=${v.id}&style=sale` },
                  ...(isFree(v.live_number)
                    ? [{ label: 'Stop making it free', hint: 'Give it a price and its own Live #', icon: 'gift', onClick: () => { setLiveChanged(null); setFreeEdit({ id: v.id, mode: 'stop' as const, price: '', live: '', note: '', busy: false }) } }]
                    : [
                      { label: 'Change Live #', hint: 'Use a number your buyers already know', icon: 'tag', onClick: () => { setLiveChanged(null); setLiveEdit({ id: v.id, value: '', note: '', bad: false, busy: false }) } },
                      { label: '🎁 Make it free', hint: '$0, with the shared Live # 100', icon: 'gift', onClick: () => { setLiveChanged(null); setFreeEdit({ id: v.id, mode: 'make' as const, price: '', live: '', note: '', busy: false }) } },
                    ]),
                  { label: 'Fix the count', hint: 'Type how many you really have. Never counts as damage', icon: 'audit', onClick: () => fixCount(v, inStock.length) },
                  { label: 'Damage out several', hint: 'Broken, stained or missing pieces', icon: 'damaged', tone: 'danger', disabled: !inStock.length, onClick: () => setBulk({ units: inStock.map(u => ({ id: u.id, tag_code: u.tag_code, label: `${item.name} · ${v.label}` })), choose: true }) },
                  ...(!isTeam && item.variants.length > 1 ? [{ label: 'Delete this variation', hint: 'Only for one made by mistake', icon: 'damaged', tone: 'danger' as const, onClick: () => setDeleting({ itemId: item.id, name: `${item.name} · ${v.label}`, variantId: v.id, variantIds: [v.id] }) }] : []),
                ]} />
              </div>
              {item.variants.length > 1 && (() => {
                const own = ownPhoto(item.photos, v.id)
                const sharedWithAll = own && item.variants.every(x => ownPhoto(item.photos, x.id)?.path === own.path)
                return (
                  <VariationPhoto name={v.label} own={own ? urls[own.path] ?? null : null} fallback={productUrl} busy={photoBusy === v.id}
                    onPick={f => onVariationPhoto(v, f)} onRemove={() => onClearVariation(v)}>
                    {own && !sharedWithAll && <button type="button" className="btn gold var-photo-all" disabled={photoBusy === v.id} onClick={() => copyToAll(v, own.path)}>Use for all {item.variants.length} variations</button>}
                    {sharedWithAll && <span className="muted small">All {item.variants.length} variations use this photo.</span>}
                  </VariationPhoto>
                )
              })()}
              {freeEdit?.id === v.id ? (
                <div className="live-edit free-line">
                  {freeEdit.mode === 'make' ? <>
                    <b>🎁 Make {v.label === 'One size' ? 'this item' : v.label} free?</b>
                    <span className="muted small">The price becomes $0 and the Live # becomes 100, the number every free item shares. When buyers type "sold 100", you watch the replay and pick which free piece each one gets.</span>
                    {v.units.length > 0 && <span className="muted small">Its {v.units.length} tag{v.units.length === 1 ? '' : 's'} get free tag numbers (like 0100-001). Print new tags and swap them on.</span>}
                  </> : <>
                    <b>Stop making it free</b>
                    <span className="muted small">Give it a price and its own Live #. Leave the number empty and the app picks one.</span>
                    <div className="live-edit-row">
                      <label>Price<input inputMode="decimal" autoFocus={cursorReady()} value={freeEdit.price} placeholder="0.00" onChange={e => setFreeEdit({ ...freeEdit, price: e.target.value.replace(/[^0-9.]/g, ''), note: '' })} /></label>
                      <label>New Live #<input inputMode="numeric" maxLength={5} value={freeEdit.live} placeholder="Pick for me" onChange={e => setFreeEdit({ ...freeEdit, live: e.target.value.replace(/[^0-9#]/g, ''), note: '' })} /></label>
                    </div>
                  </>}
                  <div className="live-edit-row">
                    <button className="btn primary big" disabled={freeEdit.busy} onClick={() => confirmFree(v)}>{freeEdit.busy ? 'Saving…' : freeEdit.mode === 'make' ? 'Yes, make it free' : 'Save'}</button>
                    <button className="btn ghost big" disabled={freeEdit.busy} onClick={() => setFreeEdit(null)}>Cancel</button>
                  </div>
                  {freeEdit.note && <span className="danger-text" role="status">✗ {freeEdit.note}</span>}
                </div>
              ) : isFree(v.live_number) ? (
                <span className="free-text">🎁 Free item · Live # 100</span>
              ) : liveEdit?.id === v.id ? (
                <div className="live-edit">
                  <b>Use your own Live Number</b>
                  <span className="muted small">Already told buyers a number for this one? Type it here. The app makes sure no other item or variation in your shop has it.</span>
                  <div className="live-edit-row">
                    <label>New Live #
                      <input inputMode="numeric" maxLength={5} autoFocus={cursorReady()} value={liveEdit.value} placeholder={v.live_number}
                        onChange={e => setLiveEdit({ ...liveEdit, value: e.target.value.replace(/[^0-9#]/g, ''), note: '', bad: false })}
                        onKeyDown={e => { if (e.key === 'Enter') saveLiveNumber(v) }} />
                    </label>
                    <button className="btn primary" disabled={liveEdit.busy} onClick={() => saveLiveNumber(v)}>{liveEdit.busy ? 'Saving…' : 'Save number'}</button>
                    <button className="btn ghost" disabled={liveEdit.busy} onClick={() => setLiveEdit(null)}>Cancel</button>
                  </div>
                  {liveEdit.note && <span className={liveEdit.bad ? 'danger-text' : 'muted'} role="status">{liveEdit.bad ? '✗ ' : ''}{liveEdit.note}</span>}
                  {v.units.length > 0 && <span className="muted small">Heads up: the {v.units.length} tag{v.units.length === 1 ? '' : 's'} for this variation will be renamed to the new number (like {v.live_number}-001 becomes NEW-001). Print new tags and swap them on, because the old tags won't scan after the change.</span>}
                </div>
              ) : null}
              {liveChanged === v.id && <Link to={`/labels?variant=${v.id}`} className="btn gold">Print the new tags for #{showLive(v.live_number)}</Link>}
              {online && !isFree(v.live_number) && (() => {
                const l = listings[v.id]
                return (<>
                  <p className="sheet-label">Where it sells</p>
                  <label className="online-switch">
                    <input type="checkbox" checked={!!v.sell_online} onChange={e => toggleOnline(v, e.target.checked)} />
                    <span className="hit-text"><b>Sell online at dynamicdazzle.com</b>
                      <span className="muted small">{!v.sell_online ? 'Off: this one stays off your website.'
                        : !(Number(v.price) > 0) ? 'Add a price first, then it goes on your website.'
                        : l?.last_error ? `✗ ${l.last_error}`
                        : l?.sku_id ? `On your website · ${l.last_qty ?? 0} for sale · updated ${ago(l.last_synced_at)}`
                        : online.enabled ? 'Going on your website at the next sync (within 5 minutes).' : 'Ready. It goes on your website once the sync is turned on.'}</span>
                    </span>
                  </label>
                  <label className="online-switch">
                    <input type="checkbox" checked={!!v.sell_vip} onChange={e => toggleVip(v, e.target.checked)} />
                    <span className="hit-text"><b>Sell in the VIP store</b>
                      <span className="muted small">{!v.sell_vip ? 'Off: VIP Blacq members won\'t see it.'
                        : !(Number(v.price) > 0) ? 'Add a price first, then members can see it.'
                        : v.sell_online ? 'On: members see it in their VIP store, and it\'s on the website too.' : 'On: only VIP Blacq members see it, behind their login.'}</span>
                    </span>
                  </label>
                </>)
              })()}
              <div className="qv-edit">
                <label>Size, color or scent<input key={`l-${v.label}-${redo}`} defaultValue={v.label} maxLength={80} onBlur={e => saveLabel(v, e.target.value)} /></label>
                {isFree(v.live_number) ? <label>Price<input value="FREE" readOnly className="free-price" /></label> : <label>Price
                  <input key={`p-${v.price}-${redo}`} inputMode="decimal" defaultValue={v.price ?? ''} placeholder="0.00" onBlur={e => saveMoney(v, 'price', e.target.value)} />
                </label>}
                {!isFree(v.live_number) && <label>Sale price
                  <input key={`s-${v.sale_price}-${redo}`} inputMode="decimal" defaultValue={v.sale_price ?? ''} placeholder="Not on sale" onBlur={e => saveVariant(v, 'sale_price', e.target.value)} />
                </label>}
                <label>Cost (paid)
                  <input key={`c-${v.cost}-${redo}`} inputMode="decimal" defaultValue={v.cost ?? ''} placeholder="0.00" onBlur={e => saveMoney(v, 'cost', e.target.value)} />
                </label>
              </div>
              {(() => {
                // Profit at the price it really sells for, so a sale price counts.
                if (v.price == null || v.cost == null) return <span className="muted small">Add a price and a cost to see your profit on each one.</span>
                const sells = shelfPrice(v), made = sells - Number(v.cost)
                return <span>Profit each{sells < Number(v.price) ? ' on sale' : ''}: <b className={made >= 0 ? 'ok-text' : 'danger-text'}>{money(made)}{sells > 0 ? ` · ${Math.round((made / sells) * 100)}%` : ''}</b></span>
              })()}
              <div className="add-pieces">
                <b>Got more of these?</b>
                <div className="qv-stepper-row">
                  <div className="stepper" role="group" aria-label={`How many to add to #${v.live_number}`}>
                    <button type="button" onClick={() => setAddQty(q => ({ ...q, [v.id]: Math.max(1, (q[v.id] ?? 1) - 1) }))} disabled={(addQty[v.id] ?? 1) <= 1} aria-label="One less">−</button>
                    <input inputMode="numeric" value={addQty[v.id] ?? 1} aria-label="How many to add" onChange={e => setAddQty(q => ({ ...q, [v.id]: Math.min(500, Math.max(1, parseInt(e.target.value.replace(/\D/g, '') || '1', 10))) }))} />
                    <button type="button" onClick={() => setAddQty(q => ({ ...q, [v.id]: Math.min(500, (q[v.id] ?? 1) + 1) }))} aria-label="One more">+</button>
                  </div>
                  <button className="btn primary" onClick={() => addMore(v)}>Add {addQty[v.id] ?? 1}</button>
                </div>
                {<button type="button" className="link-btn fix-link" onClick={() => fixCount(v, inStock.length)}>Count is wrong? <b>Fix the count</b> (not damage)</button>}
                {(newTags[v.id]?.length ?? 0) > 0 && <Link className="btn gold" to={`/labels?tags=${newTags[v.id].join(',')}`}>Print the {newTags[v.id].length} new tag{newTags[v.id].length === 1 ? '' : 's'}</Link>}
              </div>
              <details className="variant-more" open={v.weight_lb != null || !!v.sku || !!v.upc}>
                <summary>More details <span className="muted small">weight, SKU, UPC</span></summary>
              <div className="row2">
                <label>Weight per item (optional)
                  <span className="input-suffix">
                    <input key={`w-${v.weight_lb}-${redo}`} inputMode="decimal" defaultValue={v.weight_lb ?? ''} placeholder="0.0" onBlur={e => saveWeight(v, e.target.value)} />
                    <span>lb</span>
                  </span>
                </label>
                <label>Your SKU (optional)
                  <input defaultValue={v.sku ?? ''} placeholder="Optional" onBlur={e => saveVariant(v, 'sku', e.target.value)} />
                </label>
                <label>UPC / barcode on the product (optional)
                  <input inputMode="numeric" defaultValue={v.upc ?? ''} placeholder="Scan or type it" onBlur={e => saveUpc(v, e.target.value)} onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }} />
                </label>
              </div>
              </details>
              <div className="unit-list">
                <div className="unit-head">
                  <div className="hit-text"><b>Each piece</b><span className="muted small">{inStock.length ? 'Tap a bin to move that piece. Tick pieces to print, move or damage them out.' : 'None in stock.'}</span></div>
                  {inStock.length > 1 && (
                    <>
                      <button className="link-btn" onClick={() => setReprint(r => { const n = new Set(r); const all = inStock.every(u => n.has(u.tag_code)); inStock.forEach(u => (all ? n.delete(u.tag_code) : n.add(u.tag_code))); return n })}>{inStock.every(u => reprint.has(u.tag_code)) ? 'Unselect all' : 'Select all'}</button>
                    </>
                  )}
                </div>
                {(allTags.has(v.id) ? inStock : inStock.slice(0, SHORT_LIST)).map(u => (
                  <SwipeRow key={u.id} leftLabel="Damage out" onSwipeLeft={() => setDamage({ id: u.id, tag_code: u.tag_code, label: `${item.name} · ${v.label}` })}>
                    <div className="unit-row">
                      <input type="checkbox" aria-label={`Select ${u.tag_code}`} checked={reprint.has(u.tag_code)} onChange={() => toggleReprint(u.tag_code)} />
                      <span className="mono">{u.tag_code}</span>
                      <button type="button" className={`unit-bin${u.location ? '' : ' none'}`} aria-label={`Move ${u.tag_code}. ${u.location ? `Now in ${u.location.name}` : 'No bin yet'}`} onClick={() => setMoveTags(asTags([u]))}>{u.location ? [u.location.name, spotText(layout, u.location.code)].filter(Boolean).join(' · ') : 'No bin'}</button>
                      <button className="link-btn danger-text" aria-label={`Damage out ${u.tag_code}`} onClick={() => setDamage({ id: u.id, tag_code: u.tag_code, label: `${item.name} · ${v.label}` })}><span className="unit-dmg-text">Damage out</span><Icon name="damaged" size={22} className="unit-dmg-icon" /></button>
                    </div>
                  </SwipeRow>
                ))}
                {inStock.length > SHORT_LIST && !allTags.has(v.id) && <button type="button" className="link-btn self-start" onClick={() => setAllTags(s => new Set(s).add(v.id))}>Show all {inStock.length} pieces</button>}
                {removed.map(u => (
                  <div key={u.id} className="unit-row removed">
                    <span aria-hidden="true" />
                    <span className="mono">{u.tag_code}</span>
                    <span className="danger-text">{u.removed_reason ?? u.status}</span>
                    <button className="link-btn" onClick={async () => { if (shop) { await restoreUnit(shop.id, u.id); toast(`${u.tag_code} is back in stock`, { kind: 'ok' }); load() } }}>Put back</button>
                  </div>
                ))}
              </div>
            </div>
          )
        })}
        <div className="card stack add-variation-card">
          <b>Got it in a new size, color or scent?</b>
          <span className="muted small">Add the new variation here instead of receiving a new item. It stays part of {item.name}, with its own Live # and tags.</span>
          <button type="button" className="btn dashed big" onClick={() => setAddVar(true)}>+ Add a new variation</button>
        </div>
        <button type="button" className="btn primary big save-back" disabled={leaving} onClick={saveAndBack}>{leaving ? 'Saving…' : '✓ Save and back to Stock'}</button>
        <p className="muted small center-text">Changes save as you go. This button finishes up and takes you back to your Stock list.</p>
        {!isTeam && <button type="button" className="link-btn danger-text self-center" onClick={() => setDeleting({ itemId: item.id, name: item.name, variantId: null, variantIds: item.variants.map(v => v.id) })}>Delete this item</button>}
      </section>

      {reprint.size > 0 && (
        <div className="action-bar floating">
          <span><b className="gold">{reprint.size}</b> piece{reprint.size === 1 ? '' : 's'} picked · <button className="link-btn" onClick={() => setReprint(new Set())}>Clear</button></span>
          <div className="row-gap">
            <Link className="btn gold" to={`/labels?tags=${[...reprint].join(',')}`}>Reprint {reprint.size === 1 ? 'this tag' : 'these tags'}</Link>
            <button className="btn outline-gold" onClick={() => setMoveTags(asTags(pickedUnits()))}>Move to bin</button>
            <button className="btn outline-gold" onClick={() => setFixTags(item.variants.flatMap(v => v.units.filter(u => u.status === 'in_stock' && reprint.has(u.tag_code)).map(u => ({ id: u.id, tag_code: u.tag_code }))))}>Entered by mistake</button>
            <button className="btn danger" onClick={() => setBulk({ units: item.variants.flatMap(v => v.units.filter(u => u.status === 'in_stock' && reprint.has(u.tag_code)).map(u => ({ id: u.id, tag_code: u.tag_code, label: `${item.name} · ${v.label}` }))), choose: false })}>Damage out {reprint.size}</button>
          </div>
        </div>
      )}

      <AddVariationSheet item={item} open={addVar} productPhoto={productUrl}
        onClose={() => { setAddVar(false); if (params.get('add')) setParams({}, { replace: true }) }} onAdded={onVariationAdded} />
      <MoveToBinSheet tags={moveTags} onClose={() => setMoveTags(null)} onDone={() => { setMoveTags(null); setReprint(new Set()); load() }} />
      <DeleteStockSheet target={deleting} onClose={() => setDeleting(null)} onDeleted={t => { setDeleting(null); if (t.variantId) load(); else navigate('/inventory') }} />
      <DamageSheet unit={damage} onClose={() => setDamage(null)} onChanged={load} />
      <CountFixSheet lines={fixLine} tags={fixTags} onClose={() => { setFixLine(null); setFixTags(null) }} onChanged={() => { setReprint(new Set()); load() }} />
      <DamageSheet units={bulk?.units ?? null} chooseQty={bulk?.choose} onClose={() => setBulk(null)} onChanged={() => { setReprint(new Set()); load() }} />
    </div>
  )
}
