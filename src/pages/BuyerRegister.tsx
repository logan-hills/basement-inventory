import { useEffect, useState, type FormEvent } from 'react'
import { useParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'

/**
 * The shopper's registration form (Logan, Dec 18 2026). Public, no sign-in.
 *   #/r/<token>  their own link, sent privately in Messenger when they comment REGISTER on a live
 *   #/join/<code> a shop's own store link, shared anywhere
 * What they type is saved only in that one seller's Customers (supabase/functions/buyer-register).
 */
type Form = { first_name: string; last_name: string; email: string; phone: string; address1: string; address2: string; city: string; state: string; zip: string }
const EMPTY: Form = { first_name: '', last_name: '', email: '', phone: '', address1: '', address2: '', city: '', state: '', zip: '' }

export default function BuyerRegister({ kind }: { kind: 'token' | 'store' }) {
  const { code = '' } = useParams()
  const key = kind === 'token' ? { t: code } : { s: code }
  const [shop, setShop] = useState<string | null>(null)
  const [err, setErr] = useState('')
  const [f, setF] = useState<Form>(EMPTY)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)
  const [again, setAgain] = useState(false)

  useEffect(() => {
    supabase.functions.invoke('buyer-register', { body: { action: 'info', ...key } }).then(({ data, error }) => {
      if (error || data?.error) { setErr(data?.error ?? 'This link isn’t working right now. Please try again in a minute.'); return }
      setShop(data.shop)
      if (data.saved) { setF({ ...EMPTY, ...data.saved }); setAgain(true) }
      else if (data.fb_name) {
        const [first, ...rest] = String(data.fb_name).trim().split(/\s+/)
        setF(x => ({ ...x, first_name: first ?? '', last_name: rest.join(' ') }))
      }
    })
  }, [code]) // eslint-disable-line react-hooks/exhaustive-deps

  const set = (k: keyof Form) => (e: { target: { value: string } }) => setF(x => ({ ...x, [k]: e.target.value }))

  async function save(e: FormEvent) {
    e.preventDefault()
    setBusy(true); setErr('')
    const { data, error } = await supabase.functions.invoke('buyer-register', { body: { ...key, ...f } })
    setBusy(false)
    if (error || data?.error) { setErr(data?.error ?? 'That didn’t save. Please check your details and try again.'); return }
    setDone(true)
  }

  return (
    <main className="rules-page">
      <div className="rules-sheet card reg-sheet">
        {done ? (
          <>
            <h1>🎉 You’re registered!</h1>
            <p>Thank you, {f.first_name}! <b>{shop}</b> has your details now, so your orders can ship straight to you.</p>
            <p className="muted">Only {shop} can see what you typed. Need to fix something later? Open this same link again.</p>
            <p>Now go claim your favorites on the live. 💛</p>
          </>
        ) : shop === null ? (
          err ? <><h1>Hmm…</h1><p>{err}</p></> : <p className="muted">Loading…</p>
        ) : (
          <form className="stack cust-form" onSubmit={save}>
            <h1>👑 Register with {shop}</h1>
            <p className="muted">{again ? 'Here’s what we have for you. Change anything and tap Save.' : 'About a minute. This is how your orders find you.'} Only {shop} sees this.</p>
            <fieldset className="cust-group">
              <legend>Your name</legend>
              <div className="cust-two">
                <label>First name<input required value={f.first_name} onChange={set('first_name')} autoComplete="given-name" autoCapitalize="words" /></label>
                <label>Last name<input required value={f.last_name} onChange={set('last_name')} autoComplete="family-name" autoCapitalize="words" /></label>
              </div>
            </fieldset>
            <fieldset className="cust-group">
              <legend>Ship to</legend>
              <label>Street address<input required value={f.address1} onChange={set('address1')} autoComplete="address-line1" /></label>
              <label>Apt, suite or unit <span className="muted small">(if any)</span><input value={f.address2} onChange={set('address2')} autoComplete="address-line2" /></label>
              <div className="cust-three">
                <label>City<input required value={f.city} onChange={set('city')} autoComplete="address-level2" autoCapitalize="words" /></label>
                <label>State<input required value={f.state} onChange={set('state')} maxLength={20} autoComplete="address-level1" autoCapitalize="characters" placeholder="PA" /></label>
                <label>ZIP<input required value={f.zip} onChange={set('zip')} inputMode="numeric" autoComplete="postal-code" /></label>
              </div>
            </fieldset>
            <fieldset className="cust-group">
              <legend>Reach you</legend>
              <label>Email <span className="muted small">(for your invoice)</span><input required type="email" value={f.email} onChange={set('email')} inputMode="email" autoComplete="email" autoCapitalize="none" /></label>
              <label>Phone <span className="muted small">(optional)</span><input type="tel" value={f.phone} onChange={set('phone')} inputMode="tel" autoComplete="tel" /></label>
            </fieldset>
            {err && <p className="danger-text">{err}</p>}
            <button className="btn gold big" disabled={busy}>{busy ? 'Saving…' : 'Save my details'}</button>
            <p className="muted small">By saving, you agree that {shop} may use these details to ship and invoice your orders. They are never shown to other shoppers or other shops. <a href="privacy.html" target="_blank" rel="noreferrer">Privacy</a></p>
          </form>
        )}
      </div>
    </main>
  )
}
