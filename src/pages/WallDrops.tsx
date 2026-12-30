import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, Navigate, useNavigate } from 'react-router-dom'
import { useSession } from '../lib/session'
import { money, photoUrls } from '../lib/data'
import { loadStock, shelfPrice, type StockRow } from '../lib/stock'
import { isFree } from '../lib/liveNumbers'
import { fmtDay, fmtTime, type Stage } from '../lib/stage'
import { createDrop, DROP_STATUS, loadDrops, loadWallPages, useWallDrops, type PickedPiece, type WallDrop } from '../lib/wall'
import { drawBanner, saveBanner } from '../lib/wallBanner'
import { WALL_INTRO_MAX, WALL_MAX, wallCloses, wallMessages, wallName, type WallMode } from '../lib/wallText'

const CLOSES: { hours: number; label: string }[] = [{ hours: 24, label: '1 day' }, { hours: 48, label: '2 days' }, { hours: 72, label: '3 days' }, { hours: 168, label: '1 week' }]

/** Wall drops: put pieces on the Facebook Page as regular posts, and shoppers claim them in the comments. */
export default function WallDrops() {
  const on = useWallDrops()
  const [drops, setDrops] = useState<WallDrop[] | null>(null)
  const [pages, setPages] = useState<Stage[] | null>(null)
  const [err, setErr] = useState('')
  const [making, setMaking] = useState(false)

  const load = useCallback(() => {
    loadDrops().then(d => { setDrops(d); setErr('') }, e => { setDrops([]); setErr(e.message) })
    loadWallPages().then(setPages, () => setPages([]))
  }, [])
  useEffect(() => { if (on) load() }, [on, load])

  if (on === false) return <Navigate to="/planner" replace />
  if (!drops || !pages) return <p className="muted">Loading…</p>

  return (
    <div className="stack wide-gap">
      <div className="page-head">
        <div><span className="eyebrow">Lives · only you see this</span><h1>Wall drops</h1>
          <span className="muted">Sell between lives. Your pieces go on your Facebook Page as regular posts, and shoppers claim them in the comments.</span></div>
        {!making && pages.length > 0 && !err && <button className="btn primary" onClick={() => setMaking(true)}>New wall drop</button>}
      </div>

      {err && <p className="danger-text">{err}</p>}
      {!pages.length && !err && (
        <div className="empty card"><b>Connect your Facebook Page first</b><span className="muted">Wall drops go on a Page you host. Connect it on the Shared Page, under Host tools.</span><Link className="btn gold" to="/shared-page">Open Shared Page</Link></div>
      )}

      {making && <NewDrop pages={pages} lastIntro={drops[0]?.intro ?? ''} onCancel={() => setMaking(false)} />}

      {!making && drops.length > 0 && (
        <section className="stack">
          <h2 className="section-title">Your drops</h2>
          {drops.map(d => (
            <Link key={d.id} to={`/wall-drops/${d.id}`} className="box-row">
              <span className="grow"><b>{d.title}</b><br /><small className="muted">Posted {fmtDay(d.created_at)}{d.status === 'open' || d.status === 'posting' ? ` · claims close ${fmtDay(d.ends_at)}, ${fmtTime(d.ends_at)}` : ''}</small></span>
              <span className={`status-pill ${d.status === 'open' ? 'packed' : d.status === 'posting' ? 'open' : ''}`}>{DROP_STATUS[d.status]}</span>
            </Link>
          ))}
        </section>
      )}
      {!making && pages.length > 0 && !drops.length && !err && <div className="empty card"><b>No wall drops yet</b><span className="muted">Pick a few pieces that didn’t sell on your last live and put them on the wall tonight.</span></div>}
    </div>
  )
}

function NewDrop({ pages, lastIntro, onCancel }: { pages: Stage[]; lastIntro: string; onCancel: () => void }) {
  const { shop } = useSession()
  const navigate = useNavigate()
  const [stock, setStock] = useState<StockRow[] | null>(null)
  const [q, setQ] = useState('')
  const [picked, setPicked] = useState<PickedPiece[]>([])
  const [urls, setUrls] = useState<Record<string, string>>({})
  const [pageId, setPageId] = useState(pages[0].id)
  const page = pages.find(p => p.id === pageId) ?? pages[0]
  const [mode, setMode] = useState<WallMode>('together')
  const [how, setHow] = useState<'app' | 'self'>('app')
  const [title, setTitle] = useState('Wall drop')
  const [intro, setIntro] = useState(lastIntro)
  const [cards, setCards] = useState<Record<string, { key: string; blob: Blob; url: string }>>({})
  const [cardErr, setCardErr] = useState('')
  const [hours, setHours] = useState(48)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [endsAt, setEndsAt] = useState(() => new Date(Date.now() + 48 * 3600000).toISOString())
  useEffect(() => { setEndsAt(new Date(Date.now() + hours * 3600000).toISOString()) }, [hours])

  useEffect(() => { loadStock().then(r => setStock(r.filter(x => x.inStock > 0 && !isFree(x.live_number))), e => { setStock([]); setErr(e.message) }) }, [])
  const found = useMemo(() => {
    const s = q.trim().toLowerCase().replace(/^#/, ''), have = new Set(picked.map(p => p.variantId))
    return (stock ?? []).filter(r => !have.has(r.id) && (!s || r.live_number.includes(s) || `${r.item.name} ${r.label}`.toLowerCase().includes(s))).slice(0, 12)
  }, [stock, q, picked])
  // Photos for what's on screen, a few at a time.
  useEffect(() => {
    const want = [...new Set([...found.map(r => r.item.photo), ...picked.map(p => p.photo)].filter((x): x is string => !!x && !urls[x]))]
    if (want.length) photoUrls(want).then(u => setUrls(o => ({ ...o, ...u })), () => {})
  }, [found, picked]) // eslint-disable-line react-hooks/exhaustive-deps

  // Each picture with its number on it, drawn again when the price or name on it changes.
  const cardKey = (p: PickedPiece) => [p.liveNumber, wallName(p), p.price, p.photo].join('|')
  useEffect(() => {
    let gone = false
    const t = setTimeout(async () => {
      for (const p of picked) {
        const key = cardKey(p)
        if (cards[p.variantId]?.key === key || (p.photo && !urls[p.photo])) continue
        try {
          const blob = await drawBanner(p, p.photo ? urls[p.photo] : null)
          if (gone) return
          setCardErr('')
          setCards(o => { if (o[p.variantId]) URL.revokeObjectURL(o[p.variantId].url); return { ...o, [p.variantId]: { key, blob, url: URL.createObjectURL(blob) } } })
        } catch (e: any) { if (!gone) setCardErr(e.message) }
      }
    }, 300)
    return () => { gone = true; clearTimeout(t) }
  }, [picked, urls, cards])
  const cardsReady = picked.every(p => cards[p.variantId]?.key === cardKey(p))

  const max = WALL_MAX[mode]
  const add = (r: StockRow) => setPicked(l => [...l, { variantId: r.id, liveNumber: r.live_number, name: r.item.name, label: r.label, price: shelfPrice(r), qty: r.inStock, shelf: r.inStock, photo: r.item.photo }])
  const patch = (id: string, p: Partial<PickedPiece>) => setPicked(l => l.map(x => (x.variantId === id ? { ...x, ...p } : x)))
  const texts = picked.length ? wallMessages({ mode, title: title || 'Wall drop', intro, shop: shop?.name ?? '', closes: wallCloses(endsAt, Intl.DateTimeFormat().resolvedOptions().timeZone), pieces: picked }) : []
  const noPrice = picked.filter(p => !(p.price > 0)), noPhoto = picked.filter(p => !p.photo)
  const ok = picked.length > 0 && picked.length <= max && !noPrice.length && cardsReady && picked.every(p => p.qty >= 1 && p.qty <= p.shelf) && !!title.trim()

  async function post() {
    if (!ok) return
    const n = texts.length
    if (how === 'app' && !window.confirm(`Put ${n} post${n === 1 ? '' : 's'} on ${page.fb_page_name ?? page.name} now?`)) return
    setBusy(true); setErr('')
    try {
      const images = await Promise.all(picked.map(p => saveBanner(shop!.id, cards[p.variantId].blob)))
      const r = await createDrop({ stage_id: page.id, title: title.trim(), intro, mode, how, ends_at: new Date(Date.now() + hours * 3600000).toISOString(), pieces: picked.map((p, i) => ({ variant_id: p.variantId, qty: p.qty, price: p.price, image: images[i] })) })
      navigate(`/wall-drops/${r.id}`)
    } catch (e: any) { setErr(e.message); setBusy(false) }
  }

  return (
    <div className="stack wide-gap">
      <section className="card stack">
        <div className="row-between"><h2>1. Pick your pieces</h2><span className="muted small">{picked.length} of {max}</span></div>
        {picked.map(p => (
          <div key={p.variantId} className="wall-piece">
            {p.photo && urls[p.photo] ? <img src={urls[p.photo]} alt="" /> : <span className="wall-nophoto">No photo</span>}
            <span className="grow"><b>#{p.liveNumber} {wallName(p)}</b><br /><small className="muted">{p.shelf} on the shelf</small></span>
            <label>Price<input type="number" inputMode="decimal" min={0} step="0.01" value={p.price || ''} onChange={e => patch(p.variantId, { price: Math.max(0, Number(e.target.value) || 0) })} /></label>
            <label>How many<input type="number" inputMode="numeric" min={1} max={p.shelf} value={p.qty || ''} onChange={e => patch(p.variantId, { qty: Math.min(p.shelf, Math.max(0, parseInt(e.target.value, 10) || 0)) })} /></label>
            <button className="icon-btn small" aria-label={`Take off ${p.name}`} onClick={() => setPicked(l => l.filter(x => x.variantId !== p.variantId))}>×</button>
          </div>
        ))}
        {picked.length > max && <p className="danger-text small">{mode === 'each' ? 'One drop' : 'One post'} holds up to {max} pieces. Take {picked.length - max} off{mode === 'together' ? ', or choose One post per piece' : ''}.</p>}
        {noPrice.length > 0 && <p className="danger-text small">Give {noPrice.map(p => `#${p.liveNumber}`).join(', ')} a price.</p>}
        {noPhoto.length > 0 && <p className="warn-text small">{noPhoto.map(p => `#${p.liveNumber}`).join(', ')} {noPhoto.length === 1 ? 'has' : 'have'} no photo, so the picture will only show the name, number and price. You can add a photo on the piece’s page in Stock.</p>}
        <input type="search" placeholder="Search your stock (name or Live #)" value={q} onChange={e => setQ(e.target.value)} />
        {!stock ? <p className="muted">Loading your stock…</p> : !found.length ? <p className="muted small">Nothing on the shelf matches.</p> : (
          <div className="wall-found">
            {found.map(r => (
              <button key={r.id} className="wall-pick" disabled={picked.length >= max} onClick={() => add(r)}>
                {r.item.photo && urls[r.item.photo] ? <img src={urls[r.item.photo]} alt="" /> : <span className="wall-nophoto">No photo</span>}
                <b>#{r.live_number}</b><span>{r.item.name}{r.label && r.label !== 'One size' ? ` - ${r.label}` : ''}</span><small className="muted">{money(shelfPrice(r))} · {r.inStock} left</small>
              </button>
            ))}
          </div>
        )}
      </section>

      <section className="card stack">
        <h2>2. Set it up</h2>
        {pages.length > 1 && <label>Which Page?<select value={pageId} onChange={e => setPageId(e.target.value)}>{pages.map(p => <option key={p.id} value={p.id}>{p.fb_page_name ?? p.name}</option>)}</select></label>}
        <div className="stack tight-gap"><span className="eyebrow">How should it look?</span>
          <div className="chips">
            <button className={`chip ${mode === 'together' ? 'on' : ''}`} aria-pressed={mode === 'together'} onClick={() => setMode('together')}>One post with every piece</button>
            <button className={`chip ${mode === 'each' ? 'on' : ''}`} aria-pressed={mode === 'each'} onClick={() => setMode('each')}>One post per piece</button>
          </div>
          <span className="muted small">{mode === 'each' ? 'Shoppers can just comment SOLD on the piece they want.' : 'Shoppers comment SOLD or CLAIMED and the number on the photo.'}</span>
        </div>
        <label>Name of the drop<input maxLength={80} value={title} onChange={e => setTitle(e.target.value)} /></label>
        <label>Your message to buyers<textarea rows={6} maxLength={WALL_INTRO_MAX} value={intro} onChange={e => setIntro(e.target.value)} placeholder={'Happy New Year, everybody!\nPlease read before you claim: invoices go out tonight and shipping is Monday.'} /></label>
        <span className="muted small">It goes at the top of the post, above the pieces. {lastIntro ? 'This is what you wrote last time, so change your greeting if the season has.' : 'NovaScan brings it back next time, so you only change what’s new.'}</span>
        <div className="stack tight-gap"><span className="eyebrow">How long can people claim?</span>
          <div className="chips">{CLOSES.map(c => <button key={c.hours} className={`chip ${hours === c.hours ? 'on' : ''}`} aria-pressed={hours === c.hours} onClick={() => setHours(c.hours)}>{c.label}</button>)}</div>
        </div>
        <div className="stack tight-gap"><span className="eyebrow">Who puts it on the Page?</span>
          <div className="chips">
            <button className={`chip ${how === 'app' ? 'on' : ''}`} aria-pressed={how === 'app'} onClick={() => setHow('app')}>NovaScan posts it</button>
            <button className={`chip ${how === 'self' ? 'on' : ''}`} aria-pressed={how === 'self'} onClick={() => setHow('self')}>I’ll post it myself</button>
          </div>
          <span className="muted small">{how === 'self' ? 'You copy the words, post on the Page yourself, and NovaScan finds your posts and reads the claims.' : 'It goes up right away. Until Meta approves NovaScan, only people with a role on the Meta app can see posts it makes. Choose “I’ll post it myself” for a drop shoppers can see today.'}</span>
        </div>
      </section>

      <section className="card stack">
        <h2>3. Check it, then post</h2>
        {!texts.length ? <p className="muted">Pick a piece to see your post.</p> : (
          <div className="wall-preview">
            {texts.map((t, i) => {
              const pics = (mode === 'each' ? [picked[i]] : picked).map(p => cards[p.variantId]?.url).filter(Boolean) as string[]
              return <article key={t.liveNumbers.join()} className="wall-post"><b>{page.fb_page_name ?? page.name}</b><p>{t.message}</p>{pics.length > 0 && <div className={`wall-pics ${pics.length > 1 ? 'many' : ''}`}>{pics.map(u => <img key={u} src={u} alt="" />)}</div>}</article>
            })}
          </div>
        )}
        {(err || cardErr) && <p className="danger-text" role="alert">{err || cardErr}</p>}
        <div className="row-gap">
          <button className="btn primary" disabled={!ok || busy} onClick={post}>{busy ? 'One moment…' : how === 'self' ? 'Get the words to post' : `Post ${texts.length || ''} to the Page`.replace('  ', ' ')}</button>
          <button className="btn ghost" disabled={busy} onClick={onCancel}>Cancel</button>
        </div>
      </section>
    </div>
  )
}
