import { useState } from 'react'
import { TERMS_VERSION } from '../lib/profile'
import { useSession } from '../lib/session'
import { supabase } from '../lib/supabase'
import { useToast } from '../lib/toast'
import { LEGAL_UPDATED } from '../lib/legal'
import { AiSummary, ContentSummary, DeclinePanel } from './AccountChoices'

/**
 * Shown once to existing members when the Terms change in an important way. They must agree
 * before using the App again (saved with the version and the time), or choose "I don't agree"
 * and sign out or delete their account.
 */
export default function TermsUpdate() {
  const { session, refreshProfile } = useSession()
  const toast = useToast()
  const [agree, setAgree] = useState(false)
  const [busy, setBusy] = useState(false)
  const [decline, setDecline] = useState(false)

  async function accept() {
    if (!session) return
    setBusy(true)
    const { error } = await supabase.from('profiles').update({ terms_version: TERMS_VERSION, terms_accepted_at: new Date().toISOString() }).eq('user_id', session.user.id)
    setBusy(false)
    if (error) return toast(error.message, { kind: 'bad' })
    await refreshProfile()
  }

  return (
    <div className="gate-backdrop" role="dialog" aria-modal="true" aria-labelledby="terms-update-title">
      <div className="gate-panel">
        <div className="gate-scroll">
          <span className="gate-crown" aria-hidden="true">👑</span>
          <span className="eyebrow">Terms of Use update · {LEGAL_UPDATED}</span>
          <h2 id="terms-update-title">Please review our updated Terms</h2>
          <div className="gate-intro">
            <p>We added a promise that keeps Nova and our private materials safe. Read the short version, open the full Terms if you like, then choose.</p>
          </div>
          <ContentSummary title="What's new: Nova and our materials stay with us" />
          <AiSummary title="Still true: how we use AI" />
          <p className="muted small">Everything else you agreed to before still stands: your shop stays private, you run your own sales and giveaways, and the app belongs to LaVerne Quarles, Dynamic Dazzle Bargain Basement.</p>
          <p className="small" style={{ textAlign: 'center' }}>Read the full <a href="#/terms" target="_blank" rel="noreferrer">Terms of Use</a> (section 9 is about AI, section 10 about Nova and our materials) and <a href="#/privacy" target="_blank" rel="noreferrer">Privacy Policy</a>.</p>
        </div>
        <div className="gate-actions">
          {decline && session ? <DeclinePanel userId={session.user.id} onBack={() => setDecline(false)} /> : <>
            <label className="check-row">
              <input type="checkbox" checked={agree} onChange={e => setAgree(e.target.checked)} />
              <span>I have read and agree to the updated Terms of Use and Privacy Policy, including that the App is built and updated with AI (Claude), which may review the system and the seller and customer data stored in it as described in section 9, and that I will not republish, distribute, post, sell or share the App's private materials, especially Nova, the lessons and courses, the Queen's content, templates and designs, as described in section 10.</span>
            </label>
            <div className="row-wrap">
              <button className="btn gold big" disabled={!agree || busy} onClick={accept}>{busy ? 'Saving…' : 'I agree'}</button>
              <button className="btn ghost big" disabled={busy} onClick={() => setDecline(true)}>I don't agree</button>
            </div>
            <span className="muted small">Agreeing saves today's date with your account.</span>
          </>}
        </div>
      </div>
    </div>
  )
}
