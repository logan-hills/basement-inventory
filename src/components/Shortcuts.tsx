import { Link } from 'react-router-dom'
import Icon from './Icon'
import { useSession } from '../lib/session'
import { tap } from '../lib/feedback'
import { useTools } from '../lib/tools'

/** A big, friendly button that takes you straight to a page: picture, name, and one line on what it's for. */
export type Shortcut = { to: string; label: string; hint: string; icon: string; ownerOnly?: boolean }

/** The shortcut tiles on each landing page, so nobody has to dig through the menu.
 *  Each area lists the pages that live under it (the page's own main button stays up top). */
export const SHORTCUTS = {
  home: [
    { to: '/intake', label: 'Add stock', hint: 'Receive and tag new pieces', icon: 'plus' },
    { to: '/scan', label: 'Scan', hint: 'Find a piece or put it away', icon: 'scan' },
    { to: '/planner', label: 'Plan a live', hint: 'Themes, posters, checklists', icon: 'sparkle' },
    { to: '/live', label: 'Get ready for live', hint: 'Pick what you will sell', icon: 'live' },
    { to: '/orders', label: 'Pick and pack', hint: 'Scan sales into boxes', icon: 'pack' },
    { to: '/shipping', label: 'Shipping', hint: 'Labels and tracking', icon: 'truck' },
    { to: '/customers', label: 'Customers', hint: 'Who bought what', icon: 'users' },
    { to: '/reports', label: 'Money', hint: 'Sales, profit, reports', icon: 'dollar' },
  ],
  stock: [
    { to: '/scan', label: 'Scan', hint: 'Find a piece or put it away', icon: 'scan' },
    { to: '/locations', label: 'Warehouse', hint: 'Your bins and shelves', icon: 'warehouse' },
    { to: '/layout', label: 'Room builder', hint: 'Draw your space and shelves', icon: 'dashboard' },
    { to: '/audit', label: 'Bin audit', hint: 'Count a bin, find what\'s missing', icon: 'audit' },
    { to: '/leftovers', label: 'Put away leftovers', hint: 'Unsold live samples back in their bins', icon: 'scan' },
    { to: '/bin-labels', label: 'Bin labels', hint: 'Print labels for your shelves', icon: 'print' },
    { to: '/receive/bulk', label: 'Bulk upload', hint: 'Add lots from a spreadsheet', icon: 'upload' },
    { to: '/damaged', label: 'Damaged', hint: 'Broken or missing pieces', icon: 'damaged' },
  ],
  lives: [
    { to: '/calendar', label: 'Live calendar', hint: 'See and schedule your lives', icon: 'calendar' },
    { to: '/live', label: 'Get ready for live', hint: 'Pick what you will sell', icon: 'live' },
    { to: '/loyal-shops', label: 'Loyal Shops file', hint: 'Get your list for that bot', icon: 'download' },
    { to: '/planner/ideas', label: 'Theme ideas', hint: 'Themes that fit your date', icon: 'sparkle' },
    { to: '/giveaways', label: 'Giveaways', hint: 'Wheel, boxes, lucky number', icon: 'gift' },
    { to: '/wall-drops', label: 'Wall drops', hint: 'Sell from Facebook posts', icon: 'tag' },
    { to: '/shared-page', label: 'Shared Page', hint: 'Book a slot on our Page', icon: 'clock', ownerOnly: true },
  ],
  orders: [
    { to: '/leftovers', label: 'Put away leftovers', hint: 'Unsold live samples back in their bins', icon: 'scan' },
    { to: '/shipping', label: 'Shipping', hint: 'Pirate Ship file and tracking', icon: 'truck' },
    { to: '/box-audit', label: 'Box audit', hint: 'Optional: double check a box before shipping', icon: 'audit' },
    { to: '/customers', label: 'Customers', hint: 'Who bought what', icon: 'users' },
    { to: '/reports', label: 'Money', hint: 'Sales, profit, reports', icon: 'dollar' },
  ],
} satisfies Record<string, Shortcut[]>
export type ShortcutArea = keyof typeof SHORTCUTS

/** One grid of big tiles. Team members don't see the owner-only ones, and tools the shop tucked away stay out. */
export function ShortcutGrid({ items, onPick, className = '' }: { items: Shortcut[]; onPick?: () => void; className?: string }) {
  const { isTeam } = useSession()
  const { shows } = useTools()
  const list = items.filter(s => shows(s.to) && !(isTeam && s.ownerOnly))
  return (
    <div className={`shortcuts ${className}`} data-count={list.length}>
      {list.map(s => (
        <Link key={s.to} to={s.to} className="shortcut" onClick={() => { tap(); onPick?.() }}>
          <span className="shortcut-ico"><Icon name={s.icon} size={24} /></span>
          <span className="shortcut-text"><b>{s.label}</b><small>{s.hint}</small></span>
        </Link>
      ))}
    </div>
  )
}

/** The "Jump right in" tiles at the top of a landing page. */
export default function Shortcuts({ area, title = 'Jump right in', slim }: { area: ShortcutArea; title?: string; /** One short line each, for pages where the list below matters most. */ slim?: boolean }) {
  const { shows } = useTools()
  if (!SHORTCUTS[area].some(s => shows(s.to))) return null
  return (
    <section className="stack tight-gap no-print" aria-label={title}>
      <h2 className="shortcuts-title">{title}</h2>
      <ShortcutGrid items={SHORTCUTS[area]} className={slim ? 'slim' : ''} />
    </section>
  )
}
