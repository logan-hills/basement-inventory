import { Link } from 'react-router-dom'
import { NovaSays } from './Nova'
import novaLaverne from '../assets/nova-laverne.webp'
import { PLAN_NAMES, PRICES } from '../lib/plan'
import { COURSES } from '../lessons'
import { useSession } from '../lib/session'

/** Shown in place of Dazzle University's business courses, certificates and Resource desk on plans below Empire.
 *  The app lessons for the seller's own tools stay open on every plan. `inline` = inside the University page. */
export default function AcademyLocked({ inline }: { inline?: boolean }) {
  const { shop } = useSession()
  return (
    <div className={inline ? 'stack' : 'stack wide-gap lesson-player'}>
      <div className="academy-lock card">
        <img className="lock-art" src={novaLaverne} alt="Nova the handbag with LaVerne" />
        <span className="cert-kicker">Dazzle University business school</span>
        <h1>Learn from Nova, grow your empire</h1>
        <NovaSays mood="wink">I'd love to teach you! The business courses come with the {PLAN_NAMES.empire} plan (${PRICES.empire.month.toFixed(2)} a month): strategic planning, making it official, taxes, money and buying, branding, social media, Canva and AI, storage, packing and keeping customers. You're on {PLAN_NAMES[shop?.plan ?? 'stream']}, so the app lessons for your tools and the live orientation classes are already yours.</NovaSays>
        <ul className="lesson-points">
          <li>{COURSES.length} business courses with workbooks and certificates, built on trusted sources</li>
          <li>The Resource desk: sales tax IDs, tax dates and official links</li>
          <li>Nova's course picks and your certificates to share on Facebook</li>
        </ul>
        <div className="row wrap">
          <Link className="btn primary" to="/plans">See plans</Link>
          {!inline && <Link className="btn ghost" to="/lessons?tab=orientation">My app lessons</Link>}
        </div>
      </div>
    </div>
  )
}
