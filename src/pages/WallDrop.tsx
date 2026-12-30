import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import LiveBot from './LiveBot'
import { supabase } from '../lib/supabase'
import { useToast } from '../lib/toast'
import { fmtDay, fmtTime } from '../lib/stage'
import { ago } from '../lib/onlineStore'
import { releasePassed, useBot } from '../lib/botEngine'
import { commentOf, isHiddenName, type Claim } from '../lib/livebot'
import { photoUrls } from '../lib/data'
import { DROP_STATUS, dropAction, loadDrop, type WallComment, type WallDrop as Drop, type WallPost } from '../lib/wall'

const POST_STATUS: Record<WallPost['status'], string> = { waiting: 'Waiting', sending: 'Posting…', posted: 'On the Page', failed: 'Didn’t post', removed: 'Taken down' }

/** One wall drop: its posts, every comment, and the same claims, buyers and orders screen a live has. */
export default function WallDropPage() {
  const { id } = useParams()
  const toast = useToast()
  const [drop, setDrop] = useState<Drop | null | undefined>(undefined)
  const [posts, setPosts] = useState<WallPost[]>([])
  const [comments, setComments] = useState<WallComment[]>([])
  const [busy, setBusy] = useState('')
  const [err, setErr] = useState('')
  const [all, setAll] = useState(false)

  const load = useCallback(async () => {
    try { const r = await loadDrop(id!); setDrop(r.drop); setPosts(r.posts); setComments(r.comments); setErr('') }
    catch (e: any) { setErr(e.message); setDrop(d => d ?? null) }
  }, [id])
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => {
    void load()
    const soon = () => { if (timer.current) clearTimeout(timer.current); timer.current = setTimeout(() => { void load() }, 500) }
    const ch = supabase.channel(`wall-${id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'wall_drops', filter: `id=eq.${id}` }, soon)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'wall_posts', filter: `drop_id=eq.${id}` }, soon)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'wall_comments', filter: `drop_id=eq.${id}` }, soon)
      .subscribe()
    // In case a live update gets lost on weak internet.
    const every = setInterval(() => { void load() }, 30000)
    return () => { if (timer.current) clearTimeout(timer.current); clearInterval(every); void supabase.removeChannel(ch) }
  }, [id, load])

  async function go(action: Parameters<typeof dropAction>[1], done: string) {
    setBusy(action)
    try { await dropAction(id!, action); if (done) toast(done, { kind: 'ok' }) } catch (e: any) { toast(e.message, { kind: 'bad' }) }
    await load(); setBusy('')
  }
  const copy = async (text: string) => { try { await navigator.clipboard.writeText(text); toast('Copied. Paste it into your post on the Page.', { kind: 'ok' }) } catch { window.prompt('Copy these words', text) } }

  if (drop === undefined) return <p className="muted">Loading…</p>
  if (!drop) return <div className="empty card"><b>{err || 'That wall drop wasn’t found'}</b><Link className="btn ghost" to="/wall-drops">Wall drops</Link></div>

  const up = posts.filter(p => p.status === 'posted').length, failed = posts.filter(p => p.status === 'failed').length
  const waiting = posts.filter(p => p.status === 'waiting')
  const active = drop.status === 'open' || drop.status === 'posting'
  const shown = all ? comments : comments.filter(c => c.kind !== 'none' || c.note)

  return (
    <div className="stack wide-gap">
      <Link to="/wall-drops" className="back-link">‹ Wall drops</Link>
      <div className="page-head">
        <div>
          <span className="eyebrow">Wall drop · {DROP_STATUS[drop.status]}</span>
          <h1>{drop.title}</h1>
          <span className="muted">{active ? `Claims close ${fmtDay(drop.ends_at)} at ${fmtTime(drop.ends_at)}` : drop.closed_at ? `Closed ${fmtDay(drop.closed_at)} at ${fmtTime(drop.closed_at)}` : ''}{drop.last_checked_at && ` · comments checked ${ago(drop.last_checked_at)}`}</span>
        </div>
        <div className="row-gap">
          {drop.status !== 'removed' && <button className="btn outline-gold" disabled={!!busy} onClick={() => go('check', 'Comments are up to date')}>{busy === 'check' ? 'Checking…' : 'Check comments now'}</button>}
          {active && <button className="btn ghost" disabled={!!busy} onClick={() => { if (window.confirm('Stop taking claims now? The posts stay on the Page, and passes still count for 3 days.')) void go('close', 'Closed. No new claims will be counted.') }}>{busy === 'close' ? 'Closing…' : 'Close claims'}</button>}
        </div>
      </div>

      {drop.last_error && <p className="danger-text" role="alert">{drop.last_error}</p>}
      {active && <p className="muted small">NovaScan reads the comments by itself, about once a minute at first and every few minutes after that. You can close the app.</p>}

      {drop.how === 'self' && waiting.length > 0 && active && (
        <section className="card stack">
          <h2>Post {waiting.length === 1 ? 'this' : 'these'} on the Page</h2>
          <p className="muted">Copy the words, save the pictures (each has its number on it), and post them together on the Page. Keep the Live # in the post: that’s how NovaScan finds it. Then tap Find my posts.</p>
          {waiting.map(p => <div key={p.id} className="box-row wall-self"><b className="grow">{p.live_numbers.map(n => `#${n}`).join(', ')}</b><button className="btn outline-gold small" onClick={() => copy(p.message)}>Copy words</button><SavePictures post={p} /></div>)}
          <button className="btn primary self-start" disabled={!!busy} onClick={() => go('find', '')}>{busy === 'find' ? 'Looking on the Page…' : 'Find my posts'}</button>
        </section>
      )}

      <LivePart drop={drop} comments={comments} />

      <section className="stack">
        <div className="row-between"><h2>Comments</h2>
          <div className="seg-mini"><button className={!all ? 'on' : ''} onClick={() => setAll(false)}>Claims and passes</button><button className={all ? 'on' : ''} onClick={() => setAll(true)}>All ({comments.length})</button></div>
        </div>
        <div className="card bot-feed">
          {!shown.length && <span className="muted small">{comments.length ? 'No claims yet.' : 'No comments yet. They show up here by themselves.'}</span>}
          {shown.map(c => (
            <div key={c.comment_id} className={`bot-comment ${c.kind}`}>
              <div className="row-between"><b>{c.from_name ?? 'Shopper (name hidden by Facebook)'}</b><span className="muted small">{new Date(c.at).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}</span></div>
              <span>{c.text}</span>
              {c.note && <span className={`small ${c.kind === 'claim' ? 'gold' : 'muted'}`}>{c.note}</span>}
              {c.permalink && <a className="small" href={c.permalink} target="_blank" rel="noreferrer">{c.from_name ? 'See it on Facebook' : 'See who it is on Facebook'}</a>}
            </div>
          ))}
        </div>
      </section>

      <details className="card stack bot-more" open={failed > 0}>
        <summary>Posts ({up} of {posts.length} on the Page)</summary>
        {posts.map(p => (
          <div key={p.id} className="box-row">
            <span className="grow"><b>{p.live_numbers.map(n => `#${n}`).join(', ')}</b>{p.error && <><br /><small className="danger-text">{p.error}</small></>}</span>
            {p.permalink && p.status === 'posted' && <a className="btn ghost small" href={p.permalink} target="_blank" rel="noreferrer">See post</a>}
            <span className={`status-pill ${p.status === 'posted' ? 'packed' : p.status === 'failed' ? 'cancelled' : ''}`}>{POST_STATUS[p.status]}</span>
          </div>
        ))}
        <div className="row-gap">
          {failed > 0 && active && <button className="btn gold" disabled={!!busy} onClick={() => go('retry', 'Posting again now')}>Try again</button>}
          {drop.status !== 'removed' && <button className="btn danger" disabled={!!busy} onClick={() => { if (window.confirm('Take every post in this drop off the Page? The posts and their comments are deleted on Facebook. Claims you already have stay here.')) void go('remove', 'Taken down') }}>{busy === 'remove' ? 'Taking down…' : 'Take down'}</button>}
        </div>
      </details>
    </div>
  )
}

/** Claims, buyers and orders: the comment bot's own screen, on this drop. */
function LivePart({ drop, comments }: { drop: Drop; comments: WallComment[] }) {
  const fresh = comments.filter(c => c.handled).length
  const toast = useToast()
  const bot = useBot(drop.live_id, null, true)!
  const stuck = bot.state.claims.filter(c => c.state === 'active' && c.passed_at && c.order_id)
  const hidden = bot.state.claims.filter(c => c.state === 'active' && !c.order_id && isHiddenName(c.buyer_name))
  // Newly read comments may be claims: fetch them now, without waiting on a live update.
  useEffect(() => { if (fresh) void bot.load() }, [bot, fresh])
  // New stock counts and prices matter here for days, not minutes.
  useEffect(() => { const t = setInterval(() => { void bot.load() }, 60000); return () => clearInterval(t) }, [bot])
  return (
    <>
      {stuck.map(c => (
        <div key={c.id} className="card row-between">
          <span><b>{c.buyer_name}</b> passed on #{c.live_number}, but it’s already on their order.</span>
          <button className="btn gold small" onClick={async () => {
            try { await releasePassed(c); toast('Off their order. The next person in line gets it.', { kind: 'ok' }) } catch (e: any) { toast(e.message, { kind: 'bad' }) }
            void bot.load()
          }}>Take it off</button>
        </div>
      ))}
      {hidden.length > 0 && (
        <section className="card stack">
          <h2>Who are they?</h2>
          <span className="muted small">Facebook hid these names from NovaScan. Open the comment, see who it is, and type the name before you make orders. That way each buyer gets one box.</span>
          {hidden.map(c => <NameIt key={c.id} claim={c} link={comments.find(x => x.comment_id === commentOf(c.comment_id))?.permalink ?? null} onSaved={() => void bot.load()} />)}
        </section>
      )}
      <LiveBot embed={{ liveId: drop.live_id, slotId: '', wall: true }} />
    </>
  )
}

function NameIt({ claim, link, onSaved }: { claim: Claim; link: string | null; onSaved: () => void }) {
  const toast = useToast()
  const [name, setName] = useState('')
  async function save() {
    const { error } = await supabase.from('live_claims').update({ buyer_name: name.trim() }).eq('id', claim.id)
    if (error) { toast(error.message, { kind: 'bad' }); return }
    toast('Name saved', { kind: 'ok' }); onSaved()
  }
  return (
    <form className="row-gap" onSubmit={e => { e.preventDefault(); if (name.trim()) void save() }}>
      <b>#{claim.live_number}</b>
      {link && <a className="small" href={link} target="_blank" rel="noreferrer">Open the comment</a>}
      <input className="grow" maxLength={80} aria-label={`Name for the claim on ${claim.live_number}`} placeholder="Their Facebook name" value={name} onChange={e => setName(e.target.value)} />
      <button className="btn gold small" disabled={!name.trim()}>Save</button>
    </form>
  )
}

/** The post's pictures, for a drop posted by hand. Phones get the share sheet (Save Image); computers get downloads. */
function SavePictures({ post }: { post: WallPost }) {
  const toast = useToast()
  const [files, setFiles] = useState<File[] | null>(null)
  const [busy, setBusy] = useState(false)
  // Fetched ahead of the tap: phones only open the share sheet straight from one.
  const get = useCallback(async () => {
    const urls = await photoUrls(post.photos.map(p => p.path))
    return Promise.all(post.photos.map(async p => {
      const r = await fetch(urls[p.path])
      if (!r.ok) throw new Error('A picture couldn’t be opened. Try again.')
      return new File([await r.blob()], `${p.live_number}.jpg`, { type: 'image/jpeg' })
    }))
  }, [post.photos])
  const paths = post.photos.map(p => p.path).join()
  useEffect(() => {
    let gone = false
    get().then(f => { if (!gone) setFiles(f) }, () => {})
    return () => { gone = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paths])
  async function save() {
    setBusy(true)
    try {
      const list = files ?? await get()
      setFiles(list)
      if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: list })) await navigator.share({ files: list })
      else for (const f of list) {
        const a = document.createElement('a')
        a.href = URL.createObjectURL(f); a.download = f.name; a.click()
        setTimeout(() => URL.revokeObjectURL(a.href), 10000)
        await new Promise(ok => setTimeout(ok, 250))
      }
    } catch (e: any) { if (e.name !== 'AbortError') toast(e.message, { kind: 'bad' }) }
    setBusy(false)
  }
  if (!post.photos.length) return null
  return <button className="btn outline-gold small" disabled={busy} onClick={save}>{busy ? 'Saving…' : `Save ${post.photos.length === 1 ? 'picture' : `${post.photos.length} pictures`}`}</button>
}
