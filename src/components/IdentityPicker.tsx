import { useState } from 'react'
import { Link } from 'react-router-dom'
import { IDENTITY_CHOICES, hello, rememberIdentity, useIdentity, type Identity } from '../lib/identity'
import { saveProfile } from '../lib/profile'
import { useSession } from '../lib/session'
import { useToast } from '../lib/toast'

/** Big tap chips: Woman, Man, Non-binary, Prefer not to say. Tap the picked one again to clear it. */
export function IdentityChips({ value, onChange }: { value: Identity | null; onChange: (v: Identity | null) => void }) {
  return (
    <div className="chip-list" role="group" aria-label="How should we greet you?">
      {IDENTITY_CHOICES.map(c => (
        <button key={c.value} type="button" className={`chip${value === c.value ? ' on' : ''}`} aria-pressed={value === c.value}
          onClick={() => onChange(value === c.value ? null : c.value)}>{c.label}</button>
      ))}
    </div>
  )
}

/** The profile field: question, chips, and a plain note on what it does and who sees it. */
export function IdentityField({ value, onChange }: { value: Identity | null; onChange: (v: Identity | null) => void }) {
  return (
    <div className="stack tight-gap">
      <span className="field-label">How should we greet you? <span className="muted small">(optional)</span></span>
      <IdentityChips value={value} onChange={onChange} />
      <p className="muted small">
        {value ? <>We'll say "{hello('Good morning', value)}." </> : <>Skip it and we'll simply say "Good morning." </>}
        Only you see this. It's never shown to other sellers.
      </p>
    </div>
  )
}

const DISMISS = 'novascan-identity-asked'

/** One-time, gentle ask on Home for people who joined before the question existed. */
export function IdentityNudge() {
  const { session, profile, refreshProfile } = useSession()
  const current = useIdentity()
  const toast = useToast()
  const [hidden, setHidden] = useState(() => { try { return !!localStorage.getItem(DISMISS) } catch { return false } })
  if (!session || !profile || current || hidden) return null

  function close() { try { localStorage.setItem(DISMISS, '1') } catch { /* private mode */ } setHidden(true) }

  async function choose(v: Identity | null) {
    if (!v || !session) return
    rememberIdentity(v)
    close()
    try { await saveProfile({ user_id: session.user.id, identity: v }); await refreshProfile() } catch { /* kept locally */ }
    toast(`Got it. ${hello('Welcome back', v)}!`, { kind: 'ok' })
  }

  return (
    <div className="card identity-nudge stack tight-gap" role="region" aria-label="How should we greet you?">
      <b>Quick question: how should we greet you?</b>
      <span className="muted small">Totally optional. Only you see it, and you can change it any time in <Link to="/profile">My profile</Link>.</span>
      <IdentityChips value={null} onChange={choose} />
      <button type="button" className="link-btn self-start" onClick={close}>Not now</button>
    </div>
  )
}
