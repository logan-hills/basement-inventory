import { Capacitor } from '@capacitor/core'
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { SITE_URL } from '../lib/site'
import { supabase } from '../lib/supabase'
import { useSession } from '../lib/session'
import { useToast } from '../lib/toast'
import { DEFAULT_BOT_RULES } from '../lib/livebot'
import { bestPhoto, money, photoSel } from '../lib/data'
import { can } from '../lib/plan'
import { SHOWN_CODE } from '../lib/shown'
import {
  DEFAULT_ROOM_RULES, loadStreamCard, lookupFeatured, priceText, setRoomRules, setStreamCard, showNum, toLiveNumber,
  type Featured, type RoomRules,
} from '../lib/streamBanner'

// The overlay link must point at the website, even when copied from inside the iPhone app.
const OVERLAY_BASE = () => Capacitor.isNativePlatform()
  ? `${SITE_URL}#/overlay/`
  : `${window.location.origin}${window.location.pathname}#/overlay/`

/** One piece in tonight's catalog: an item on the live's list, and whether its sample is pulled into the shown box. */
type Piece = { live_number: string; name: string; label: string; price: number | null; photo: string | null; pulled: boolean }

/** Tonight's list as a catalog, in planned order, with photos and which samples are pulled (Pull samples). */
async function loadCatalog(shopId: string, liveId: string, withStock: boolean): Promise<Piece[]> {
  const { data } = await supabase.from('live_items')
    .select(`sort,sale_price, variant:variants(id,live_number,label,price, item:items(name, photos:item_photos(${await photoSel('path,sort')})))`)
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
    price: r.sale_price ?? r.variant.price ?? null, photo: paths[i] ? signed.get(paths[i]!) ?? null : null, pulled: pulled.has(r.variant.id),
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
  const pickedPiece = catalog.find(p => p.live_number === picked) ?? null

  const nextUp = useMemo(() => {
    if (!shownPieces.length) return null
    const i = current ? shownPieces.findIndex(q => q.live_number === current.live_number) : -1
    return shownPieces[(i + 1) % shownPieces.length] ?? null
  }, [shownPieces, current])

  async function show(raw: string) {
    if (!shop) { toast('Open your shop first', { kind: 'bad' }); return false }
    const live_number = toLiveNumber(raw)
    if (!live_number) { toast('Type the Live # (1 to 4 numbers), like 4821', { kind: 'bad' }); return false }
    setBusy(true)
    try {
      const f = await lookupFeatured(shop.id, live_number, claimWord)
      if (!f) { toast(`Live # ${showNum(live_number)} isn't in your stock. Check the number and try again.`, { kind: 'bad' }); return false }
      await setStreamCard(shop.id, f)
      setCurrent({ ...f, at: new Date().toISOString() }); setNum(''); setPicked(null)
      return true
    } catch (e: any) { toast(e.message ?? String(e), { kind: 'bad' }); return false } finally { setBusy(false) }
  }
  async function sell(p: Piece) {
    if (await show(p.live_number)) toast(`#${showNum(p.live_number)} is up for sale. Its banner is on your live.`, { kind: 'ok' })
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
          <h2>Sell an item</h2>
        </div>
        {current && <button className="btn ghost small" onClick={hide}>Hide banner</button>}
      </div>

      {current ? (
        <div className="sb-preview" aria-live="polite">
          <span className="eyebrow">Selling now · shoppers see this</span>
          <BannerCard f={current} />
        </div>
      ) : <p className="muted">Nothing is up for sale yet. Pick a piece below and tap <b>Sell this item</b>.</p>}

      {catalog.length > 0 && (
        <div className="stack tight-gap sb-catalog">
          <div className="row-between">
            <b>Tonight’s pieces</b>
            {pulledCount > 0 && pulledCount < catalog.length && (
              <div className="seg-mini">
                <button type="button" className={only === 'pulled' ? 'on' : ''} onClick={() => setOnly('pulled')}>Pulled ({pulledCount})</button>
                <button type="button" className={only === 'all' ? 'on' : ''} onClick={() => setOnly('all')}>All ({catalog.length})</button>
              </div>
            )}
          </div>
          <div className="catalog-grid">
            {shownPieces.map(p => {
              const n = claimed?.get(p.live_number) ?? 0
              const on = current?.live_number === p.live_number
              return (
                <button key={p.live_number} type="button" aria-pressed={picked === p.live_number}
                  className={`catalog-card ${picked === p.live_number ? 'picked' : ''} ${on ? 'selling' : ''}`}
                  onClick={() => setPicked(picked === p.live_number ? null : p.live_number)}>
                  {p.photo ? <img src={p.photo} alt="" loading="lazy" /> : <span className="catalog-blank" aria-hidden>👜</span>}
                  <span className="catalog-num">#{showNum(p.live_number)}</span>
                  <span className="catalog-name">{p.name}</span>
                  <span className="muted small">{[p.label && p.label !== 'One size' && p.label !== 'Default' ? p.label : '', p.price != null ? money(Number(p.price)) : ''].filter(Boolean).join(' · ')}</span>
                  <span className="catalog-tags">
                    {on && <span className="status-pill packed">Selling now</span>}
                    {n > 0 && <span className="status-pill">{n} claimed</span>}
                    {p.pulled && !on && n === 0 && <span className="muted small">Pulled ✓</span>}
                  </span>
                </button>
              )
            })}
          </div>
          {pickedPiece && (
            <div className="sb-sell" role="region" aria-label="Selected piece">
              <span className="grow"><b>#{showNum(pickedPiece.live_number)}</b> {pickedPiece.name}</span>
              <button type="button" className="btn primary" disabled={busy} onClick={() => sell(pickedPiece)}>{busy ? 'Putting it up…' : 'Sell this item'}</button>
            </div>
          )}
        </div>
      )}

      <span className="muted small">{catalog.length ? 'Or type any Live # and press Enter.' : 'Type the Live # and press Enter to put it up for sale.'}</span>
      <form className="sb-entry" onSubmit={(e: FormEvent) => { e.preventDefault(); show(num).then(ok => { if (ok) input.current?.focus() }) }}>
        <label className="sb-label" htmlFor="sb-num">Next Live #</label>
        <input id="sb-num" ref={input} className="num-input sb-num" inputMode="numeric" pattern="[0-9]*" maxLength={4} autoComplete="off"
          value={num} onChange={e => setNum(e.target.value.replace(/\D/g, ''))} placeholder="4821" enterKeyHint="go" />
        <button className="btn gold sb-go" disabled={!num || busy}>{busy ? 'Showing…' : 'Enter: show it'}</button>
      </form>
      <div className="row-gap">
        {nextUp && <button type="button" className="btn outline-gold" disabled={busy} onClick={() => show(nextUp.live_number)}>Next item ▶ #{showNum(nextUp.live_number)}</button>}
        <button type="button" className="btn ghost" disabled={busy} onClick={() => show('100')}>🎁 Free item (#100)</button>
        <button type="button" className={`btn ${listening ? 'primary' : 'ghost'}`} onClick={toggleMic} aria-pressed={listening}>{listening ? '🎙 Listening… tap to stop' : '🎙 Say the number'}</button>
      </div>
      {listening && heard && <span className="muted small">Heard: “{heard}”</span>}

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
        {rules.on && !editRules && <RulesCard r={rules} />}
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

/** The room rules banner as shoppers see it. */
export function RulesCard({ r, onStream = false }: { r: RoomRules; onStream?: boolean }) {
  return (
    <div className={`overlay-rules ${onStream ? '' : 'in-app'}`} key={r.at}>
      <b>{r.title}</b>
      <ol>{r.lines.map((l, i) => <li key={i}>{l}</li>)}</ol>
    </div>
  )
}
