import { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { giveawayRules, type PublicShow } from '../lib/giveaway'
import type { RoomRules } from '../lib/streamBanner'

/**
 * The room rules as a small page shoppers open from the link in the live's description (or a pinned comment).
 * Public, no sign-in. A Facebook video itself can't be tapped, so this is the "tap to read, then close" version.
 */
export default function RulesPage() {
  const { token = '' } = useParams()
  const [rules, setRules] = useState<RoomRules | null | undefined>(undefined)
  const [gift, setGift] = useState<{ title: string; lines: string[] } | null>(null)
  const [closed, setClosed] = useState(false)
  useEffect(() => {
    supabase.rpc('stream_state', { p_token: token }).then(
      ({ data }) => setRules(((data as { rules?: RoomRules | null } | null)?.rules) ?? null),
      () => setRules(null),
    )
    // The giveaway that's up right now, if viewers can enter it.
    supabase.rpc('giveaway_state', { p_token: token }).then(({ data }) => setGift(data ? giveawayRules(data as PublicShow) : null), () => null)
  }, [token])

  function close() {
    window.close()
    // Pages opened from Facebook can't always close themselves: go back, or say so.
    setTimeout(() => { if (history.length > 1) history.back(); else setClosed(true) }, 150)
  }

  const lines = (rules?.lines ?? []).filter(Boolean)
  return (
    <main className="rules-page">
      <div className="rules-sheet card">
        <button type="button" className="rules-close" onClick={close} aria-label="Close the rules">✕</button>
        {closed ? (
          <p className="muted">All set! Close this page to go back to the live. 💛</p>
        ) : rules === undefined ? (
          <p className="muted">Loading the rules…</p>
        ) : !lines.length && !gift ? (
          <p className="muted">This shop hasn’t posted its room rules yet. Ask in the live comments!</p>
        ) : (
          <>
            {gift && <>
              <h1>🎁 Giveaway rules</h1>
              <ul className="rules-list">{gift.lines.map((l, i) => <li key={i}>{l}</li>)}</ul>
            </>}
            {lines.length > 0 && <>
              <h1>📝 {rules?.title || 'Room rules'}</h1>
              <ol className="rules-list">{lines.map((l, i) => <li key={i}>{l}</li>)}</ol>
            </>}
            <p className="rules-hint">New here? Comment <b>REGISTER</b> on the live and we’ll set you up in a private message.</p>
            <button type="button" className="btn gold big" onClick={close}>Got it, back to the live</button>
          </>
        )}
      </div>
    </main>
  )
}
