import { useState } from 'react'
import { deleteMyAccount, setAiReviewOptOut } from '../lib/account'
import { AI_SUMMARY, CONTENT_SUMMARY } from '../lib/legal'
import { supabase } from '../lib/supabase'
import { useToast } from '../lib/toast'

/** The plain-words AI summary, shown on sign-up and the Terms update screen. */
export function AiSummary({ title = 'How we use AI, in plain words' }: { title?: string }) {
  return (
    <div className="ai-box">
      <h3>{title}</h3>
      <ul className="plain-points">
        {AI_SUMMARY.map(x => <li key={x.b}><b>{x.b}</b> {x.t}</li>)}
      </ul>
    </div>
  )
}

/** Nova and our materials stay in the App, in plain words. Shown on sign-up and the Terms update screen. */
export function ContentSummary({ title = 'Nova and our materials stay with us' }: { title?: string }) {
  return (
    <div className="ai-box">
      <h3>{title}</h3>
      <ul className="plain-points">
        {CONTENT_SUMMARY.map(x => <li key={x.b}><b>{x.b}</b> {x.t}</li>)}
      </ul>
    </div>
  )
}

/** Delete my account: type DELETE to unlock the button. Signs out when done. */
export function DeleteAccount({ userId, compact = false }: { userId: string; compact?: boolean }) {
  const toast = useToast()
  const [open, setOpen] = useState(false)
  const [word, setWord] = useState('')
  const [busy, setBusy] = useState(false)

  async function go() {
    setBusy(true)
    try { await deleteMyAccount(userId); toast('Your account was deleted. Thank you for trying the app.', { kind: 'ok' }) }
    catch (e: any) { toast(e.message, { kind: 'bad' }) }
    finally { setBusy(false) }
  }

  if (!open) return <button className={compact ? 'link-btn' : 'btn ghost'} onClick={() => setOpen(true)}>Delete my account</button>
  return (
    <div className="stack tight-gap" style={{ width: '100%' }}>
      <p className="small"><b>This can't be undone.</b> Your sign-in, profile and bookings are removed right away. If you own a shop, the shop and everything in it (stock, photos, lives, orders, customers and team links) go too. A team member's account goes, but the shop stays with its owner.</p>
      <label>Type DELETE to confirm<input value={word} onChange={e => setWord(e.target.value)} autoCapitalize="characters" autoComplete="off" /></label>
      <div className="row-wrap" style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        <button className="btn danger" disabled={busy || word.trim().toUpperCase() !== 'DELETE'} onClick={go}>{busy ? 'Deleting…' : 'Delete my account for good'}</button>
        <button className="btn ghost" disabled={busy} onClick={() => { setOpen(false); setWord('') }}>Keep my account</button>
      </div>
    </div>
  )
}

/** What happens when someone says "I don't agree": leave (sign out) or delete the account. */
export function DeclinePanel({ userId, onBack }: { userId: string; onBack: () => void }) {
  return (
    <div className="stack" style={{ width: '100%' }}>
      <p className="small">That's okay. Nobody has to use the app. You can't keep using it without agreeing, but you choose what happens next:</p>
      <button className="btn ghost big" onClick={() => supabase.auth.signOut()}>Sign out and leave</button>
      <p className="muted small">Your account stays as it is, unused. Come back and agree any time, or email us to delete it.</p>
      <DeleteAccount userId={userId} />
      <button className="link-btn" onClick={onBack}>Go back and read again</button>
    </div>
  )
}

/** My profile: the AI review switch and Delete my account. */
export function PrivacyAndAccount({ userId, optOut, onChanged }: { userId: string; optOut: boolean; onChanged: () => void }) {
  const toast = useToast()
  const [on, setOn] = useState(optOut)
  const [busy, setBusy] = useState(false)

  async function flip(next: boolean) {
    setBusy(true); setOn(next)
    try { await setAiReviewOptOut(userId, next); toast(next ? 'Your records will be left out of AI reviews' : 'AI reviews may include your records again', { kind: 'ok' }); onChanged() }
    catch (e: any) { setOn(!next); toast(e.message, { kind: 'bad' }) }
    finally { setBusy(false) }
  }

  return (
    <>
      <section className="card stack" id="privacy">
        <h2 style={{ margin: 0 }}>Privacy and AI</h2>
        <p className="muted small">We use Claude, an AI assistant by Anthropic, to build, fix and improve this app. When we do, it may see records stored in the app. You decide whether yours are included.</p>
        <label className="check-row">
          <input type="checkbox" checked={on} disabled={busy} onChange={e => flip(e.target.checked)} />
          <span><b>Keep my data out of AI reviews.</b> We'll leave your account and shop records out when we use AI, and ask you first if a fix truly needs them.</span>
        </label>
        <p className="muted small">The app's code itself is built with AI, so this switch can't change that. Read more in section 9 of the <a href="#/terms">Terms of Use</a> and in the <a href="#/privacy">Privacy Policy</a>.</p>
      </section>
      <section className="card stack danger-card">
        <h2>Delete my account</h2>
        <p className="muted small">Leaving for good? You can delete your account yourself here, any time.</p>
        <DeleteAccount userId={userId} />
      </section>
    </>
  )
}
