import { useState } from 'react'
import { Link } from 'react-router-dom'
import Sheet from './Sheet'
import { NovaSays } from './Nova'
import { useSession } from '../lib/session'
import { useSendRequest } from '../lib/requests'
import { appleBilling } from '../lib/appStore'
import { can, PLAN_NAMES, WALL_DROPS_PRICE } from '../lib/plan'

/* Asking for the wall drops add-on. The request lands on the Host desk, where a host turns it on. */

export function AskForWallDrops({ onClose }: { onClose: () => void }) {
  const { profile, shop, session } = useSession()
  const send = useSendRequest()
  const [email, setEmail] = useState(profile?.email || session?.user.email || '')
  const [phone, setPhone] = useState(profile?.phone || '')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [sent, setSent] = useState(false)
  async function go() {
    setBusy(true); setErr('')
    const e = await send({
      kind: 'walldrops', name: (profile?.display_name || shop?.name || 'A seller').trim(), email: email.trim() || null, phone: phone.trim() || null, best_time: null, hours: null,
      topics: `On ${PLAN_NAMES[shop?.plan ?? 'stream']}`, details: `Wants the wall drops add-on.\nSign-in email: ${session?.user.email ?? 'unknown'}`,
    })
    setBusy(false)
    if (e) setErr(e); else setSent(true)
  }
  return (
    <Sheet open onClose={onClose} title={sent ? 'Message sent!' : 'Add wall drops'}>
      {sent ? (
        <div className="stack">
          <div className="pop-banner tone-emerald"><small>✓ Sent to our team</small><b>We'll be in touch</b><span>Once wall drops is on for your shop, it opens right here under Lives.</span></div>
          <button type="button" className="btn gold big" onClick={onClose}>Done</button>
        </div>
      ) : (
        <form className="stack class-form" onSubmit={e => { e.preventDefault(); go() }}>
          <p>Tell us where to reach you, and our team will turn it on with you.</p>
          <label>Email<input type="email" value={email} onChange={e => setEmail(e.target.value)} autoComplete="email" maxLength={200} /></label>
          <label>Phone (optional)<input type="tel" value={phone} onChange={e => setPhone(e.target.value)} autoComplete="tel" maxLength={40} /></label>
          {err && <p className="danger-text">{err}</p>}
          <button className="btn gold big" disabled={busy || !(/\S+@\S+\.\S+/.test(email) || phone.trim())}>{busy ? 'Sending…' : 'Ask to add it'}</button>
        </form>
      )}
    </Sheet>
  )
}

/** Shown instead of the wall drops pages when the shop doesn't have the add-on. */
export default function WallDropsOffer() {
  const { shop, isTeam } = useSession()
  const [ask, setAsk] = useState(false)
  // Prices of things sold outside the App Store stay off the iPhone app.
  const apple = appleBilling(), ready = can(shop?.plan, 'inventory')
  return (
    <div className="stack wide-gap">
      <div className="card stack upgrade-card">
        <span className="eyebrow">Add-on</span>
        <h1>Wall drops</h1>
        <p className="big-text">Sell from your Facebook posts, no live needed.</p>
        <ul className="enterprise-list">
          <li>Pick pieces from your stock and NovaScan posts them on the Page for you</li>
          <li>Shoppers claim in the comments, first come, first served</li>
          <li>Claims turn into orders for Pick and pack, with {PLAN_NAMES.crown} or higher</li>
        </ul>
        {!apple && <p><b className="big-text gold">${WALL_DROPS_PRICE.toFixed(2)}</b> a month, on top of {PLAN_NAMES.gem} or higher. Those plans come with the two things wall drops needs: the comment bot and Stock.</p>}
        <div className="wall-offer-nova"><NovaSays mood="wink">
          {isTeam ? `Wall drops isn't on for ${shop?.name ?? 'this shop'} yet. Ask the shop owner if they'd like to add it.`
            : ready ? 'Ask for it here and our team will turn it on with you.'
            : can(shop?.plan, 'bot') ? `You already have the comment bot. Wall drops also posts pieces straight from Stock, so it needs the ${PLAN_NAMES.gem} plan or higher first.`
            : `Wall drops needs the comment bot to read the claims, and Stock to pick pieces from. You get both with the ${PLAN_NAMES.gem} plan or higher.`}
        </NovaSays></div>
        {!isTeam && <div className="row-gap">
          {ready ? <button type="button" className="btn gold big" onClick={() => setAsk(true)}>Ask to add it</button> : <Link className="btn primary" to="/plans">See plans</Link>}
          <Link className="btn ghost" to="/planner">Back to Lives</Link>
        </div>}
      </div>
      {ask && <AskForWallDrops onClose={() => setAsk(false)} />}
    </div>
  )
}
