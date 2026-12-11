import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import Icon from '../components/Icon'
import Sheet from '../components/Sheet'
import { useIsPlatformOwner } from '../lib/orientation'
import { BLACQ_PAGE_URL, blacqAddress, blacqCsv, deleteBlacq, listBlacqApplications, reviewBlacq, type BlacqApplication, type BlacqStatus } from '../lib/blacq'

/* VIP Blacq Access members. Shoppers apply on the website; only the platform owner (Logan) sees this page's list
   and approves, waitlists or declines each one. */

const STATUS: { k: BlacqStatus | 'all'; label: string }[] = [
  { k: 'all', label: 'All' }, { k: 'new', label: 'New' }, { k: 'approved', label: 'Members' }, { k: 'waitlist', label: 'Waitlist' }, { k: 'declined', label: 'Not this time' },
]
const statusLabel = (s: BlacqStatus) => STATUS.find(x => x.k === s)?.label ?? s
const fullName = (a: BlacqApplication) => `${a.first_name} ${a.last_name}`

function download(list: BlacqApplication[]) {
  const url = URL.createObjectURL(new Blob([blacqCsv(list)], { type: 'text/csv' }))
  const link = document.createElement('a')
  link.href = url
  link.download = `blacq-members-${new Date().toLocaleDateString('en-CA')}.csv`
  link.click()
  URL.revokeObjectURL(url)
}

function Review({ app, onClose, onSaved }: { app: BlacqApplication; onClose: () => void; onSaved: () => void }) {
  const [status, setStatus] = useState<BlacqStatus>(app.status)
  const [notes, setNotes] = useState(app.notes ?? '')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [sure, setSure] = useState(false)
  const save = async () => { setBusy(true); const e = await reviewBlacq(app.id, status, notes); setBusy(false); if (e) setErr(e); else onSaved() }
  const remove = async () => { setBusy(true); const e = await deleteBlacq(app.id); setBusy(false); if (e) setErr(e); else onSaved() }
  return (
    <Sheet open onClose={onClose} title={fullName(app)} wide>
      <div className="stack">
        <p><a href={`mailto:${app.email}`}>{app.email}</a> · <a href={`tel:${app.phone}`}>{app.phone}</a>{app.texts_ok ? ' · OK to text deals' : ' · Email only'}<br />
          {app.facebook_name && <>Facebook: <b>{app.facebook_name}</b><br /></>}
          <span className="muted small">Applied {new Date(app.created_at).toLocaleDateString()}{app.updated_at !== app.created_at ? ` · updated ${new Date(app.updated_at).toLocaleDateString()}` : ''}{app.how_heard ? ` · found us: ${app.how_heard}` : ''}</span></p>
        <div className="card stack tight-gap">
          <span className="eyebrow">Mailing address</span>
          <p style={{ whiteSpace: 'pre-wrap', margin: 0 }}>{blacqAddress(app)}</p>
        </div>
        <span className="eyebrow">Your decision</span>
        <div className="chips" role="radiogroup" aria-label="Decision">
          {STATUS.filter(s => s.k !== 'all').map(s => <button key={s.k} type="button" role="radio" aria-checked={status === s.k} className={`chip ${status === s.k ? 'on' : ''}`} onClick={() => setStatus(s.k as BlacqStatus)}>{s.k === 'approved' ? 'Approve' : s.label}</button>)}
        </div>
        <label>Private notes<textarea value={notes} onChange={e => setNotes(e.target.value)} rows={3} maxLength={4000} placeholder="For example: shops every Tuesday live, loves purses" /></label>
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

export default function BlacqMembers() {
  const owner = useIsPlatformOwner()
  const [list, setList] = useState<BlacqApplication[] | null>(null)
  const [err, setErr] = useState('')
  const [filter, setFilter] = useState<BlacqStatus | 'all'>('new')
  const [find, setFind] = useState('')
  const [open, setOpen] = useState<BlacqApplication | null>(null)
  const load = () => listBlacqApplications().then(r => { setList(r.list); setErr(r.error ?? '') })
  useEffect(() => { if (owner) load() }, [owner])
  const shown = useMemo(() => {
    const q = find.trim().toLowerCase()
    return (list ?? []).filter(a => (filter === 'all' || a.status === filter) &&
      (!q || [fullName(a), a.email, a.phone, a.facebook_name ?? '', a.city].some(v => v.toLowerCase().includes(q))))
  }, [list, filter, find])
  const count = (k: BlacqStatus) => (list ?? []).filter(a => a.status === k).length

  return (
    <div className="stack wide-gap">
      <div className="card gear-hero">
        <span className="eyebrow light">VIP Blacq Access</span>
        <h1>Blacq members</h1>
        <p>Shoppers apply on our website for the Blacq Membership: custom pricing, private offers and early access. Read each application, then approve, waitlist or decline it.</p>
        <div className="row-gap">
          <a className="btn glass" href={BLACQ_PAGE_URL} target="_blank" rel="noopener noreferrer"><Icon name="sparkle" size={18} />See the application page</a>
          <Link className="btn glass" to="/lessons/blacq">How to run the membership</Link>
        </div>
      </div>

      {!owner ? <p className="muted">Only the platform owner can see Blacq applications.</p> : (
        <section className="card stack" aria-label="Applications">
          <div className="row-between">
            <div><span className="eyebrow">Only you see this</span><h2>Applications</h2></div>
            <span className="chip on">{count('approved')} member{count('approved') === 1 ? '' : 's'}</span>
          </div>
          {err && <p className="muted">{err}</p>}
          {list && !err && <p className="muted">{count('new')} new to read · {list.length} in all</p>}
          <div className="chips" role="radiogroup" aria-label="Show">
            {STATUS.map(s => <button key={s.k} type="button" role="radio" aria-checked={filter === s.k} className={`chip ${filter === s.k ? 'on' : ''}`} onClick={() => setFilter(s.k)}>{s.label}</button>)}
          </div>
          <label>Find someone<input type="search" value={find} onChange={e => setFind(e.target.value)} placeholder="Name, email, phone, Facebook name or city" /></label>
          {list === null ? <p className="muted">Loading…</p> : shown.length === 0 ? <p className="muted">No applications here yet.</p> : (
            <div className="stack">
              {shown.map(a => (
                <button key={a.id} type="button" className="quick todo amb-row" onClick={() => setOpen(a)}>
                  <Icon name="users" size={22} />
                  <div><b>{fullName(a)}{a.facebook_name ? ` · ${a.facebook_name}` : ''}</b>
                    <span className="muted">{a.city}, {a.state} · {new Date(a.created_at).toLocaleDateString()} · {statusLabel(a.status)}</span></div>
                  <Icon name="arrow" size={18} />
                </button>
              ))}
            </div>
          )}
          {!!list?.length && <button type="button" className="btn ghost" onClick={() => download(shown)}><Icon name="download" size={18} />Download this list (spreadsheet)</button>}
          {open && <Review app={open} onClose={() => setOpen(null)} onSaved={() => { setOpen(null); load() }} />}
        </section>
      )}
    </div>
  )
}
