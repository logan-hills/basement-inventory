import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useSession } from '../lib/session'
import { ago, loadOnlineLink, loadOnlineListings, setChannelMany, setSellOnline, type OnlineLink, type OnlineListing } from '../lib/onlineStore'
import { useToast } from '../lib/toast'
import { addUnits, clearVariationPhoto, money, ownPhoto, photoSel, photoUrls, productPhotos, removePhoto, restoreUnit, setVariationPhoto, uploadPhotos, sharePhotoWith, type Photo } from '../lib/data'
import VariationPhoto from '../components/VariationPhoto'
import DiscountEditor from '../components/DiscountEditor'
import { discountText, shelfPrice, type DiscountKind, type DiscountPatch } from '../lib/stock'
import AddVariationSheet, { type AddedVariation } from '../components/AddVariationSheet'
import DamageSheet from '../components/DamageSheet'
import CountFixSheet from '../components/CountFixSheet'
import type { DamageLine } from '../components/DamageQtySheet'
import SwipeRow from '../components/SwipeRow'
import { CategorySelect, TagPicker } from '../components/Pickers'
import { EXTRA_FIELDS, fieldError, type ItemExtra } from '../lib/itemFields'
import { BAD_LIVE_NUMBER, changeLiveNumber, cleanLiveNumber, FREE_TYPED, isFree, liveNumberOwner, makeFree, showLive, stopFree, takenMessage } from '../lib/liveNumbers'

type UnitRow = { id: string; tag_code: string; status: string; removed_reason: string | null; location: { name: string } | null }
type VariantRow = { id: string; label: string; live_number: string; price: number | null; cost: number | null; weight_lb: number | null; upc?: string | null; sku?: string | null; sale_price?: number | null; discount_kind?: DiscountKind | null; discount_value?: number | null; sell_online?: boolean; sell_vip?: boolean; units: UnitRow[] }
type ItemRow = ItemExtra & { id: string; name: string; brand: string | null; category: string | null; description: string | null; tags?: string[]; created_at: string; variants: VariantRow[]; photos: (Photo & { id: string })[] }

export default function ItemDetail() {
  const { id } = useParams()
  const { shop, settings, isTeam } = useSession()
  const toast = useToast()
  const [item, setItem] = useState<ItemRow | null>(null)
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

  const load = useCallback(async () => {
    const { data, error } = await supabase
      .from('items')
      .select(`*, variants(*, units(id,tag_code,status,removed_reason, location:locations(name))), photos:item_photos(${await photoSel()})`)
      .eq('id', id!)
      .single()
    if (error) { toast(error.message, { kind: 'bad' }); return }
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
    const val = raw.trim() === '' ? null : Number(raw.replace(/[$,]/g, ''))
    if (val !== null && Number.isNaN(val)) return
    if (val === v[field]) return
    const { error } = await supabase.from('variants').update({ [field]: val }).eq('id', v.id)
    if (error) toast(error.message, { kind: 'bad' })
    else { toast(`${field === 'price' ? 'Price' : 'Cost'} saved`, { kind: 'ok' }); load() }
  })

  const saveWeight = track(async (v: VariantRow, raw: string) => {
    const val = raw.trim() === '' ? null : Number(raw)
    if (val !== null && Number.isNaN(val)) return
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

  const saveDiscount = track(async (v: VariantRow, patch: DiscountPatch) => {
    let { error } = await supabase.from('variants').update(patch).eq('id', v.id)
    let fixedOnly = false
    if (error && /discount_(kind|value)/.test(error.message)) {
      // The database hasn't had supabase/049_item_discounts.sql yet: save the sale price on its own.
      fixedOnly = true
      ;({ error } = await supabase.from('variants').update({ sale_price: patch.sale_price }).eq('id', v.id))
    }
    if (error) { toast(fieldError(error.message), { kind: 'bad' }); return }
    const off = discountText({ price: v.price, ...patch })
    toast(patch.sale_price == null ? 'Discount off: back to the regular price' : `On sale: ${money(patch.sale_price)}${off ? ` (${off})` : ''}${fixedOnly && patch.discount_kind ? '. Saved as a set sale price for now.' : ''}`, { kind: 'ok' })
    load()
  })

  const saveVariant = track(async (v: VariantRow, field: 'sku' | 'sale_price', raw: string) => {
    let val: string | number | null = raw.trim() === '' ? null : raw.trim()
    if (field === 'sale_price' && val !== null) { val = Number(String(val).replace(/[$,]/g, '')); if (Number.isNaN(val)) return }
    if (val === (v[field] ?? null)) return
    const { error } = await supabase.from('variants').update({ [field]: val }).eq('id', v.id)
    if (error) toast(fieldError(error.message), { kind: 'bad' })
    else { toast(field === 'sku' ? (val ? `SKU saved: ${val}` : 'SKU cleared') : (val == null ? 'Sale price cleared' : `Sale price saved: ${money(val as number)}`), { kind: 'ok' }); load() }
  })

  function saveText(field: string, raw: string, label: string) {
    if (!item) return
    const val = raw.trim() || null
    if (val === ((item as any)[field] ?? null)) return
    if (field === 'name' && !val) return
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
          : <button className="link-btn muted" style={{ alignSelf: 'flex-start' }} onClick={async () => { await removePhoto(mainPhoto.id, mainPhoto.path); setPhoto(0); toast('Photo removed', { kind: 'ok' }); load() }}>Remove this photo</button>)}
        <div className="thumb-strip">
          {gallery.map((p, i) => (
            <button key={p.id} className={`thumb-btn ${i === photo ? 'on' : ''}`} onClick={() => setPhoto(i)} aria-label={p.variant_id ? `Photo of ${labelOf(p.variant_id)}` : `Photo ${i + 1}`}>
              {urls[p.path] && <img src={urls[p.path]} alt="" />}
              {p.variant_id && <span className="var-thumb-name">{labelOf(p.variant_id)}</span>}
            </button>
          ))}
          <label className="thumb-btn add" aria-label="Add photos">
            <input type="file" accept="image/*" capture="environment" multiple hidden onChange={e => { onPhotos(e.target.files); e.target.value = '' }} />+
          </label>
        </div>
      </section>

      <section className="detail-info stack">
        <div>
          <span className="eyebrow">{[item.brand, item.category].filter(Boolean).join(' · ') || 'Item'}</span>
          <h1>{item.name}</h1>
          {item.description && <p className="muted">{item.description}</p>}
          <span className="muted small">Received {new Date(item.created_at).toLocaleDateString()} · {Math.floor((Date.now() - new Date(item.created_at).getTime()) / 86400000)} days in stock</span>
          {item.variants.length > 1 && <div className="row-gap" style={{ marginTop: 10 }}><Link to={`/labels?item=${item.id}`} className="btn gold">Print all tags</Link></div>}
        </div>

        <div className="card stack">
          <div className="row2">
            <label>Item name<input defaultValue={item.name} onBlur={e => saveText('name', e.target.value, 'Name')} /></label>
            <label>Brand<input defaultValue={item.brand ?? ''} placeholder="Optional" onBlur={e => saveText('brand', e.target.value, 'Brand')} /></label>
          </div>
          <label>Category<CategorySelect value={item.category ?? ''} onChange={v => saveItem({ category: v || null }, 'Category saved')} options={settings.categories} /></label>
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
                <div className="hit-text"><b>{v.label}</b><span className="muted">{isFree(v.live_number) ? <span className="free-badge">🎁 FREE</span> : <>{money(v.price)}{shelfPrice(v) < Number(v.price ?? 0) && <> · <b className="sale-text">on sale {money(shelfPrice(v))}</b></>}</>} · {inStock.length} in stock</span></div>
                <div className="row-gap"><Link to={`/labels?variant=${v.id}`} className="btn ghost">Print tags</Link><Link to={`/labels?variant=${v.id}&style=sale`} className="btn ghost sale-link">Sale tags</Link></div>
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
                      <label>Price<input inputMode="decimal" autoFocus value={freeEdit.price} placeholder="0.00" onChange={e => setFreeEdit({ ...freeEdit, price: e.target.value.replace(/[^0-9.]/g, ''), note: '' })} /></label>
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
                <div className="row-gap">
                  <span className="free-text">🎁 Free item · Live # 100</span>
                  <button className="link-btn live-change" onClick={() => { setLiveChanged(null); setFreeEdit({ id: v.id, mode: 'stop', price: '', live: '', note: '', busy: false }) }}>Stop making it free</button>
                </div>
              ) : liveEdit?.id === v.id ? (
                <div className="live-edit">
                  <b>Use your own Live Number</b>
                  <span className="muted small">Already told buyers a number for this one? Type it here. The app makes sure no other item or variation in your shop has it.</span>
                  <div className="live-edit-row">
                    <label>New Live #
                      <input inputMode="numeric" maxLength={5} autoFocus value={liveEdit.value} placeholder={v.live_number}
                        onChange={e => setLiveEdit({ ...liveEdit, value: e.target.value.replace(/[^0-9#]/g, ''), note: '', bad: false })}
                        onKeyDown={e => { if (e.key === 'Enter') saveLiveNumber(v) }} />
                    </label>
                    <button className="btn primary" disabled={liveEdit.busy} onClick={() => saveLiveNumber(v)}>{liveEdit.busy ? 'Saving…' : 'Save number'}</button>
                    <button className="btn ghost" disabled={liveEdit.busy} onClick={() => setLiveEdit(null)}>Cancel</button>
                  </div>
                  {liveEdit.note && <span className={liveEdit.bad ? 'danger-text' : 'muted'} role="status">{liveEdit.bad ? '✗ ' : ''}{liveEdit.note}</span>}
                  {v.units.length > 0 && <span className="muted small">Heads up: the {v.units.length} tag{v.units.length === 1 ? '' : 's'} for this variation will be renamed to the new number (like {v.live_number}-001 becomes NEW-001). Print new tags and swap them on, because the old tags won't scan after the change.</span>}
                </div>
              ) : (
                <div className="row-gap">
                  <button className="link-btn live-change" onClick={() => { setLiveChanged(null); setLiveEdit({ id: v.id, value: '', note: '', bad: false, busy: false }) }}>Change Live # {v.live_number}</button>
                  <button className="btn outline-gold" onClick={() => { setLiveChanged(null); setFreeEdit({ id: v.id, mode: 'make', price: '', live: '', note: '', busy: false }) }}>🎁 Make it free</button>
                </div>
              )}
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
              <div className="row3">
                {isFree(v.live_number) ? <label>Price<input value="FREE" readOnly className="free-price" /></label> : <label>Price
                  <input inputMode="decimal" defaultValue={v.price ?? ''} placeholder="0.00" onBlur={e => saveMoney(v, 'price', e.target.value)} />
                </label>}
                <label>Cost (paid)
                  <input inputMode="decimal" defaultValue={v.cost ?? ''} placeholder="0.00" onBlur={e => saveMoney(v, 'cost', e.target.value)} />
                </label>
                <div className="margin-box">
                  <span className="label-text">Profit each</span>
                  {v.price != null && v.cost != null ? <b className={v.price - v.cost >= 0 ? 'ok-text' : 'danger-text'}>{money(v.price - v.cost)}{v.price > 0 ? ` · ${Math.round(((v.price - v.cost) / v.price) * 100)}%` : ''}</b> : <span className="muted">Add a cost</span>}
                </div>
              </div>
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
                {inStock.length > 0 && <button type="button" className="link-btn fix-link" onClick={() => setFixLine([{ variantId: v.id, itemId: item.id, name: item.name, label: v.label, live: showLive(v.live_number), inStock: inStock.length }])}>Typed too many? <b>Fix the count</b> (not damage)</button>}
                {(newTags[v.id]?.length ?? 0) > 0 && <Link className="btn gold" to={`/labels?tags=${newTags[v.id].join(',')}`}>Print the {newTags[v.id].length} new tag{newTags[v.id].length === 1 ? '' : 's'}</Link>}
              </div>
              {!isFree(v.live_number) && <DiscountEditor key={`${v.price}|${v.sale_price}|${v.discount_kind}|${v.discount_value}`} v={v} onSave={p => saveDiscount(v, p)} />}
              <details className="variant-more" open={!!v.sku || !!v.upc}>
                <summary>More details <span className="muted small">weight, SKU, UPC</span></summary>
              <div className="row2">
                <label>Weight per item (optional)
                  <span className="input-suffix">
                    <input inputMode="decimal" defaultValue={v.weight_lb ?? ''} placeholder="0.0" onBlur={e => saveWeight(v, e.target.value)} />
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
                <div className="row-between">
                  <span className="eyebrow">Each piece's tag · tick to reprint or damage out</span>
                  {inStock.length > 1 && (
                    <div className="row-gap">
                      <button className="link-btn" onClick={() => setReprint(r => { const n = new Set(r); const all = inStock.every(u => n.has(u.tag_code)); inStock.forEach(u => (all ? n.delete(u.tag_code) : n.add(u.tag_code))); return n })}>{inStock.every(u => reprint.has(u.tag_code)) ? 'Unselect all' : 'Select all'}</button>
                      <button className="link-btn danger-text" onClick={() => setBulk({ units: inStock.map(u => ({ id: u.id, tag_code: u.tag_code, label: `${item.name} · ${v.label}` })), choose: true })}>Damage out several</button>
                    </div>
                  )}
                </div>
                {inStock.map(u => (
                  <SwipeRow key={u.id} leftLabel="Damage out" onSwipeLeft={() => setDamage({ id: u.id, tag_code: u.tag_code, label: `${item.name} · ${v.label}` })}>
                    <div className="unit-row">
                      <input type="checkbox" aria-label={`Reprint ${u.tag_code}`} checked={reprint.has(u.tag_code)} onChange={() => toggleReprint(u.tag_code)} />
                      <span className="mono">{u.tag_code}</span>
                      <span className="muted">{u.location?.name ?? 'No bin yet'}</span>
                      <button className="link-btn danger-text" onClick={() => setDamage({ id: u.id, tag_code: u.tag_code, label: `${item.name} · ${v.label}` })}>Damage out</button>
                    </div>
                  </SwipeRow>
                ))}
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
      </section>

      {reprint.size > 0 && (
        <div className="action-bar floating">
          <span><b className="gold">{reprint.size}</b> tag{reprint.size === 1 ? '' : 's'} picked</span>
          <div className="row-gap">
            <Link className="btn gold" to={`/labels?tags=${[...reprint].join(',')}`}>Reprint {reprint.size === 1 ? 'this tag' : 'these tags'}</Link>
            <button className="btn outline-gold" onClick={() => setFixTags(item.variants.flatMap(v => v.units.filter(u => u.status === 'in_stock' && reprint.has(u.tag_code)).map(u => ({ id: u.id, tag_code: u.tag_code }))))}>Entered by mistake</button>
            <button className="btn danger" onClick={() => setBulk({ units: item.variants.flatMap(v => v.units.filter(u => u.status === 'in_stock' && reprint.has(u.tag_code)).map(u => ({ id: u.id, tag_code: u.tag_code, label: `${item.name} · ${v.label}` }))), choose: false })}>Damage out {reprint.size}</button>
            <button className="link-btn" onClick={() => setReprint(new Set())}>Clear</button>
          </div>
        </div>
      )}

      <AddVariationSheet item={item} open={addVar} productPhoto={productUrl}
        onClose={() => { setAddVar(false); if (params.get('add')) setParams({}, { replace: true }) }} onAdded={onVariationAdded} />
      <DamageSheet unit={damage} onClose={() => setDamage(null)} onChanged={load} />
      <CountFixSheet lines={fixLine} tags={fixTags} onClose={() => { setFixLine(null); setFixTags(null) }} onChanged={() => { setReprint(new Set()); load() }} />
      <DamageSheet units={bulk?.units ?? null} chooseQty={bulk?.choose} onClose={() => setBulk(null)} onChanged={() => { setReprint(new Set()); load() }} />
    </div>
  )
}
