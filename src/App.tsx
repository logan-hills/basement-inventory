import { HashRouter, NavLink, Route, Routes, useLocation } from 'react-router-dom'
import TermsUpdate from './components/TermsUpdate'
import { TERMS_VERSION } from './lib/profile'
import BrandFooter from './components/BrandFooter'
import { BrandLogo, BrandName } from './components/Brand'
import { useWallDrops } from './lib/wallDrops'
import { useTools } from './lib/tools'
import AskNova from './components/AskNova'
import { useEffect, useState } from 'react'
import Sheet from './components/Sheet'
import Icon from './components/Icon'
import { SessionProvider, useSession } from './lib/session'
import { ToastProvider } from './lib/toast'
import { supabase } from './lib/supabase'
import Login from './pages/Login'
import NewPassword from './pages/NewPassword'
import { useRecovering } from './lib/recovery'
import CreateShop from './pages/CreateShop'
import Home from './pages/Home'
import Intake from './pages/Intake'
import Inventory from './pages/Inventory'
import Labels from './pages/Labels'
import Scan from './pages/Scan'
import ItemDetail from './pages/ItemDetail'
import Damaged from './pages/Damaged'
import BulkReceive from './pages/BulkReceive'
import Warehouse from './pages/Warehouse'
import UpdateBar from './components/UpdateBar'
import LayoutMap from './pages/LayoutMap'
import BinDetail from './pages/BinDetail'
import BinAudit from './pages/BinAudit'
import BinLabels from './pages/BinLabels'
import Orders from './pages/Orders'
import OrdersUpload from './pages/OrdersUpload'
import OrderDetail from './pages/OrderDetail'
import Pick from './pages/Pick'
import BoxLabels from './pages/BoxLabels'
import ComputerOnlyPrint from './components/PrintOnComputer'
import Settings from './pages/Settings'
import Calendar from './pages/Calendar'
import LiveDetail from './pages/LiveDetail'
import LivePrep from './pages/LivePrep'
import Customers from './pages/Customers'
import CustomersImport from './pages/CustomersImport'
import Shipping from './pages/Shipping'
import BoxAudit from './pages/BoxAudit'
import Reports from './pages/Reports'
import Lessons from './pages/Lessons'
import Consult from './pages/Consult'
import HostDesk from './pages/HostDesk'
import { useIsHost } from './lib/meetings'
import LessonPlayer from './pages/LessonPlayer'
import Planner from './pages/Planner'
import LivePlan from './pages/LivePlan'
import LiveReady from './pages/LiveReady'
import LiveBot from './pages/LiveBot'
import { PullSamples, PutAwayLeftovers } from './pages/ShownPieces'
import SharedPage from './pages/SharedPage'
import WallDrops from './pages/WallDrops'
import NewWallDrop from './pages/NewWallDrop'
import WallDropDetail from './pages/WallDropDetail'
import OnAir from './pages/OnAir'
import Overlay from './pages/Overlay'
import RulesPage from './pages/RulesPage'
import BuyerRegister from './pages/BuyerRegister'
import Giveaways from './pages/Giveaways'
import OnAirBar from './components/OnAirBar'
import SubNav, { sectionOf } from './components/SubNav'
import Profile from './pages/Profile'
import FinishSignup from './pages/FinishSignup'
import Legal from './pages/Legal'
import Ambassadors from './pages/Ambassadors'
import BlacqMembers from './pages/BlacqMembers'
import { useIsPlatformOwner } from './lib/orientation'
import Gear from './pages/Gear'
import Receipt from './pages/Receipt'
import OwnerOnly from './components/OwnerOnly'
import PlanGate from './components/PlanGate'
import Plans from './pages/Plans'
import { ShortcutGrid, type Shortcut } from './components/Shortcuts'

export function Crown({ size = 28 }: { size?: number }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round">
      <path d="M3 8l4.5 4L12 5l4.5 7L21 8l-2 10H5L3 8z" /><path d="M5 21h14" />
    </svg>
  )
}

/** Wall drops is a paid add-on: its menu tile and top-bar button only show for shops that have it (Logan, 2026-12-30).
 *  Everyone else still finds it, and can ask to add it, under Lives. */
const WALL = '/wall-drops'

/** The menu (opened from More / Menu) is short on purpose: one big tile per area.
 *  Each area's own page has shortcut tiles to everything under it (see components/Shortcuts). */
const AREAS: Shortcut[] = [
  { to: '/', label: 'Home', hint: 'Your day at a glance', icon: 'dashboard' },
  { to: '/inventory', label: 'Stock', hint: 'Inventory, bins, labels', icon: 'inventory' },
  { to: '/scan', label: 'Scan', hint: 'Find or put away', icon: 'scan' },
  { to: '/planner', label: 'Lives', hint: 'Plan, calendar, giveaways', icon: 'sparkle' },
  { to: WALL, label: 'Wall drops', hint: 'Sell from Facebook posts', icon: 'tag' },
  { to: '/orders', label: 'Orders', hint: 'Pick, pack and ship', icon: 'pack' },
  { to: '/customers', label: 'Customers', hint: 'Who bought what', icon: 'users' },
  { to: '/reports', label: 'Money', hint: 'Sales and reports', icon: 'dollar' },
  { to: '/lessons', label: 'University', hint: 'Lessons and classes', icon: 'lessons', ownerOnly: true },
  { to: '/settings', label: 'Settings', hint: 'Your shop and printers', icon: 'settings' },
]
/** Seller-only extras. Team members (employees) don't see these in the menu. */
const OWNER_ONLY = new Set(['/lessons', '/consult', '/shared-page', '/settings/team', '/settings/tools', '/ambassadors', '/blacq'])
const EXTRAS = [
  { to: '/profile', label: 'My profile', icon: 'users' },
  { to: '/consult', label: 'Time with the Queen', icon: 'sparkle' },
  { to: '/ambassadors', label: 'Nova Ambassadors', icon: 'gift' },
  { to: '/settings/tools', label: 'Add more tools', icon: 'plus' },
  { to: '/settings/team', label: 'Team members', icon: 'users' },
  { to: '/gear', label: 'Recommended gear', icon: 'scan' },
  { to: '/plans', label: 'Plans and prices', icon: 'gift' },
]

/** Computers and iPads sideways get a top bar with room for more buttons than the phone's bottom tabs.
 *  `fit` says from which screen width a button shows; narrower screens find it under More. */
type TopItem = { to: string; label: string; icon: string; area: ReturnType<typeof sectionOf> | 'customers' | 'university' | 'settings' | 'walldrops'; fit?: 'wide' | 'wider' | 'widest' }
const TOP: TopItem[] = [
  { to: '/', label: 'Home', icon: 'dashboard', area: 'home' },
  { to: '/inventory', label: 'Stock', icon: 'inventory', area: 'stock' },
  { to: '/scan', label: 'Scan', icon: 'scan', area: 'scan' },
  { to: '/planner', label: 'Lives', icon: 'sparkle', area: 'lives' },
  { to: WALL, label: 'Wall drops', icon: 'tag', area: 'walldrops', fit: 'widest' },
  { to: '/orders', label: 'Orders', icon: 'pack', area: 'orders' },
  { to: '/customers', label: 'Customers', icon: 'users', area: 'customers', fit: 'wide' },
  { to: '/reports', label: 'Money', icon: 'reports', area: 'money' },
  { to: '/lessons', label: 'University', icon: 'lessons', area: 'university', fit: 'wider' },
]
/** Which top-bar button lights up. Customers and University have their own buttons up top, and so does Wall drops when the shop has it. */
function topArea(path: string, wall: boolean): TopItem['area'] {
  if (wall && path.startsWith(WALL)) return 'walldrops'
  if (path.startsWith('/customers')) return 'customers'
  if (path.startsWith('/lessons')) return 'university'
  if (path.startsWith('/settings')) return 'settings'
  return sectionOf(path)
}

function ScrollTop() {
  const { pathname } = useLocation()
  useEffect(() => { window.scrollTo(0, 0) }, [pathname])
  return null
}

const STREAM_NAV = [
  { to: '/', label: 'Live calendar', end: true, icon: 'calendar' },
  { to: '/giveaways', label: 'Giveaways', icon: 'gift' },
  { to: '/profile', label: 'My profile', icon: 'users' },
  { to: '/reports', label: 'My reports', icon: 'reports' },
  { to: '/gear', label: 'Gear', icon: 'scan' },
  { to: '/plans', label: 'Plans', icon: 'sparkle' },
  { to: '/ambassadors', label: 'Ambassadors', icon: 'gift' },
]

/** The free "just stream" account: the shared live calendar, On Air, and a profile. */
function StreamShell() {
  return (
    <div className="shell">
      <ScrollTop />
      <header className="topnav no-print" aria-label="Main menu">
        <NavLink to="/" className="topnav-brand" aria-label="Home"><BrandLogo /><BrandName /></NavLink>
        <nav className="topnav-links">
          {STREAM_NAV.map(n => <NavLink key={n.to} to={n.to} end={n.end} className="topnav-link"><Icon name={n.icon} size={20} /><span>{n.label}</span></NavLink>)}
        </nav>
      </header>
      <header className="mobile-top no-print">
        <NavLink to="/" className="brand"><BrandLogo /><span className="brand-text"><BrandName /></span></NavLink>
        <span className="row-gap"><NavLink to="/gear" className="btn ghost small">Gear</NavLink><NavLink to="/plans" className="btn ghost small">Plans</NavLink></span>
      </header>
      <main className="content">
        <OnAirBar />
        <Routes>
          <Route path="/on-air/:id" element={<OnAir />} />
          <Route path="/giveaways" element={<Giveaways />} />
          <Route path="/profile" element={<Profile />} />
          <Route path="/plans" element={<Plans />} />
          <Route path="/reports" element={<Reports />} />
          <Route path="/reports/:view" element={<Reports />} />
          <Route path="/gear" element={<Gear />} />
          <Route path="/ambassadors" element={<Ambassadors />} />
          <Route path="/terms" element={<Legal which="terms" />} />
          <Route path="/privacy" element={<Legal which="privacy" />} />
          <Route path="*" element={<SharedPage />} />
        </Routes>
        <BrandFooter />
      </main>
      <nav className="tabbar no-print">
        {STREAM_NAV.slice(0, 4).map(n => <NavLink key={n.to} to={n.to} end={n.end}><Icon name={n.icon} size={22} /><span>{n.label}</span></NavLink>)}
      </nav>
    </div>
  )
}

/** Shown when the shop can't be loaded. It keeps trying by itself and opens the app as soon as it gets through. */
function Reconnect() {
  const { refreshShop } = useSession()
  const [busy, setBusy] = useState(false)
  return (
    <div className="center-page">
      <div className="card stack center" role="status">
        <h1>We can't reach your shop right now</h1>
        <p>Your shop and everything in it is safe. Check your internet. We'll keep trying, and open your shop as soon as we get through.</p>
        <button className="btn gold big" disabled={busy} onClick={async () => { setBusy(true); await refreshShop(); setBusy(false) }}>{busy ? 'Trying…' : 'Try again'}</button>
      </div>
    </div>
  )
}

function Shell() {
  const { session, shop, loading, offline, profile, isTeam } = useSession()
  const host = useIsHost()
  const { shows } = useTools()
  const platformOwner = useIsPlatformOwner()
  const [menu, setMenu] = useState(false)
  const { pathname } = useLocation()
  const recovering = useRecovering()
  useEffect(() => { setMenu(false) }, [pathname])
  const area = sectionOf(pathname)
  const wall = useWallDrops() === true && shows(WALL)
  const top = topArea(pathname, wall)
  // The on-stream product card for Prism / OBS: public, no sign-in, nothing else on the page.
  if (pathname.startsWith('/overlay/')) return <Routes><Route path="/overlay/:token/:part?" element={<Overlay />} /></Routes>
  // Room rules page shoppers open from the live's description: public, no sign-in.
  if (pathname.startsWith('/rules/')) return <Routes><Route path="/rules/:token" element={<RulesPage />} /></Routes>
  // Shopper registration form (REGISTER link or a shop's store link): public, no sign-in.
  if (pathname.startsWith('/r/') || pathname.startsWith('/join/')) return <Routes><Route path="/r/:code" element={<BuyerRegister kind="token" />} /><Route path="/join/:code" element={<BuyerRegister kind="store" />} /></Routes>
  if (pathname === '/terms' || pathname === '/privacy') {
    if (!session || !shop) return <main className="content solo"><Legal which={pathname === '/terms' ? 'terms' : 'privacy'} /><BrandFooter /></main>
  }
  if (loading) return <div className="center-page"><div className="brand-mark pulse"><Crown size={40} /></div></div>
  if (!session) return pathname === '/plans' ? <main className="content solo"><Plans /><p className="center"><a href="#/">Sign in or join free</a></p><BrandFooter /></main> : <Login />
  if (recovering) return <NewPassword />
  // The shop couldn't be read (weak internet). Never mistake that for someone who has no shop yet.
  if (offline) return <Reconnect />
  // profile === undefined means the profiles table isn't set up yet; carry on as before.
  if (profile === null) return <FinishSignup />
  // Important Terms change: existing members agree once more (the Terms pages stay readable).
  if (profile && profile.terms_version !== TERMS_VERSION && pathname !== '/terms' && pathname !== '/privacy') return <TermsUpdate />
  if (!shop && profile?.account_type === 'stream') return <StreamShell />
  if (!shop) return <CreateShop />

  return (
    <div className="shell">
      <ScrollTop />
      <header className={`topnav no-print${wall ? ' has-wall' : ''}`} aria-label="Main menu">
        <NavLink to="/" className="topnav-brand" aria-label="Home"><BrandLogo /><BrandName /></NavLink>
        <nav className="topnav-links">
          {TOP.filter(n => shows(n.to) && (n.to !== WALL || wall) && !(isTeam && OWNER_ONLY.has(n.to))).map(n => (
            <NavLink key={n.to} to={n.to} end={n.to === '/'} className={() => `topnav-link${n.fit ? ` fit-${n.fit}` : ''}${top === n.area ? ' active' : ''}`}>
              <Icon name={n.icon} size={20} /><span>{n.label}</span>
            </NavLink>
          ))}
        </nav>
        <div className="topnav-end">
          <NavLink to="/settings" className={() => `topnav-link icon-only${top === 'settings' ? ' active' : ''}`} aria-label="Settings" title="Settings"><Icon name="settings" size={20} /></NavLink>
          <button className={`topnav-link topnav-more${area === 'more' && top !== 'settings' && top !== 'university' ? ' active' : ''}${top === 'walldrops' ? ' holds-widest' : top === 'university' ? ' holds-wider' : top === 'customers' ? ' holds-wide' : ''}`} onClick={() => setMenu(true)} aria-label="More: everything in the app"><Icon name="menu" size={20} /><span>More</span></button>
        </div>
      </header>

      <header className="mobile-top no-print">
        <NavLink to="/" className="brand"><BrandLogo /><span className="brand-text"><BrandName /></span></NavLink>
        <button className="btn ghost small" onClick={() => setMenu(true)} aria-label="Open menu"><Icon name="menu" size={18} /> Menu</button>
      </header>
      <Sheet open={menu} onClose={() => setMenu(false)} title="Where to?">
        <div className="menu-sheet">
          <ShortcutGrid items={wall ? AREAS : AREAS.filter(a => a.to !== WALL)} onPick={() => setMenu(false)} className="menu-areas" />
          <div className="stack tight-gap">
            <span className="nav-group">More for you</span>
            <div className="menu-links">
              {host && <NavLink to="/host" className="menu-link" onClick={() => setMenu(false)}><Icon name="live" size={18} />♛ Host desk</NavLink>}
              {platformOwner && !isTeam && <NavLink to="/blacq" className="menu-link" onClick={() => setMenu(false)}><Icon name="users" size={18} />VIP Blacq members</NavLink>}
              {EXTRAS.filter(n => !(isTeam && OWNER_ONLY.has(n.to))).map(n => <NavLink key={n.to} to={n.to} end className="menu-link" onClick={() => setMenu(false)}><Icon name={n.icon} size={18} />{n.label}</NavLink>)}
            </div>
          </div>
          <div className="row-between"><span className="muted small">{session.user.email}</span><button className="link-btn" onClick={() => supabase.auth.signOut()}>Sign out</button></div>
        </div>
      </Sheet>

      <main className="content">
        <OnAirBar />
        <SubNav path={pathname} />
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/intake" element={<PlanGate need="inventory"><Intake /></PlanGate>} />
          <Route path="/inventory" element={<PlanGate need="inventory"><Inventory /></PlanGate>} />
          <Route path="/item/:id" element={<PlanGate need="inventory"><ItemDetail /></PlanGate>} />
          <Route path="/labels" element={<PlanGate need="inventory"><ComputerOnlyPrint what="tags"><Labels /></ComputerOnlyPrint></PlanGate>} />
          <Route path="/scan" element={<PlanGate need="inventory"><Scan /></PlanGate>} />
          <Route path="/damaged" element={<PlanGate need="inventory"><Damaged /></PlanGate>} />
          <Route path="/locations" element={<PlanGate need="inventory"><Warehouse /></PlanGate>} />
          <Route path="/layout" element={<PlanGate need="inventory"><LayoutMap /></PlanGate>} />
          <Route path="/bin/:id" element={<PlanGate need="inventory"><BinDetail /></PlanGate>} />
          <Route path="/audit" element={<PlanGate need="inventory"><BinAudit /></PlanGate>} />
          <Route path="/audit/:id" element={<PlanGate need="inventory"><BinAudit /></PlanGate>} />
          <Route path="/bin-labels" element={<PlanGate need="inventory"><ComputerOnlyPrint what="bins"><BinLabels /></ComputerOnlyPrint></PlanGate>} />
          <Route path="/receive/bulk" element={<PlanGate need="inventory"><BulkReceive /></PlanGate>} />
          <Route path="/live" element={<PlanGate need="toolkit"><LivePrep /></PlanGate>} />
          <Route path="/calendar" element={<Calendar />} />
          <Route path="/shared-page" element={isTeam ? <OwnerOnly what="Shared Page lives" /> : <SharedPage />} />
          <Route path="/on-air/:id" element={isTeam ? <OwnerOnly what="Going live on the Shared Page" /> : <OnAir />} />
          <Route path="/giveaways" element={<Giveaways />} />
          <Route path="/profile" element={<Profile />} />
          <Route path="/terms" element={<Legal which="terms" />} />
          <Route path="/privacy" element={<Legal which="privacy" />} />
          {/* No PlanGate here: the page itself explains which plan wall drops needs. */}
          <Route path="/wall-drops" element={<WallDrops />} />
          <Route path="/wall-drops/new" element={<PlanGate need="inventory"><NewWallDrop /></PlanGate>} />
          <Route path="/wall-drops/:id" element={<PlanGate need="inventory"><WallDropDetail /></PlanGate>} />
          <Route path="/lives/:id" element={<PlanGate need="bot"><LiveDetail /></PlanGate>} />
          <Route path="/lives/:id/plan" element={<PlanGate need="toolkit"><LivePlan /></PlanGate>} />
          <Route path="/lives/:id/ready" element={<PlanGate need="toolkit"><LiveReady /></PlanGate>} />
          <Route path="/lives/:id/bot" element={<PlanGate need="bot"><LiveBot /></PlanGate>} />
          <Route path="/lives/:id/pull" element={<PlanGate need="inventory"><PullSamples /></PlanGate>} />
          <Route path="/lives/:id/leftovers" element={<PlanGate need="inventory"><PutAwayLeftovers /></PlanGate>} />
          <Route path="/leftovers" element={<PlanGate need="inventory"><PutAwayLeftovers /></PlanGate>} />
          <Route path="/planner" element={<PlanGate need="bot"><Planner /></PlanGate>} />
          <Route path="/planner/ideas" element={<PlanGate need="toolkit"><Planner view="ideas" /></PlanGate>} />
          <Route path="/settings" element={<Settings />} />
          <Route path="/settings/:section" element={<Settings />} />
          <Route path="/reports" element={<Reports />} />
          <Route path="/reports/:view" element={<Reports />} />
          <Route path="/lessons" element={isTeam ? <OwnerOnly what="Dazzle University" /> : <Lessons />} />
          <Route path="/host" element={<HostDesk />} />
          <Route path="/consult" element={isTeam ? <OwnerOnly what="Time with the Queen" /> : <Consult />} />
          <Route path="/ambassadors" element={isTeam ? <OwnerOnly what="Nova Ambassadors" /> : <Ambassadors />} />
          <Route path="/blacq" element={isTeam ? <OwnerOnly what="VIP Blacq members" /> : <BlacqMembers />} />
          <Route path="/lessons/:id" element={isTeam ? <OwnerOnly what="Dazzle University" /> : <LessonPlayer />} />
          <Route path="/orders" element={<PlanGate need="toolkit"><Orders /></PlanGate>} />
          <Route path="/orders/upload" element={<PlanGate need="toolkit"><OrdersUpload /></PlanGate>} />
          <Route path="/order/:code" element={<PlanGate need="toolkit"><OrderDetail /></PlanGate>} />
          <Route path="/order/:code/receipt" element={<PlanGate need="toolkit"><Receipt /></PlanGate>} />
          <Route path="/gear" element={<Gear />} />
          <Route path="/plans" element={<Plans />} />
          <Route path="/pick" element={<PlanGate need="toolkit"><Pick /></PlanGate>} />
          <Route path="/box-labels" element={<PlanGate need="toolkit"><ComputerOnlyPrint what="boxes"><BoxLabels /></ComputerOnlyPrint></PlanGate>} />
          <Route path="/shipping" element={<PlanGate need="toolkit"><Shipping /></PlanGate>} />
          <Route path="/box-audit" element={<PlanGate need="toolkit"><BoxAudit /></PlanGate>} />
          <Route path="/box-audit/:code" element={<PlanGate need="toolkit"><BoxAudit /></PlanGate>} />
          <Route path="/customers" element={<PlanGate need="toolkit"><Customers /></PlanGate>} />
          <Route path="/customers/import" element={<PlanGate need="toolkit"><CustomersImport /></PlanGate>} />
          <Route path="*" element={<div className="empty card"><b>We couldn't find that page</b><span className="muted">The link may be old or mistyped.</span><NavLink to="/" className="btn gold">Go to Home</NavLink></div>} />
        </Routes>
      </main>

      <AskNova />

      <nav className="tabbar no-print">
        <NavLink to="/" end><Icon name="dashboard" size={22} /><span>Home</span></NavLink>
        <NavLink to="/inventory" className={() => area === 'stock' ? 'active' : ''}><Icon name="inventory" size={22} /><span>Stock</span></NavLink>
        <NavLink to="/scan" className="tab-scan" aria-label="Scan">
          <svg aria-hidden="true" width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M3 7V4h3M21 7V4h-3M3 17v3h3M21 17v3h-3M8 8v8M12 8v8M16 8v8" /></svg>
        </NavLink>
        <NavLink to="/planner" className={() => area === 'lives' ? 'active' : ''}><Icon name="sparkle" size={22} /><span>Lives</span></NavLink>
        <NavLink to="/orders" className={() => area === 'orders' ? 'active' : ''}><Icon name="pack" size={22} /><span>Orders</span></NavLink>
      </nav>
    </div>
  )
}

export default function App() {
  return (
    <SessionProvider>
      <ToastProvider>
        <HashRouter>
          <Shell />
          <UpdateBar />
        </HashRouter>
      </ToastProvider>
    </SessionProvider>
  )
}
