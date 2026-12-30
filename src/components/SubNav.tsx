import { NavLink } from 'react-router-dom'
import { useSession } from '../lib/session'
import { useTools } from '../lib/tools'

/** The app's main areas. Each one is a short row of sub-pages, so the main menu stays small. */
export const SECTIONS = {
  stock: { label: 'Stock', links: [
    { to: '/inventory', label: 'Inventory' },
    { to: '/intake', label: 'Receive' },
    { to: '/locations', label: 'Warehouse' },
    { to: '/audit', label: 'Bin audit' },
    { to: '/damaged', label: 'Damaged' },
  ] },
  lives: { label: 'Lives', links: [
    { to: '/planner', label: 'Planner' },
    { to: '/calendar', label: 'Calendar' },
    { to: '/live', label: 'Get ready' },
    { to: '/loyal-shops', label: 'Loyal Shops' },
    { to: '/giveaways', label: 'Giveaways' },
    { to: '/wall-drops', label: 'Wall drops' },
    { to: '/shared-page', label: 'Shared Page' },
  ] },
  orders: { label: 'Orders', links: [
    { to: '/orders', label: 'Pick and pack' },
    { to: '/shipping', label: 'Shipping' },
    { to: '/box-audit', label: 'Box audit' },
    { to: '/customers', label: 'Customers' },
  ] },
} as const
export type SectionKey = keyof typeof SECTIONS

/** Which area a page belongs to, for the menu highlight. Detail pages count too. */
export function sectionOf(path: string): SectionKey | 'home' | 'scan' | 'money' | 'more' {
  if (path === '/') return 'home'
  if (path === '/scan') return 'scan'
  if (path.startsWith('/reports')) return 'money'
  if (/^\/(inventory|intake|locations|layout|damaged|item|bin|bin-labels|labels|receive|audit|leftovers)/.test(path)) return 'stock'
  if (/^\/(planner|calendar|live|lives|loyal-shops|giveaways|shared-page|on-air|wall-drops)/.test(path)) return 'lives'
  if (/^\/(orders|order|pick|box-labels|box-audit|shipping|customers)/.test(path)) return 'orders'
  return 'more'
}

/** The sub-page row at the top of a main page. Shown only on the area's own pages, not on detail pages. */
export default function SubNav({ path }: { path: string }) {
  const { isTeam } = useSession()
  const { shows } = useTools()
  const key = sectionOf(path)
  if (!(key in SECTIONS)) return null
  const sec = SECTIONS[key as SectionKey]
  if (!sec.links.some(l => l.to === path)) return null
  // An area's first page shows big shortcut tiles instead (see Shortcuts), so the row only shows on the other pages.
  if (sec.links[0].to === path) return null
  const links = sec.links.filter(l => (shows(l.to) || l.to === path) && !(isTeam && l.to === '/shared-page'))
  return (
    <nav className="subnav no-print" aria-label={`${sec.label} pages`}>
      <span className="subnav-area">{sec.label}</span>
      <div className="subnav-links" data-count={links.length}>
        {links.map(l => <NavLink key={l.to} to={l.to} end className="subnav-link">{l.label}</NavLink>)}
      </div>
    </nav>
  )
}
