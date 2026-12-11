import { useEffect, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { useSession } from '../lib/session'
import { useToast } from '../lib/toast'
import { NovaSays } from '../components/Nova'
import { connectWallet, loadShipFrom, saveShipFrom, shipStatus, walletLink, type ShipFrom, type ShipStatus } from '../lib/shipping'

/** Shipping wallet: the ship-from address, the usual box, and the seller's own EasyPost wallet (her card pays the postage). */
export default function ShipWallet() {
  const { shop, isTeam, profile } = useSession()
  const toast = useToast()
  const [st, setSt] = useState<ShipStatus | null | 'error'>(null)
  const [from, setFrom] = useState<ShipFrom | null>(null)
  const [busy, setBusy] = useState('')
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')

  async function refresh() {
    try { setSt(await shipStatus(shop?.id)) } catch { setSt('error') }
  }
  useEffect(() => {
    if (!shop) return
    refresh()
    loadShipFrom(shop.id).then(f => { setFrom(f); setName(n => n || f.from_name); setPhone(p => p || f.from_phone) })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shop?.id])
  useEffect(() => { if (profile) { setName(n => n || profile.display_name || ''); setPhone(p => p || profile.phone || '') } }, [profile])

  const set = (k: keyof ShipFrom) => (e: { target: { value: string } }) => setFrom(f => (f ? { ...f, [k]: e.target.value } : f))

  async function saveFrom(e: FormEvent) {
    e.preventDefault()
    if (!shop || !from) return
    if (!from.from_name.trim() || !from.from_street1.trim() || !from.from_city.trim() || !from.from_state.trim() || !from.from_zip.trim()) { toast('Add your name, street, city, state and ZIP', { kind: 'bad' }); return }
    setBusy('from')
    try { await saveShipFrom(shop.id, from); toast('Ship-from address saved', { kind: 'ok' }); refresh() }
    catch (err: any) { toast(err.message, { kind: 'bad' }) }
    setBusy('')
  }

  async function connect(e: FormEvent) {
    e.preventDefault()
    setBusy('connect')
    try { await connectWallet(shop?.id, name.trim(), phone); toast('Your shipping wallet is set up. Now add a card.', { kind: 'ok' }); await refresh() }
    catch (err: any) { toast(err.message, { kind: 'bad' }) }
    setBusy('')
  }

  async function openWallet() {
    setBusy('wallet')
    try { const { link } = await walletLink(shop?.id); window.location.href = link }
    catch (err: any) { toast(err.message, { kind: 'bad' }); setBusy('') }
  }

  const s = st && st !== 'error' ? st : null
  const fromDone = !!s?.from_ok
  const walletDone = !!(s?.connected && s?.has_card)

  return (
    <div className="stack wide-gap ship-wallet">
      <Link to="/shipping" className="back-link">‹ Shipping</Link>
      <div className="page-head"><div><span className="eyebrow">Shipping</span><h1>Shipping wallet</h1></div>
        {s?.mode === 'test' && <span className="chip-mini">Practice mode: labels are free and can't be mailed</span>}
      </div>

      <NovaSays mood="wink">
        Buy USPS, UPS and FedEx labels right here, at the same discounted rates the big shipping sites use. Your own card pays for postage, through EasyPost, our shipping partner. We never hold your money, and there's no extra fee from us.
      </NovaSays>

      {st === null && <p className="muted">Checking your wallet…</p>}
      {st === 'error' && <p className="warn-box">Couldn't reach the shipping service. Check your connection and open this page again.</p>}
      {s && !s.ready && <p className="warn-box">In-app labels aren't switched on for the app yet. Until they are, keep using <Link to="/shipping">Download for Pirate Ship</Link>.</p>}

      <section className="card stack">
        <div className="row-between"><h2 className="preview-title">1. Where you ship from</h2>{fromDone && <span className="ok-text">✓ Done</span>}</div>
        <p className="muted small">This goes on every label as the return address.</p>
        {!from ? <p className="muted">Loading…</p> : (
          <form className="stack cust-form" onSubmit={saveFrom}>
            <fieldset className="cust-group" disabled={isTeam}>
              <div className="cust-two">
                <label>Your name<input value={from.from_name} onChange={set('from_name')} autoCapitalize="words" /></label>
                <label>Shop name <span className="muted small">(optional)</span><input value={from.from_company} onChange={set('from_company')} placeholder={shop?.name} /></label>
              </div>
              <label>Street address<input value={from.from_street1} onChange={set('from_street1')} /></label>
              <label>Apt, suite or unit <span className="muted small">(if any)</span><input value={from.from_street2} onChange={set('from_street2')} /></label>
              <div className="cust-three">
                <label>City<input value={from.from_city} onChange={set('from_city')} autoCapitalize="words" /></label>
                <label>State<input value={from.from_state} onChange={set('from_state')} maxLength={2} autoCapitalize="characters" placeholder="PA" /></label>
                <label>ZIP<input value={from.from_zip} onChange={set('from_zip')} inputMode="numeric" /></label>
              </div>
              <label>Phone <span className="muted small">(carriers call this if there's a problem)</span><input value={from.from_phone} onChange={set('from_phone')} inputMode="tel" /></label>
            </fieldset>
            <fieldset className="cust-group" disabled={isTeam}>
              <legend>Your usual box or mailer <span className="muted small">(optional, in inches)</span></legend>
              <p className="muted small">Leave blank for poly mailers. Fill it in if you mostly ship in one box size; you can change it on any label.</p>
              <div className="cust-three">
                <label>Length<input value={from.parcel_length} onChange={set('parcel_length')} inputMode="decimal" /></label>
                <label>Width<input value={from.parcel_width} onChange={set('parcel_width')} inputMode="decimal" /></label>
                <label>Height<input value={from.parcel_height} onChange={set('parcel_height')} inputMode="decimal" /></label>
              </div>
            </fieldset>
            {isTeam ? <p className="muted small">Only the shop owner can change this.</p> : <button className="btn primary self-start" disabled={busy === 'from'}>{busy === 'from' ? 'Saving…' : 'Save address'}</button>}
          </form>
        )}
      </section>

      <section className="card stack">
        <div className="row-between"><h2 className="preview-title">2. Your shipping wallet</h2>{walletDone && <span className="ok-text">✓ Ready</span>}</div>
        {!s ? null : !s.plan_ok ? (
          <p className="muted">Buying labels in the app comes with the Crown and Empire plans. <Link to="/plans">See plans</Link></p>
        ) : !s.connected ? (
          isTeam || !s.owner ? <p className="muted">The shop owner sets up the wallet once. Ask them to open Shipping wallet.</p> : (
            <form className="stack" onSubmit={connect}>
              <p className="muted small">This makes your own account with EasyPost, our shipping partner, under your sign-in email. You only do this once.</p>
              <div className="cust-two">
                <label>Your full name<input value={name} onChange={e => setName(e.target.value)} autoCapitalize="words" /></label>
                <label>Phone<input value={phone} onChange={e => setPhone(e.target.value)} inputMode="tel" placeholder="(555) 555-5555" /></label>
              </div>
              <p className="muted small">By tapping the button you agree to EasyPost's <a href="https://www.easypost.com/terms" target="_blank" rel="noreferrer">terms of service</a>.</p>
              <button className="btn primary self-start" disabled={!s.ready || busy === 'connect'}>{busy === 'connect' ? 'Setting up…' : 'Set up my shipping wallet'}</button>
            </form>
          )
        ) : (
          <div className="stack">
            <div className="ship-wallet-status">
              <div><span className="muted small">Card on file</span><b>{s.has_card ? 'Yes' : 'Not yet'}</b></div>
              <div><span className="muted small">Wallet balance</span><b>{s.balance != null ? `$${Number(s.balance).toFixed(2)}` : '—'}</b></div>
            </div>
            {!s.has_card && <p className="warn-box">Add a card so you can buy labels. EasyPost tops your wallet up from it when it runs low.</p>}
            {s.owner && !isTeam
              ? <button className="btn gold self-start" disabled={busy === 'wallet'} onClick={openWallet}>{busy === 'wallet' ? 'Opening…' : s.has_card ? 'Manage card and money' : 'Add a card'}</button>
              : <p className="muted small">The shop owner manages the card.</p>}
            <p className="muted small">This opens EasyPost's secure page. Your card number goes straight to them, never to us. When you're done, it brings you back here.</p>
          </div>
        )}
      </section>

      {fromDone && walletDone && (
        <section className="card stack">
          <h2 className="preview-title">3. You're set</h2>
          <p className="muted">Open a packed order and tap <b>Buy label</b>, or use Ready to ship on the Shipping page.</p>
          <Link to="/shipping" className="btn primary self-start">Go to Shipping</Link>
        </section>
      )}
    </div>
  )
}
