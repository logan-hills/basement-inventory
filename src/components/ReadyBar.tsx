import { Link } from 'react-router-dom'
import { READY_STEPS, stepNumber, type ReadyKey } from '../lib/ready'

/** The thin "Step 2 of 6" bar on top of each Get ready screen, with a way back to all the steps. */
export default function ReadyBar({ liveId, step, onNext }: { liveId: string; step: ReadyKey; onNext?: () => void }) {
  const n = stepNumber(step)
  const next = READY_STEPS[n]
  return (
    <div className="ready-bar no-print">
      <Link to={`/lives/${liveId}/ready`} className="ready-bar-back">‹ All steps</Link>
      <div className="ready-bar-mid">
        <span className="ready-dots" aria-hidden>{READY_STEPS.map((s, i) => <i key={s.key} className={i + 1 < n ? 'past' : i + 1 === n ? 'now' : ''} />)}</span>
        <b>Step {n} of {READY_STEPS.length}: {READY_STEPS[n - 1].title}</b>
      </div>
      {next && (onNext
        ? <button className="btn gold small" onClick={onNext}>Next: {next.short} ›</button>
        : <Link className="btn gold small" to={`/lives/${liveId}/ready`}>Next: {next.short} ›</Link>)}
    </div>
  )
}
