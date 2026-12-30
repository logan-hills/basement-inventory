import { Capacitor } from '@capacitor/core'
import { isMacApp } from '../lib/macApp'
import { Fragment, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { SITE_URL } from '../lib/site'
import { supabase } from '../lib/supabase'
import { useSession } from '../lib/session'
import { useToast } from '../lib/toast'
import { DEFAULT_BOT_RULES } from '../lib/livebot'
import { bestPhoto, money, photoSel } from '../lib/data'
import { can } from '../lib/plan'
import { SHOWN_CODE } from '../lib/shown'
import { livePrice } from '../lib/lives'
import { setCameraPaused } from '../lib/studio'
import {
  DEFAULT_PAUSE_TEXT, DEFAULT_ROOM_RULES, loadStreamCard, lookupFeatured, priceText, setRoomRules, setStreamCard, showNum, toLiveNumber,
  type Featured, type RoomRules,
} from '../lib/streamBanner'
import { jumpTo } from '../lib/keyboard'

// The overlay link must point at the website, even when copied from inside the iPhone or Mac app.
const OVERLAY_BASE = () => Capacitor.isNativePlatform() || isMacApp()
  ? `${SITE_URL}#/overlay/`
  : `${window.location.origin}${window.location.pathname}#/overlay/`

/** One piece in tonight's catalog: an item on the live's list, and whether its sample is pulled into the shown box. */
type Piece = { live_number: string; name: string; label: string; price: number | null; photo: string | null; pulled: boolean }

/** Tonight's list as a catalog, in planned order, with photos and which samples are pulled (Pull samples). */
async function loadCatalog(shopId: string, liveId: string, withStock: boolean): Promise<Piece[]> {
  const { data } = await supabase.from('live_items')
    .select(`sort,sale_price, variant:variants(id,live_number,label,price,sale_price, item:items(name, photos:item_photos(${await photoSel('path,sort')})))`)
    .eq('live_id', liveId).order('sort').order('created_at')
  const rows = ((data ?? []) as any[]).filter(r => r.variant?.live_number)
  // Pulled samples: pieces moved into the shown box for this live that are still there (or already sold).
  const pulled = new Set<string>()
  if (withStock) {
    const { data: box } = await supabase.from('locations').select('id').eq('shop_id', shopId).eq('code', SHOWN_CODE).limit(1)
    const shownId = box?.[0]?.id
    if (shownId) {
      const { data: moves } = await supabase.from('movements').select('unit:units(variant_id,status,location_id)').eq('action', `shown:${liveId}`)
      for (const m of (moves ?? []) as any[]) {
        const u = m.unit
        if (u && ((u.status === 'in_stock' && u.location_id === shownId) || ['reserved', 'picked', 'packed', 'shipped'].includes(u.status))) pulled.add(u.variant_id)
      }
    }
  }
  const paths = rows.map(r => bestPhoto(r.variant.item?.photos, r.variant.id))
  const want = [...new Set(paths.filter(Boolean) as string[])]
  const signed = new Map<string, string>()
  if (want.length) {
    const { data: urls } = await supabase.storage.from('item-photos').createSignedUrls(want, 60 * 60 * 12)
    for (const u of urls ?? []) if (u.path && u.signedUrl) signed.set(u.path, u.signedUrl)
  }
  return rows.map((r, i) => ({
    live_number: r.variant.live_number, name: r.variant.item?.name ?? 'Item', label: r.variant.label ?? '',
    price: r.sale_price == null && r.variant.price == null ? null : livePrice(r), photo: paths[i] ? signed.get(paths[i]!) ?? null : null, pulled: pulled.has(r.variant.id),
  }))
}

/**
 * The seller's on-stream banner controls, used on the comment bot screen and the On Air screen.
 * Tonight's pieces show as a catalog: tap one, then Sell this item, and its photo, name, price and claim words
 * go up on the live. Or type the next Live # and press Enter. Also: Next item, say the number out loud,
 * the room rules banner, and the overlay link. `claimed` (Live # -> pieces claimed) comes from the bot.
 */
export default function StreamBanner({ liveId, compact = false, claimed }: { liveId: string | null; compact?: boolean; claimed?: Map<string, number> }) {
  const { shop, settings } = useSession()
  const toast = useToast()
  // The shop's first claim word (Settings > Claim and pass words), like DD: the banner says Comment DD 7384 to claim.
  const claimWord = (settings.botRules?.prefixes ?? DEFAULT_BOT_RULES.prefixes ?? [])[0] ?? (settings.botRules?.claimWords ?? DEFAULT_BOT_RULES.claimWords)[0]
  const [num, setNum] = useState('')
  const [current, setCurrent] = useState<Featured | null>(null)
  const [catalog, setCatalog] = useState<Piece[]>([])
  const [only, setOnly] = useState<'pulled' | 'all'>('pulled')
  const [picked, setPicked] = useState<string | null>(null)
  // The piece the seller has ready to go next, and every piece already put up tonight (kept on this device).
  const [upNext, setUpNext] = useState<string | null>(null)
  const shownKey = liveId ? `nova-shown-${liveId}` : ''
  const [shown, setShown] = useState<string[]>(() => { try { return shownKey ? JSON.parse(localStorage.getItem(shownKey) ?? '[]') : [] } catch { return [] } })
  const markShown = (n: string) => setShown(prev => {
    const next = prev.includes(n) ? prev : [...prev, n]
    try { if (shownKey) localStorage.setItem(shownKey, JSON.stringify(next)) } catch { /* private mode */ }
    return next
  })
  const [rules, setRules] = useState<RoomRules>(DEFAULT_ROOM_RULES)
  const [editRules, setEditRules] = useState(false)
  const [token, setToken] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [listening, setListening] = useState(false)
  const [heard, setHeard] = useState('')
  const rec = useRef<any>(null)
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => {
    supabase.rpc('my_overlay_token').then(({ data }) => setToken((data as string) ?? null), () => null)
    if (!shop) return
    loadStreamCard(shop.id).then(({ featured, rules: r }) => {
      // A banner from an earlier live (over 4 hours old) is finished: the overlay already ignores it.
      if (featured?.at && Date.parse(featured.at) > Date.now() - 4 * 3600000) setCurrent(featured)
      if (r) setRules({ ...DEFAULT_ROOM_RULES, ...r })
    }, () => null)
  }, [shop])

  // Tonight's pieces, in the order planned for the live.
  useEffect(() => {
    if (!liveId || !shop) return
    loadCatalog(shop.id, liveId, can(shop.plan, 'inventory')).then(setCatalog, () => setCatalog([]))
  }, [liveId, shop])

  const pulledCount = catalog.filter(p => p.pulled).length
  // Show the pulled samples first when there are any: those are the pieces on the table tonight.
  const shownPieces = only === 'pulled' && pulledCount ? catalog.filter(p => p.pulled) : catalog

  // Not shown yet, in planned order; the current piece is up top, already-shown pieces drop to the bottom.
  const isShown = (n: string) => shown.includes(n) && current?.live_number !== n
  const fresh = shownPieces.filter(p => !shown.includes(p.live_number) && p.live_number !== current?.live_number)
  const done = shownPieces.filter(p => isShown(p.live_number))
  const nowPiece = current ? catalog.find(p => p.live_number === current.live_number) ?? null : null
  // Up next: the piece the seller picked, or else the next one on the list that hasn't been shown.
  const nextUp = useMemo(() => {
    const chosen = upNext ? catalog.find(p => p.live_number === upNext && p.live_number !== current?.live_number) : null
    return chosen ?? fresh[0] ?? null
  }, [upNext, catalog, current, fresh])
  const ordered = [...(nowPiece && shownPieces.includes(nowPiece) ? [nowPiece] : []), ...(nextUp && fresh.includes(nextUp) ? [nextUp] : []), ...fresh.filter(p => p !== nextUp)]

  async function show(raw: string) {
    if (!shop) { toast('Open your shop first', { kind: 'bad' }); return false }
    const live_number = toLiveNumber(raw)
    if (!live_number) { toast('Type the Live # (1 to 4 numbers), like 4821', { kind: 'bad' }); return false }
    setBusy(true)
    try {
      const f = await lookupFeatured(shop.id, live_number, claimWord, liveId)
      if (!f) { toast(`Live # ${showNum(live_number)} isn't in your stock. Check the number and try again.`, { kind: 'bad' }); return false }
      await setStreamCard(shop.id, f)
      setCurrent({ ...f, at: new Date().toISOString() }); setNum(''); setPicked(null)
      markShown(live_number)
      if (upNext === live_number) setUpNext(null)
      return true
    } catch (e: any) { toast(e.message ?? String(e), { kind: 'bad' }); return false } finally { setBusy(false) }
  }
  async function sell(p: Piece) {
    if (await show(p.live_number)) toast(`#${showNum(p.live_number)} is the active item. Shoppers see its banner now.`, { kind: 'ok' })
  }
  function prep(p: Piece) {
    setUpNext(p.live_number); setPicked(null)
    toast(`#${showNum(p.live_number)} is up next. Tap Make active when you're ready to show it.`, { kind: 'ok' })
  }
  async function hide() {
    if (!shop) return
    try { await setStreamCard(shop.id, null); setCurrent(null) } catch (e: any) { toast(e.message, { kind: 'bad' }) }
  }
  async function saveRules(r: RoomRules) {
    if (!shop) return
    try { await setRoomRules(shop.id, r); setRules(r) } catch (e: any) { toast(e.message, { kind: 'bad' }) }
  }

  function toggleMic() {
    const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition
    if (!SR) return toast('Voice is not available in this browser. Type the number instead.', { kind: 'bad' })
    if (listening) { rec.current?.stop(); rec.current = null; setListening(false); return }
    const r = new SR()
    r.continuous = true; r.interimResults = false; r.lang = 'en-US'
    r.onresult = (e: any) => {
      const text = String(e.results[e.results.length - 1][0].transcript)
      setHeard(text)
      const m = text.replace(/(\d)[\s-]+(?=\d)/g, '$1').match(/\b\d{1,4}\b/)
      if (m) show(m[0])
    }
    r.onend = () => { if (rec.current === r) r.start() }
    r.start(); rec.current = r; setListening(true)
  }
  useEffect(() => () => { const r = rec.current; rec.current = null; r?.stop() }, [])

  const overlayUrl = token ? OVERLAY_BASE() + token : ''

  return (
    <div className={`card stack stream-banner ${compact ? 'compact' : ''}`}>
      <div className="row-between">
        <div className="stack tight-gap">
          <span className="eyebrow">On your live</span>
          <h2>Sell an item ✨</h2>
        </div>
        {current && <button className="btn ghost small" onClick={hide}>Hide banner</button>}
      </div>

      <div className="sell-top">
        <div className={`sell-now ${current ? 'on' : ''}`} aria-live="polite">
          <span className="eyebrow">{current ? '🔴 Active item · shoppers see this' : 'Active item'}</span>
          {current ? <BannerCard f={current} /> : (
            <div className="sell-empty">
              <span className="sell-empty-icon" aria-hidden>🛍️</span>
              <b>No active item yet</b>
              <span className="muted small">Tap a piece below and Make active, or type its Live #. Its banner pops up for shoppers.</span>
            </div>
          )}
        </div>
        {nextUp && (
          <div className="up-next">
            <span className="eyebrow">Up next</span>
            <div className="up-next-row">
              {nextUp.photo ? <img src={nextUp.photo} alt="" /> : <span className="up-next-blank" aria-hidden>👜</span>}
              <span className="up-next-info"><b>#{showNum(nextUp.live_number)}</b><span>{nextUp.name}</span>{nextUp.price != null && <span className="gold">{Number(nextUp.price) === 0 ? 'FREE' : money(Number(nextUp.price))}</span>}</span>
            </div>
            <button type="button" className="btn gold" disabled={busy} onClick={() => sell(nextUp)}>{busy ? 'Putting it up…' : '⭐ Make active'}</button>
          </div>
        )}
        <form className="sell-type" onSubmit={(e: FormEvent) => { e.preventDefault(); show(num).then(ok => { if (ok) jumpTo(input.current) }) }}>
          <label className="sb-label" htmlFor="sb-num">Type a Live #</label>
          <input id="sb-num" ref={input} className="num-input sell-type-num" inputMode="numeric" pattern="[0-9]*" maxLength={4} autoComplete="off"
            value={num} onChange={e => setNum(e.target.value.replace(/\D/g, ''))} placeholder="4821" enterKeyHint="go" />
          <button className="btn gold big" disabled={!num || busy}>{busy ? 'Putting it up…' : 'Make active'}</button>
          <div className="sell-quick">
            <button type="button" className="btn ghost small" disabled={busy} onClick={() => show('100')}>🎁 Free #100</button>
            <button type="button" className={`btn small ${listening ? 'primary' : 'ghost'}`} onClick={toggleMic} aria-pressed={listening}>{listening ? '🎙 Listening…' : '🎙 Say it'}</button>
          </div>
        </form>
      </div>

      {catalog.length > 0 && (
        <div className="stack tight-gap sb-catalog">
          <div className="row-between">
            <b className="big-text">Tonight’s pieces</b>
            {pulledCount > 0 && pulledCount < catalog.length && (
              <div className="seg-mini">
                <button type="button" className={only === 'pulled' ? 'on' : ''} onClick={() => setOnly('pulled')}>Pulled ({pulledCount})</button>
                <button type="button" className={only === 'all' ? 'on' : ''} onClick={() => setOnly('all')}>All ({catalog.length})</button>
              </div>
            )}
          </div>
          <div className="catalog-grid">
            {[...ordered, ...done].map((p, idx) => {
              const n = claimed?.get(p.live_number) ?? 0
              const on = current?.live_number === p.live_number
              const sel = picked === p.live_number
              const detail = p.label && p.label !== 'One size' && p.label !== 'Default' ? p.label : ''
              const was = isShown(p.live_number), next = nextUp?.live_number === p.live_number
              return (
                <Fragment key={p.live_number}>
                {was && idx === ordered.length && <div className="catalog-shown-head"><b>Shown</b><span className="muted small">Already up tonight. Tap one to show it again.</span></div>}
                <div className={`catalog-card ${sel ? 'picked' : ''} ${on ? 'selling' : ''} ${was ? 'was-shown' : ''}`}>
                  <button type="button" className="catalog-pick" aria-pressed={sel} onClick={() => setPicked(sel ? null : p.live_number)}
                    aria-label={`Live # ${showNum(p.live_number)}, ${p.name}${p.price != null ? `, ${money(Number(p.price))}` : ''}`}>
                    <span className="catalog-photo">
                      {p.photo ? <img src={p.photo} alt="" loading="lazy" /> : <span className="catalog-blank" aria-hidden>👜</span>}
                      <span className="catalog-num">#{showNum(p.live_number)}</span>
                      {on && <span className="catalog-flag live">● Active now</span>}
                      {!on && next && <span className="catalog-flag next">Up next</span>}
                      {!on && !next && n > 0 && <span className="catalog-flag">🎉 {n} claimed</span>}
                      {!on && !next && n === 0 && was && <span className="catalog-flag soft">Shown ✓</span>}
                      {!on && !next && n === 0 && !was && p.pulled && <span className="catalog-flag soft">Pulled ✓</span>}
                    </span>
                    <span className="catalog-info">
                      <span className="catalog-name">{p.name}</span>
                      {detail && <span className="muted small">{detail}</span>}
                      {p.price != null && <span className="catalog-price">{Number(p.price) === 0 ? 'FREE' : money(Number(p.price))}</span>}
                    </span>
                  </button>
                  {sel && (
                    <div className="catalog-acts">
                      <button type="button" className="btn primary catalog-sell" disabled={busy} onClick={() => sell(p)}>{busy ? 'Putting it up…' : on || was ? '↻ Show again' : '⭐ Make active'}</button>
                      {!on && !next && <button type="button" className="btn outline-gold catalog-sell" onClick={() => prep(p)}>Up next</button>}
                    </div>
                  )}
                </div>
                </Fragment>
              )
            })}
          </div>
        </div>
      )}
      {listening && heard && <span className="muted small">Heard: “{heard}”</span>}

      <Intermission rules={rules} save={saveRules} shopId={shop?.id ?? null} />

      <div className="sb-rules">
        <div className="row-between">
          <div className="stack tight-gap">
            <b>Room rules banner</b>
            <span className="muted small">A notes banner at the top of your live: how to register, how to claim, free items.</span>
          </div>
          <label className="check-row">
            <input type="checkbox" checked={rules.on} onChange={e => saveRules({ ...rules, on: e.target.checked })} />
            <span>{rules.on ? 'Showing' : 'Hidden'}</span>
          </label>
        </div>
        {rules.on && (
          <div className="stack tight-gap">
            <div className="seg-mini" role="group" aria-label="How the rules show">
              <button type="button" className={(rules.style ?? 'note') === 'note' ? 'on' : ''} onClick={() => saveRules({ ...rules, style: 'note' })}>📝 Note in the corner</button>
              <button type="button" className={(rules.style ?? 'note') === 'banner' ? 'on' : ''} onClick={() => saveRules({ ...rules, style: 'banner' })}>Full banner</button>
            </div>
            {(rules.style ?? 'note') === 'note' && (
              <>
                <div className="row-gap">
                  <div className="seg-mini" role="group" aria-label="Which corner">
                    <button type="button" className={rules.corner === 'left' ? 'on' : ''} onClick={() => saveRules({ ...rules, corner: 'left' })}>↖ Left</button>
                    <button type="button" className={rules.corner !== 'left' ? 'on' : ''} onClick={() => saveRules({ ...rules, corner: 'right' })}>Right ↗</button>
                  </div>
                  <button type="button" className="btn gold small" onClick={() => { saveRules({ ...rules, openAt: new Date().toISOString() }); toast('The rules note is open on your live for 20 seconds', { kind: 'ok' }) }}>📝 Pop open for shoppers</button>
                </div>
                <label className="check-row">
                  <input type="checkbox" checked={rules.auto !== false} onChange={e => saveRules({ ...rules, auto: e.target.checked })} />
                  <span>Also open it by itself every 4 minutes, for 20 seconds</span>
                </label>
                <span className="muted small">Shoppers can't tap things on a Facebook video, so the note opens for them: when you tap Pop open, and on its own if you leave that box ticked. Closed, it says "Comment RULES to get them · New? Comment REGISTER". The bot privately messages the rules to anyone who comments RULES, and starts sign-up for anyone who comments REGISTER.</span>
              </>
            )}
            {!editRules && ((rules.style ?? 'note') === 'note'
              ? <div className={`rules-note-preview ${rules.corner === 'left' ? '' : 'right'}`}><RulesNote r={rules} open /></div>
              : <RulesCard r={rules} />)}
          </div>
        )}
        {rules.on && <RulesLink />}
        {!editRules && <button type="button" className="link-btn self-start" onClick={() => setEditRules(true)}>Change the words</button>}
        {editRules && <RulesEditor rules={rules} onCancel={() => setEditRules(false)} onSave={r => { saveRules(r); setEditRules(false); toast('Room rules saved', { kind: 'ok' }) }} />}
      </div>

      <details className="stack">
        <summary><b>Set up the banners in your streaming app (once)</b></summary>
        <p className="muted small">Add this private link to your streaming app one time. It shows the product banner at the bottom of your video and the room rules at the top whenever you turn them on here. Keep the link to yourself.</p>
        {overlayUrl && (
          <div className="key-row">
            <span className="key-label">Overlay link</span>
            <code className="key-value">{overlayUrl}</code>
            <button type="button" className="btn gold small" onClick={() => navigator.clipboard.writeText(overlayUrl).then(() => toast('Overlay link copied', { kind: 'ok' }))}>Copy</button>
          </div>
        )}
        <ol className="plain-steps">
          <li><b>Prism (iPhone or Android):</b> before you go live, tap Widget, then Web, paste the link, and stretch it over the whole screen.</li>
          <li><b>OBS or Streamlabs (computer):</b> add a Browser source, paste the link, and set it to 1280 × 720 (or 720 × 1280 for a phone-shaped live).</li>
        </ol>
        <p className="muted small">Your phone is busy being the camera, so open this screen on a second device (a tablet, laptop or spare phone) to pick numbers and read comments.</p>
        <button type="button" className="link-btn" onClick={async () => { const { data } = await supabase.rpc('reset_overlay_token'); if (data) { setToken(data as string); toast('New overlay link made. Paste it into your app again.', { kind: 'ok' }) } }}>Make a new link</button>
      </details>
    </div>
  )
}

function RulesEditor({ rules, onSave, onCancel }: { rules: RoomRules; onSave: (r: RoomRules) => void; onCancel: () => void }) {
  const [title, setTitle] = useState(rules.title)
  const [text, setText] = useState(rules.lines.join('\n'))
  return (
    <div className="stack">
      <label>Title<input value={title} onChange={e => setTitle(e.target.value)} maxLength={70} /></label>
      <label>Rules (one per line, up to 6)<textarea rows={6} value={text} onChange={e => setText(e.target.value)} /></label>
      <div className="row-gap">
        <button type="button" className="btn gold" onClick={() => onSave({ ...rules, title: title.trim() || DEFAULT_ROOM_RULES.title, lines: text.split('\n').map(l => l.trim()).filter(Boolean).slice(0, 6) })}>Save</button>
        <button type="button" className="btn ghost" onClick={() => { setTitle(DEFAULT_ROOM_RULES.title); setText(DEFAULT_ROOM_RULES.lines.join('\n')) }}>Use the standard words</button>
        <button type="button" className="link-btn" onClick={onCancel}>Cancel</button>
      </div>
    </div>
  )
}

/** The product banner exactly as shoppers see it (the overlay uses the same one). */
export function BannerCard({ f, onStream = false }: { f: Featured; onStream?: boolean }) {
  const detail = [f.label && f.label !== 'Default' && f.label !== 'One size' ? f.label : ''].filter(Boolean).join(' · ')
  const price = priceText(f)
  return (
    <div className={`overlay-card ${onStream ? '' : 'in-app'} ${f.free ? 'free' : ''}`} key={f.at ?? f.live_number}>
      {f.photo ? <img className="overlay-photo" src={f.photo} alt="" /> : <div className="overlay-photo blank">{f.free ? '🎁' : '👜'}</div>}
      <div className="overlay-info">
        {f.name && <span className="overlay-name">{f.name}</span>}
        {detail && <span className="overlay-detail">{detail}</span>}
        <span className="overlay-claim">Comment <b>{f.claim ?? `SOLD ${showNum(f.live_number)}`}</b> to claim</span>
      </div>
      <div className="overlay-side">
        <span className="overlay-tag">LIVE #</span>
        <b className="overlay-num">{showNum(f.live_number)}</b>
        {price && <span className="overlay-price">{price}</span>}
      </div>
    </div>
  )
}

/** The room rules as a 📝 note in a top corner of the live: closed it's a small tab, open it shows every rule. */
export function RulesNote({ r, open }: { r: RoomRules; open: boolean }) {
  return (
    <div className={`overlay-note ${r.corner === 'left' ? 'left' : 'right'} ${open ? 'open' : ''}`}>
      {open ? (
        <div className="overlay-note-body">
          <b>📝 {r.title}</b>
          <ol>{r.lines.map((l, i) => <li key={i}>{l}</li>)}</ol>
        </div>
      ) : (
        <div className="overlay-note-tab"><span className="overlay-note-icon">📝</span><span>Room rules<small>Comment RULES to get them · New? Comment REGISTER</small></span></div>
      )}
    </div>
  )
}

/** The room rules banner as shoppers see it. */
export function RulesCard({ r, onStream = false }: { r: RoomRules; onStream?: boolean }) {
  return (
    <div className={`overlay-rules ${onStream ? '' : 'in-app'}`} key={r.at}>
      <b>{r.title}</b>
      <ol>{r.lines.map((l, i) => <li key={i}>{l}</li>)}</ol>
    </div>
  )
}

/** A tap-to-read rules page for shoppers. It goes in your live's description by itself; pin it as a comment too. */
function RulesLink() {
  const toast = useToast()
  const [token, setToken] = useState<string | null>(null)
  useEffect(() => { supabase.rpc('my_overlay_token').then(({ data }) => setToken((data as string) ?? null), () => null) }, [])
  if (!token) return null
  const link = `${SITE_URL.replace(/\/$/, '')}/#/rules/${token}`
  return (
    <div className="stack tight-gap rules-link">
      <b>Rules link for shoppers</b>
      <span className="muted small">Shoppers tap it, read your rules, and close it. It's added to your live's description on the Page by itself. For the best results, also paste it as a comment and pin it.</span>
      <div className="row-gap">
        <code className="rules-link-url">{link}</code>
        <button type="button" className="btn outline-gold small" onClick={() => { navigator.clipboard?.writeText(link).then(() => toast('Rules link copied. Paste it as a comment and pin it.', { kind: 'ok' }), () => toast(link)) }}>Copy link</button>
      </div>
    </div>
  )
}

/**
 * Intermission: one tap turns your camera off and covers the live with your poster or logo and a
 * "be right back" line. Tap again and you're back on camera. Shoppers stay on the live the whole time.
 */
function Intermission({ rules, save, shopId }: { rules: RoomRules; save: (r: RoomRules) => Promise<void>; shopId: string | null }) {
  const toast = useToast()
  const pause = rules.pause ?? { on: false, image: null, text: DEFAULT_PAUSE_TEXT }
  const [busy, setBusy] = useState(false)
  const [text, setText] = useState(pause.text || DEFAULT_PAUSE_TEXT)
  const file = useRef<HTMLInputElement>(null)

  async function toggle() {
    const on = !pause.on
    setBusy(true)
    await save({ ...rules, pause: { ...pause, text: text.trim() || DEFAULT_PAUSE_TEXT, on, at: new Date().toISOString() } })
    await setCameraPaused(on)
    setBusy(false)
    toast(on ? 'Intermission is on. Your camera is off and shoppers see your picture.' : 'You’re back on camera!', { kind: 'ok' })
  }
  async function upload(f: File | undefined) {
    if (!f || !shopId) return
    if (!f.type.startsWith('image/')) return toast('Pick a picture (JPG or PNG).', { kind: 'bad' })
    if (f.size > 8 * 1024 * 1024) return toast('That picture is over 8 MB. Pick a smaller one.', { kind: 'bad' })
    setBusy(true)
    const path = `${shopId}/intermission-${Date.now()}.${(f.name.split('.').pop() || 'jpg').toLowerCase()}`
    const up = await supabase.storage.from('show-posters').upload(path, f, { contentType: f.type, upsert: true })
    if (up.error) { setBusy(false); return toast(`Couldn’t upload it: ${up.error.message}`, { kind: 'bad' }) }
    const image = supabase.storage.from('show-posters').getPublicUrl(path).data.publicUrl
    await save({ ...rules, pause: { ...pause, image } })
    setBusy(false)
    toast('Intermission picture saved', { kind: 'ok' })
  }

  return (
    <div className={`sb-pause stack tight-gap ${pause.on ? 'on' : ''}`}>
      <div className="row-between">
        <div className="stack tight-gap">
          <b>☕ Intermission</b>
          <span className="muted small">Camera off, your poster or logo on screen. Shoppers stay on the live.</span>
        </div>
        <button type="button" className={`btn ${pause.on ? 'gold' : 'outline-gold'}`} disabled={busy} onClick={toggle}>
          {pause.on ? '▶ Back on camera' : '☕ Start intermission'}
        </button>
      </div>
      <div className="sb-pause-row">
        <div className="sb-pause-thumb">{pause.image ? <img src={pause.image} alt="Your intermission picture" /> : <span aria-hidden>☕</span>}</div>
        <div className="stack tight-gap grow">
          <input className="input" value={text} maxLength={80} onChange={e => setText(e.target.value)} onBlur={() => { if ((pause.text || DEFAULT_PAUSE_TEXT) !== text) save({ ...rules, pause: { ...pause, text: text.trim() || DEFAULT_PAUSE_TEXT } }) }} aria-label="What the screen says" />
          <button type="button" className="link-btn self-start" disabled={busy} onClick={() => file.current?.click()}>{pause.image ? 'Change the picture' : 'Upload your poster or logo'}</button>
          <input ref={file} type="file" accept="image/*" hidden onChange={e => upload(e.target.files?.[0])} />
        </div>
      </div>
    </div>
  )
}
