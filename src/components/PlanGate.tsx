import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { NovaSays } from './Nova'
import { useSession } from '../lib/session'
import { can, FEATURE_NAMES, FEATURE_PLAN, PLAN_NAMES, PRICES, type Feature, type PaidPlan } from '../lib/plan'

/** Shows the page when the shop's plan includes the feature; otherwise a friendly "this comes with" card. */
export default function PlanGate({ need, children }: { need: Feature; children: ReactNode }) {
  const { shop } = useSession()
  if (can(shop?.plan, need)) return <>{children}</>
  return <Upgrade need={need} />
}

/** The "this comes with" card: what the tool is, which plan has it, its price and a way to the Plans page. */
export function Upgrade({ need }: { need: Feature }) {
  const { shop, isTeam } = useSession()
  const plan = FEATURE_PLAN[need] as PaidPlan
  const price = PRICES[plan]?.month
  return (
    <div className="stack wide-gap">
      <div className="card stack upgrade-card">
        <span className="eyebrow">Comes with {PLAN_NAMES[plan]}</span>
        <h1>{FEATURE_NAMES[need]}</h1>
        <NovaSays mood="wink">
          {isTeam
            ? `This part isn't on ${shop?.name ?? 'your shop'}'s plan yet. Ask the shop owner if they'd like to add it.`
            : `This comes with the ${PLAN_NAMES[plan]} plan${price ? ` ($${price.toFixed(2)} a month)` : ''} and every plan above it. You're on ${PLAN_NAMES[shop?.plan ?? 'stream']} right now. Everything you've already saved stays right where it is.`}
        </NovaSays>
        {!isTeam && <div className="row wrap"><Link className="btn primary" to="/plans">See plans</Link><Link className="btn ghost" to="/">Back to Home</Link></div>}
      </div>
    </div>
  )
}
