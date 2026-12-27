import { Crown } from '../App'
import { useSession } from '../lib/session'
import { isFounder } from '../lib/plan'

/** The name in the top bar. Dynamic Dazzle's own shop and team see their brand; every other seller sees NovaScan. */
export function BrandLogo() {
  const { shop } = useSession()
  return shop && isFounder(shop.plan)
    ? <span className="dock-logo small"><Crown size={20} /></span>
    : <img className="nova-logo" src="./icon-192.png" alt="" width={44} height={44} />
}
export function BrandName() {
  const { shop } = useSession()
  return shop && isFounder(shop.plan) ? <b>Dynamic Dazzle<span className="tm">™</span></b> : <b>NovaScan</b>
}
