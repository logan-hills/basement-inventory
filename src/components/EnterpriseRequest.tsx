import { useState } from 'react'
import Sheet from './Sheet'
import { useSession } from '../lib/session'
import { useSendRequest } from '../lib/requests'
import { ENTERPRISE_MAX, ENTERPRISE_SIZES } from '../lib/plan'

/* Contact sales about an Enterprise account (sharing your own Facebook Page with other sellers).
   The request lands on the Host desk. A Founder host agrees the terms with the seller and turns Enterprise on. */

const HOW_MANY = [
  ...ENTERPRISE_SIZES.map(s => ({ label: `Up to ${s.sellers}`, price: `$${s.month.toFixed(2)} a month` })),
  { label: `More than ${ENTERPRISE_MAX}`, price: 'We\'ll send a quote' },
]

export default function EnterpriseRequest({ onClose, start }: { onClose: () => void; start?: { page: string; more: string } }) {
  const { profile, shop, session } = useSession()
  const send = useSendRequest()
  const [name, setName] = useState(profile?.display_name || shop?.name || '')
  const [email, setEmail] = useState(profile?.email || session?.user.email || '')
  const [phone, setPhone] = useState(profile?.phone || '')
  const [page, setPage] = useState(start?.page ?? '')
  const [sellers, setSellers] = useState('')
  const [more, setMore] = useState(start?.more ?? '')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [sent, setSent] = useState(false)
  const ready = !!name.trim() && !!page.trim() && (/\S+@\S+\.\S+/.test(email) || !!phone.trim())

  async function go() {
    if (!ready) return
    setBusy(true); setErr('')
    const e = await send({
      kind: 'enterprise', name: name.trim(), email: email.trim() || null, phone: phone.trim() || null, best_time: null, hours: null,
      topics: `Page: ${page.trim()}${sellers ? ` · ${sellers} sellers` : ''}`.slice(0, 500),
      details: `Facebook Page: ${page.trim()}\nSellers who would use it: ${sellers || 'not sure yet'}\nSign-in email: ${session?.user.email ?? 'unknown'}${more.trim() ? `\n\n${more.trim()}` : ''}`.slice(0, 4000),
    })
    setBusy(false)
    if (e) setErr(e); else setSent(true)
  }

  return (
    <Sheet open onClose={onClose} title={sent ? 'Message sent!' : 'Contact sales'}>
      {sent ? (
        <div className="stack">
          <div className="pop-banner tone-emerald"><small>✓ Sent to our team</small><b>We'll be in touch</b>
            <span>We'll reach out{email ? ` at ${email}` : ''}{phone ? `${email ? ' or' : ' at'} ${phone}` : ''} to talk about sharing {page}. Once your Enterprise account is on, you can make your first Facebook Live Code.</span></div>
          <button type="button" className="btn gold big" onClick={onClose}>Done</button>
        </div>
      ) : (
        <form className="stack class-form" onSubmit={e => { e.preventDefault(); go() }}>
          <div className="pop-banner"><small>Enterprise</small><b>Share your Facebook Page</b><span>Tell us about your Page and we'll set you up.</span></div>
          <label>Your Facebook Page's name<input value={page} onChange={e => setPage(e.target.value)} maxLength={120} required /></label>
          <fieldset><legend>How many sellers would go live on it?</legend>
            <div className="class-chips">{HOW_MANY.map(h => <button key={h.label} type="button" aria-pressed={sellers === h.label} className={`class-chip${sellers === h.label ? ' on' : ''}`} onClick={() => setSellers(h.label)}><b>{h.label}</b><small>{h.price}</small></button>)}</div>
          </fieldset>
          <label>Your name<input value={name} onChange={e => setName(e.target.value)} autoComplete="name" maxLength={120} required /></label>
          <label>Email<input type="email" value={email} onChange={e => setEmail(e.target.value)} autoComplete="email" maxLength={200} /></label>
          <label>Phone (optional)<input type="tel" value={phone} onChange={e => setPhone(e.target.value)} autoComplete="tel" maxLength={40} /></label>
          <label>Anything else? (optional)<textarea rows={3} value={more} onChange={e => setMore(e.target.value)} /></label>
          {err && <p className="danger-text">{err}</p>}
          <button className="btn gold big" disabled={busy || !ready}>{busy ? 'Sending…' : 'Send to sales'}</button>
        </form>
      )}
    </Sheet>
  )
}
