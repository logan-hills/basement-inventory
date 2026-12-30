import { useEffect, useState } from 'react'
import type { PurchasesStoreProduct } from '@revenuecat/purchases-capacitor'
import { Link } from 'react-router-dom'
import Sheet from '../components/Sheet'
import { AskForWallDrops } from '../components/WallDropsOffer'
import EnterpriseRequest from '../components/EnterpriseRequest'
import OrientationSignup from '../components/OrientationSignup'
import { NovaSays } from '../components/Nova'
import { useSession } from '../lib/session'
import { teamLimit } from '../lib/team'
import { MANAGE_URL, appleBilling, appleProducts, buyWithApple, productId, restoreApple } from '../lib/appStore'
import {
  BILLING_NAMES, CHECKOUT_LINKS, WEB_BILLING, ENTERPRISE_MAX, ENTERPRISE_SIZES, ONBOARDING_FEE, PLAN_NAMES, PRICES, TRIAL_DAYS, WALL_DROPS_PRICE, can, isFounder,
  type Billing, type PaidPlan, type Plan,
} from '../lib/plan'

/** The app's name on the Plans page (Logan, 2026-12-11). */
const APP = 'NovaScan'

type Card = { plan: Plan; name: string; for: string; plus?: string; adds: string[]; star?: string }
const CARDS: Card[] = [
  { plan: 'stream', name: 'Basic', for: 'Go live on the shared Page', adds: ['Your seller profile', 'Book slots on the live calendar', 'Go On Air on the shared Page', 'Giveaways on your lives', 'Reports on your lives', 'All of Orientation: app lessons, live classes, coaching', 'Recommended gear guide'] },
  { plan: 'bot', name: 'Bot Only', for: 'Just the comment bot and its report', plus: 'Everything in Basic, plus', adds: ['Comment bot reads "sold" claims', 'Buyers list with copy message', 'Sales report download', 'Bot claim and top buyer reports'] },
  { plan: 'gem', name: 'Gem', for: 'Bot plus your whole inventory', plus: 'Everything in Bot Only, plus', adds: ['Stock, Live Numbers, photos', 'Print tags and sale tags', 'Scan with camera or scanner', 'Warehouse bins and audits', 'Stock reports', '1 team member'] },
  { plan: 'crown', name: 'Crown', for: 'The full app toolkit', plus: 'Everything in Gem, plus', adds: ['Get ready for live, theme ideas', 'Orders, pick and pack, box labels', 'Shipping and tracking', 'Customers, sales and money reports', '2 team members'] },
  { plan: 'empire', name: 'Empire', for: 'Everything, including business school', plus: 'Everything in Crown, plus', adds: ['The Queen\'s business courses', 'Her tips on organizing, pricing and marketing', 'Course certificates to share', '5 team members'], star: 'Best value' },
]

/** Rows of the side-by-side table: 1 = included, 0 = not, text = shown as is. Columns follow CARDS. */
const ROWS: [string, ...(0 | 1 | string)[]][] = [
  ['Profile, live calendar, On Air, giveaways', 1, 1, 1, 1, 1],
  ['Comment bot and Buyers list', 0, 1, 1, 1, 1],
  ['Sales report download', 0, 1, 1, 1, 1],
  ['Stock, Live Numbers, photos, free items', 0, 0, 1, 1, 1],
  ['Tag printing and scanning', 0, 0, 1, 1, 1],
  ['Warehouse bins, labels, audits', 0, 0, 1, 1, 1],
  ['Get ready for live, theme ideas', 0, 0, 0, 1, 1],
  ['Orders, pick and pack, shipping', 0, 0, 0, 1, 1],
  ['Reports for the tools on your plan', 1, 1, 1, 1, 1],
  ['Customers, sales and money reports', 0, 0, 0, 1, 1],
  ['Orientation: every app lesson, live classes, 1:1 coaching', 1, 1, 1, 1, 1],
  ['Recommended gear: scanners, printers, labels', 1, 1, 1, 1, 1],
  ['The Queen\'s business courses and certificates', 0, 0, 0, 0, 1],
  ['Team members', '0', '0', '1', '2', '5'],
]

const money = (v: number) => `$${v.toFixed(2)}`
const PER: Record<Billing, string> = { month: 'a month', quarter: 'every 3 months', year: 'a year' }

/** What each plan includes, priced monthly, every 3 months or yearly. Open to everyone, signed in or not. */
export default function Plans() {
  const { shop, isTeam, session, refreshShop } = useSession()
  const [bill, setBill] = useState<Billing>(() => { try { return (localStorage.getItem('plans-billing') as Billing) || 'month' } catch { return 'month' } })
  const [pick, setPick] = useState<PaidPlan | null>(null)
  const [orient, setOrient] = useState(false)
  const [wall, setWall] = useState(false)
  const [sales, setSales] = useState(false)
  const mine = shop?.plan ?? null
  // iPhone app: Apple's prices and checkout (the website keeps Square).
  const apple = appleBilling() && !!shop && !isTeam && !isFounder(mine) && mine !== 'enterprise'
  const [products, setProducts] = useState<Record<string, PurchasesStoreProduct>>({})
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  useEffect(() => {
    const id = shop?.id
    if (!apple || !id) return
    appleProducts(id).then(setProducts).catch(() => setNote("We couldn't reach the App Store just now. Check your internet and open Plans again."))
  }, [apple, shop?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  /** After Apple says yes, the plan turns on a few seconds later (our server hears from Apple). Check a few times. */
  const waitForPlan = async () => {
    for (let i = 0; i < 8; i++) { await new Promise(r => setTimeout(r, 2500)); await refreshShop() }
  }
  const buy = async (product: PurchasesStoreProduct) => {
    if (!shop) return
    setBusy(true); setNote('')
    try {
      const r = await buyWithApple(shop.id, product)
      if (r === 'bought') { setPick(null); setNote('Thank you! Your new plan is turning on now. It can take up to a minute.'); await waitForPlan() }
    } catch (e: any) { setNote(e.message) } finally { setBusy(false) }
  }
  const restore = async () => {
    if (!shop) return
    setBusy(true); setNote('')
    try {
      const found = await restoreApple(shop.id)
      setNote(found ? 'Found it! Your plan is coming back now.' : 'No App Store subscription was found for this Apple ID.')
      if (found) await waitForPlan()
    } catch (e: any) { setNote(e?.message || 'Restore did not work. Please try again.') } finally { setBusy(false) }
  }
  // Website (Stan) bills monthly or yearly; the iPhone app (Apple) also has every 3 months.
  const bills: Billing[] = apple ? ['month', 'quarter', 'year'] : WEB_BILLING
  if (!bills.includes(bill)) setBill('month')
  const choose = (b: Billing) => { setBill(b); try { localStorage.setItem('plans-billing', b) } catch { /* private mode */ } }

  return (
    <div className="plans stack wide-gap">
      <header className="plans-hero">
        <span className="eyebrow">{APP} plans</span>
        <h1>Pick the plan that fits your shop</h1>
        <p className="plans-lead">Start free and go live on the shared Page today. Add the comment bot, your inventory and the full toolkit when you're ready. We never take a cut of your sales.</p>
        {shop && <p className="plans-mine">{isFounder(mine) ? `You're on ${PLAN_NAMES.founder}: every feature, no bill, ${teamLimit(mine)} team members.` : `You're on ${PLAN_NAMES[mine ?? 'stream']}.`}{isTeam ? ' Plans are chosen by the shop owner.' : ''}</p>}
        <div className="plans-switch" role="group" aria-label="How often you pay">
          {bills.map(b => (
            <button key={b} type="button" aria-pressed={bill === b} onClick={() => choose(b)}>
              {BILLING_NAMES[b]}{b === 'quarter' && <small>save 10%</small>}{b === 'year' && <small>save 20%</small>}
            </button>
          ))}
        </div>
      </header>

      {note && <NovaSays mood="wink">{note}</NovaSays>}
      {apple && <div className="row wrap center">
        <button type="button" className="btn ghost small" disabled={busy} onClick={restore}>Restore purchases</button>
        <a className="btn ghost small" href={MANAGE_URL} target="_blank" rel="noreferrer">Manage or cancel my subscription</a>
      </div>}

      <div className="plans-tags">
        {CARDS.map(c => {
          const paid = c.plan !== 'stream' ? PRICES[c.plan as PaidPlan] : null
          const v = paid?.[bill] ?? 0
          const current = !!shop && !isFounder(mine) && (mine ?? 'stream') === c.plan
          return (
            <article key={c.plan} className={`plans-tag${c.star ? ' star' : ''}${current ? ' current' : ''}`}>
              {(current || c.star) && <span className="plans-badge">{current ? 'Your plan' : c.star}</span>}
              <h2>{c.name}</h2>
              <p className="plans-for">{c.for}</p>
              <div className="plans-price">{paid ? money(v) : 'Free'}</div>
              <p className="plans-per">{!paid ? 'Free forever' : bill === 'month' ? 'a month' : <>{PER[bill]}<br />about {money(bill === 'quarter' ? v / 3 : v / 12)} a month</>}</p>
              <ul>
                {c.plus && <li className="plus">{c.plus}</li>}
                {c.adds.map(a => <li key={a}>{a}</li>)}
              </ul>
              {current ? <span className="btn ghost plans-cta" aria-disabled="true">Your plan</span>
                : !paid ? (shop ? <Link className="btn ghost plans-cta" to="/">Go live free</Link> : <Link className="btn ghost plans-cta" to="/">Start free</Link>)
                : isTeam || mine === 'enterprise' || isFounder(shop ? mine : 'stream') ? null
                : <button type="button" className={`btn ${c.star ? 'primary' : 'ghost'} plans-cta`} onClick={() => setPick(c.plan as PaidPlan)}>{apple ? `Start ${TRIAL_DAYS}-day free trial` : `Choose ${c.name}`}</button>}
            </article>
          )
        })}
      </div>

      {!isTeam && <section className="card enterprise-card" aria-labelledby="enterprise-title">
        <div className="stack tight-gap">
          <span className="eyebrow">{mine === 'enterprise' ? 'Your plan' : 'For Page owners'}</span>
          <h2 id="enterprise-title">Enterprise</h2>
          <p className="muted">Do other sellers go live on your Facebook Page? Share it the safe way. You give each seller a Facebook Live Code, she books her time on your calendar, and nobody ever gets your Page password.</p>
          <ul className="enterprise-list">
            <li>Everything in Empire</li>
            <li>Your own live calendar for your own Facebook Page</li>
            <li>A one-time Facebook Live Code for each seller you invite</li>
            <li>Your own seller guidelines, and you choose who stays</li>
          </ul>
        </div>
        <div className="stack tight-gap enterprise-act">
          <b className="big-text">Priced by sellers on your Page</b>
          <ul className="enterprise-prices">
            {ENTERPRISE_SIZES.map(s => <li key={s.sellers}><span>Up to {s.sellers} sellers</span><b>${s.month.toFixed(2)}<small> a month</small></b></li>)}
            <li><span>More than {ENTERPRISE_MAX}</span><b>Get a quote</b></li>
          </ul>
          {mine === 'enterprise' || isFounder(shop ? mine : 'stream')
            ? <Link className="btn gold" to="/shared-page">Open Shared Page</Link>
            : session ? <button type="button" className="btn gold" onClick={() => setSales(true)}>Contact sales</button>
            : <Link className="btn gold" to="/">Sign in to contact sales</Link>}
          <span className="muted small">Got a code from a Page owner? You don't need Enterprise. Enter it on Shared Page with any plan, Basic included.</span>
        </div>
      </section>}

      {!isTeam && !appleBilling() && <section className="card enterprise-card" aria-labelledby="wall-title">
        <div className="stack tight-gap">
          <span className="eyebrow">Add-on for {PLAN_NAMES.gem} and higher</span>
          <h2 id="wall-title">Wall drops</h2>
          <p className="muted">Sell from regular posts on your Facebook Page, no live needed.</p>
          <ul className="enterprise-list">
            <li>Post pieces straight from your stock, now or on a schedule</li>
            <li>Shoppers claim in the comments, day or night</li>
            <li>Claims turn into orders with {PLAN_NAMES.crown} and higher</li>
          </ul>
        </div>
        <div className="stack tight-gap enterprise-act">
          <div className="plans-price">{money(WALL_DROPS_PRICE)}</div><p className="plans-per">a month, on top of your plan</p>
          {shop && isFounder(mine) ? <Link className="btn gold" to="/wall-drops">Open wall drops</Link>
            : !session ? <Link className="btn gold" to="/">Sign in to add it</Link>
            : can(mine ?? 'stream', 'inventory') ? <button type="button" className="btn gold" onClick={() => setWall(true)}>Ask to add it</button>
            : <span className="muted small">Wall drops needs the comment bot and Stock. Pick {PLAN_NAMES.gem} or higher first, then add it.</span>}
        </div>
      </section>}

      <section className="card stack">
        <h2>Everything side by side</h2>
        <div className="plans-scroll">
          <table className="plans-table">
            <thead><tr><th>What you get</th>{CARDS.map(c => <th key={c.plan}>{c.name}</th>)}</tr></thead>
            <tbody>
              {ROWS.map(([label, ...cells]) => (
                <tr key={label}><td>{label}</td>{cells.map((x, i) => typeof x === 'string'
                  ? <td key={i}>{x}</td>
                  : x ? <td key={i} className="yes" aria-label="Included">✓</td> : <td key={i} className="no" aria-label="Not included">–</td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="stack">
        <h2>Good to know</h2>
        <div className="plans-notes">
          {apple
            ? <div className="card"><h3>Try it free for {TRIAL_DAYS} days</h3><p>Run a real live with the bot before you pay a penny. Cancel any time.</p></div>
            : <div className="card"><h3>Monthly or yearly, cancel any time</h3><p>Pay month to month, or yearly and save 20%. In the NovaScan iPhone app, every paid plan also starts with a {TRIAL_DAYS}-day free trial.</p></div>}
          <div className="card"><h3>Your sales stay yours</h3><p>One flat price. No percentage of your sales, no matter how big your lives get.</p></div>
          <div className="card"><h3>Learn as you go</h3><p>Every plan, Basic included, gets all of Orientation: every step-by-step app lesson, the live classes on Mondays and Wednesdays, and 1:1 coaching booking.</p></div>
          <div className="card plans-orientation"><h3>Orientation: optional, and so worth it</h3><p>Two hours with a real person who sets up your shop with you and walks through your first live. A one-time ${ONBOARDING_FEE}, free when you pay yearly for Crown or Empire. Dynamic Dazzle sellers: use your code and it's free.</p>
            {session ? <button type="button" className="btn gold small" onClick={() => setOrient(true)}>Sign up for orientation</button> : <Link className="btn gold small" to="/">Sign in to sign up</Link>}</div>
          <div className="card"><h3>Change plans any time</h3><p>Move up when your shop grows, or down in a slow season. Your stock and customers stay right where you left them.</p></div>
        </div>
      </section>

      {wall && <AskForWallDrops onClose={() => setWall(false)} />}
      {sales && <EnterpriseRequest onClose={() => setSales(false)} />}
      <OrientationSignup open={orient} onClose={() => setOrient(false)} />
      <Sheet open={!!pick} onClose={() => setPick(null)} title={pick ? `${PLAN_NAMES[pick]}, ${BILLING_NAMES[bill].toLowerCase()}` : ''}>
        {pick && (
          <div className="stack">
            {apple ? (() => {
              const product = products[productId(pick, bill)]
              if (!product) return <NovaSays mood="think">This plan isn't in the App Store yet. Please try again soon, or pick it on our website.</NovaSays>
              const trial = product.introPrice && product.introPrice.price === 0
              return <>
                <p className="plans-price">{product.priceString} <small className="muted">{PER[bill]}</small></p>
                <button type="button" className="btn primary" disabled={busy} onClick={() => buy(product)}>{busy ? 'Opening the App Store…' : trial ? `Start my ${TRIAL_DAYS}-day free trial` : `Subscribe for ${product.priceString}`}</button>
                <p className="muted small">{trial ? `Free for ${TRIAL_DAYS} days, then ${product.priceString} ${PER[bill]}. ` : ''}Paid through your Apple ID. It renews by itself unless you cancel at least 24 hours before the end of the period, in your iPhone's Settings → your name → Subscriptions. <Link to="/terms">Terms of use</Link> · <Link to="/privacy">Privacy</Link></p>
              </>
            })() : <>
            <p className="plans-price">{money(PRICES[pick][bill])} <small className="muted">{PER[bill]}</small></p>
            {CHECKOUT_LINKS[pick]?.[bill]
              ? <>
                <NovaSays mood="wink">Pay on our Stan checkout with the <strong>same email you sign in to NovaScan with</strong>{session?.user?.email ? <> ({session.user.email})</> : null}. Your plan turns on by itself within a few minutes.</NovaSays>
                <a className="btn primary" href={CHECKOUT_LINKS[pick]![bill]} target="_blank" rel="noreferrer">Go to checkout</a>
              </>
              : <NovaSays mood="wink">Message Dynamic Dazzle Bargain Basement on Facebook Messenger with "{PLAN_NAMES[pick]}, {BILLING_NAMES[bill].toLowerCase()}" and the email you sign in with. We'll turn your plan on.</NovaSays>}
            </>}
            <button type="button" className="btn ghost" onClick={() => setPick(null)}>Close</button>
          </div>
        )}
      </Sheet>
    </div>
  )
}
