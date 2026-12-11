import { useState } from 'react'
import Sheet from './Sheet'
import { NovaSays } from './Nova'
import { useSession } from '../lib/session'
import { ONBOARDING_FEE } from '../lib/plan'
import { ORIENTATION_LINK, requestOrientation, type OrientationResult } from '../lib/orientation'

/** Sign up for the optional 2-hour orientation. A Dynamic Dazzle code makes it free; otherwise it's a one-time $99. */
export default function OrientationSignup({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { session, profile } = useSession()
  const [name, setName] = useState(profile?.display_name ?? '')
  const [email, setEmail] = useState(profile?.email ?? session?.user.email ?? '')
  const [phone, setPhone] = useState(profile?.phone ?? '')
  const [when, setWhen] = useState<'Daytime' | 'Evening'>('Daytime')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [done, setDone] = useState<Extract<OrientationResult, 'free' | 'paid'> | null>(null)

  async function send() {
    setBusy(true); setErr('')
    const r = await requestOrientation({ name, email, phone, bestTime: when, code })
    setBusy(false)
    if (typeof r === 'object') { setErr(r.error); return }
    if (r === 'wrong_code') { setErr('That code didn\'t match. Check it with the Dynamic Dazzle team, or leave it blank to sign up for the paid orientation.'); return }
    if (r === 'too_many_tries') { setErr('Too many tries today. Please try the code again tomorrow, or leave it blank to sign up now.'); return }
    setDone(r)
  }

  function close() { setDone(null); setErr(''); setCode(''); onClose() }

  return (
    <Sheet open={open} onClose={close} title="Orientation with a real person">
      {done ? (
        <div className="stack">
          {done === 'free'
            ? <NovaSays mood="wink">You're in, and it's free with your Dynamic Dazzle code! The team will reach out by {when === 'Daytime' ? 'day' : 'evening'} to set your time.</NovaSays>
            : <NovaSays mood="wink">You're signed up! Orientation is a one-time ${ONBOARDING_FEE}. {ORIENTATION_LINK ? 'Pay below and the team will reach out to set your time.' : 'The team will message you to take payment and set your time.'}</NovaSays>}
          {done === 'paid' && ORIENTATION_LINK && <a className="btn primary" href={ORIENTATION_LINK} target="_blank" rel="noreferrer">Pay ${ONBOARDING_FEE} with Square</a>}
          <button type="button" className="btn ghost" onClick={close}>Close</button>
        </div>
      ) : (
        <div className="stack">
          <p className="muted">Orientation is optional, but it's the fastest way to get set up right. In 2 hours, a real person sets up your shop with you, walks through your first live and answers your questions. It's a one-time ${ONBOARDING_FEE}, free when you pay yearly for Crown or Empire.</p>
          <label>Your name<input value={name} onChange={e => setName(e.target.value)} autoComplete="name" /></label>
          <label>Email<input type="email" value={email} onChange={e => setEmail(e.target.value)} autoComplete="email" /></label>
          <label>Phone <small className="muted">optional</small><input type="tel" value={phone} onChange={e => setPhone(e.target.value)} autoComplete="tel" /></label>
          <div className="stack tight-gap"><span className="small">Best time to reach you</span>
            <div className="row-gap">{(['Daytime', 'Evening'] as const).map(w => <button key={w} type="button" className={`btn ${when === w ? 'gold' : 'ghost'} small`} aria-pressed={when === w} onClick={() => setWhen(w)}>{w}</button>)}</div></div>
          <label>Dynamic Dazzle code <small className="muted">optional: makes orientation free</small>
            <input value={code} onChange={e => { setCode(e.target.value); setErr('') }} autoCapitalize="characters" autoComplete="off" spellCheck={false} placeholder="Leave blank if you don't have one" /></label>
          {err && <p className="danger-text">{err}</p>}
          <button type="button" className="btn primary" disabled={busy || !name.trim() || !/\S+@\S+\.\S+/.test(email)} onClick={send}>{busy ? 'Signing you up…' : code.trim() ? 'Sign up with my code' : `Sign up ($${ONBOARDING_FEE})`}</button>
        </div>
      )}
    </Sheet>
  )
}
