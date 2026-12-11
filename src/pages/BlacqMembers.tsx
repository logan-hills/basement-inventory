import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import Icon from '../components/Icon'
import Sheet from '../components/Sheet'
import { useIsPlatformOwner } from '../lib/orientation'
import { BLACQ_PAGE_URL, blacqAddress, blacqCsv, deleteBlacq, blacqPreviewUrl, getBlacqContent, inviteBlacq, listBlacqApplications, reviewBlacq, setBlacqContent, type BlacqApplication, type BlacqContent, type BlacqDeal, type BlacqStatus } from '../lib/blacq'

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
  const [invited, setInvited] = useState(app.invited_at ?? null)
  const [note, setNote] = useState('')
  const invite = async () => {
    setBusy(true); setErr(''); setNote('')
    // Save the decision first, so a freshly approved member can be invited in one go.
    const e1 = status !== app.status || (notes || '') !== (app.notes ?? '') ? await reviewBlacq(app.id, status, notes) : null
    const e2 = e1 ?? await inviteBlacq(app.id)
    setBusy(false)
    if (e2) setErr(e2); else { setInvited(new Date().toISOString()); setNote(`Invite sent to ${app.email}. Its Create my password button works for 7 days.`) }
  }
  const day = (d?: string | null) => d ? new Date(d).toLocaleDateString() : null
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
        {status === 'approved' && (
          <div className="card stack tight-gap">
            <span className="eyebrow">VIP Blacq Access sign-in</span>
            <p style={{ margin: 0 }}>{invited ? `Invite sent ${day(invited)}.` : 'Not invited yet.'}{app.password_set_at ? ' Password made.' : invited ? ' No password yet.' : ''}{app.last_sign_in_at ? ` Last signed in ${day(app.last_sign_in_at)}.` : ''}</p>
            <p className="muted small" style={{ margin: 0 }}>The invite emails a welcome with a Create my password button. After that she signs in on the VIP Blacq Access page with her email and password (Reset password if she forgets). There is no "create account".</p>
            <button type="button" className="btn gold" disabled={busy} onClick={invite}><Icon name="sparkle" size={18} />{invited ? 'Send the invite again' : 'Send VIP invite'}</button>
            {note && <p className="ok-text" role="status" style={{ margin: 0 }}>{note}</p>}
          </div>
        )}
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

/** Opens the members lounge in preview mode (owner only). The tab opens first so phones don't block it. */
function PreviewLounge() {
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  async function open() {
    setBusy(true); setMsg('')
    const w = window.open('', '_blank')
    const r = await blacqPreviewUrl()
    setBusy(false)
    if (r.url) { if (w) w.location.href = r.url; else window.location.href = r.url }
    else { w?.close(); setMsg(r.error ?? 'Preview could not open.') }
  }
  return (<>
    <button type="button" className="btn gold" disabled={busy} onClick={open}><Icon name="sparkle" size={18} />{busy ? 'Opening…' : 'Preview the members lounge'}</button>
    {msg && <p className="error" role="alert">{msg}</p>}
  </>)
}

const EMPTY_DEAL: BlacqDeal = { title: '', detail: '', price: '', link: '', image: '' }

/** What signed-in members see on the VIP Blacq Access page: welcome, this quarter's code, members-only deals. */
function MembersSee() {
  const [c, setC] = useState<BlacqContent | null>(null)
  const [err, setErr] = useState('')
  const [saved, setSaved] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => { getBlacqContent().then(r => { setC(r.content ? { ...r.content, deals: r.content.deals ?? [] } : null); setErr(r.error ?? '') }) }, [])
  if (!c) return err ? <section className="card stack"><h2>What members see</h2><p className="muted">{err}</p></section> : null
  const deal = (i: number, k: keyof BlacqDeal, v: string) => setC({ ...c, deals: c.deals.map((d, j) => j === i ? { ...d, [k]: v } : d) })
  const save = async () => { setBusy(true); setSaved(''); const e = await setBlacqContent(c); setBusy(false); if (e) setErr(e); else { setErr(''); setSaved('Saved. Members see it the next time they open the VIP page.') } }
  return (
    <section className="card stack" aria-label="What members see">
      <div><span className="eyebrow">Only signed-in members see this</span><h2>What members see</h2></div>
      <label>Welcome message<textarea value={c.welcome} onChange={e => setC({ ...c, welcome: e.target.value })} rows={3} maxLength={1500} /></label>
      <label>This quarter's coupon code<input value={c.coupon_code ?? ''} onChange={e => setC({ ...c, coupon_code: e.target.value })} maxLength={60} placeholder="For example BLACQWINTER" /></label>
      <label>Coupon details<textarea value={c.coupon_note} onChange={e => setC({ ...c, coupon_note: e.target.value })} rows={3} maxLength={1000} /></label>
      <span className="eyebrow">Members-only deals</span>
      {c.deals.length === 0 && <p className="muted">No deals yet. Add one for your members.</p>}
      {c.deals.map((d, i) => (
        <div key={i} className="card stack tight-gap">
          <label>Name<input value={d.title} onChange={e => deal(i, 'title', e.target.value)} maxLength={120} placeholder="Gold chain set" /></label>
          <label>Price<input value={d.price} onChange={e => deal(i, 'price', e.target.value)} maxLength={40} placeholder="$25 (members only)" /></label>
          <label>Details<textarea value={d.detail} onChange={e => deal(i, 'detail', e.target.value)} rows={2} maxLength={600} /></label>
          <label>Link (optional)<input value={d.link} onChange={e => deal(i, 'link', e.target.value)} maxLength={500} placeholder="https://dynamicdazzle.com/shop/..." /></label>
          <label>Picture link (optional)<input value={d.image} onChange={e => deal(i, 'image', e.target.value)} maxLength={500} placeholder="https://..." /></label>
          <button type="button" className="btn ghost" onClick={() => setC({ ...c, deals: c.deals.filter((_, j) => j !== i) })}>Remove this deal</button>
        </div>
      ))}
      {c.deals.length < 40 && <button type="button" className="btn ghost" onClick={() => setC({ ...c, deals: [...c.deals, { ...EMPTY_DEAL }] })}>Add a deal</button>}
      {err && <p className="error">{err}</p>}
      {saved && <p className="ok-text" role="status">{saved}</p>}
      <button type="button" className="btn gold" disabled={busy} onClick={save}>Save what members see</button>
    </section>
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
        <p>Shoppers apply on our website for the Blacq Membership. Read each application, then approve, waitlist or decline it. Approved members get a VIP invite by email, sign in on the VIP Blacq Access page, and can claim pieces you put in the VIP store. It's invite only, with no "create account".</p>
        <div className="row-gap">
          <a className="btn glass" href={BLACQ_PAGE_URL} target="_blank" rel="noopener noreferrer"><Icon name="sparkle" size={18} />See the application page</a>
          <Link className="btn glass" to="/lessons/blacq">How to run the membership</Link>
          {owner && <PreviewLounge />}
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
                    <span className="muted">{a.city}, {a.state} · {new Date(a.created_at).toLocaleDateString()} · {statusLabel(a.status)}{a.status === 'approved' ? (a.invited_at ? ' · invited' : ' · not invited yet') : ''}</span></div>
                  <Icon name="arrow" size={18} />
                </button>
              ))}
            </div>
          )}
          {!!list?.length && <button type="button" className="btn ghost" onClick={() => download(shown)}><Icon name="download" size={18} />Download this list (spreadsheet)</button>}
          {open && <Review app={open} onClose={() => { setOpen(null); load() }} onSaved={() => { setOpen(null); load() }} />}
        </section>
      )}
      {owner && <MembersSee />}
    </div>
  )
}
