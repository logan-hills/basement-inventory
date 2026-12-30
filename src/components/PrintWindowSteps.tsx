import { useLocation } from 'react-router-dom'
import { SITE_URL } from '../lib/site'
import { isSafari } from '../lib/device'
import { useToast } from '../lib/toast'

/**
 * For browsers that can't reach a label printer by themselves (Safari and Firefox have no Web Bluetooth, USB or serial).
 * The label still prints at its exact size through the print window, but a web page can't pick the paper there:
 * the seller picks it once. Says how, and offers the no-settings way (this same page in Chrome or Edge).
 */
export default function PrintWindowSteps({ w, h }: {
  /** The paper as the printer gets it, inches. */
  w: number; h: number
}) {
  const { pathname, search } = useLocation()
  const toast = useToast()
  const safari = isSafari()
  const paper = `${+w.toFixed(3)} x ${+h.toFixed(3)} in`
  const copy = async () => {
    try { await navigator.clipboard.writeText(`${SITE_URL}#${pathname}${search}`); toast('Link copied. Open Chrome or Edge and paste it in the address bar.') }
    catch { toast('Couldn\'t copy. Open www.novascanapp.com in Chrome or Edge instead.') }
  }
  return (
    <div className="stack">
      <div className="printer-tip small">
        <b>{safari ? 'Printing from Safari' : 'Printing from this browser'}</b>
        <ol>
          <li><b>First time only:</b> plug your label printer into this computer with its USB cable and install the printer maker's {safari ? 'Mac ' : ''}driver. A printer that's only on Bluetooth usually won't show up in the print window.</li>
          <li>Click the Print button below and choose your <b>label printer</b>.</li>
          <li>Set <b>Paper Size</b> to <b>{paper}</b>.{safari && <> Not in the list? Choose <b>Manage Custom Sizes</b>, click <b>+</b>, type {+w.toFixed(3)} wide and {+h.toFixed(3)} high, and make every margin 0.</>}</li>
          <li>Keep the scale at <b>100%</b>.{safari && <> Then save it all under <b>Presets</b>, so next time you just pick your preset.</>}</li>
        </ol>
      </div>
      <div className="direct-print stack">
        <b>Don't want to set anything?</b>
        <span className="small muted">Open this page in Chrome or Edge on this computer. There, <b>Direct print</b> talks to your Bluetooth label printer and sets the label size for you. {safari ? 'Safari' : 'This browser'} doesn't let websites do that.</span>
        <button type="button" className="btn outline-gold" onClick={copy}>Copy the link for Chrome or Edge</button>
      </div>
    </div>
  )
}
