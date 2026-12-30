import { money } from '../lib/data'
import { shortTier, TIERS, type lineup, type TierKey } from '../lib/pickItems'

const NUDGE: Record<TierKey, string> = {
  open: 'Light on door-openers. A few pieces under $10 get everyone claiming early.',
  core: 'Light on core pieces. $10 to $25 is where most of the money comes from.',
  show: 'No showstoppers yet? Add one or two wow pieces for when the room is full.',
}

/** Tonight's table at a glance: how many pieces, what they bring in, and whether there's something for every wallet. */
export default function LineupCard({ table, theme, already, onTier }: { table: ReturnType<typeof lineup>; theme: string; already: number; onTier: (t: TierKey) => void }) {
  const { n, free, total, pieces, priced } = table
  const low = shortTier(n, theme)
  return (
    <div className="card pick-lineup">
      <div className="row-between"><span className="eyebrow">Tonight's table</span>{already > 0 && <span className="muted small">{already} already added</span>}</div>
      <div className="pick-lineup-top"><b>{pieces.toLocaleString()} <small>piece{pieces === 1 ? '' : 's'}</small></b><span className="gold">{money(total)}<small> if it all sells</small></span></div>
      <div className="pick-mix" aria-hidden="true">{priced > 0 && TIERS.map(t => n[t.key] > 0 && <i key={t.key} className={`mix-${t.key}`} style={{ flexGrow: n[t.key] }} />)}</div>
      <div className="pick-tiers">
        {TIERS.map(t => (
          <button key={t.key} type="button" className={low === t.key ? 'low' : ''} onClick={() => onTier(t.key)} aria-label={`${t.title}, ${t.range}: ${n[t.key]} picked. Show these`}>
            <span><i className={`mix-${t.key}`} />{t.title}</span><small>{t.range}</small><b>{n[t.key]}</b>
          </button>
        ))}
      </div>
      {free > 0 && <span className="muted small">Plus {free} free piece{free === 1 ? '' : 's'} (#100)</span>}
      <p className={`small pick-nudge${low ? '' : ' calm'}`}>{low ? NUDGE[low] : priced >= 10 ? '✓ A nice mix for every wallet.' : 'Tap a price range to shop it.'}</p>
    </div>
  )
}
