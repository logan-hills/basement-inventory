import { useEffect, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useSession } from '../lib/session'
import { liveWhen, type Live } from '../lib/lives'
import { loadStock } from '../lib/stock'
import Icon from '../components/Icon'
import LiveForm from '../components/LiveForm'
import PickItems from './PickItems'
import { readyState, READY_STEPS } from '../lib/ready'
import type { Plan } from '../lib/planner'

/** Get ready for live. With no live chosen it asks "Which live?" first; picking items happens inside that live's steps. */
export default function LivePrep() {
  const [params] = useSearchParams()
  if (!params.get('for') && !params.get('sale') && !params.get('pick')) return <ReadyChooser />
  return <PickItems />
}

/** Step 0: choose the live to get ready for, or plan a new one. Big cards, one tap each. */
function ReadyChooser() {
  const navigate = useNavigate()
  const { settings } = useSession()
  const [lives, setLives] = useState<(Live & { plan?: Plan })[] | null>(null)
  const [form, setForm] = useState(false)
  const [old, setOld] = useState(0)
  useEffect(() => {
    const now = new Date(); now.setHours(0, 0, 0, 0)
    supabase.from('lives').select('id,title,theme,starts_at,duration_min,host,notes,status,plan, items:live_items(qty,sale_price, variant:variants(price,sale_price))')
      .gte('starts_at', now.toISOString()).eq('status', 'planned').order('starts_at').limit(12)
      .then(({ data }) => setLives((data ?? []) as any))
    loadStock().then(list => setOld(list.filter(r => r.inStock > 0 && r.ageDays >= settings.oldStockDays).length)).catch(() => {})
  }, [settings.oldStockDays])

  return (
    <div className="stack wide-gap">
      <div className="page-head">
        <div><span className="script">Seven easy steps</span><h1>Get ready for live</h1><p className="lede">Which live are you getting ready for? Tap it and we'll go one step at a time.</p></div>
        <button className="btn gold big" onClick={() => setForm(true)}><Icon name="plus" size={20} />Plan a new live</button>
      </div>
      {lives === null ? <div className="skeleton-list"><div /><div /></div> : lives.length === 0 ? (
        <div className="empty card"><b>No lives planned yet</b><span className="muted">Plan your first one and the steps start right away.</span><button className="btn gold big" onClick={() => setForm(true)}>Plan a new live</button></div>
      ) : (
        <div className="ready-choose">
          {lives.map(l => {
            const st = readyState(l.plan ?? {}, (l.items ?? []).reduce((a, i) => a + i.qty, 0), settings.checklist)
            const d = new Date(l.starts_at)
            return (
              <Link key={l.id} to={`/lives/${l.id}/ready`} className="ready-live">
                <span className="ready-date"><small>{d.toLocaleDateString(undefined, { weekday: 'short' }).toUpperCase()}</small><b>{d.getDate()}</b><small>{d.toLocaleDateString(undefined, { month: 'short' })}</small></span>
                <span className="grow stack tight-gap">
                  <b className="ready-live-title">{l.title}</b>
                  <span className="muted small">{liveWhen(l)}</span>
                  <span className="ready-meter small-meter"><span style={{ width: `${(st.count / st.total) * 100}%` }} /></span>
                  <span className="small">{st.count === st.total ? <b className="ok-text">✓ Ready to go live</b> : <>{st.count} of {st.total} steps done · next: <b>{READY_STEPS.find(s => s.key === st.next)?.title}</b></>}</span>
                </span>
                <span className="btn gold">{st.count ? 'Keep going' : 'Start'} ›</span>
              </Link>
            )
          })}
        </div>
      )}
      <div className="ready-extras">
        <Link to="/live?pick=1" className="hub-row"><span className="action-ico"><Icon name="cart" size={22} /></span><span className="action-text"><b>Just browse my shelves</b><small>Fill a cart now, choose the live at checkout</small></span><Icon name="chevron" size={20} className="action-chev" /></Link>
        {old > 0 && <Link to="/live?sale=1" className="hub-row"><span className="action-ico"><Icon name="clock" size={22} /></span><span className="action-text"><b>Run a sale on old stock</b><small>{old} item{old === 1 ? ' has' : 's have'} been sitting {settings.oldStockDays}+ days</small></span><Icon name="chevron" size={20} className="action-chev" /></Link>}
      </div>
      <LiveForm open={form} onClose={() => setForm(false)} onSaved={id => navigate(`/lives/${id}/ready`)} />
    </div>
  )
}
