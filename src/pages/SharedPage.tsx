import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import Sheet from '../components/Sheet'
import Avatar from '../components/Avatar'
import GuidelinesGate from '../components/GuidelinesGate'
import GoLiveNow from '../components/GoLiveNow'
import SharedSync from '../components/SharedSync'
import { JoinCode, LiveCodes, PageSharing } from '../components/LiveCodes'
import { useSession } from '../lib/session'
import { loadPublicProfiles, type PublicProfile } from '../lib/profile'
import { supabase } from '../lib/supabase'
import { useToast } from '../lib/toast'
import { loadLives, type Live } from '../lib/lives'
import { sharedWeekStart } from '../lib/dates'
import { fbConfigured, facebookLogin, loadFacebook } from '../lib/facebook'
import {
  bookSlotForLive, holdsTime, livesWithoutSlot, pickedStageId, rememberStage, sharedMinutes, loadMyNextSlot, loadMyStages, loadMembers, watchSlots, loadSlots, friendlySlotError, fmtTime, fmtDay, STATUS_LABEL,
  type Stage, type StageMember, type Slot,
} from '../lib/stage'

const pad = (n: number) => String(n).padStart(2, '0')
const dateStr = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const startOfDay = (d: Date) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x }
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)
/** Every shared Page live is one 1.5-hour slot. Slots can start on the hour or the half hour. */
export const SLOT_MIN = 90
const STARTS = Array.from({ length: 48 }, (_, i) => i * 30)
const startText = (m: number) => new Date(2000, 0, 1, Math.floor(m / 60), m % 60).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
const startAt = (date: string, m: number) => new Date(`${date}T${pad(Math.floor(m / 60))}:${pad(m % 60)}`)

/** Only seen before any calendar exists for this account. */
function Welcome({ onCode, onDone }: { onCode: () => void; onDone: () => void }) {
  return (
    <div className="stack wide-gap">
      <div className="page-head"><div><h1>Shared Page lives</h1></div></div>
      <p className="muted lead">Take turns going live on one Facebook Page. Book your time, get your own private stream key, and the app starts and ends your live right on time. Nobody ever needs the Page password.</p>
      <PageSharing stage={null} me={null} onEnterCode={onCode} onCreated={onDone} onLeft={onDone} />
    </div>
  )
}

function HostPanel({ stage, members, onChange }: { stage: Stage; members: StageMember[]; onChange: () => void }) {
  const toast = useToast()
  const [pages, setPages] = useState<{ id: string; name: string; followers: number | null; can_live: boolean }[] | null>(null)
  const [userToken, setUserToken] = useState('')
  const [busy, setBusy] = useState(false)
  const [warn, setWarn] = useState(String(stage.warn_min))
  const [late, setLate] = useState(String(stage.late_cancel_min ?? 10))
  const [rules, setRules] = useState(stage.guidelines ?? '')

  useEffect(() => { if (fbConfigured) loadFacebook().catch(() => null) }, [])
  useEffect(() => { setWarn(String(stage.warn_min)); setLate(String(stage.late_cancel_min ?? 10)); setRules(stage.guidelines ?? '') }, [stage])

  async function call(body: Record<string, unknown>) {
    const { data, error } = await supabase.functions.invoke('fb-page-connect', { body: { stage_id: stage.id, ...body } })
    if (error) {
      let msg = error.message
      try { msg = (await (error as any).context.json()).error ?? msg } catch { /* keep message */ }
      throw new Error(msg)
    }
    return data
  }

  async function connect() {
    setBusy(true)
    try {
      const FB = await loadFacebook()
      const token = await facebookLogin(FB)
      setUserToken(token)
      const data = await call({ action: 'pages', user_token: token })
      setPages(data.pages ?? [])
      if (!data.pages?.length) toast('That Facebook account does not manage any Pages', { kind: 'bad' })
    } catch (e: any) { toast(e.message, { kind: 'bad' }) }
    setBusy(false)
  }
  async function pick(pageId: string) {
    setBusy(true)
    try { const d = await call({ action: 'connect', user_token: userToken, page_id: pageId }); toast(`Connected ${d.page.name}`, { kind: 'ok' }); setPages(null); onChange() } catch (e: any) { toast(e.message, { kind: 'bad' }) }
    setBusy(false)
  }
  async function disconnect() {
    if (!confirm('Disconnect the Facebook Page? Booked slots will not get stream keys until it is connected again.')) return
    setBusy(true)
    try { await call({ action: 'disconnect' }); toast('Disconnected', { kind: 'ok' }); onChange() } catch (e: any) { toast(e.message, { kind: 'bad' }) }
    setBusy(false)
  }
  async function saveTimes() {
    const { error } = await supabase.from('stages').update({ warn_min: parseInt(warn, 10), late_cancel_min: parseInt(late, 10), guidelines: rules.trim() || null }).eq('id', stage.id)
    if (error) toast(error.message, { kind: 'bad' }); else { toast('Saved', { kind: 'ok' }); onChange() }
  }
  async function openWall(open: boolean) {
    const { error } = await supabase.rpc('set_wall_drops_open', { p_stage: stage.id, p_open: open })
    if (error) toast(error.message, { kind: 'bad' }); else { toast(open ? 'Sellers can post wall drops here now' : 'Only hosts can post wall drops now', { kind: 'ok' }); onChange() }
  }
  async function member(m: StageMember, patch: { role?: string; remove?: boolean }) {
    if (patch.remove && !confirm(`Remove ${m.display_name}? Their booked slots will be cancelled.`)) return
    const { error } = await supabase.rpc('set_stage_member', { p_stage: stage.id, p_user: m.user_id, p_role: patch.role ?? null, p_name: null, p_remove: !!patch.remove })
    if (error) toast(error.message, { kind: 'bad' }); else onChange()
  }

  return (
    <details className="card stack host-panel" open={!stage.fb_page_id}>
      <summary><span className="eyebrow">Host tools</span><b>Facebook connection, invites and sellers</b></summary>
      <div className="stack">
        <div className="stack tight-gap">
          <h3>Facebook Page</h3>
          {stage.fb_page_id ? (
            <div className="row-between"><span><span className="dot ok" /> Connected to <b>{stage.fb_page_name}</b></span><span className="row-gap"><button className="btn outline-gold small" disabled={busy || !fbConfigured} onClick={connect} title="Sign in again to give the app new Facebook permissions">{busy ? 'Connecting…' : 'Reconnect'}</button><button className="btn ghost small" disabled={busy} onClick={disconnect}>Disconnect</button></span></div>
          ) : !fbConfigured ? (
            <p className="muted small">The Facebook app is not set up yet. Once the App ID is added, a Connect button appears here.</p>
          ) : (
            <>
              <p className="muted small">A Page admin signs in with Facebook once. The Page login is never shared with sellers, and the app only uses it for lives, wall drops you or your sellers make, and reading and answering their comments.</p>
              <button className="btn primary" disabled={busy} onClick={connect}>{busy ? 'Connecting…' : 'Connect Facebook Page'}</button>
            </>
          )}
          {pages && pages.length > 0 && (
            <div className="stack tight-gap">
              <span className="muted small">Pick the shared Page:</span>
              {pages.map(p => (
                <button key={p.id} className="btn ghost" disabled={busy || !p.can_live} onClick={() => pick(p.id)}>
                  {p.name}{p.followers != null ? ` · ${p.followers.toLocaleString()} followers` : ''}{!p.can_live ? ' (no permission to post)' : ''}
                </button>
              ))}
            </div>
          )}
        </div>

        {stage.open_to_all
          ? <div className="stack tight-gap"><h3>Invite sellers</h3><p className="muted small">Every NovaScan seller is already on this calendar. New sellers join it by themselves when they sign up, so there is no code to give out.</p></div>
          : <LiveCodes stage={stage} sellers={members.length} />}

        {stage.fb_page_id && stage.wall_drops_open !== undefined && <div className="stack tight-gap">
          <h3>Wall drops</h3>
          <label className="check-row"><input type="checkbox" checked={stage.wall_drops_open} onChange={e => openWall(e.target.checked)} /> Let sellers post wall drops on this Page</label>
          <p className="muted small">Hosts always can. With this on, any seller here who has the wall drops add-on can put her pieces on the Page as regular posts.</p>
        </div>}

        <div className="row2">
          <label>Wrap-up warning
            <select value={warn} onChange={e => setWarn(e.target.value)}>{[2, 3, 5, 10, 15].map(n => <option key={n} value={n}>{n} minutes before the end</option>)}</select>
          </label>
          <div className="stack tight-gap"><span className="muted small">Go Live key</span><b>{stage.prep_min ? `${stage.prep_min} min before the start (hidden test)` : 'At the exact start time'}</b></div>
        </div>
        <p className="muted small">Sellers can go live any time during their booked time, even if they start late. Their slot ends at its stop time.</p>
        <label>Seller guidelines (shown every time the calendar opens)
          <textarea rows={4} value={rules} onChange={e => setRules(e.target.value)} placeholder={stage.open_to_all ? 'Leave empty to use the Dynamic Dazzle Bargain Basement Vendor Live Selling Guidelines' : 'Type your own Page rules, or leave empty for our simple starter guidelines'} />
        </label>
        {(warn !== String(stage.warn_min) || late !== String(stage.late_cancel_min ?? 10) || rules !== (stage.guidelines ?? '')) && <button className="btn primary small" onClick={saveTimes}>Save settings</button>}

        <div className="stack tight-gap">
          <h3>Sellers ({members.length})</h3>
          {members.map(m => (
            <div key={m.user_id} className="row-between member-row">
              <span>{m.display_name} {m.role === 'host' && <span className="pill gold">Host</span>}</span>
              {m.user_id !== stage.created_by && (
                <div className="row-gap">
                  <button className="link-btn" onClick={() => member(m, { role: m.role === 'host' ? 'seller' : 'host' })}>{m.role === 'host' ? 'Make seller' : 'Make host'}</button>
                  <button className="link-btn danger-text" onClick={() => member(m, { remove: true })}>Remove</button>
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
    </details>
  )
}

function BookSheet({ open, onClose, stage, day, onSaved, forLive, onBooked }: {
  open: boolean; onClose: () => void; stage: Stage; day: Date | null; onSaved: () => void
  /** Opened from a live show's Go live button: that live is picked, at its time or the next open time. */
  forLive?: string | null; onBooked?: (slotId: string) => void
}) {
  const toast = useToast()
  const { shop } = useSession()
  const [date, setDate] = useState('')
  const [startMin, setStartMin] = useState(19 * 60)
  const [title, setTitle] = useState('')
  const [liveId, setLiveId] = useState('')
  const [len, setLen] = useState(SLOT_MIN)
  const [lives, setLives] = useState<Live[]>([])
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!open) return
    setDate(dateStr(day ?? new Date())); setStartMin(19 * 60); setTitle(''); setLiveId(''); setLen(SLOT_MIN)
    loadLives(startOfDay(new Date())).then(async l => {
      // Lives that already have their shared time aren't offered again, so none gets booked twice.
      const need = shop ? new Set((await livesWithoutSlot(shop.id)).map(x => x.id)) : null
      let list = l.filter(x => x.status === 'planned' && (!need || need.has(x.id) || Date.parse(x.starts_at) < Date.now()))
      // A live show that started before today still counts when it's the one we came from.
      if (forLive && !list.some(x => x.id === forLive)) {
        const { data } = await supabase.from('lives').select('id,title,theme,starts_at,duration_min,host,notes,status').eq('id', forLive).maybeSingle()
        if (data) list = [data as Live, ...list]
      }
      setLives(list)
    }).catch(() => setLives([]))
  }, [open, day, forLive, shop])

  // What's booked on the picked date, whatever week the calendar behind is showing.
  const [slots, setSlots] = useState<Slot[]>([])
  useEffect(() => {
    if (!open || !date) return
    let alive = true
    const from = addDays(startAt(date, 0), -1)
    const load = () => loadSlots(stage.id, from, addDays(from, 3)).then(s => { if (alive) setSlots(s) }, () => null)
    load()
    const stop = watchSlots(stage.id, load)
    return () => { alive = false; stop() }
  }, [open, date, stage.id])

  const taken = useMemo(() => slots.filter(s => holdsTime(s) && date && dateStr(new Date(s.starts_at)) === date), [slots, date])
  const start = date ? startAt(date, startMin) : null
  const lenMs = len * 60000
  const end = start ? new Date(start.getTime() + lenMs) : null
  const startTaken = (m: number) => { const a = startAt(date, m).getTime(); return taken.some(s => Date.parse(s.starts_at) < a + lenMs && Date.parse(s.ends_at) > a) || a < Date.now() }
  const clash = start && end ? taken.find(s => new Date(s.starts_at) < end && new Date(s.ends_at) > start) : undefined

  async function pickLive(id: string) {
    setLiveId(id)
    const l = lives.find(x => x.id === id)
    if (l) {
      let s = new Date(l.starts_at)
      // The show is already under way (or its time has passed): offer the next open half hour instead.
      if (s.getTime() < Date.now()) s = await nextOpenStart()
      setDate(dateStr(s)); setStartMin(s.getHours() * 60 + (s.getMinutes() >= 30 ? 30 : 0)); setTitle(l.title); setLen(sharedMinutes(l.duration_min))
    }
  }
  /** The next half hour from now that nobody has booked (looks a day ahead). */
  async function nextOpenStart() {
    const soon = await loadSlots(stage.id, new Date(), addDays(new Date(), 2)).catch(() => [] as Slot[])
    const t = new Date(); t.setSeconds(0, 0)
    t.setMinutes(t.getMinutes() < 30 ? 30 : 60)
    for (let i = 0; i < 48; i++, t.setMinutes(t.getMinutes() + 30)) {
      const a = t.getTime()
      if (!soon.filter(holdsTime).some(x => Date.parse(x.starts_at) < a + lenMs && Date.parse(x.ends_at) > a)) return new Date(a)
    }
    return t
  }
  // Came from a live show's Go live button: pick it as soon as the list is in.
  useEffect(() => {
    if (open && forLive && lives.some(x => x.id === forLive) && liveId !== forLive) pickLive(forLive)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, forLive, lives])

  async function save(e: FormEvent) {
    e.preventDefault()
    if (!start || !end) return
    if (start.getTime() < Date.now()) return toast('Pick a time in the future', { kind: 'bad' })
    setBusy(true)
    const r = await bookSlotForLive(stage.id, liveId || null, title.trim() || 'Live sale', start, len)
    // Booked at another time than planned? The seller's own calendar follows. A show already under way keeps its start.
    const l = lives.find(x => x.id === liveId)
    if (!r.error && l && Date.parse(l.starts_at) > Date.now() && (Date.parse(l.starts_at) !== start.getTime() || l.duration_min !== len)) {
      await supabase.from('lives').update({ starts_at: start.toISOString(), duration_min: len }).eq('id', l.id)
    }
    setBusy(false)
    if (r.error) return toast(r.error, { kind: 'bad' })
    toast(`Booked ${fmtDay(start)}, ${fmtTime(start)} to ${fmtTime(end)}`, { kind: 'ok' })
    onSaved(); onClose()
    if (r.id) onBooked?.(r.id)
  }

  return (
    <Sheet open={open} onClose={onClose} title="Book your live">
      <form className="stack" onSubmit={save}>
        {lives.length > 0 && (
          <label>Use one of my planned lives (optional)
            <select value={liveId} onChange={e => pickLive(e.target.value)}>
              <option value="">No, just book a time</option>
              {lives.map(l => <option key={l.id} value={l.id}>{l.title} · {fmtDay(l.starts_at)} {fmtTime(l.starts_at)}</option>)}
            </select>
          </label>
        )}
        <label>Title<input value={title} onChange={e => setTitle(e.target.value)} placeholder="$2 Tuesday" /></label>
        <div className="row2">
          <label>Date<input type="date" required value={date} onChange={e => setDate(e.target.value)} /></label>
          <label>Start
            <select value={startMin} onChange={e => setStartMin(parseInt(e.target.value, 10))}>
              {STARTS.map(m => <option key={m} value={m} disabled={!!date && startTaken(m)}>{startText(m)}{date && startTaken(m) ? ' (taken)' : ''}</option>)}
            </select>
          </label>
        </div>
        <label>Length
          <select value={len} onChange={e => setLen(parseInt(e.target.value, 10))}>
            <option value={30}>30 min (mini show)</option>
            <option value={60}>1 hr</option>
            <option value={90}>1 hr 30 min</option>
          </select>
        </label>
        <p className="muted small">Lives are 30 minutes to 1.5 hours. Nobody can book over another seller.</p>
        {taken.length > 0 && (
          <div className="stack tight-gap">
            <span className="muted small">Already taken that day:</span>
            {taken.map(s => <span key={s.id} className="taken-row">{fmtTime(s.starts_at)} to {fmtTime(s.ends_at)} · {s.seller_name}</span>)}
          </div>
        )}
        {clash && <p className="danger-text small">That overlaps {clash.seller_name}'s slot ({fmtTime(clash.starts_at)} to {fmtTime(clash.ends_at)}). Only one seller can be live at a time.</p>}
        {start && end && !clash && <p className="muted small">Hard start {fmtTime(start)}, hard stop {fmtTime(end)}. You get a {stage.warn_min}-minute wrap-up warning.</p>}
        <button className="btn primary big" disabled={busy || !!clash}>{busy ? 'Booking…' : 'Book this slot'}</button>
      </form>
    </Sheet>
  )
}

export default function SharedPage() {
  const toast = useToast()
  const navigate = useNavigate()
  const { shop } = useSession()
  // Which Page's guidelines were agreed to on this visit (each Page has its own).
  const [agreed, setAgreed] = useState<string | null>(null)
  const [mine, setMine] = useState<{ stage: Stage; me: StageMember }[] | null>(null)
  const [pickId, setPickId] = useState(pickedStageId)
  const [members, setMembers] = useState<StageMember[]>([])
  // The week on screen, always Sunday to Saturday. null = this week, which turns over on Sunday at 12:00 AM Eastern.
  const [thisWeek, setThisWeek] = useState(() => sharedWeekStart().getTime())
  const [, setToday] = useState(() => dateStr(new Date())) // redraws the row when the day changes
  const [otherWeek, setOtherWeek] = useState<Date | null>(null)
  const weekAt = otherWeek && otherWeek.getTime() !== thisWeek ? otherWeek.getTime() : thisWeek
  const weekStart = useMemo(() => new Date(weekAt), [weekAt])
  const [pickedDay, setPickedDay] = useState<Date | null>(null)
  const [myNext, setMyNext] = useState<Slot | null>(null)
  const goWeek = (to: Date | null) => { setOtherWeek(to); setPickedDay(null) }
  useEffect(() => {
    const check = () => { setThisWeek(sharedWeekStart().getTime()); setToday(dateStr(new Date())) }
    const t = setInterval(check, 15000)
    // A phone that slept through midnight catches up the moment it's opened again.
    document.addEventListener('visibilitychange', check)
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', check) }
  }, [])
  const [slots, setSlots] = useState<Slot[]>([])
  const [book, setBook] = useState<{ day: Date | null; liveId?: string } | null>(null)
  // Go live from a live show: /shared-page?book=<live id> opens booking with that show picked.
  const [params, setParams] = useSearchParams()
  const bookFor = params.get('book')
  // An invite link brings the code along: /shared-page?code=ABCD2345
  const [entering, setEntering] = useState<string | null>(() => params.get('code'))
  const [err, setErr] = useState('')
  const [people, setPeople] = useState<Record<string, PublicProfile>>({})
  const [viewing, setViewing] = useState<PublicProfile | null>(null)

  const current = mine?.find(m => m.stage.id === pickId) ?? mine?.[0] ?? null
  const stage = current?.stage ?? null
  const me = current?.me ?? null

  const loadStages = useCallback(async () => {
    try { setErr(''); await supabase.rpc('join_open_stages').then(() => null, () => null); setMine(await loadMyStages()) } catch (e: any) { setErr(friendlySlotError(e.message)); setMine([]) }
  }, [])
  useEffect(() => { loadStages() }, [loadStages])
  useEffect(() => {
    if (!stage || !bookFor) return
    setBook({ day: null, liveId: bookFor })
    setParams(p => { p.delete('book'); return p }, { replace: true })
  }, [stage, bookFor, setParams])

  function goTo(id: string) { rememberStage(id); setPickId(id); setSlots([]); setMyNext(null); setMembers([]) }
  function closeCode() { setEntering(null); if (params.has('code')) setParams(p => { p.delete('code'); return p }, { replace: true }) }

  const refresh = useCallback(async () => {
    if (!stage) return
    try {
      const [m, s, mineNext] = await Promise.all([loadMembers(stage.id), loadSlots(stage.id, weekStart, addDays(weekStart, 7)), loadMyNextSlot(stage.id)])
      setMembers(m); setSlots(s); setMyNext(mineNext)
      setPeople(await loadPublicProfiles(s.map(x => x.user_id)))
    } catch (e: any) { setErr(friendlySlotError(e.message)) }
  }, [stage, weekStart])
  useEffect(() => { refresh() }, [refresh])

  // Live updates when anyone books, cancels, or goes live.
  useEffect(() => {
    if (!stage) return
    const ch = supabase.channel(`slots-${stage.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'live_slots', filter: `stage_id=eq.${stage.id}` }, () => refresh())
      .subscribe()
    return () => { supabase.removeChannel(ch) }
  }, [stage, refresh])

  async function cancel(s: Slot) {
    if (!confirm(`Cancel ${fmtDay(s.starts_at)}, ${fmtTime(s.starts_at)}? The time opens up for other sellers.${s.live_id && s.user_id === me?.user_id ? ' The live stays on your own calendar until you give it a new time or cancel it there.' : ''}`)) return
    const { error } = await supabase.rpc('cancel_slot', { p_slot: s.id })
    if (error) toast(error.message, { kind: 'bad' }); else { toast('Slot cancelled', { kind: 'ok' }); refresh() }
  }

  if (mine === null) return <div className="center-page"><p className="muted">Loading…</p></div>
  if (err && !stage) return <div className="stack"><h1>Shared Page lives</h1><p className="danger-text">{err}</p></div>
  if (entering !== null) return <JoinCode start={entering} onBack={closeCode} onJoined={async id => { goTo(id); await loadStages(); closeCode() }} />
  if (!stage || !me) return <Welcome onCode={() => setEntering('')} onDone={loadStages} />
  const pagePick = mine.length > 1 && (
    <select aria-label="Which Page" value={stage.id} onChange={e => goTo(e.target.value)}>{mine.map(m => <option key={m.stage.id} value={m.stage.id}>{m.stage.name}</option>)}</select>
  )
  if (agreed !== stage.id) return (
    <GuidelinesGate key={stage.id} stageId={stage.id} pageName={stage.name} community={!!stage.open_to_all} custom={stage.guidelines ?? null} onAgree={() => setAgreed(stage.id)} onDecline={() => navigate(shop ? '/' : '/profile')}>
      {pagePick && <label className="gate-switch">Go to another Page{pagePick}</label>}
      <button className="link-btn" onClick={() => setEntering('')}>I have a Facebook Live Code</button>
    </GuidelinesGate>
  )

  const days = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i))
  const now = Date.now()
  const onDay = (d: Date) => slots.filter(s => dateStr(new Date(s.starts_at)) === dateStr(d))
  // The day opened under the row on a phone: the one tapped, else today, else the first day of that week.
  const picked = days.find(d => pickedDay && dateStr(d) === dateStr(pickedDay)) ?? days.find(d => dateStr(d) === dateStr(new Date())) ?? days[0]
  const slotRow = (s: Slot) => {
    const mineSlot = s.user_id === me.user_id
    return (
      <div key={s.id} className={`slot-row ${mineSlot ? 'mine' : ''} st-${s.status}`}>
        <div className="slot-time">{fmtTime(s.starts_at)}<span>to {fmtTime(s.ends_at)}</span></div>
        <button type="button" className="slot-who-wrap plain" onClick={() => people[s.user_id] && setViewing(people[s.user_id])} aria-label={`About ${s.seller_name}`}>
          <Avatar name={s.seller_name} path={people[s.user_id]?.photo_path} size={30} />
          <span className="slot-who">
            <b>{s.seller_name}</b>
            <span className="muted small">{s.title}</span>
          </span>
        </button>
        <span className={`pill st-${s.status}`}>{STATUS_LABEL[s.status] ?? s.status}</span>
        {(mineSlot || me.role === 'host') && (
          <div className="row-gap slot-actions">
            {mineSlot && !['ended', 'missed'].includes(s.status) && <Link className="link-btn" to={`/on-air/${s.id}`}>On Air</Link>}
            {['booked', 'preparing', 'ready'].includes(s.status) && new Date(s.starts_at).getTime() > now && <button className="link-btn danger-text" onClick={() => cancel(s)}>Cancel</button>}
          </div>
        )}
      </div>
    )
  }

  return (
    <div className="stack wide-gap">
      <div className="page-head">
        <div>
          <span className="eyebrow">Sell · Shared Page</span>
          <h1>{stage.name}</h1>
          <p className="muted small">{stage.fb_page_id ? <>Goes live on <b>{stage.fb_page_name}</b></> : <span className="danger-text">Facebook Page not connected yet</span>} · lives of 30 minutes to 1.5 hours, one seller at a time · hard start and stop · times in your time zone</p>
        </div>
        <div className="row-gap">
          {pagePick}
          <button className="btn primary" onClick={() => setBook({ day: null })}>+ Book your slot</button>
        </div>
      </div>
      {err && <p className="danger-text">{err}</p>}
      <div className="card stack tight-gap go-now-card">
        <b>Go live now</b>
        <GoLiveNow stageId={stage.id} title="Mini show" />
      </div>

      {myNext && (
        <Link to={`/on-air/${myNext.id}`} className="card next-slot">
          <div>
            <span className="eyebrow">Your next slot</span>
            <b>{myNext.title}</b>
            <span className="muted">{fmtDay(myNext.starts_at)} · {fmtTime(myNext.starts_at)} to {fmtTime(myNext.ends_at)}</span>
          </div>
          <span className="btn gold">Open On Air</span>
        </Link>
      )}

      <SharedSync onChange={refresh} watch={slots} />

      {me.role === 'host' && <HostPanel key={stage.id} stage={stage} members={members} onChange={() => { loadStages(); refresh() }} />}

      <div className="card stack">
        <div className="row-between">
          <button className="icon-btn" aria-label="Previous week" onClick={() => goWeek(addDays(weekStart, -7))}>‹</button>
          <div className="cal-title">
            <h2>{fmtDay(days[0]).replace(/^\w+, /, '')} to {fmtDay(days[6]).replace(/^\w+, /, '')}</h2>
            {weekAt === thisWeek ? <span className="muted small">This week</span> : <button className="link-btn" onClick={() => goWeek(null)}>Back to this week</button>}
          </div>
          <button className="icon-btn" aria-label="Next week" onClick={() => goWeek(addDays(weekStart, 7))}>›</button>
        </div>
        <div className="slot-week">
          {days.map(d => {
            const list = onDay(d)
            const past = addDays(d, 1).getTime() <= now
            const today = dateStr(d) === dateStr(new Date())
            const held = list.filter(s => s.status !== 'missed')
            return (
              <div key={dateStr(d)} className={`slot-day ${past ? 'past' : ''} ${today ? 'today' : ''} ${dateStr(d) === dateStr(picked) ? 'picked' : ''}`}>
                <button type="button" className="slot-day-head" aria-pressed={dateStr(d) === dateStr(picked)} onClick={() => setPickedDay(d)}
                  aria-label={`${fmtDay(d)}${today ? ', today' : ''}, ${held.length ? `${held.length} live${held.length === 1 ? '' : 's'}` : 'wide open'}`}>
                  <span>{d.toLocaleDateString(undefined, { weekday: 'short' })}</span>
                  <b>{d.getDate()}</b>
                  <i className={`slot-count ${held.some(s => s.user_id === me.user_id) ? 'mine' : ''} ${held.length ? '' : 'none'}`}>{held.length || ''}</i>
                </button>
                <div className="slot-day-list">
                  {!past && <button className="link-btn" onClick={() => setBook({ day: d })}>+ Book</button>}
                  {list.length === 0 && <span className="muted small">{past ? 'No lives' : 'Wide open'}</span>}
                  {list.map(slotRow)}
                </div>
              </div>
            )
          })}
        </div>
        {/* Phones and tablets: the seven days stay in one row, and the picked day opens right under them. */}
        <div className="slot-picked stack tight-gap">
          <div className="row-between">
            <b>{fmtDay(picked)}</b>
            {addDays(picked, 1).getTime() > now && <button className="btn outline-gold small" onClick={() => setBook({ day: picked })}>+ Book this day</button>}
          </div>
          {onDay(picked).length === 0 && <span className="muted">{addDays(picked, 1).getTime() > now ? 'Wide open' : 'No lives'}</span>}
          {onDay(picked).map(slotRow)}
        </div>
      </div>

      <PageSharing stage={stage} me={me} onEnterCode={() => setEntering('')} onCreated={async id => { goTo(id); await loadStages() }} onLeft={async () => { goTo(''); await loadStages() }} />

      <Sheet open={!!viewing} onClose={() => setViewing(null)} title="Seller">
        {viewing && (
          <div className="seller-card">
            <Avatar name={viewing.display_name} path={viewing.photo_path} size={72} />
            <div className="stack tight-gap">
              <h2>{viewing.display_name}</h2>
              {viewing.bio && <p>{viewing.bio}</p>}
              {viewing.email && <a href={`mailto:${viewing.email}`}>{viewing.email}</a>}
              {viewing.phone && <a href={`tel:${viewing.phone}`}>{viewing.phone}</a>}
              {!viewing.bio && !viewing.email && !viewing.phone && <p className="muted small">This seller keeps their details private.</p>}
            </div>
          </div>
        )}
      </Sheet>

      <BookSheet open={!!book} onClose={() => setBook(null)} stage={stage} day={book?.day ?? null} onSaved={refresh}
        forLive={book?.liveId ?? null} onBooked={id => { if (book?.liveId) navigate(`/on-air/${id}`) }} />
    </div>
  )
}
