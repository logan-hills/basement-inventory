import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import Icon from '../components/Icon'
import Sheet from '../components/Sheet'
import { useIsPlatformOwner } from '../lib/orientation'
import {
  AMBASSADOR_CLOSES, AMBASSADOR_FORM_URL, AMBASSADOR_SPOTS, ambassadorPoolOpen, deleteAmbassador, listAmbassadorApplications, reviewAmbassador,
  type AmbassadorApplication, type AmbassadorStatus,
} from '../lib/ambassadors'

/* Nova Ambassadors. Sellers read how it works and apply on the website. Logan (platform owner only)
   also sees the private applicant pool here and picks the 5. */

const closesLabel = AMBASSADOR_CLOSES.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'America/New_York' })
const STEPS = [
  { t: 'Apply on our website', line: 'Tell us about your pages, your followers, your vibe and your audience. About 10 minutes.', icon: 'upload' },
  { t: `We pick ${AMBASSADOR_SPOTS}`, line: `After the pool closes we read every application and choose ${AMBASSADOR_SPOTS} ambassadors.`, icon: 'sparkle' },
  { t: 'Sign on', line: 'Our ambassadors sign a simple ambassador agreement.', icon: 'reports' },
  { t: 'Free merch every month', line: 'Show it on your lives and stories, tag Dynamic Dazzle, and say it was gifted.', icon: 'gift' },
]
const STATUS: { k: AmbassadorStatus | 'all'; label: string }[] = [
  { k: 'all', label: 'All' }, { k: 'new', label: 'New' }, { k: 'shortlist', label: 'Shortlist' }, { k: 'selected', label: 'Selected' }, { k: 'declined', label: 'Not this time' },
]
const statusLabel = (s: AmbassadorStatus) => STATUS.find(x => x.k === s)?.label ?? s
const n = (x: number) => x.toLocaleString()

function Pool() {
  const [list, setList] = useState<AmbassadorApplication[] | null>(null)
  const [err, setErr] = useState('')
  const [filter, setFilter] = useState<AmbassadorStatus | 'all'>('all')
  const [open, setOpen] = useState<AmbassadorApplication | null>(null)
  const load = () => listAmbassadorApplications().then(r => { setList(r.list); setErr(r.error ?? '') })
  useEffect(() => { load() }, [])
  const shown = useMemo(() => (list ?? []).filter(a => filter === 'all' || a.status === filter), [list, filter])
  const picked = (list ?? []).filter(a => a.status === 'selected').length
  return (
    <section className="card stack" aria-label="Applicant pool">
      <div className="row-between">
        <div><span className="eyebrow">Only you see this</span><h2>Applicant pool</h2></div>
        <span className="chip on">{picked} of {AMBASSADOR_SPOTS} picked</span>
      </div>
      {err && <p className="muted">{err}</p>}
      {list && !err && <p className="muted">{list.length} application{list.length === 1 ? '' : 's'} so far, biggest audience first.</p>}
      <div className="chips" role="radiogroup" aria-label="Show">
        {STATUS.map(s => <button key={s.k} type="button" role="radio" aria-checked={filter === s.k} className={`chip ${filter === s.k ? 'on' : ''}`} onClick={() => setFilter(s.k)}>{s.label}</button>)}
      </div>
      {list === null ? <p className="muted">Loading…</p> : shown.length === 0 ? <p className="muted">No applications here yet.</p> : (
        <div className="stack">
          {shown.map(a => (
            <button key={a.id} type="button" className="quick todo amb-row" onClick={() => setOpen(a)}>
              <Icon name="users" size={22} />
              <div><b>{a.name}{a.page_name ? ` · ${a.page_name}` : ''}</b>
                <span className="muted">{n(a.total_followers)} followers · {a.platforms.map(p => p.platform).join(', ')} · {statusLabel(a.status)}</span></div>
              <Icon name="arrow" size={18} />
            </button>
          ))}
        </div>
      )}
      {open && <Review app={open} onClose={() => setOpen(null)} onSaved={() => { setOpen(null); load() }} />}
    </section>
  )
}

function Review({ app, onClose, onSaved }: { app: AmbassadorApplication; onClose: () => void; onSaved: () => void }) {
  const [status, setStatus] = useState<AmbassadorStatus>(app.status)
  const [notes, setNotes] = useState(app.notes ?? '')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [sure, setSure] = useState(false)
  const save = async () => { setBusy(true); const e = await reviewAmbassador(app.id, status, notes); setBusy(false); if (e) setErr(e); else onSaved() }
  const remove = async () => { setBusy(true); const e = await deleteAmbassador(app.id); setBusy(false); if (e) setErr(e); else onSaved() }
  const qa: [string, string | null][] = [
    ['Why an ambassador', app.why], ['How they market for brands', app.marketing_approach], ['Mood and vibe', app.vibe], ['Main audience', app.audience],
    ['Activity', [app.lives_per_week && `Lives a week: ${app.lives_per_week}`, app.posts_per_week && `Posts and stories a week: ${app.posts_per_week}`, app.activity].filter(Boolean).join('\n') || null],
    ['Links', app.sample_links], ['Anything else', app.extra],
  ]
  return (
    <Sheet open onClose={onClose} title={app.name} wide>
      <div className="stack">
        <p><b>{app.page_name ?? 'No page name'}</b>{app.city_state ? ` · ${app.city_state}` : ''}<br />
          <a href={`mailto:${app.email}`}>{app.email}</a>{app.phone ? <> · <a href={`tel:${app.phone}`}>{app.phone}</a></> : null}<br />
          <span className="muted small">Applied {new Date(app.created_at).toLocaleDateString()}{app.updated_at !== app.created_at ? ` · updated ${new Date(app.updated_at).toLocaleDateString()}` : ''}</span></p>
        <div className="card stack tight-gap">
          <span className="eyebrow">Followers: {n(app.total_followers)}</span>
          {app.platforms.map(p => <span key={p.platform + p.handle}><b>{p.platform}</b> {p.handle} · {n(p.followers)}</span>)}
        </div>
        {qa.filter(([, v]) => v).map(([q, v]) => <div key={q}><span className="eyebrow">{q}</span><p style={{ whiteSpace: 'pre-wrap', margin: 0 }}>{v}</p></div>)}
        <span className="eyebrow">Your decision</span>
        <div className="chips" role="radiogroup" aria-label="Decision">
          {STATUS.filter(s => s.k !== 'all').map(s => <button key={s.k} type="button" role="radio" aria-checked={status === s.k} className={`chip ${status === s.k ? 'on' : ''}`} onClick={() => setStatus(s.k as AmbassadorStatus)}>{s.label}</button>)}
        </div>
        <label>Private notes<textarea value={notes} onChange={e => setNotes(e.target.value)} rows={3} maxLength={4000} /></label>
        {err && <p className="error">{err}</p>}
        <div className="row-gap">
          <button type="button" className="btn gold" disabled={busy} onClick={save}>Save</button>
          {!sure ? <button type="button" className="btn ghost" onClick={() => setSure(true)}>Delete application</button>
            : <button type="button" className="btn ghost" disabled={busy} onClick={remove}>Yes, delete it for good</button>}
        </div>
      </div>
    </Sheet>
  )
}

/** A slim row on Home while the pool is open (sellers only, not team members). */
export function AmbassadorBanner() {
  if (!ambassadorPoolOpen()) return null
  return (
    <Link to="/ambassadors" className="quick todo amb-row">
      <Icon name="gift" size={22} />
      <div><b>Nova Ambassadors: applications open until {closesLabel}</b><span className="muted">Free merch every month for {AMBASSADOR_SPOTS} top sellers. See how to apply.</span></div>
      <Icon name="arrow" size={18} />
    </Link>
  )
}

export default function Ambassadors() {
  const owner = useIsPlatformOwner()
  const open = ambassadorPoolOpen()
  return (
    <div className="stack wide-gap">
      <div className="card gear-hero">
        <span className="eyebrow light">Nova Ambassadors</span>
        <h1>Become a Dynamic Dazzle Ambassador</h1>
        <p>We're choosing {AMBASSADOR_SPOTS} of our top sellers to represent Dynamic Dazzle on their pages. Ambassadors get free merchandise every month to show on their lives and stories.</p>
        <p><b>{open ? `Applications close ${closesLabel}.` : `Applications closed ${closesLabel}. Thank you to everyone who applied!`}</b></p>
        {open && <div className="row-gap"><a className="btn gold" href={AMBASSADOR_FORM_URL} target="_blank" rel="noopener noreferrer"><Icon name="sparkle" size={18} />Apply on our website</a>
          <Link className="btn glass" to="/lessons/ambassadors">How to write a great application</Link></div>}
      </div>

      <section className="stack">
        <h2 className="section-title">How it works</h2>
        <div className="quick-grid two">
          {STEPS.map((s, i) => <div key={s.t} className="quick"><Icon name={s.icon} size={22} /><div><b>{i + 1}. {s.t}</b><span className="muted">{s.line}</span></div></div>)}
        </div>
        <p className="muted small">The application is on our website so you can fill it out on any phone or computer. Have your follower counts ready for each platform you use.</p>
      </section>

      {owner && <Pool />}
    </div>
  )
}
