import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import Icon from '../components/Icon'
import WallDropsOffer from '../components/WallDropsOffer'
import { supabase } from '../lib/supabase'
import { dropTime, loadDrops, STATUS_PILL, STATUS_WORDS, useWallDrops, type WallDrop } from '../lib/wallDrops'

/** Wall drops: the list. Sell from regular Facebook posts, claims come in through the comments. */
export default function WallDrops() {
  const on = useWallDrops()
  const [drops, setDrops] = useState<WallDrop[] | null>(null)
  const [err, setErr] = useState('')
  useEffect(() => {
    const get = () => loadDrops().then(d => { setDrops(d); setErr('') }, e => { setErr(e.message); setDrops(d => d ?? []) })
    get()
    const ch = supabase.channel('wall-drops-list').on('postgres_changes', { event: '*', schema: 'public', table: 'wall_drops' }, () => get()).subscribe()
    return () => { supabase.removeChannel(ch) }
  }, [])

  if (on === null || (on && drops === null)) return <div className="skeleton-list"><div /><div /></div>
  // The add-on ended? Old drops stay readable, so no order is ever lost.
  if (!on && !drops?.length) return <WallDropsOffer />
  const busy = drops!.filter(d => ['scheduled', 'posting', 'open'].includes(d.status)), past = drops!.filter(d => !busy.includes(d))
  return (
    <div className="stack wide-gap">
      <div className="page-head">
        <div><span className="script">Sell without going live</span><h1>Wall drops</h1><p className="lede">Post pieces on your Facebook Page. Shoppers claim them in the comments, day or night.</p></div>
        {on && <Link className="btn gold big" to="/wall-drops/new"><Icon name="plus" size={20} />New wall drop</Link>}
      </div>
      {err && <p className="danger-text">{err}</p>}
      {!on && <div className="card">Wall drops is off for your shop right now, so you can't post new ones. Everything from before is still here.</div>}
      {drops!.length === 0 && !err && (
        <div className="empty card"><b>No wall drops yet</b><span className="muted">Pick a few pieces, check the posts, and tap Post. NovaScan watches the comments for you.</span><Link className="btn gold big" to="/wall-drops/new">Make my first one</Link></div>
      )}
      {busy.length > 0 && <DropList title="Going on now" list={busy} />}
      {past.length > 0 && <DropList title="Finished" list={past} />}
    </div>
  )
}

function DropList({ title, list }: { title: string; list: WallDrop[] }) {
  return (
    <section className="stack">
      <h2 className="section-title">{title}</h2>
      <div className="ready-choose">
        {list.map(d => (
          <Link key={d.id} to={`/wall-drops/${d.id}`} className="ready-live">
            <span className="grow stack tight-gap">
              <b className="ready-live-title">{d.title}</b>
              <span className="muted small">{d.status === 'scheduled' ? `Posts ${dropTime(d.post_at)}` : d.status === 'open' ? `Taking claims until ${dropTime(d.close_at)}` : dropTime(d.post_at)}</span>
              {d.last_error && <span className="small danger-text">Needs a look</span>}
            </span>
            <span className={`status-pill ${STATUS_PILL[d.status]}`}>{STATUS_WORDS[d.status]}</span>
          </Link>
        ))}
      </div>
    </section>
  )
}
