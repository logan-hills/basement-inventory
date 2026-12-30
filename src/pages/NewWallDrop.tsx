import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import WallDropsOffer from '../components/WallDropsOffer'
import Icon from '../components/Icon'
import { useSession } from '../lib/session'
import { useToast } from '../lib/toast'
import { feedbackOk, tap } from '../lib/feedback'
import { money, photoUrls } from '../lib/data'
import { isFree, showLive } from '../lib/liveNumbers'
import { loadOrderUse, loadWallHeld } from '../lib/liveStock'
import { DEFAULT_BOT_RULES } from '../lib/livebot'
import { loadStock, shelfPrice, type StockRow } from '../lib/stock'
import { bannerFor, dropBanners, saveBanners } from '../lib/wallBanner'
import { albumMessage, createDrop, DROP_DAYS, DROP_MAX, dropTime, loadDropPages, pieceMessage, useWallDrops, type DropPage } from '../lib/wallDrops'

type Pick = { row: StockRow; qty: string; price: string; message: string | null }
const STEPS = ['Pick pieces', 'Check your posts', 'When to post']
/** "2027-01-05T19:00" on the seller's own clock, for the date box. */
const forInput = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16)

/** Make a wall drop in three steps: pick pieces, check the posts, choose when. */
export default function NewWallDrop() {
  const on = useWallDrops()
  const navigate = useNavigate()
  const toast = useToast()
  const { shop, settings } = useSession()
  const word = ((settings.botRules?.prefixes ?? DEFAULT_BOT_RULES.prefixes)?.[0] ?? 'dd').toUpperCase()
  const [step, setStep] = useState(0)
  const [rows, setRows] = useState<StockRow[] | null>(null)
  const [urls, setUrls] = useState<Record<string, string>>({})
  const [pages, setPages] = useState<DropPage[] | null>(null)
  const [err, setErr] = useState('')
  const [q, setQ] = useState('')
  const [shown, setShown] = useState(40)
  const [picks, setPicks] = useState<Pick[]>([])
  const [title, setTitle] = useState(`Wall drop ${new Date().toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`)
  const [style, setStyle] = useState<'each' | 'album'>('each')
  const [album, setAlbum] = useState<string | null>(null)
  const [stage, setStage] = useState('')
  const [later, setLater] = useState(false)
  const [at, setAt] = useState(() => { const d = new Date(Date.now() + 86400000); d.setHours(19, 0, 0, 0); return forInput(d) })
  const [days, setDays] = useState(3)
  const [busy, setBusy] = useState(false)
  const [banner, setBanner] = useState(true)
  const [preview, setPreview] = useState<{ id: string; url: string } | null>(null)

  useEffect(() => {
    if (!shop || !on) return
    Promise.all([loadStock(), loadOrderUse().then(u => u.promised, () => new Map<string, number>()), loadWallHeld()]).then(async ([all, promised, held]) => {
      // Only what's really free: on the shelf, not owed to an order, not claimed on another wall drop.
      const list = all.filter(r => !isFree(r.live_number)).map(r => ({ ...r, inStock: Math.max(0, r.inStock - (promised.get(r.id) ?? 0) - (held.get(r.id) ?? 0)) }))
        .filter(r => r.inStock > 0).sort((a, b) => b.item.created_at.localeCompare(a.item.created_at) || a.live_number.localeCompare(b.live_number))
      setRows(list)
      setUrls(await photoUrls([...new Set(list.map(r => r.item.photo).filter(Boolean) as string[])]))
    }).catch(e => { setErr(e.message); setRows([]) })
    loadDropPages(shop.id).then(p => { setPages(p); setStage(p.find(x => x.allowed)?.id ?? '') }, e => { setErr(e.message); setPages([]) })
  }, [shop?.id, on]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { window.scrollTo({ top: 0 }) }, [step])

  // What the first photo will look like with its banner, drawn again when its price or the post style changes.
  const lead = picks.find(p => p.row.item.photo && Number(p.price) > 0)
  useEffect(() => {
    if (step !== 1 || !banner || !lead?.row.item.photo) return
    let live = true, url = ''
    const t = window.setTimeout(() => {
      bannerFor(lead.row.item.photo!, { live_number: lead.row.live_number, price: Number(lead.price), word }, style === 'album')
        .then(b => { if (!live) return; url = URL.createObjectURL(b); setPreview({ id: lead.row.id, url }) }, () => { if (live) setPreview(null) })
    }, 350)
    return () => { live = false; window.clearTimeout(t); if (url) URL.revokeObjectURL(url) }
  }, [step, banner, style, word, lead?.row.id, lead?.price]) // eslint-disable-line react-hooks/exhaustive-deps

  const found = useMemo(() => {
    const s = q.trim().toLowerCase().replace(/^#/, '')
    return (rows ?? []).filter(r => !s || [r.item.name, r.label, r.live_number, r.item.brand, r.item.category, ...r.item.tags].some(v => (v ?? '').toLowerCase().includes(s)))
  }, [rows, q])

  if (on === null) return <div className="skeleton-list"><div /><div /></div>
  if (!on) return <WallDropsOffer />

  const has = new Set(picks.map(p => p.row.id))
  const toggle = (r: StockRow) => {
    tap()
    if (has.has(r.id)) { setPicks(l => l.filter(p => p.row.id !== r.id)); return }
    if (picks.length >= DROP_MAX) { toast(`One wall drop holds up to ${DROP_MAX} pieces`, { kind: 'bad' }); return }
    setPicks(l => [...l, { row: r, qty: '1', price: shelfPrice(r) > 0 ? shelfPrice(r).toFixed(2) : '', message: null }])
  }
  const edit = (id: string, patch: Partial<Pick>) => setPicks(l => l.map(p => (p.row.id === id ? { ...p, ...patch } : p)))
  const qtyOf = (p: Pick) => Math.min(p.row.inStock, Math.max(1, parseInt(p.qty, 10) || 1))
  const piece = (p: Pick) => ({ live_number: p.row.live_number, name: p.row.item.name, label: p.row.label, price: Number(p.price) || 0, qty: qtyOf(p) })
  const textOf = (p: Pick) => p.message ?? pieceMessage(piece(p), word)
  const albumText = album ?? albumMessage(title, picks.map(piece), word)
  const noPrice = picks.filter(p => !(Number(p.price) > 0))
  const noWords = style === 'album' ? !albumText.trim() : picks.some(p => !textOf(p).trim())
  // A piece whose words were changed by hand and no longer say its number or price would confuse shoppers.
  const lost = (p: Pick) => (style === 'album' ? !albumText.includes(showLive(p.row.live_number)) : !textOf(p).includes(showLive(p.row.live_number)))
  const when = new Date(at), badTime = later && (!at || when.getTime() < Date.now())
  const page = pages?.find(p => p.id === stage)

  async function post() {
    if (!shop || busy) return
    setBusy(true); setErr('')
    let made = new Map<string, string>()
    try {
      if (banner) made = await saveBanners(shop.id, picks.filter(p => p.row.item.photo).map(p => ({ id: p.row.id, path: p.row.item.photo!, live_number: p.row.live_number, price: Number(p.price), word })), style === 'album')
      const id = await createDrop(shop.id, {
        title: title.trim() || 'Wall drop', style, stage_id: stage, days, ...(later ? { post_at: when.toISOString() } : {}),
        items: picks.map(p => ({ variant_id: p.row.id, qty: qtyOf(p), price: Number(p.price), ...(style === 'each' ? { message: textOf(p) } : {}), ...(made.has(p.row.id) ? { banner: made.get(p.row.id) } : {}) })),
        ...(style === 'album' ? { message: albumText } : {}),
      })
      feedbackOk()
      toast(later ? `Scheduled for ${dropTime(when.toISOString())}` : 'Posting to your Page now', { kind: 'ok' })
      navigate(`/wall-drops/${id}`, { replace: true })
    } catch (e: any) { setErr(e.message); setBusy(false); void dropBanners([...made.values()]) }
  }

  return (
    <div className="stack wide-gap wall-new">
      <Link to="/wall-drops" className="back-link">‹ Wall drops</Link>
      <div className="page-head"><div><span className="eyebrow">Step {step + 1} of 3</span><h1>{STEPS[step]}</h1></div></div>

      {step === 0 && <>
        <input type="search" placeholder="Search name or Live #" aria-label="Search your stock" value={q} onChange={e => { setQ(e.target.value); setShown(40) }} />
        {rows === null ? <div className="skeleton-list"><div /><div /></div>
          : rows.length === 0 ? <div className="empty card"><b>Nothing free to sell yet</b><span className="muted">Pieces show here once they're in Stock and not promised to an order.</span><Link className="btn gold" to="/intake">Add stock</Link></div>
          : found.length === 0 ? <p className="muted">Nothing matches “{q}”.</p>
          : <div className="wall-pick">
              {found.slice(0, shown).map(r => (
                <button key={r.id} type="button" aria-pressed={has.has(r.id)} className={`wall-tile${has.has(r.id) ? ' on' : ''}`} onClick={() => toggle(r)}>
                  <span className="wall-photo">{r.item.photo && urls[r.item.photo] ? <img src={urls[r.item.photo]} alt="" loading="lazy" /> : <Icon name="inventory" size={30} />}{has.has(r.id) && <span className="wall-check">✓</span>}</span>
                  <b>{r.item.name}</b>
                  <span className="small muted">#{r.live_number}{r.label && r.label !== 'One size' && r.label !== 'Default' ? ` · ${r.label}` : ''}</span>
                  <span className="small">{shelfPrice(r) > 0 ? money(shelfPrice(r)) : 'No price yet'} · {r.inStock} free</span>
                </button>
              ))}
            </div>}
        {found.length > shown && <button className="btn ghost" onClick={() => setShown(n => n + 40)}>Show more</button>}
      </>}

      {step === 1 && <>
        <label>Name this wall drop<input value={title} maxLength={120} onChange={e => setTitle(e.target.value)} /></label>
        <div className="wall-choice" role="group" aria-label="How to post">
          <button type="button" aria-pressed={style === 'each'} className={style === 'each' ? 'on' : ''} onClick={() => setStyle('each')}><b>One post per piece</b><small>Shoppers just comment “Sold”</small></button>
          <button type="button" aria-pressed={style === 'album'} className={style === 'album' ? 'on' : ''} onClick={() => setStyle('album')}><b>One post with everything</b><small>Shoppers comment the Live #</small></button>
        </div>
        {picks.some(p => p.row.item.photo) && (
          <div className="card wall-banner">
            <label className="check-row"><input type="checkbox" checked={banner} onChange={e => setBanner(e.target.checked)} /><span><b>Put the number and price on the photo</b><br /><span className="muted">Shoppers see what to comment without opening the post. Your photo in Stock stays the same.</span></span></label>
            {banner && preview && preview.id === lead?.row.id && <img src={preview.url} alt={`${lead.row.item.name} with its Live #, price and what to comment`} />}
          </div>
        )}
        <div className="stack">
          {picks.map(p => (
            <div key={p.row.id} className="card stack wall-edit">
              <div className="wall-edit-head">
                <span className="wall-photo">{p.row.item.photo && urls[p.row.item.photo] ? <img src={urls[p.row.item.photo]} alt="" /> : <Icon name="inventory" size={26} />}</span>
                <span className="grow stack tight-gap"><b>{p.row.item.name}</b><span className="muted small">#{p.row.live_number}{!p.row.item.photo ? ' · no photo yet, so it posts with words only' : ''}</span></span>
                <button type="button" className="icon-btn" aria-label={`Take out ${p.row.item.name}`} onClick={() => { toggle(p.row); if (picks.length === 1) setStep(0) }}>×</button>
              </div>
              <div className="row2">
                <label>Price<input inputMode="decimal" value={p.price} placeholder="0.00" onChange={e => edit(p.row.id, { price: e.target.value.replace(/[^\d.]/g, '') })} /></label>
                <label>How many to sell ({p.row.inStock} free)<input inputMode="numeric" value={p.qty} onChange={e => edit(p.row.id, { qty: e.target.value.replace(/\D/g, '') })} onBlur={() => edit(p.row.id, { qty: String(qtyOf(p)) })} /></label>
              </div>
              {style === 'each' && (
                <details><summary>See or change the words</summary>
                  <textarea rows={7} aria-label={`Words for ${p.row.item.name}`} value={textOf(p)} maxLength={5000} onChange={e => edit(p.row.id, { message: e.target.value })} />
                  {p.message !== null && <button type="button" className="link-btn" onClick={() => edit(p.row.id, { message: null })}>Use our words again</button>}
                </details>
              )}
              {lost(p) && <span className="small warn-text">The words don't say #{showLive(p.row.live_number)} any more. Shoppers may need it.</span>}
              {p.message !== null && style === 'each' && Number(p.price) > 0 && !p.message.includes(money(Number(p.price))) && <span className="small warn-text">Your own words don't say {money(Number(p.price))}. Check the price in them.</span>}
            </div>
          ))}
        </div>
        {style === 'album' && (
          <div className="card stack">
            <label>The words on your post<textarea rows={Math.min(18, picks.length + 7)} value={albumText} maxLength={5000} onChange={e => setAlbum(e.target.value)} /></label>
            {album !== null && <button type="button" className="link-btn self-start" onClick={() => setAlbum(null)}>Use our words again</button>}
          </div>
        )}
      </>}

      {step === 2 && <>
        {pages === null ? <p className="muted">Finding your Page…</p> : pages.length === 0 ? (
          <div className="empty card"><b>No Facebook Page is connected yet</b><span className="muted">A host connects the Page once, in Shared Page under Host tools.</span><Link className="btn gold" to="/shared-page">Open Shared Page</Link></div>
        ) : !pages.some(p => p.allowed) ? (
          <div className="empty card"><b>This Page isn't open for wall drops yet</b><span className="muted">Ask the host of {pages[0].name} to turn on “Let sellers post wall drops” in Shared Page, under Host tools.</span></div>
        ) : <>
          {pages.filter(p => p.allowed).length > 1
            ? <label>Post on<select value={stage} onChange={e => setStage(e.target.value)}>{pages.filter(p => p.allowed).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
            : <p>Posting on <b>{page?.name}</b></p>}
          <div className="wall-choice" role="group" aria-label="When to post">
            <button type="button" aria-pressed={!later} className={!later ? 'on' : ''} onClick={() => setLater(false)}><b>Post now</b><small>Up in about a minute</small></button>
            <button type="button" aria-pressed={later} className={later ? 'on' : ''} onClick={() => setLater(true)}><b>Schedule it</b><small>NovaScan posts it for you</small></button>
          </div>
          {later && <label>Day and time<input type="datetime-local" value={at} min={forInput(new Date())} onChange={e => setAt(e.target.value)} />{badTime && <span className="danger-text">Pick a time that hasn't passed.</span>}</label>}
          <div className="stack tight-gap">
            <b>Take claims for</b>
            <div className="chips">{DROP_DAYS.map(d => <button key={d} type="button" aria-pressed={days === d} className={`chip${days === d ? ' on' : ''}`} onClick={() => setDays(d)}>{d === 1 ? '1 day' : d === 7 ? '1 week' : `${d} days`}</button>)}</div>
          </div>
          {page && !page.can_reply && <p className="small warn-text">Claims will count, but the Page can't answer under comments until a host reconnects it in Shared Page, under Host tools.</p>}
          <div className="card stack tight-gap">
            <b className="big-text">{picks.length} piece{picks.length === 1 ? '' : 's'}, {style === 'each' ? `${picks.length} post${picks.length === 1 ? '' : 's'}` : '1 post'}</b>
            <span className="muted">Everyone who follows {page?.name ?? 'the Page'} can see {style === 'each' && picks.length > 1 ? 'them' : 'it'}. NovaScan reads the comments day and night, even with the app closed.</span>
          </div>
        </>}
      </>}

      {err && <p className="danger-text" role="alert">{err}</p>}
      {step === 1 && noPrice.length > 0 && <p className="danger-text">Add a price for {noPrice.map(p => `#${p.row.live_number}`).join(', ')}.</p>}
      <div className="card action-bar floating wall-next">
        {step === 0 ? <span className="grow"><b>{picks.length}</b> picked</span> : <button className="btn ghost" onClick={() => { setErr(''); setStep(s => s - 1) }}>Back</button>}
        {step < 2
          ? <button className="btn gold big" disabled={!picks.length || (step === 1 && (noPrice.length > 0 || noWords))} onClick={() => { tap(); setStep(s => s + 1) }}>Next</button>
          : <button className="btn primary big" disabled={busy || !page?.allowed || badTime} onClick={post}>{busy ? (banner ? 'Getting your photos ready…' : 'One moment…') : later ? 'Schedule it' : 'Post it'}</button>}
      </div>
    </div>
  )
}
