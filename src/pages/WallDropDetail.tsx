import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import Sheet from '../components/Sheet'
import { supabase } from '../lib/supabase'
import { selectAll } from '../lib/selectAll'
import { useSession } from '../lib/session'
import { useToast } from '../lib/toast'
import { money } from '../lib/data'
import { feedbackOk, tap } from '../lib/feedback'
import { can, PLAN_NAMES } from '../lib/plan'
import { loadLive } from '../lib/lives'
import { showLive } from '../lib/liveNumbers'
import { loadLiveProducts, type Product } from '../lib/liveStock'
import { groupBuyers, makeOrders, type MadeOrders } from '../lib/botOrders'
import { allocate, buyerKey, buyerMessage, commentOf, DEFAULT_BUYER_MESSAGE, isHiddenName, type Allocation, type Claim } from '../lib/livebot'
import { commentTail } from '../lib/wallClaims'
import { dropAction, dropTime, loadDrop, runDrop, STATUS_PILL, STATUS_WORDS, type WallDrop, type WallPost } from '../lib/wallDrops'

const CLAIMS = 'id,live_number,variant_id,buyer_fb_id,buyer_name,qty,state,commented_at,created_at,comment_text,comment_id,source,order_id,passed_at,pass_text'
const NEW_NAME = 'Shopper'

/** One wall drop: its posts, who claimed what, and turning claims into orders. */
export default function WallDropDetail() {
  const { id } = useParams()
  const navigate = useNavigate()
  const toast = useToast()
  const { shop, settings } = useSession()
  const [drop, setDrop] = useState<WallDrop | null | undefined>(undefined)
  const [products, setProducts] = useState<Map<string, Product>>(new Map())
  const [claims, setClaims] = useState<Claim[]>([])
  const [view, setView] = useState<'items' | 'buyers'>('items')
  const [busy, setBusy] = useState('')
  const [err, setErr] = useState('')
  const [naming, setNaming] = useState<Claim | null>(null)
  const [name, setName] = useState('')
  const [adding, setAdding] = useState(false)
  const [hand, setHand] = useState({ name: '', number: '', qty: '1' })
  const [sent, setSent] = useState<Set<string>>(new Set())
  const kit = can(shop?.plan, 'toolkit')

  const load = useCallback(async () => {
    const d = await loadDrop(id!)
    if (!d) { setDrop(null); return null }
    const [l, rows] = await Promise.all([loadLive(d.live_id), selectAll<Claim>((from, to) => supabase.from('live_claims').select(CLAIMS).eq('live_id', d.live_id).order('commented_at').order('id').range(from, to))])
    const map = l ? await loadLiveProducts(l.live, l.items) : new Map<string, Product>()
    setDrop(d); setClaims(rows); setProducts(map); setErr('')
    return { live: l?.live ?? null, claims: rows, products: map }
  }, [id])

  // New claims and posts show up by themselves. A slow check covers a phone that slept through a change.
  const wait = useRef<number | undefined>(undefined)
  const liveId = drop?.live_id
  useEffect(() => { load().catch(e => { setErr(e.message); setDrop(d => d ?? undefined) }) }, [load])
  useEffect(() => {
    if (!liveId) return
    const soon = () => { window.clearTimeout(wait.current); wait.current = window.setTimeout(() => { load().catch(() => null) }, 500) }
    const ch = supabase.channel(`wall-${id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'live_claims', filter: `live_id=eq.${liveId}` }, soon)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'wall_posts', filter: `drop_id=eq.${id}` }, soon)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'wall_drops', filter: `id=eq.${id}` }, soon)
      .subscribe()
    const t = window.setInterval(() => { if (!document.hidden) soon() }, 30000)
    return () => { window.clearTimeout(wait.current); window.clearInterval(t); supabase.removeChannel(ch) }
  }, [id, liveId, load])
  // While it's going up, look every few seconds.
  const goingUp = drop?.status === 'posting' || (drop?.status === 'scheduled' && Date.parse(drop.post_at) <= Date.now() + 5000)
  useEffect(() => { if (!goingUp) return; const t = window.setInterval(() => { load().catch(() => null) }, 3000); return () => window.clearInterval(t) }, [goingUp, load])

  const alloc = useMemo(() => allocate(claims, new Map([...products.values()].map(p => [p.liveNumber, p.available]))), [claims, products])
  const winners = [...alloc.values()].filter(a => a.won > 0)
  const orderable = (list: Allocation[], has: Map<string, Product>) => list.filter(a => a.won > 0 && !a.claim.order_id && !a.claim.passed_at && has.has(a.claim.live_number) && !isHiddenName(a.claim.buyer_name))
  const toOrder = orderable(winners, products), nameless = winners.filter(a => !a.claim.order_id && isHiddenName(a.claim.buyer_name))
  const buyersToOrder = groupBuyers(toOrder).size
  const total = winners.reduce((s, a) => s + a.won * (products.get(a.claim.live_number)?.price ?? 0), 0)

  const buyers = useMemo(() => {
    const m = new Map<string, { key: string; claim: Claim; lines: { liveNumber: string; title: string; qty: number; price: number }[]; waiting: string[]; ordered: boolean }>()
    for (const a of alloc.values()) {
      if (!a.won && !a.waiting) continue
      const key = buyerKey(a.claim), p = products.get(a.claim.live_number)
      const b = m.get(key) ?? { key, claim: a.claim, lines: [], waiting: [], ordered: true }
      if (a.won) { b.lines.push({ liveNumber: showLive(a.claim.live_number), title: p?.name ?? 'Item', qty: a.won, price: p?.price ?? 0 }); if (!a.claim.order_id) b.ordered = false }
      if (a.waiting) b.waiting.push(a.claim.live_number)
      m.set(key, b)
    }
    return [...m.values()]
  }, [alloc, products])

  if (drop === undefined) return err ? <div className="empty card"><b>We couldn't open this wall drop</b><span className="muted">{err}</span><button className="btn ghost" onClick={() => load().catch(e => setErr(e.message))}>Try again</button></div> : <div className="skeleton-list"><div /><div /></div>
  if (drop === null) return <div className="empty card"><b>That wall drop wasn't found</b><Link className="btn ghost" to="/wall-drops">Wall drops</Link></div>

  const run = async (what: string, fn: () => Promise<void>) => {
    setBusy(what)
    try { await fn() } catch (e: any) { toast(e.message ?? String(e), { kind: 'bad' }) } finally { setBusy(''); load().catch(() => null) }
  }
  const act = (a: 'cancel' | 'close' | 'reopen' | 'retry', ask: string, done: string) => {
    if (ask && !window.confirm(ask)) return
    void run(a, async () => {
      // Closing? Read the comments once more first, so a claim from a minute ago still counts.
      if (a === 'close') await runDrop(drop.id).catch(() => null)
      await dropAction(drop.id, a); toast(done, { kind: 'ok' })
      if (a === 'retry') await runDrop(drop.id)
    })
  }
  const check = () => run('check', async () => {
    const r = await runDrop(drop.id)
    toast(r.failed ? 'Facebook didn’t answer just now. We’ll try again in a minute.' : r.claims ? `${r.claims} new claim${r.claims === 1 ? '' : 's'}` : 'No new claims yet', { kind: r.failed ? 'bad' : 'ok' })
  })
  const mark = async (c: Claim, state: Claim['state']) => {
    const { data, error } = await supabase.from('live_claims').update({ state }).eq('id', c.id).is('order_id', null).select('id')
    if (error) throw new Error(error.message)
    if (!data?.length) throw new Error('That claim is already on an order. Open the order to change it.')
    await load()
  }
  const takeBack = (c: Claim) => run('claim', async () => { tap(); await mark(c, 'cancelled'); toast(`Took #${showLive(c.live_number)} back`, { undo: () => mark(c, 'active') }) })
  const saveName = () => run('name', async () => {
    const n = name.trim()
    if (!naming || !n) return
    const { error } = await supabase.from('live_claims').update({ buyer_name: n }).eq('id', naming.id).is('order_id', null)
    if (error) throw new Error(error.message)
    setNaming(null)
  })
  const addHand = () => run('hand', async () => {
    const n = hand.number.replace(/\D/g, '').padStart(4, '0'), p = products.get(n)
    if (!p) throw new Error(`#${hand.number} isn't in this wall drop.`)
    const { error } = await supabase.from('live_claims').insert({ shop_id: shop!.id, live_id: drop.live_id, buyer_name: hand.name.trim(), live_number: n, variant_id: p.variantId, qty: Math.max(1, parseInt(hand.qty, 10) || 1), source: 'manual', comment_text: 'Added by hand' })
    if (error) throw new Error(error.message)
    setHand({ name: '', number: '', qty: '1' }); setAdding(false); feedbackOk()
  })
  const createOrders = () => run('orders', async () => {
    const made: MadeOrders = { ids: [], already: 0 }
    const now = await load() // prices, stock and claims as they are this second
    if (!now?.live || !shop) return
    const free = new Map([...now.products.values()].map(p => [p.liveNumber, p.available]))
    try { await makeOrders(shop.id, now.live, now.products, orderable([...allocate(now.claims, free).values()], now.products), new Map(), made) }
    catch (e: any) { throw new Error(`Stopped after ${made.ids.length} order(s): ${e.message ?? e}`) }
    feedbackOk()
    toast(made.ids.length ? `Orders ready for ${made.ids.length} buyer${made.ids.length === 1 ? '' : 's'}` : 'Nothing new to order', { kind: 'ok' })
    if (made.ids.length) navigate(`/pick?orders=${made.ids.join(',')}`)
  })
  async function copy(b: (typeof buyers)[number]) {
    const text = buyerMessage(settings.botRules?.message ?? DEFAULT_BUYER_MESSAGE, { name: b.claim.buyer_name, live: drop!.title, lines: b.lines })
    try { await navigator.clipboard.writeText(text); toast('Message copied', { kind: 'ok' }) } catch { window.prompt('Copy this message', text) }
    setSent(s => new Set(s).add(b.key))
  }

  const link = (c: Claim) => {
    const post = drop.posts.find(p => p.live_number === c.live_number && p.permalink) ?? drop.posts.find(p => p.permalink)
    return post?.permalink && c.comment_id ? `${post.permalink}${post.permalink.includes('?') ? '&' : '?'}comment_id=${commentTail(commentOf(c.comment_id))}` : null
  }
  const who = (c: Claim) => isHiddenName(c.buyer_name)
    ? <button type="button" className="link-btn" onClick={() => { setNaming(c); setName('') }}>{NEW_NAME}: add their name</button> : <>{c.buyer_name}</>
  const went = drop.status !== 'scheduled' && drop.status !== 'cancelled'
  const page = drop.stage?.fb_page_name ?? drop.stage?.name ?? 'your Page'
  const broken = drop.posts.filter(p => p.status === 'failed')

  return (
    <div className="stack wide-gap">
      <Link to="/wall-drops" className="back-link">‹ Wall drops</Link>
      <div className="page-head">
        <div className="stack tight-gap">
          <h1>{drop.title}</h1>
          <span className="row-gap"><span className={`status-pill ${STATUS_PILL[drop.status]}`}>{STATUS_WORDS[drop.status]}</span>
            <span className="muted small">{drop.status === 'scheduled' ? (goingUp ? 'Going up in about a minute' : `Posts ${dropTime(drop.post_at)} on ${page}`) : drop.status === 'open' ? `On ${page} until ${dropTime(drop.close_at)}` : `On ${page}`}</span></span>
        </div>
        <div className="row-gap">
          {drop.status === 'open' && <button className="btn gold" disabled={!!busy} onClick={check}>{busy === 'check' ? 'Reading…' : 'Check comments now'}</button>}
          {drop.status === 'scheduled' && <button className="btn ghost" disabled={!!busy} onClick={() => act('cancel', 'Cancel this wall drop? Nothing will be posted.', 'Cancelled')}>Cancel it</button>}
          {drop.status === 'open' && <button className="btn ghost" disabled={!!busy} onClick={() => act('close', 'Stop taking claims? The posts stay on Facebook, and new comments won’t count.', 'Closed. New comments won’t count.')}>Stop claims</button>}
          {drop.status === 'closed' && <button className="btn ghost" disabled={!!busy} onClick={() => act('reopen', '', 'Open for one more day')}>Open 1 more day</button>}
        </div>
      </div>

      {drop.last_error && <div className="card wall-alert" role="alert"><b>Needs a look</b><span>{drop.last_error}</span></div>}
      {broken.length > 0 && (drop.status === 'open' || drop.status === 'failed') && <div className="card row-between"><span>{broken.length} post{broken.length === 1 ? '' : 's'} didn't go up. Look on your Page first, so nothing posts twice.</span><button className="btn gold" disabled={!!busy} onClick={() => act('retry', '', 'Trying again')}>Try again</button></div>}
      {drop.reply_error && <p className="small warn-text">Claims count, but the Page couldn't answer under a comment: {drop.reply_error}</p>}

      {went && <div className="stat-grid three wall-stats">
        <div className="stat"><span>Claimed</span><b>{winners.reduce((s, a) => s + a.won, 0)}</b></div>
        <div className="stat"><span>Buyers</span><b>{new Set(winners.map(a => buyerKey(a.claim))).size}</b></div>
        <div className="stat"><span>Sales</span><b className="gold">{money(total)}</b></div>
      </div>}
      {drop.status === 'open' && <p className="muted small">NovaScan reads the comments by itself, even with the app closed{drop.last_read_at ? `. Last check: ${new Date(drop.last_read_at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : ''}.</p>}
      {nameless.length > 0 && <div className="card stack tight-gap"><b>{nameless.length} claim{nameless.length === 1 ? ' needs' : 's need'} a name</b><span className="muted">Facebook hides some shoppers' names from apps. Tap “add their name”, open the comment on Facebook, and type who it is. Then they can go on an order.</span></div>}

      <div className="row-between"><h2>{view === 'items' ? 'Pieces' : 'Buyers'}</h2>
        <div className="seg-mini"><button className={view === 'items' ? 'on' : ''} onClick={() => setView('items')}>Pieces ({products.size})</button><button className={view === 'buyers' ? 'on' : ''} onClick={() => setView('buyers')}>Buyers ({buyers.length})</button></div></div>

      {view === 'items' && drop.style === 'album' && drop.posts[0] && <PostLine p={drop.posts[0]} />}
      {view === 'items' && <div className="bot-board">
        {[...products.values()].map(p => {
          const list = [...alloc.values()].filter(a => a.claim.live_number === p.liveNumber), won = list.filter(a => a.won > 0), waiting = list.filter(a => a.waiting > 0)
          const sold = won.reduce((s, a) => s + a.won, 0), full = sold > 0 && sold >= p.available
          const post = drop.posts.find(x => x.live_number === p.liveNumber), passed = claims.filter(c => c.live_number === p.liveNumber && c.state === 'passed')
          return (
            <div key={p.liveNumber} className={`card bot-item ${full ? 'soldout' : ''}`}>
              <div className="row-between"><span className="live-num small-live">#{showLive(p.liveNumber)}</span><span className={`bot-count ${full ? 'full' : ''}`}>{full ? 'Sold out' : `${sold} of ${p.available}`}</span></div>
              <b>{p.name}</b>
              <span className="muted small">{p.label && p.label !== 'One size' && p.label !== 'Default' ? `${p.label} · ` : ''}{money(p.price)}</span>
              {post && <PostLine p={post} />}
              {won.map(a => (
                <div key={a.claim.id} className="bot-buyer"><span className="grow">{who(a.claim)}{a.won > 1 ? ` ×${a.won}` : ''}{a.claim.passed_at && <span className="warn-text small"> · passed after it was ordered, check by hand</span>}</span>
                  {a.claim.order_id ? <span className="status-pill packed">Ordered</span> : <button className="icon-btn small" aria-label={`Take back from ${a.claim.buyer_name}`} onClick={() => takeBack(a.claim)}>×</button>}</div>
              ))}
              {waiting.length > 0 && <div className="bot-wait"><span className="eyebrow">Waiting in line</span>
                {waiting.map((a, i) => <div key={a.claim.id} className="bot-buyer dim"><span className="grow">{i + 1}. {who(a.claim)}{a.waiting > 1 ? ` ×${a.waiting}` : ''}</span><button className="icon-btn small" aria-label={`Remove ${a.claim.buyer_name} from line`} onClick={() => takeBack(a.claim)}>×</button></div>)}</div>}
              {passed.length > 0 && <span className="muted small">Passed: {passed.map(c => (isHiddenName(c.buyer_name) ? NEW_NAME : c.buyer_name)).join(', ')}</span>}
            </div>
          )
        })}
      </div>}

      {view === 'buyers' && buyers.length === 0 && <div className="empty card"><b>No buyers yet</b><span className="muted">Everyone who claims a piece shows here, with their total and a thank-you message to send.</span></div>}
      {view === 'buyers' && <div className="bot-board">
        {buyers.map(b => (
          <div key={b.key} className="card bot-item">
            <div className="row-between"><b>{who(b.claim)}</b><span className="bot-count">{b.lines.length ? money(b.lines.reduce((s, l) => s + l.qty * l.price, 0)) : 'Waiting'}</span></div>
            {b.lines.map(l => <span key={l.liveNumber} className="small"><span className="gold strong">#{l.liveNumber}</span> {l.title}{l.qty > 1 ? ` ×${l.qty}` : ''}</span>)}
            {b.waiting.length > 0 && <span className="muted small">In line for {b.waiting.map(n => `#${showLive(n)}`).join(', ')}</span>}
            <div className="row-gap">
              {b.lines.length > 0 && !isHiddenName(b.claim.buyer_name) && <button className={`btn small ${sent.has(b.key) ? 'ghost' : 'outline-gold'}`} onClick={() => copy(b)}>{sent.has(b.key) ? 'Copied ✓' : 'Copy message'}</button>}
              {b.ordered && b.lines.length > 0 && <span className="status-pill packed">Ordered</span>}
            </div>
          </div>
        ))}
      </div>}

      {went && <div className="card row-between wall-finish">
        <div className="stack tight-gap grow"><b className="big-text">{kit ? 'Ready to pack?' : 'Your claims are here'}</b>
          <span className="muted">{!kit ? `Orders and Pick and pack come with ${PLAN_NAMES.crown}. Copy each buyer's message from the Buyers list.` : toOrder.length ? `Make orders for ${buyersToOrder} buyer${buyersToOrder === 1 ? '' : 's'}. You can do it again later for new claims.` : winners.length && !nameless.length ? 'Every claim is already on an order.' : 'Orders show here once people claim pieces.'}</span></div>
        <div className="row-gap">
          <button className="btn ghost" onClick={() => setAdding(true)}>Add a claim by hand</button>
          {kit && toOrder.length > 0 && <button className="btn primary" disabled={!!busy} onClick={createOrders}>{busy === 'orders' ? 'Making orders…' : `Make ${buyersToOrder} order${buyersToOrder === 1 ? '' : 's'}`}</button>}
        </div>
      </div>}

      <Sheet open={!!naming} onClose={() => setNaming(null)} title="Who is this shopper?">
        {naming && <form className="stack" onSubmit={e => { e.preventDefault(); void saveName() }}>
          <span>They wrote “{naming.comment_text}” on {dropTime(naming.commented_at)}.</span>
          {link(naming) && <a className="btn ghost" href={link(naming)!} target="_blank" rel="noreferrer">See the comment on Facebook</a>}
          <label>Their name on Facebook<input value={name} maxLength={120} onChange={e => setName(e.target.value)} /></label>
          <button className="btn gold big" disabled={!name.trim() || !!busy}>Save name</button>
        </form>}
      </Sheet>
      <Sheet open={adding} onClose={() => setAdding(false)} title="Add a claim by hand">
        <form className="stack" onSubmit={e => { e.preventDefault(); void addHand() }}>
          <span className="muted">For someone who messaged you, or a comment we missed.</span>
          <label>Buyer's name<input value={hand.name} maxLength={120} onChange={e => setHand({ ...hand, name: e.target.value })} /></label>
          <div className="row2"><label>Live #<input inputMode="numeric" value={hand.number} onChange={e => setHand({ ...hand, number: e.target.value })} /></label><label>How many<input inputMode="numeric" value={hand.qty} onChange={e => setHand({ ...hand, qty: e.target.value })} /></label></div>
          <button className="btn gold big" disabled={!hand.name.trim() || !hand.number.trim() || !!busy}>Add claim</button>
        </form>
      </Sheet>
    </div>
  )
}

function PostLine({ p }: { p: WallPost }) {
  if (p.error) return <span className={`small ${p.status === 'failed' ? 'danger-text' : 'muted'}`}>{p.error}</span>
  if (p.permalink) return <a className="small" href={p.permalink} target="_blank" rel="noreferrer">See the post{p.sold_out_at ? ', sold out' : ''} ›</a>
  return <span className="small muted">{p.status === 'posted' ? 'Posted' : p.status === 'posting' ? 'Posting…' : 'Not posted yet'}</span>
}
