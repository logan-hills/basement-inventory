import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import Icon from '../components/Icon'
import { supabase } from '../lib/supabase'
import { useToast } from '../lib/toast'
import { useTools } from '../lib/tools'
import { tap } from '../lib/feedback'
import { liveEnd, loadLive, loadLives, liveWhen, type Live } from '../lib/lives'
import { downloadLoyalShops } from '../lib/liveExport'
import { savePlan, type Plan } from '../lib/planner'

const isToday = (iso: string) => new Date(iso).toDateString() === new Date().toDateString()

/** The Loyal Shops file for every upcoming live, one tap each, plus the way back in after the show. */
export default function LoyalShops() {
  const toast = useToast()
  const { on } = useTools()
  const [lives, setLives] = useState<Live[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState('')
  const [got, setGot] = useState<string[]>([])

  function load() {
    setFailed(false); setLives(null)
    // Look back a day so a late show that ran past midnight still counts while it's on.
    loadLives(new Date(Date.now() - 864e5))
      .then(l => setLives(l.filter(x => x.status === 'planned' && (isToday(x.starts_at) || liveEnd(x).getTime() > Date.now()))))
      .catch(() => setFailed(true))
  }
  useEffect(load, [])

  async function download(l: Live) {
    tap(); setBusy(l.id)
    try {
      const r = await loadLive(l.id)
      if (!r?.items.length) { toast('Pick items for this live first, then your file has something in it.', { kind: 'bad' }); return }
      downloadLoyalShops(r.live, r.items)
      setGot(g => [...g, l.id])
      localStorage.setItem('dazzle.botKind', 'loyal')
      toast('Downloaded. Now upload it in Loyal Shops.', { kind: 'ok' })
      // Same tick as Get ready, step 5. The file is already saved, so a miss here is no reason to worry anyone.
      const { data, error } = await supabase.from('lives').select('plan').eq('id', l.id).maybeSingle()
      if (data && !error) {
        const plan = ((data as { plan?: Plan }).plan ?? {}) as Plan
        await savePlan(l.id, { ...plan, botKind: 'loyal', ready: { ...(plan.ready ?? {}), bot: true } }).catch(() => {})
      }
    } catch {
      toast("That didn't download. Check your internet and try again.", { kind: 'bad' })
    } finally { setBusy('') }
  }

  return (
    <div className="stack wide-gap">
      <div className="page-head">
        <div><h1>Loyal Shops file</h1><p className="lede">Using Loyal Shops for your comments? Get your live's file here, then upload it in Loyal Shops before you go live.</p></div>
      </div>

      <section className="stack">
        <h2 className="section-title">Before your live</h2>
        {failed ? (
          <div className="empty card"><b>We couldn't load your lives</b><span className="muted">Check your internet and try again.</span><button className="btn gold" onClick={load}>Try again</button></div>
        ) : lives === null ? <div className="skeleton-list"><div /><div /></div> : lives.length === 0 ? (
          <div className="empty card"><b>No lives planned yet</b><span className="muted">Plan a live and pick what you'll sell. Its file will be waiting here.</span><Link className="btn gold big" to="/planner">Plan a live</Link></div>
        ) : (
          <div className="ready-choose">
            {lives.map(l => {
              const d = new Date(l.starts_at)
              const pieces = (l.items ?? []).reduce((a, i) => a + i.qty, 0)
              return (
                <article key={l.id} className="ready-live">
                  <span className="ready-date"><small>{d.toLocaleDateString(undefined, { weekday: 'short' }).toUpperCase()}</small><b>{d.getDate()}</b><small>{d.toLocaleDateString(undefined, { month: 'short' })}</small></span>
                  <span className="grow stack tight-gap">
                    <Link to={`/lives/${l.id}`} className="ready-live-title">{l.title}</Link>
                    <span className="muted small">{liveWhen(l)}</span>
                    <span className="small">{got.includes(l.id) ? <b className="ok-text">✓ Downloaded</b> : pieces ? <b>{pieces} piece{pieces === 1 ? '' : 's'} on the list</b> : 'Nothing picked yet'}</span>
                  </span>
                  {pieces
                    ? <button className="btn gold" disabled={!!busy} onClick={() => download(l)} aria-label={`Download the Loyal Shops file for ${l.title}`}><Icon name="download" size={18} />{busy === l.id ? 'Getting it…' : got.includes(l.id) ? 'Download again' : 'Download file'}</button>
                    : <Link className="btn ghost" to={`/live?for=${l.id}`}><Icon name="plus" size={18} />Pick items</Link>}
                </article>
              )
            })}
          </div>
        )}
        <p className="muted small">In Loyal Shops, put the file in the <b>Upload Inventory List</b> box. Changed your items or prices? Download it again.</p>
      </section>

      <section className="stack">
        <h2 className="section-title">After your live</h2>
        <div className="ready-extras">
          <Link to="/orders/upload" className="hub-row"><span className="action-ico"><Icon name="upload" size={22} /></span><span className="action-text"><b>Upload live sales</b><small>Bring your Loyal Shops sales in and turn them into orders</small></span><Icon name="chevron" size={20} className="action-chev" /></Link>
        </div>
      </section>

      {on('bot') && lives && lives.length > 0 && (
        <p className="muted small">Rather skip the files? Our own comment bot already knows your list. <Link className="link-text" to={`/lives/${lives[0].id}/bot`}>See the comment bot</Link></p>
      )}
    </div>
  )
}
