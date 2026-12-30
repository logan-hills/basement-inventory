import { useCallback, useEffect, useState } from 'react'
import Icon from '../components/Icon'
import MoreActions from '../components/ActionSheet'
import { Link, useNavigate, useParams } from 'react-router-dom'
import LiveForm from '../components/LiveForm'
import { supabase } from '../lib/supabase'
import { useSession } from '../lib/session'
import { useToast } from '../lib/toast'
import { money } from '../lib/data'
import { downloadBotCsv, downloadLoyalShops } from '../lib/liveExport'
import { durationText, livePrice, liveWhen, loadLive, type Live, type LiveItem } from '../lib/lives'
import { shelfPrice } from '../lib/stock'
import { showLive } from '../lib/liveNumbers'
import { isShownCode } from '../lib/shown'
import { can } from '../lib/plan'
import { bookSlotForLive, cancelSlotsFor, fmtDay, fmtTime, myBookingStages, sharedMinutes, upcomingSlotsFor, SLOT_FIELDS, STATUS_LABEL, type Slot } from '../lib/stage'
import GoLiveNow from '../components/GoLiveNow'
import { useTools } from '../lib/tools'

export default function LiveDetail() {
  const { id } = useParams()
  const navigate = useNavigate()
  const { shop, settings, isTeam } = useSession()
  const { on } = useTools()
  const toast = useToast()
  const [live, setLive] = useState<Live | null | undefined>(undefined)
  const [items, setItems] = useState<LiveItem[]>([])
  const [editing, setEditing] = useState(false)
  // Going live happens on a booked Shared Page slot. This is the slot for this show, if one is booked.
  const [slot, setSlot] = useState<Slot | null | undefined>(undefined)
  // Bot Only shops have no stock: they see the live and the bot, not the item list, stock or Get ready tools.
  const inv = can(shop?.plan, 'inventory')
  const kit = can(shop?.plan, 'toolkit')

  const load = useCallback(async () => {
    const r = await loadLive(id!).catch(() => null)
    setLive(r?.live ?? null); setItems(r?.items ?? [])
    if (r?.trimmed.length) toast(`Took ${r.trimmed.reduce((n, t) => n + t.removed, 0)} damaged or missing piece${r.trimmed.reduce((n, t) => n + t.removed, 0) === 1 ? '' : 's'} off this live: ${r.trimmed.map(t => `#${showLive(t.live)}`).join(', ')}`, { kind: 'ok' })
  }, [id])
  useEffect(() => { load() }, [load])
  useEffect(() => {
    if (!id) return
    supabase.from('live_slots').select(SLOT_FIELDS).eq('live_id', id).neq('status', 'cancelled').gt('ends_at', new Date().toISOString())
      .order('starts_at').limit(1)
      .then(({ data }) => setSlot(((data as any)?.[0] as Slot) ?? null), () => setSlot(null))
  }, [id, live])

  async function setItem(li: LiveItem, patch: Partial<Pick<LiveItem, 'qty' | 'sale_price'>>) {
    setItems(list => list.map(x => (x.id === li.id ? { ...x, ...patch } : x)))
    const { error } = await supabase.from('live_items').update(patch).eq('id', li.id)
    if (error) toast(error.message, { kind: 'bad' })
  }
  async function removeItem(li: LiveItem) {
    setItems(list => list.filter(x => x.id !== li.id))
    await supabase.from('live_items').delete().eq('id', li.id)
    toast(`Removed #${showLive(li.variant.live_number)}`, {
      undo: async () => { await supabase.from('live_items').insert({ shop_id: shop!.id, live_id: li.live_id, variant_id: li.variant_id, qty: li.qty, sale_price: li.sale_price, sort: li.sort }); load() },
    })
  }
  async function setStatus(status: string) {
    if (!live) return
    // Back on the calendar means back on the shared calendar too. If someone took the time meanwhile, say so.
    if (status === 'planned' && Date.parse(live.starts_at) > Date.now()) {
      if (isTeam) { toast('The shop owner puts a live back, because it books time on the shared calendar.', { kind: 'bad' }); return }
      try {
        const [stage] = await myBookingStages()
        if (stage && !(await upcomingSlotsFor(live.id)).length) {
          const min = sharedMinutes(live.duration_min)
          const r = await bookSlotForLive(stage.id, live.id, live.title, new Date(live.starts_at), min)
          if (r.error) { toast(`${r.error} Tap More, then Edit the details, to give this live a new time first.`, { kind: 'bad' }); return }
          if (min !== live.duration_min) await supabase.from('lives').update({ duration_min: min }).eq('id', live.id)
        }
      } catch { toast("We couldn't reach the shared calendar. Check your internet and try again.", { kind: 'bad' }); return }
    }
    await supabase.from('lives').update({ status }).eq('id', live.id)
    // A cancelled show frees its time on the shared calendar, so another seller can book it.
    const freed = status === 'cancelled' ? await cancelSlotsFor(live.id) : 0
    toast(status === 'done' ? 'Marked as done' : status === 'cancelled' ? `Live cancelled${freed ? ' and its shared calendar time freed' : ''}` : 'Back to planned', { kind: 'ok' })
    load()
  }
  async function del() {
    if (!live) return
    if (!window.confirm(`Delete "${live.title}" and its item list? This can't be undone.`)) return
    await cancelSlotsFor(live.id)
    await supabase.from('lives').delete().eq('id', live.id)
    navigate('/calendar')
  }

  const exportLoyalShops = () => { if (live) downloadLoyalShops(live, items) }
  const exportCsv = () => { if (live) downloadBotCsv(live, items, settings.botColumns) }

  if (live === undefined) return <p className="muted">Loading…</p>
  if (live === null) return <div className="empty card"><b>That live wasn't found</b><Link className="btn ghost" to="/calendar">Calendar</Link></div>

  const units = items.reduce((s, i) => s + i.qty, 0)
  const total = items.reduce((s, i) => s + i.qty * livePrice(i), 0)
  const cost = items.reduce((s, i) => s + i.qty * Number(i.variant.cost ?? 0), 0)
  const missingCost = items.some(i => i.variant.cost == null)
  const short = items.filter(i => i.variant.units.filter(u => u.status === 'in_stock').length < i.qty)

  return (
    <div className="stack wide-gap">
      <Link to="/calendar" className="back-link">‹ Calendar</Link>
      <div className="page-head">
        <div>
          <span className="eyebrow">{live.theme ?? 'Live'}{live.host ? ` · ${live.host}` : ''}{live.status !== 'planned' ? ` · ${live.status === 'done' ? 'Done' : 'Cancelled'}` : ''}</span>
          <h1>{live.title}</h1>
          <span className="muted">{liveWhen(live)} · {durationText(live.duration_min)}</span>
        </div>
        <div className="page-actions">
          <MoreActions title="More for this live" items={[
            { label: 'Download for Loyal Shops', hint: 'The item file Loyal Shops imports', icon: 'download', onClick: exportLoyalShops, disabled: !items.length },
            { label: 'Download my bot CSV', hint: 'For any other comment bot, using your columns', icon: 'download', onClick: exportCsv, disabled: !items.length },
            { label: 'Planner and poster', hint: 'Theme, run of show, poster and checklist', icon: 'sparkle', to: `/lives/${live.id}/plan` },
            { label: 'Edit the details', hint: 'Title, date, time, host and notes', icon: 'calendar', onClick: () => setEditing(true) },
            live.status === 'planned'
              ? { label: 'Mark live as done', hint: 'Moves it out of your upcoming lives', icon: 'sparkle', onClick: () => setStatus('done') }
              : { label: 'Back to planned', hint: 'Puts it back on your upcoming lives', icon: 'calendar', onClick: () => setStatus('planned') },
            ...(live.status === 'planned' ? [{ label: 'Cancel live', hint: 'Keeps it on the calendar, marked cancelled', icon: 'clock', onClick: () => setStatus('cancelled') }] : []),
            { label: 'Delete this live', hint: 'Removes it for good', icon: 'damaged', tone: 'danger' as const, onClick: del },
          ]} />
          {kit && live.status === 'planned' && <Link className="btn gold" to={`/lives/${live.id}/ready`}><Icon name="sparkle" size={18} />Get ready steps</Link>}
          {kit && <Link className="btn outline-gold" to={`/live?for=${live.id}`}><Icon name="plus" size={18} />Add items</Link>}
          {(on('bot') || slot || !inv) && <Link className="btn ghost" to={`/lives/${live.id}/bot${slot ? `?slot=${slot.id}` : ''}`}>Comment bot</Link>}
        </div>
      </div>
      {live.status === 'planned' && !isTeam && slot !== undefined && (slot || on('shared')) && (
        <section className={`card stack go-live-card ${slot && ['live', 'ready'].includes(slot.status) ? 'on' : ''}`} aria-label="Go live">
          {slot ? <>
            <span className="eyebrow">Go live · {STATUS_LABEL[slot.status] ?? slot.status}</span>
            <b className="big-text">{fmtDay(slot.starts_at)}, {fmtTime(slot.starts_at)} to {fmtTime(slot.ends_at)}</b>
            <span className="muted">Open On Air for your Go Live key. It unlocks a few minutes before your start time, and the comment bot turns on once you’re live.</span>
            <Link className="btn primary self-start" to={`/on-air/${slot.id}`}><Icon name="live" size={18} />Go live</Link>
          </> : <>
            <span className="eyebrow">Go live</span>
            <b className="big-text">Book your time on the Page to go live</b>
            <span className="muted">This show isn’t booked on the shared Page yet. Book a time (30 minutes to 1.5 hours) and you get your own Go Live key on the On Air screen at your start time, or go live now if the Page is open.</span>
            <Link className="btn primary self-start" to={`/shared-page?book=${live.id}`}><Icon name="live" size={18} />Book my time and go live</Link>
            <GoLiveNow liveId={live.id} title={live.title} />
          </>}
        </section>
      )}
      {live.notes && <p className="card muted">{live.notes}</p>}

      {!inv && (
        <div className="card stack">
          <b>Your bot report is in Comment bot</b>
          <span className="muted">Start the bot when you go live. It lists every claim in the order people commented, and you can download the sales sheet when you're done.</span>
          <Link className="btn gold self-start" to={`/lives/${live.id}/bot`}>Open the comment bot</Link>
        </div>
      )}
      {inv && <>
      <div className="stat-row">
        <div className="stat"><span>Items planned</span><b>{units}</b></div>
        <div className="stat"><span>Projected sales</span><b className="gold">{money(total)}</b></div>
        <div className="stat"><span>Projected profit</span><b className="ok-text">{money(total - cost)}</b>{missingCost && <small className="muted">some costs missing</small>}</div>
        <div className="stat"><span>Avg price</span><b>{money(units ? total / units : 0)}</b></div>
      </div>
      <section className="card shown-steps" aria-label="Show one, keep the rest shelved">
        <div className="hit-text grow">
          <b>Show one, keep the rest shelved</b>
          <span className="muted small">Pull one sample per Live # for your shown box. After packing, scan the samples that didn't sell back into their bins.</span>
        </div>
        <div className="row-gap">
          <Link className={`btn ${live.status === 'planned' ? 'gold' : 'outline-gold'}`} to={`/lives/${live.id}/pull`}><Icon name="scan" size={18} />Pull one of each</Link>
          <Link className={`btn ${live.status === 'planned' ? 'outline-gold' : 'gold'}`} to={`/lives/${live.id}/leftovers`}><Icon name="pack" size={18} />Put away leftovers</Link>
        </div>
      </section>
      {short.length > 0 && <p className="warn-box">{short.length} item{short.length === 1 ? ' has' : 's have'} fewer in stock than planned: {short.map(s => `#${showLive(s.variant.live_number)}`).join(', ')}.</p>}

      <div className="card stack">
        <div className="row-between"><span className="eyebrow">Item list · this is what goes in the bot CSV</span><Link className="link-btn" to="/settings/bot">Change CSV columns</Link></div>
        {items.length === 0 && (
          <div className="empty"><b>No items yet</b><span className="muted">Pick items in Get ready for live, add them to your cart, then check out to this live.</span><Link className="btn gold" to={`/live?for=${live.id}`}>Pick items</Link></div>
        )}
        {items.map(li => {
          const stock = li.variant.units.filter(u => u.status === 'in_stock')
          const shown = stock.filter(u => isShownCode(u.location?.code)).length
          const bins = [...new Set(stock.map(u => u.location?.code).filter(c => c && !isShownCode(c)))]
          return (
            <div key={li.id} className="order-line">
              <span className="live-num small-live">#{showLive(li.variant.live_number)}</span>
              <div className="hit-text grow">
                <Link to={`/item/${li.variant.item.id}`}><b>{li.variant.item.name}</b></Link>{li.variant.label !== 'One size' && <span className="variant-badge">{li.variant.label}</span>}
                <span className="muted small"><b className="shelf-count">{stock.length - shown} on shelf</b>{bins.length ? ` · ${bins.join(', ')}` : ''}{shown ? ` · ${shown} in your shown box` : ''} · regular {money(li.variant.price)}{shelfPrice(li.variant) !== Number(li.variant.price ?? 0) ? ` · on sale ${money(shelfPrice(li.variant))}` : ''}</span>
              </div>
              <label className="mini-field">Qty<input inputMode="numeric" defaultValue={li.qty} onBlur={e => { const n = parseInt(e.target.value, 10); if (n > 0 && n !== li.qty) setItem(li, { qty: n }) }} /></label>
              <label className="mini-field">Live price<input inputMode="decimal" defaultValue={li.sale_price ?? ''} placeholder={li.variant.price != null ? shelfPrice(li.variant).toFixed(2) : ''} onBlur={e => { const v = e.target.value.trim(); const n = v === '' ? null : Number(v); if (n === null || !Number.isNaN(n)) setItem(li, { sale_price: n }) }} /></label>
              <button className="icon-btn danger-text" aria-label="Remove from live" onClick={() => removeItem(li)}>×</button>
            </div>
          )
        })}
      </div>
      </>}

      <LiveForm open={editing} live={live} onClose={() => setEditing(false)} onSaved={() => load()} />
    </div>
  )
}
