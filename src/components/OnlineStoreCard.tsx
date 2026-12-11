import { useEffect, useState } from 'react'
import { useSession } from '../lib/session'
import { useToast } from '../lib/toast'
import OnlinePicker from './OnlinePicker'
import { ago, loadOnlineLink, syncNow, type OnlineLink } from '../lib/onlineStore'

/** Settings → Online shop: is the website sync on, when it last ran, and a Sync now button. */
export default function OnlineStoreCard() {
  const { shop } = useSession()
  const toast = useToast()
  const [link, setLink] = useState<OnlineLink | null | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const refresh = () => { if (shop) loadOnlineLink(shop.id).then(setLink) }
  useEffect(refresh, [shop?.id])

  if (link === undefined) return <p className="muted">Loading…</p>
  if (!link) return <section className="card stack"><p>Your shop isn't linked to an online store yet.</p></section>
  const r = link.last_report

  async function run() {
    setBusy(true)
    try {
      const out = await syncNow()
      if (out?.ok === false) toast(out.error ?? 'The sync could not run', { kind: 'bad' })
      else toast('Synced with your website', { kind: 'ok' })
    } catch (e: any) { toast(e.message ?? 'The sync could not run', { kind: 'bad' }) }
    setBusy(false); refresh()
  }

  return (
    <div className="settings-one">
      <section className="card stack">
        <h2>dynamicdazzle.com</h2>
        <p className="muted">Pieces you switch on (below, or with <b>Sell online</b> on an item's page) show up in your website shop with the stock you have free on the shelf. Website orders drop into Orders and the pick list, just like live sales. It checks every 5 minutes.</p>
        <div className="row-gap">
          <span className={link.enabled ? 'ok-text' : 'muted'}><b>{link.enabled ? '● Sync is on' : '○ Sync is off'}</b></span>
          <span className="muted">Last checked {ago(link.last_ok_at)}</span>
        </div>
        {r && <p className="muted small">Last run: {r.ordersAdded ?? 0} new website order{r.ordersAdded === 1 ? '' : 's'}, {r.created ?? 0} new listing{r.created === 1 ? '' : 's'}, {r.stockMoves ?? 0} stock update{r.stockMoves === 1 ? '' : 's'}.{r.skippedNoPrice ? ` ${r.skippedNoPrice} waiting for a price.` : ''}</p>}
        {link.last_error && <p className="danger-text small" role="status">✗ {link.last_error}</p>}
        {link.enabled && <button className="btn primary big self-start" disabled={busy} onClick={run}>{busy ? 'Syncing…' : 'Sync now'}</button>}
      </section>
      <OnlinePicker shopId={link.shop_id} />
    </div>
  )
}
