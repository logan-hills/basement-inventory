import { Link } from 'react-router-dom'
import { NovaSays } from './Nova'
import novaLaverne from '../assets/nova-laverne.webp'
import { PLAN_NAMES, PRICES } from '../lib/plan'
import { COURSES } from '../lessons'
import { useSession } from '../lib/session'

/** Shown in place of Dazzle University's business courses on plans below Empire.
 *  Orientation (every app lesson, live classes, coaching, certificates, Resource desk) stays open on every plan. `inline` = inside the University page. */
export default function AcademyLocked({ inline }: { inline?: boolean }) {
  const { shop } = useSession()
  return (
    <div className={inline ? 'stack' : 'stack wide-gap lesson-player'}>
      <div className="academy-lock card">
        <img className="lock-art" src={novaLaverne} alt="Nova the handbag with LaVerne" />
        <span className="cert-kicker">Dazzle University business school</span>
        <h1>Learn from Nova, grow your empire</h1>
        <NovaSays mood="wink">I'd love to teach you! The business courses come with the {PLAN_NAMES.empire} plan (${PRICES.empire.month.toFixed(2)} a month). They're the Queen's tips and tricks: what worked for her and what didn't, from getting organized to pricing and marketing, plus strategic planning, making it official, taxes, branding, social media, AI and keeping customers. You're on {PLAN_NAMES[shop?.plan ?? 'stream']}, so all of Orientation is already yours: every app lesson, the live classes and 1:1 coaching.</NovaSays>
        <ul className="lesson-points">
          <li>{COURSES.length} business courses with workbooks and certificates, built on trusted sources</li>
          <li>The Queen's own lessons on what worked, and what didn't</li>
          <li>Course and school certificates to share on Facebook</li>
        </ul>
        <div className="row wrap">
          <Link className="btn primary" to="/plans">See plans</Link>
          {!inline && <Link className="btn ghost" to="/lessons?tab=orientation">Go to Orientation</Link>}
        </div>
      </div>
    </div>
  )
}
