import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import Sheet from '../components/Sheet'
import { supabase } from '../lib/supabase'
import { useSession } from '../lib/session'
import { useToast } from '../lib/toast'
import { money } from '../lib/data'
import { downloadFile, toCsv } from '../lib/csv'
import { feedbackOk, tap } from '../lib/feedback'
import { liveWhen } from '../lib/lives'
import { fmtTime } from '../lib/stage'
import { localDay, localTimeTag } from '../lib/dates'
import { showLive } from '../lib/liveNumbers'
import StreamBanner from '../components/StreamBanner'
import ClaimWords from '../components/ClaimWords'
import CommentDock from '../components/CommentDock'
import { liveCommentsFor } from '../lib/liveComments'
import { PLAN_NAMES } from '../lib/plan'
import { customerMissing } from '../lib/customers'
import { findCustomer, loadShopCustomers, saveLink, type LinkCustomer } from '../lib/buyerLink'
import { useBot } from '../lib/botEngine'
import { groupBuyers, makeOrders, type MadeOrders } from '../lib/botOrders'
import { allocate, buyerKey, buyerMessage, DEFAULT_BOT_RULES, DEFAULT_BUYER_MESSAGE, type Allocation, type BotRules, type Claim } from '../lib/livebot'

/**
 * The comment bot's screen. On Air shows the same thing under the camera (`embed`): the claims, buyers, sign-ups and
 * orders, without the parts On Air already has (turning the bot on, Sell an item and the comments).
 * A wall drop shows it too (`embed.wall`): same claims and orders, with nothing about a live or its replay.
 */
export default function LiveBot({ embed }: { embed?: { liveId: string; slotId: string; wall?: boolean } }) {
  const page = useParams()
  const id = embed?.liveId ?? page.id
  const wall = !!embed?.wall
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const { shop, settings, updateSettings } = useSession()
  const toast = useToast()
  const rules: BotRules = useMemo(() => ({ ...DEFAULT_BOT_RULES, ...(settings.botRules ?? {}) }), [settings.botRules])

  // The bot itself runs outside this page (lib/botEngine), so it keeps going when you open On Air or anything else.
  const bot = useBot(id, embed?.slotId ?? params.get('slot'), wall)!
  const { live, products, claims, feed, mode, status, slot, pageLive, replayEnded, connectErr, watchErr, replyErr } = bot.state
  // The comment dock shows this live's comments only.
  useEffect(() => { liveCommentsFor(id) }, [id])
  const [videoInput, setVideoInput] = useState(params.get('video') ?? '')
  const [manualToken, setManualToken] = useState('')
  const [rulesOpen, setRulesOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [filter, setFilter] = useState<'all' | 'claims'>('all')
  const [view, setView] = useState<'items' | 'buyers'>('items')
  const [sent, setSent] = useState<Set<string>>(new Set())
  // The shop's customers, so each buyer's claims are tied to her customer record (and her orders land there).
  const [custs, setCusts] = useState<LinkCustomer[]>([])
  const [picked, setPicked] = useState<Map<string, string>>(new Map())
  const [linking, setLinking] = useState<{ key: string; fbId: string | null; name: string } | null>(null)
  const [linkQ, setLinkQ] = useState('')
  const loadCusts = useCallback(() => { if (shop?.id) loadShopCustomers(shop.id).then(setCusts).catch(() => {}) }, [shop?.id])
  useEffect(() => { loadCusts() }, [loadCusts])

  // Bot Only shops keep no stock in the app, and orders come with Crown.
  const { inv, kit } = bot

  // Shoppers signing up through REGISTER, updating as they answer in Messenger.
  type Reg = { id: string; fb_name: string | null; name: string | null; step: string; error: string | null; updated_at: string }
  const [regs, setRegs] = useState<Reg[]>([])
  useEffect(() => {
    if (!id) return
    const get = () => supabase.from('fb_registrations').select('id,fb_name,name,step,error,updated_at').eq('live_id', id).order('created_at', { ascending: false })
      .then(({ data }) => setRegs((data ?? []) as Reg[]), () => null)
    get()
    const ch = supabase.channel(`regs-${id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'fb_registrations', filter: `live_id=eq.${id}` }, () => get())
      .subscribe()
    return () => { supabase.removeChannel(ch) }
  }, [id])

  const available = useMemo(() => bot.available(claims), [bot, claims, products, inv]) // eslint-disable-line react-hooks/exhaustive-deps
  const alloc = useMemo(() => allocate(claims, available), [claims, available])

  const [now, setNow] = useState(Date.now())
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 5000); return () => clearInterval(t) }, [])
  const slotOnAir = !!slot && slot.status === 'live' && !!slot.fb_live_video_id && Date.parse(slot.ends_at) > now
  const slotPreview = !!slot && slot.status === 'ready'
  const onAir = bot.slotReadable || !!pageLive

  const startFacebook = () => bot.start({ token: manualToken, video: videoInput })

  // ---- Replay shopping: buyers keep claiming in the comments after the live ends ------------------------------
  const [catching, setCatching] = useState(false)
  const [caught, setCaught] = useState<{ fresh: number; counted: number; passes: number; read: number; at: Date } | null>(null)
  async function checkReplay() {
    setCatching(true)
    const r = await bot.checkReplay({ token: manualToken, video: videoInput })
    setCatching(false)
    if (!r) return
    setCaught(r)
    const { fresh, passes } = r
    if (fresh || passes) toast([fresh && `${fresh} new claim${fresh === 1 ? '' : 's'}`, passes && `${passes} pass${passes === 1 ? '' : 'es'}`].filter(Boolean).join(' and ') + ' from the replay', { kind: 'ok' })
    else toast('No new claims or passes since last time', { kind: 'ok' })
  }

  // ---- Fixing things by hand ----------------------------------------------------------------------------------
  async function unclaim(c: Claim) {
    tap()
    try {
      const undo = await bot.unclaim(c)
      toast(`Took #${showLive(c.live_number)} from ${c.buyer_name}`, { undo })
    } catch (e: any) { toast(e.message ?? String(e), { kind: 'bad' }) }
  }

  const [manual, setManual] = useState({ name: '', number: '', qty: '1' })
  async function addManual() {
    const n = manual.number.replace(/\D/g, '').padStart(4, '0')
    if (!manual.name.trim() || !/^\d{4}$/.test(n)) return
    try {
      await bot.addByHand(manual.name.trim(), n, Math.max(1, parseInt(manual.qty, 10) || 1))
      setManual({ name: manual.name, number: '', qty: '1' })
      feedbackOk()
    } catch (e: any) { toast(e.message ?? String(e), { kind: 'bad' }) }
  }

  async function clearPractice() {
    if (!window.confirm('Remove all practice claims from this live?')) return
    await bot.dropPractice()
  }

  // ---- Turning claims into orders -----------------------------------------------------------------------------
  const winners = [...alloc.values()].filter(a => a.won > 0)
  // A claimed number that isn't in your inventory isn't a real sale: it never goes on an order (Logan's rule).
  // Practice claims are pretend: they never become orders or count as sales.
  const canOrder = (list: Allocation[], has: typeof products) => list.filter(a => a.won > 0 && a.claim.source !== 'practice' && !a.claim.order_id && !a.claim.passed_at && has.has(a.claim.live_number))
  const toOrder = canOrder(winners, products)
  const notOnFile = [...alloc.values()].filter(a => a.claim.source !== 'practice' && !a.claim.order_id && !products.has(a.claim.live_number))
  const buyersToOrder = groupBuyers(toOrder)
  const salesTotal = winners.reduce((s, a) => s + a.won * (products.get(a.claim.live_number)?.price ?? 0), 0)

  async function createOrders() {
    if (!kit || !shop || !toOrder.length) return
    setBusy(true)
    const made: MadeOrders = { ids: [], already: 0 }
    try {
      // Prices, stock and claims as they are this minute, not as they were when this page opened.
      await bot.load()
      const { live, products } = bot.state
      if (!live) return
      await makeOrders(shop.id, live, products, canOrder([...bot.allocation().values()], products), picked, made)
      const { ids, already } = made
      loadCusts()
      feedbackOk()
      const had = already ? `${already} claim${already === 1 ? ' was' : 's were'} already on an order from your sales sheet` : ''
      toast(ids.length ? `Orders ready for ${ids.length} buyer${ids.length === 1 ? '' : 's'}${had ? `. ${had}` : ''}` : had || 'Nothing new to order', { kind: 'ok' })
      // Mid-live on On Air you stay with your camera; the orders wait in Pick and pack.
      if (ids.length && !(embed && !bot.over)) navigate(`/pick?orders=${ids.join(',')}`)
    } catch (e: any) {
      toast(`Stopped after ${made.ids.length} order(s): ${e.message ?? e}`, { kind: 'bad' })
    } finally { setBusy(false); void bot.load() }
  }

  function downloadSales() {
    // Winners first, then everyone waiting in line (Backup 1, 2, 3… in comment order), then who passed.
    const rows = [['Status', 'Customer name', 'Facebook name', 'Facebook ID', 'Live #', 'Description', 'Qty', 'Price', 'Claimed at', 'Comment']]
    const desc = (n: string) => { const p = products.get(n); return p ? `${p.name} ${p.label === 'One size' ? '' : p.label}`.trim() : '' }
    const price = (n: string) => { const p = products.get(n); return p ? p.price.toFixed(2) : '' }
    const row = (status: string, c: Claim, qty: number) => rows.push([status, c.buyer_name, c.buyer_name, c.buyer_fb_id ?? '', c.live_number, desc(c.live_number), String(qty), price(c.live_number), new Date(c.commented_at).toLocaleTimeString(), c.comment_text ?? ''])
    for (const a of winners) if (a.claim.source !== 'practice') row('Won', a.claim, a.won)
    for (const b of board) b.waiting.filter(a => a.claim.source !== 'practice').forEach((a, i) => row(`Backup ${i + 1}`, a.claim, a.waiting))
    for (const b of board) for (const c of b.passed) if (c.state === 'passed' && c.source !== 'practice') row(`Passed: ${c.pass_text ?? ''}`.trim(), c, c.qty)
    downloadFile(`${(live?.title ?? 'live').replace(/[^\w$ -]+/g, '').trim().replace(/\s+/g, '-')}${live ? `-${localDay(live.starts_at)}-${localTimeTag(live.starts_at)}` : ''}-sales.csv`, toCsv(rows) + '\r\n')
  }

  // ---- Board: one card per Live # that got a claim, plus tonight's list --------------------------------------
  const board = useMemo(() => {
    const nums = new Set<string>([...products.values()].filter(p => p.onList).map(p => p.liveNumber))
    for (const c of claims) if (c.state === 'active' || c.state === 'passed') nums.add(c.live_number)
    return [...nums].map(n => {
      const list = [...alloc.values()].filter(a => a.claim.live_number === n)
      const passed = claims.filter(c => c.live_number === n && (c.state === 'passed' || (c.state === 'active' && c.passed_at)))
      return { n, p: products.get(n), won: list.filter(a => a.won > 0), waiting: list.filter(a => a.waiting > 0), passed }
    }).sort((a, b) => (b.won.length + b.waiting.length) - (a.won.length + a.waiting.length) || a.n.localeCompare(b.n))
  }, [products, claims, alloc])

  // ---- Buyers: each person's cart, with a thank-you message ready to paste into Messenger ----------------------
  const buyers = useMemo(() => {
    type B = { key: string; name: string; fbId: string | null; lines: { liveNumber: string; title: string; qty: number; price: number }[]; waiting: string[]; ordered: boolean }
    const m = new Map<string, B>()
    for (const a of alloc.values()) {
      if (!a.won && !a.waiting) continue
      const key = buyerKey(a.claim)
      const b: B = m.get(key) ?? { key, name: a.claim.buyer_name, fbId: a.claim.buyer_fb_id, lines: [], waiting: [], ordered: true }
      const p = products.get(a.claim.live_number)
      if (a.won) {
        b.lines.push({ liveNumber: a.claim.live_number, title: p ? `${p.name}${p.label && p.label !== 'One size' ? ` - ${p.label}` : ''}` : 'Item', qty: a.won, price: p?.price ?? 0 })
        if (!a.claim.order_id) b.ordered = false
      }
      if (a.waiting) b.waiting.push(a.claim.live_number)
      m.set(key, b)
    }
    const total = (b: B) => b.lines.reduce((s, l) => s + l.qty * l.price, 0)
    return [...m.values()].sort((x, y) => total(y) - total(x))
  }, [alloc, products])

  async function linkTo(cust: LinkCustomer) {
    if (!linking) return
    const err = await saveLink(linking, cust, custs)
    if (err) { toast(err, { kind: 'bad' }); return }
    setPicked(m => new Map(m).set(linking.key, cust.id))
    setCusts(c => [...c])
    toast(`${linking.name} is tied to ${cust.name}`, { kind: 'ok' })
    setLinking(null); setLinkQ('')
  }

  async function copyMessage(b: (typeof buyers)[number]) {
    const text = buyerMessage(rules.message ?? DEFAULT_BUYER_MESSAGE, { name: b.name, live: live?.title ?? 'our live', lines: b.lines })
    try { await navigator.clipboard.writeText(text); toast(`Copied ${b.name.split(' ')[0]}’s message`, { kind: 'ok' }) } catch { window.prompt('Copy this message', text) }
    setSent(s => new Set(s).add(b.key))
  }

  if (live === undefined) return <p className="muted">Loading…</p>
  if (live === null) return <div className="empty card"><b>That live wasn't found</b><Link className="btn ghost" to="/calendar">Calendar</Link></div>

  const statusText = mode === 'practice' ? 'Practice live running'
    : mode === 'facebook' && replayEnded && status?.s === 'polling' ? 'Watching the replay’s comments (checks every 30 seconds)'
    : mode === 'facebook' ? (status?.s === 'live' ? 'Listening to comments' : status?.s === 'polling' ? 'Reading comments (checks every few seconds)' : status?.s === 'error' ? `Having trouble: ${status.detail ?? ''}` : 'Connecting to Facebook…')
    : 'Not listening'
  const liveOver = bot.over
  const practiceCount = claims.filter(c => c.source === 'practice' && !c.order_id).length
  const shown = filter === 'claims' ? feed.filter(f => f.parsed.kind !== 'none') : feed

  const claimedByNum = new Map<string, number>()
  for (const a of winners) claimedByNum.set(a.claim.live_number, (claimedByNum.get(a.claim.live_number) ?? 0) + a.won)
  const airText = slotOnAir ? `You’re live on the Page · ends ${fmtTime(slot!.ends_at)}`
    : pageLive ? `Live on the Page now: ${pageLive.title}`
    : slotPreview ? `Private preview. You go public at ${fmtTime(slot!.starts_at)}`
    : slot && Date.parse(slot.starts_at) > now ? `Booked for ${fmtTime(slot.starts_at)}. Not live yet`
    : 'Not live yet'

  return (
    <div className={embed ? 'stack live-claims' : 'stack wide-gap has-comment-dock'}>
      {embed && (
        <div className="row-between">
          <h2 className="big-text">🛍️ Claims and buyers</h2>
          <div className="row-gap">
            {!wall && !liveOver && mode === 'idle' && <button className="btn ghost small" onClick={() => bot.startPractice(() => toast('Practice live finished', { kind: 'ok' }))}>Practice with pretend buyers</button>}
            {mode === 'practice' && <button className="btn ghost small" onClick={() => bot.stop()}>Stop practice</button>}
            <button className="btn ghost small" onClick={() => setRulesOpen(true)}>Bot settings</button>
          </div>
        </div>
      )}
      {!embed && <Link to={`/lives/${live.id}`} className="back-link">‹ {live.title}</Link>}
      {!embed && <div className="page-head">
        <div>
          <span className="eyebrow">Comment bot · {liveWhen(live)}</span>
          <h1>{live.title}</h1>
          <span className={`bot-status ${mode}`}><span className="bot-dot" />{statusText}</span>
          {mode === 'facebook' && replyErr && <span className="muted small">Replies under claims aren’t posting yet: {replyErr}. The bot still counts every claim.</span>}
        </div>
        <div className="row-gap">
          {slot && !liveOver && <Link className="btn ghost" to={`/on-air/${slot.id}`}>On Air</Link>}
          <button className="btn ghost" onClick={() => setRulesOpen(true)}>Bot settings</button>
        </div>
      </div>}

      {!embed && !liveOver && (
        <div className={`card bot-go ${onAir ? 'on-air' : ''}`}>
          <div className="row-between">
            <span className={`bot-air ${onAir ? '' : 'off'}`}><span className="bot-dot" />{airText}</span>
            {mode !== 'idle' && <button className="btn ghost small" onClick={() => bot.stop()}>{mode === 'practice' ? 'Stop practice' : 'Turn bot off'}</button>}
          </div>
          {mode === 'idle' && <>
            <button className="btn primary activate" disabled={!onAir && !manualToken.trim()} onClick={startFacebook}>{onAir ? '🤖 Activate bot' : '🤖 Activate bot (once you’re live)'}</button>
            <span className="muted small">
              {onAir
                ? <>The bot reads every comment on your live. When someone writes a claim word and the Live #, like <b>{(rules.prefixes?.[0] ?? 'DD').toUpperCase()}7384</b>, it gives them that piece. Everyone after waits in line, and <b>Pass 7384</b> hands it to the next person. Once it’s on, it keeps counting while you use On Air or any other screen. Only you and your team see who claimed.</>
                : slot
                  ? <>The bot is linked to your booked slot on your connected Page. Start your live on <Link to={`/on-air/${slot.id}`}>On Air</Link> and this button lights up by itself. No links to paste.</>
                  : <>The bot works while you’re live on the Page. <Link to={`/shared-page?book=${live.id}`}>Book your time on the Page</Link> to get your Go Live key.</>}
            </span>
            <div className="row-gap">
              <button className="btn outline-gold" onClick={() => bot.startPractice(() => toast('Practice live finished', { kind: 'ok' }))}>Practice with pretend buyers</button>
              <span className="muted small self-start">Works any time, live or not. Practice claims are marked so you can clear them.</span>
            </div>
            {watchErr && <p className="danger-text small">Facebook isn’t sending this live’s comments right now: {watchErr}</p>}
            <details className="muted small">
              <summary>For developers: test with a Page token</summary>
              <input placeholder="Facebook live link or video number" value={videoInput} onChange={e => setVideoInput(e.target.value)} />
              <input type="password" autoComplete="off" placeholder="Page access token (kept only until you close this page)" value={manualToken} onChange={e => setManualToken(e.target.value)} />
            </details>
          </>}
          {connectErr && <p className="danger-text">{connectErr}</p>}
          <div className="bot-stats">
            <div className="stat"><span>💬 Comments</span><b>{feed.length}</b></div>
            <div className="stat"><span>🛍️ Claimed</span><b>{winners.reduce((s, a) => s + a.won, 0)}</b></div>
            <div className="stat"><span>👑 Buyers</span><b>{new Set(winners.map(a => buyerKey(a.claim))).size}</b></div>
            <div className="stat"><span>💰 Sales so far</span><b className="gold">{money(salesTotal)}</b></div>
          </div>
        </div>
      )}

      {!embed && !liveOver && <StreamBanner liveId={live.id} claimed={claimedByNum} />}

      {regs.length > 0 && (
        <div className="card stack">
          <div className="row-between"><b className="big-text">Signing up (REGISTER)</b><span className="muted small">{regs.filter(r => r.step === 'done').length} of {regs.length} finished</span></div>
          <span className="muted small">These shoppers commented REGISTER. The Page sent each one a private link to add their name, email, phone and shipping address. Finished ones are saved in your Customers, and only yours.</span>
          <div className="reg-list">
            {regs.map(r => (
              <div key={r.id} className="reg-row">
                <b className="grow">{r.name || r.fb_name || 'Shopper'}</b>
                <span className={`status-pill ${r.step === 'done' ? 'packed' : r.step === 'failed' ? 'danger' : ''}`}>{REG_STEP[r.step] ?? r.step}</span>
                {r.error && <span className="danger-text small">{r.error}</span>}
              </div>
            ))}
          </div>
        </div>
      )}

      {liveOver && !wall && (
        <div className="card stack bot-connect replay-card">
          <b className="big-text">Shoppers still buying from the replay?</b>
          <span className="muted">Lots of buyers watch the replay after the live and claim in the comments. The bot reads those comments too. Tap <b>Check replay comments</b> any time: it reads every comment again, adds only the <b>new</b> claims, and skips the ones it already counted, so nobody is charged twice. <b>Passes after the show count too:</b> when someone writes Pass 7384 on the replay, it comes off their order (if it isn’t picked yet) and the next person in line gets it.</span>
          {!slot && mode === 'idle' && (
            <details className="muted small">
              <summary>This live wasn’t on a booked Page time?</summary>
              <input placeholder="Facebook live link or video number" value={videoInput} onChange={e => setVideoInput(e.target.value)} />
            </details>
          )}
          <div className="row-gap">
            <button className="btn gold" disabled={catching} onClick={checkReplay}>{catching ? 'Reading the replay…' : 'Check replay comments'}</button>
            {mode === 'idle' && <button className="btn outline-gold" onClick={startFacebook}>Keep watching the replay</button>}
            {mode !== 'idle' && <button className="btn ghost" onClick={() => bot.stop()}>Stop watching</button>}
          </div>
          {caught && (
            <div className="replay-result" role="status">
              <div className="stat"><span>New claims added</span><b className="gold">{caught.fresh}</b></div>
              <div className="stat"><span>New passes</span><b>{caught.passes}</b></div>
              <div className="stat"><span>Already counted (skipped)</span><b>{caught.counted}</b></div>
              <div className="stat"><span>Comments read</span><b>{caught.read}</b></div>
              <span className="muted small">Checked at {caught.at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.{caught.fresh + caught.passes > 0 ? ' Tap Make orders below to add the new sales.' : ''}</span>
            </div>
          )}
          {connectErr && <p className="danger-text">{connectErr}</p>}
        </div>
      )}

      <div className={embed && (wall || !liveOver) ? 'stack' : 'bot-layout'}>
        <section className="stack">
          <div className="row-between">
            <h2 className={embed ? 'eyebrow' : ''}>{view === 'items' ? 'Who got what' : 'Buyers'}</h2>
            <div className="seg-mini">
              <button className={view === 'items' ? 'on' : ''} onClick={() => setView('items')}>Items ({board.length})</button>
              <button className={view === 'buyers' ? 'on' : ''} onClick={() => setView('buyers')}>Buyers ({buyers.length})</button>
            </div>
          </div>
          {view === 'buyers' && buyers.length === 0 && <div className="empty card"><b>No buyers yet</b><span className="muted">Everyone who claims something gets a cart here, with their total and a thank-you message to send.</span></div>}
          {view === 'buyers' && (
            <div className="bot-board">
              {buyers.map(b => {
                const total = b.lines.reduce((s, l) => s + l.qty * l.price, 0)
                return (
                  <div key={b.key} className="card bot-item">
                    <div className="row-between"><b>{b.name}</b><span className="bot-count">{money(total)}</span></div>
                    {b.lines.map(l => <span key={l.liveNumber} className="small"><span className="gold strong">#{showLive(l.liveNumber)}</span> {l.title}{l.qty > 1 ? ` ×${l.qty}` : ''}</span>)}
                    {b.waiting.length > 0 && <span className="muted small">In line for {b.waiting.map(n => `#${showLive(n)}`).join(', ')}</span>}
                    {(() => {
                      const hit = findCustomer(b, custs, picked)
                      const missing = hit ? customerMissing(hit.cust) : []
                      return (
                        <div className="buyer-link small">
                          {hit
                            ? <><Link to={`/customers?id=${hit.cust.id}`}>👤 {hit.cust.name}</Link>
                                <span className="muted">{hit.how === 'facebook' ? ' · same Facebook account' : hit.how === 'picked' ? ' · you tied them' : ' · matched by name'}</span>
                                {missing.length > 0 && <span className="chip-mini warn">Needs {missing.join(', ')}</span>}</>
                            : <span className="muted">New shopper: a customer record is made when you create orders.</span>}
                          <button className="link-btn" onClick={() => { setLinking({ key: b.key, fbId: b.fbId, name: b.name }); setLinkQ('') }}>{hit ? 'Change' : 'Tie to a customer'}</button>
                        </div>
                      )
                    })()}
                    <div className="row-gap">
                      {b.lines.length > 0 && <button className={`btn small ${sent.has(b.key) ? 'ghost' : 'outline-gold'}`} onClick={() => copyMessage(b)}>{sent.has(b.key) ? 'Copied ✓' : 'Copy message'}</button>}
                      {b.ordered && b.lines.length > 0 && <span className="status-pill packed">Ordered</span>}
                    </div>
                  </div>
                )
              })}
            </div>
          )}
          {view === 'items' && board.length === 0 && <div className="empty card"><b>No items yet</b><span className="muted">Add items to this live, or start the bot and claims will show up here.</span></div>}
          {view === 'items' && <div className="bot-board">
            {board.map(({ n, p, won, waiting, passed }) => {
              const sold = won.reduce((s, a) => s + a.won, 0)
              const cap = p?.available ?? available.get(n) ?? 0
              return (
                <div key={n} className={`card bot-item ${!p && inv ? 'unknown' : !p ? '' : sold >= cap && cap > 0 ? 'soldout' : ''}`}>
                  <div className="row-between">
                    <span className="live-num small-live">#{showLive(n)}</span>
                    <span className={`bot-count ${sold >= cap && cap > 0 ? 'full' : ''}`}>{p ? `${sold} of ${cap}` : inv ? 'Not in inventory' : won.length ? 'Claimed' : 'Open'}</span>
                  </div>
                  <b>{p ? p.name : inv ? 'Unknown Live #' : `Live #${showLive(n)}`}</b>
                  {p && <span className="muted small">{p.label !== 'One size' ? `${p.label} · ` : ''}{money(p.price)}{p.onList ? '' : wall ? ' · not in this drop' : ' · not on tonight’s list'}</span>}
                  {won.map(a => (
                    <div key={a.claim.id} className="bot-buyer">
                      <span className="grow">{a.claim.buyer_name}{a.won > 1 ? ` ×${a.won}` : ''}{a.claim.source !== 'facebook' && <span className="muted small"> · {a.claim.source === 'manual' ? 'by hand' : 'practice'}</span>}{a.claim.passed_at && <span className="warn-text small"> · passed after it was packed, check by hand</span>}</span>
                      {a.claim.order_id ? <span className="status-pill packed">Ordered</span> : <button className="icon-btn small" aria-label={`Take from ${a.claim.buyer_name}`} onClick={() => unclaim(a.claim)}>×</button>}
                    </div>
                  ))}
                  {waiting.length > 0 && (
                    <div className="bot-wait">
                      <span className="eyebrow">Waiting in line</span>
                      {waiting.map((a, i) => (
                        <div key={a.claim.id} className="bot-buyer dim">
                          <span className="grow">{i + 1}. {a.claim.buyer_name}{a.waiting > 1 ? ` ×${a.waiting}` : ''}</span>
                          {!a.claim.order_id && <button className="icon-btn small" aria-label={`Remove ${a.claim.buyer_name} from line`} onClick={() => unclaim(a.claim)}>×</button>}
                        </div>
                      ))}
                    </div>
                  )}
                  {passed.some(c => c.state === 'passed') && (
                    <span className="muted small">Passed: {passed.filter(c => c.state === 'passed').map(c => `${c.buyer_name}${c.passed_at && Date.parse(c.passed_at) > bot.endsAt ? ' (after the show)' : ''}`).join(', ')}</span>
                  )}
                </div>
              )
            })}
          </div>}

          <Sheet open={!!linking} onClose={() => setLinking(null)} title={linking ? `Who is ${linking.name}?` : ''}>
            {linking && (
              <div className="stack">
                <span className="muted">Pick their customer record. {linking.fbId ? 'Their Facebook account is saved on it, so every claim they make from now on finds them by itself.' : 'Their Facebook name is saved on it.'}</span>
                <input autoFocus placeholder="Search name, Facebook name, email or phone" value={linkQ} onChange={e => setLinkQ(e.target.value)} />
                <div className="stack tight-gap">
                  {custs.filter(c => { const s = linkQ.trim().toLowerCase(); return !s || [c.name, c.handle, c.email, c.phone].some(v => (v ?? '').toLowerCase().includes(s)) })
                    .slice(0, 40).map(c => (
                      <button key={c.id} className="box-row" onClick={() => linkTo(c)}>
                        <b className="grow">{c.name}{c.handle && c.handle !== c.name ? <span className="muted"> · {c.handle}</span> : null}</b>
                        {c.facebook_id && <span className="chip-mini">Facebook tied</span>}
                        {c.email && <span className="muted small">{c.email}</span>}
                      </button>
                    ))}
                  {custs.length === 0 && <span className="muted">No customers yet. Create orders and the bot makes one for each buyer.</span>}
                </div>
              </div>
            )}
          </Sheet>

          <details className="card stack bot-more">
            <summary>Add a claim by hand</summary>
            <span className="muted small">For a sale the bot missed, or someone who bought another way.</span>
            <div className="row-gap">
              <input className="grow" placeholder="Buyer’s Facebook name" value={manual.name} onChange={e => setManual({ ...manual, name: e.target.value })} />
              <input style={{ width: 110 }} inputMode="numeric" placeholder="Live #" value={manual.number} onChange={e => setManual({ ...manual, number: e.target.value })} />
              <input style={{ width: 70 }} inputMode="numeric" placeholder="Qty" value={manual.qty} onChange={e => setManual({ ...manual, qty: e.target.value })} />
              <button className="btn ghost" onClick={addManual}>Add</button>
            </div>
          </details>
        </section>

        {(!embed || (liveOver && !wall)) && <aside className="stack">
          <div className="row-between">
            <h2>Comments</h2>
            <div className="seg-mini">
              <button className={filter === 'claims' ? 'on' : ''} onClick={() => setFilter('claims')}>Claims</button>
              <button className={filter === 'all' ? 'on' : ''} onClick={() => setFilter('all')}>All</button>
            </div>
          </div>
          <div className="card bot-feed">
            {shown.length === 0 && <span className="muted small">{mode === 'idle' ? (onAir ? 'Waiting for comments… they show up here the moment shoppers type.' : 'Comments show up here as soon as you’re live.') : 'Waiting for comments…'}</span>}
            {shown.map(f => (
              <div key={f.c.id} className={`bot-comment ${f.parsed.kind}`}>
                <div className="row-between"><b>{f.c.fromName}</b><span className="muted small">{new Date(f.c.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' })}</span></div>
                <span>{f.c.text}</span>
                {f.note && <span className={`small ${f.parsed.kind === 'claim' ? 'gold' : 'muted'}`}>{f.note}</span>}
              </div>
            ))}
          </div>
        </aside>}
      </div>

      <div className="card stack bot-finish">
        <div className="row-between">
          <div className="stack tight-gap">
            <b className="big-text">Done selling?</b>
            <span className="muted">{!kit ? (winners.length ? `Download your sales sheet: every winning claim, in the order people commented. Orders and Pick and pack come with ${PLAN_NAMES.crown}.` : 'Your sales sheet fills in once people claim items.') : toOrder.length ? `Make orders for ${buyersToOrder.size} buyer${buyersToOrder.size === 1 ? '' : 's'}. They go straight to Pick and pack. Add addresses in Customers before shipping.` : winners.length ? 'Every claim is already in an order.' : 'Orders appear here once people claim items.'}</span>
            {kit && notOnFile.length > 0 && <span className="small warn-text">{notOnFile.length} claim{notOnFile.length === 1 ? '' : 's'} skipped, number not on file: {notOnFile.map(a => `#${showLive(a.claim.live_number)} (${a.claim.buyer_name})`).join(', ')}. Add the item to your stock if it's real, and the claim joins the next orders.</span>}
          </div>
          <div className="row-gap">
            <button className="btn ghost" disabled={!winners.length} onClick={downloadSales}>Download sales sheet</button>
            {kit && <button className="btn primary" disabled={busy || !toOrder.length} onClick={createOrders}>{busy ? 'Making orders…' : `Make ${buyersToOrder.size} order${buyersToOrder.size === 1 ? '' : 's'}`}</button>}
          </div>
        </div>
        {practiceCount > 0 && <button className="link-btn self-start" onClick={clearPractice}>Remove {practiceCount} practice claim{practiceCount === 1 ? '' : 's'}</button>}
      </div>

      {rulesOpen && <RulesSheet open rules={rules} onClose={() => setRulesOpen(false)} onWords={r => updateSettings({ botRules: r })} onSave={r => { updateSettings({ botRules: r }); setRulesOpen(false); toast('Saved', { kind: 'ok' }) }} />}
      {!embed && <CommentDock />}
    </div>
  )
}

const REG_STEP: Record<string, string> = {
  sent: 'Messaged', link: 'Link sent, filling it in', name: 'Asked their name', email: 'Asked their email', phone: 'Asked their phone', confirm: 'Checking it’s right',
  fix: 'Fixing something', fix_name: 'Fixing their name', fix_email: 'Fixing their email', fix_phone: 'Fixing their phone',
  done: 'Registered ✓', failed: 'Couldn’t message', stopped: 'Stopped',
}

function RulesSheet({ open, rules, onClose, onWords, onSave }: { open: boolean; rules: BotRules; onClose: () => void; onWords: (r: BotRules) => void; onSave: (r: BotRules) => void }) {
  const [message, setMessage] = useState(rules.message ?? DEFAULT_BUYER_MESSAGE)
  return (
    <Sheet open={open} onClose={onClose} title="Bot settings" wide>
      <div className="stack">
        <details className="card stack bot-more">
          <summary>Claim and pass words</summary>
          <ClaimWords rules={rules} onChange={onWords} />
        </details>
        <label>Thank-you message for each buyer<textarea rows={6} value={message} onChange={e => setMessage(e.target.value)} /></label>
        <span className="muted small">These fill in for each buyer: {'{first}'} first name, {'{name}'} full name, {'{items}'} what they got, {'{count}'} how many pieces, {'{total}'} their total, {'{live}'} the live’s title.</span>
        <button className="btn gold" onClick={() => onSave({ ...rules, message: message.trim() || DEFAULT_BUYER_MESSAGE })}>Save</button>
      </div>
    </Sheet>
  )
}
