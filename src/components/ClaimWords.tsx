import { useState } from 'react'
import ListEditor from './ListEditor'
import { ALWAYS_PASS, DEFAULT_BOT_RULES, parseComment, passWords, type BotRules } from '../lib/livebot'

/** Settings > Claim and pass words: how shoppers claim ("DD7384") and pass ("Pass 7384") in live comments. */
export default function ClaimWords({ rules, onChange }: { rules: BotRules; onChange: (next: BotRules) => void }) {
  const [tryText, setTryText] = useState('')
  const lower = (l: string[]) => l.map(w => w.trim().toLowerCase()).filter(Boolean)
  const code = (rules.prefixes?.[0] ?? 'DD').toUpperCase()

  // "Try a comment": any 4-digit number counts as a Live # here, so sellers can test without stock.
  const nums = new Set((tryText.match(/\d{1,4}/g) ?? []).map(n => n.padStart(4, '0')))
  const result = tryText.trim() ? parseComment(tryText, rules, nums) : null
  const said = !result ? '' : result.kind === 'claim'
    ? `Claim on ${result.items.map(i => `#${i.liveNumber}${i.qty > 1 ? ` ×${i.qty}` : ''}`).join(', ')}. First comment wins; later ones wait in line.`
    : result.kind === 'cancel' ? `Pass on ${result.items.map(i => `#${i.liveNumber}`).join(', ')}. The next person in line gets it.`
    : 'Not a claim. The bot leaves this comment alone.'

  return (
    <div className="settings-grid two">
      <section className="card stack">
        <h2>Claim words</h2>
        <p className="muted small">Shoppers type a claim word and the Live #. A space is fine either way: <b>{code}7384</b>, <b>{code} 7384</b> and <b>{code} #7384</b> all claim Live # 7384. Add every word your shoppers use, like DD and Duo.</p>
        <ListEditor items={(rules.prefixes ?? []).map(w => w.toUpperCase())} onChange={prefixes => onChange({ ...rules, prefixes: lower(prefixes) })} placeholder="Add a claim word, like Duo" />
        <h2>Pass words</h2>
        <p className="muted small">When a shopper changes their mind they type <b>Pass 7384</b> or <b>Pass7384</b>. The next person in line gets the piece, in the order they commented. Passes count during the live and <b>after the show</b> on the replay. “{ALWAYS_PASS.join('” and “')}” always work, even if you take them off this list.</p>
        <ListEditor items={rules.cancelWords} onChange={cancelWords => onChange({ ...rules, cancelWords: lower(cancelWords) })} placeholder="Add a pass word, like Cancel" />
      </section>
      <section className="card stack">
        <h2>Other ways to claim</h2>
        <p className="muted small">Words that also mean “I want it” anywhere in the comment, like <b>Sold 7384</b>.</p>
        <ListEditor items={rules.claimWords} onChange={claimWords => onChange({ ...rules, claimWords: lower(claimWords) })} placeholder="Add a word, like Mine" />
        <label className="check-row"><input type="checkbox" checked={rules.plainNumbers} onChange={e => onChange({ ...rules, plainNumbers: e.target.checked })} /> A comment that’s only a Live # (like “7384”) counts as a claim</label>
        <h2>Try a comment</h2>
        <input value={tryText} onChange={e => setTryText(e.target.value)} placeholder={`Type a comment, like ${code}7384 or Pass 7384`} />
        {said && <p className={`small ${result?.kind === 'none' ? 'muted' : 'gold strong'}`} role="status">{said}</p>}
        <p className="muted small">Private by design: the bot only reads comments. It never answers on the live, and only you and your team see who claimed, who’s in line and who passed. Pass words right now: {passWords(rules).join(', ')}.</p>
        <button className="link-btn self-start" onClick={() => onChange({ ...DEFAULT_BOT_RULES, message: rules.message })}>Reset to DD, Duo and Pass</button>
      </section>
    </div>
  )
}
