import { useLocation, useNavigate, Link } from 'react-router-dom'
import { NovaSays } from './Nova'
import { SITE_URL } from '../lib/site'
import { canPrintLabels, deviceWord } from '../lib/device'
import { useToast } from '../lib/toast'
import type { ReactNode } from 'react'

const WHAT = {
  tags: { title: 'item tags', saved: 'Your tags are saved. Nothing is lost.', where: 'Stock, then the item, then Print tags' },
  bins: { title: 'bin labels', saved: 'Your bins are saved. Nothing is lost.', where: 'Warehouse, then Print bin labels' },
  boxes: { title: 'customer labels', saved: 'Your orders are saved. Nothing is lost.', where: 'Pick and pack, then Print customer labels' },
  test: { title: 'a test label', saved: '', where: 'Gear, then Test print' },
} as const
export type PrintWhat = keyof typeof WHAT

/** The website address of this exact screen, so it opens the same tags on the computer. */
function hereUrl(pathname: string, search: string) {
  return `${SITE_URL}#${pathname}${search}`
}

/**
 * Shown on phones, tablets and in the iPhone app instead of a print screen. Labels print from a laptop or computer.
 * Big, plain words for our sellers, with the web address and a one-tap way to send this exact page to the computer.
 */
export function PrintOnComputerNote({ what, inline = false }: { what: PrintWhat; inline?: boolean }) {
  const { pathname, search } = useLocation()
  const navigate = useNavigate()
  const toast = useToast()
  // One customer's label, opened from their page.
  const w = what === 'boxes' && /[?&]customer=/.test(search)
    ? { title: 'this customer label', saved: 'Your customer is saved. Nothing is lost.', where: 'Customers, tap their name, then Print customer label' }
    : WHAT[what]
  const dev = deviceWord()
  const url = hereUrl(pathname, search)
  const shortSite = SITE_URL.replace(/^https?:\/\//, '').replace(/\/$/, '')
  const copy = async () => {
    try { await navigator.clipboard.writeText(url); toast('Link copied. Paste it in an email or text to yourself.') }
    catch { toast('Couldn\'t copy. Type the address on your computer instead.') }
  }
  const send = async () => {
    try { await navigator.share({ title: `Print my ${w.title}`, text: `Open this on my computer to print my ${w.title}:`, url }) }
    catch { /* closed the share sheet */ }
  }
  const canShare = typeof navigator !== 'undefined' && !!navigator.share
  const goBack = () => { if ((window.history.state?.idx ?? 0) > 0) navigate(-1); else navigate('/') }

  const body = (
    <>
      <span className="eyebrow">Printing</span>
      <h1 className="pc-title">Print {w.title} from your laptop or computer</h1>
      <p className="pc-lead">Labels print from a computer only. Your {dev} is your scanner and helper: receive stock, scan, put away, pick and pack right here.</p>
      {w.saved && <p className="ok-box pc-saved"><b>✓ {w.saved}</b> Print them whenever you're at your computer.</p>}
      <ol className="pc-steps">
        <li>On your laptop or computer, open <b className="pc-site">{shortSite}</b> and sign in.</li>
        <li>Go to <b>{w.where}</b>.</li>
        <li>Turn on your label printer and tap Print.</li>
      </ol>
      <div className="pc-actions">
        {canShare && <button type="button" className="btn gold big" onClick={send}>Send this page to my computer</button>}
        <button type="button" className={`btn big ${canShare ? 'ghost' : 'gold'}`} onClick={copy}>Copy the link</button>
      </div>
      <p className="muted small">Tip: email or text the link to yourself, then open it on your computer. It opens this same page.</p>
    </>
  )
  if (inline) return <div className="card stack pc-note no-print">{body}</div>
  return (
    <div className="stack wide-gap pc-page">
      <div className="no-print print-nav">
        <button type="button" className="btn ghost" onClick={goBack}>‹ Back</button>
      </div>
      <div className="card stack pc-note">{body}</div>
      <NovaSays mood="wink">Phones are great for scanning, but label printers like a computer best. Save your tags now and print the whole batch in one go later. That's how the pros do it!</NovaSays>
      <div className="row wrap">
        <Link className="btn primary big" to="/inventory">Go to Stock</Link>
        <Link className="btn ghost big" to="/scan">Go to Scan</Link>
      </div>
    </div>
  )
}

/** Wraps a print screen: on a computer it shows the screen, on a phone or tablet it shows the note instead. */
export default function ComputerOnlyPrint({ what, children }: { what: PrintWhat; children: ReactNode }) {
  return canPrintLabels() ? <>{children}</> : <PrintOnComputerNote what={what} />
}
