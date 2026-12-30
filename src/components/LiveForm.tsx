import { useEffect, useMemo, useState, type FormEvent } from 'react'
import KeyCategories from './KeyCategories'
import Sheet from './Sheet'
import { supabase } from '../lib/supabase'
import { useSession } from '../lib/session'
import { useToast } from '../lib/toast'
import type { Live } from '../lib/lives'
import { saveCategories } from '../lib/planner'
import {
  bookSlotForLive, clashAt, moveSlotForLive, fmtDay, fmtTime, loadSlots, myBookingStages, rememberStage, watchSlots, upcomingSlotsFor, MINI_SHOW_MIN, SHARED_SLOT_MIN,
  type Slot, type Stage,
} from '../lib/stage'

const pad = (n: number) => String(n).padStart(2, '0')
const dateStr = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const timeStr = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
/** Half-hour start times for the shared calendar: 00:00, 00:30 … 23:30. */
const HALF_HOURS = Array.from({ length: 48 }, (_, i) => `${pad(Math.floor(i / 2))}:${i % 2 ? '30' : '00'}`)
const halfText = (t: string) => new Date(`2000-01-01T${t}`).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
/** Shared Page lives run 30 minutes to 1.5 hours, in 30-minute steps when booked ahead. */
const SHARED_LENGTHS = [30, 60, 90]

/**
 * Every date the show runs: the first one, then each picked weekday for `weeks` weeks.
 * LaVerne's Tuesday and Sunday show: pick Tue and Sun, For 13 weeks, and it's on both calendars for 3 months.
 */
function showDates(first: Date, weeks: number, days: number[]): Date[] {
  if (weeks <= 1) return [first]
  const pickDays = [...new Set([first.getDay(), ...days])].sort((a, b) => a - b)
  const out: Date[] = []
  for (let w = 0; w < weeks; w++) {
    for (const d of pickDays) {
      const t = new Date(first)
      t.setDate(first.getDate() - first.getDay() + d + 7 * w)
      if (t.getTime() >= first.getTime()) out.push(t)
    }
  }
  return out
}

/** Create or edit a live. `day` pre-fills the date when adding from the calendar. */
export default function LiveForm({ open, onClose, live, day, preset, onSaved }: { open: boolean; onClose: () => void; live?: Live | null; day?: Date | null; preset?: { title?: string; theme?: string; plan?: Record<string, unknown> } | null; onSaved: (id: string) => void }) {
  const { shop, settings, isTeam } = useSession()
  const toast = useToast()
  const [title, setTitle] = useState('')
  const [theme, setTheme] = useState('')
  const [host, setHost] = useState('')
  const [date, setDate] = useState('')
  const [time, setTime] = useState('19:00')
  const [duration, setDuration] = useState(String(settings.liveDurationMin))
  const [notes, setNotes] = useState('')
  // Left undefined until she taps one, so the theme keeps choosing them.
  const [cats, setCats] = useState<string[] | undefined>(undefined)
  const [catsTouched, setCatsTouched] = useState(false)
  const [repeat, setRepeat] = useState('1')
  const [days, setDays] = useState<number[]>([])
  const [busy, setBusy] = useState(false)
  // On a shared Page, every live is booked on the shared calendar too, and only open times can be picked.
  const [stage, setStage] = useState<Stage | null | undefined>(undefined)
  const [pages, setPages] = useState<Stage[]>([])
  const [booked, setBooked] = useState<Slot[]>([])
  const [mySlots, setMySlots] = useState<Slot[]>([])
  // The shared calendar couldn't be read. Nothing is scheduled until it can, so no live goes without its time.
  const [noRead, setNoRead] = useState(false)
  const [again, setAgain] = useState(0)
  useEffect(() => {
    if (!open) return
    if (isTeam) { setStage(null); return }
    let alive = true
    setStage(undefined); setNoRead(false)
    // Editing a live that's already booked keeps it on the Page it was booked on.
    Promise.all([myBookingStages(), live ? upcomingSlotsFor(live.id) : []]).then(([l, slots]) => {
      if (!alive) return
      const on = slots[0]?.stage_id
      setMySlots(slots)
      setPages(on ? [] : l)
      setStage((on ? l.find(p => p.id === on) : l[0]) ?? null)
    }).catch(() => { if (alive) setNoRead(true) })
    return () => { alive = false }
  }, [open, isTeam, live, again])
  // A show that's already over stays as it is: only upcoming lives are booked on the shared calendar.
  // Moving an old one to a new date counts as upcoming, so it needs a time too. A cancelled show holds no time.
  const upcoming = !live || (live.status === 'planned' && (Date.parse(live.starts_at) > Date.now() || new Date(`${date}T${time}`).getTime() > Date.now()))
  const shared = !!stage && upcoming
  // Shared time is the shop owner's to book, so a team member can fix a live's details but not its time.
  const timeLocked = isTeam && upcoming

  useEffect(() => {
    if (!open) return
    setDays([]); setCats(undefined); setCatsTouched(false)
    if (live) {
      const s = new Date(live.starts_at)
      setTitle(live.title); setTheme(live.theme ?? ''); setHost(live.host ?? ''); setDate(dateStr(s)); setTime(timeStr(s))
      setDuration(String(live.duration_min)); setNotes(live.notes ?? ''); setRepeat('1')
    } else {
      const d = day ?? new Date()
      setTitle(preset?.title ?? ''); setTheme(preset?.theme ?? settings.liveThemes[0] ?? ''); setHost(settings.hosts[0] ?? ''); setDate(dateStr(d)); setTime('19:00')
      setDuration(String(settings.liveDurationMin)); setNotes(''); setRepeat('1')
    }
  }, [open, live, day, settings, preset])

  useEffect(() => {
    if (!open || !live) return
    let alive = true
    supabase.from('lives').select('plan').eq('id', live.id).maybeSingle().then(({ data }) => { if (alive) setCats(now => now ?? (data?.plan as { categories?: string[] } | null)?.categories) })
    return () => { alive = false }
  }, [open, live])

  // On the shared calendar a live starts on the hour or half hour and runs 30, 60 or 90 minutes.
  useEffect(() => {
    if (!shared) return
    if (!HALF_HOURS.includes(time)) setTime(HALF_HOURS.find(t => t >= time) ?? '19:00')
    if (!SHARED_LENGTHS.includes(parseInt(duration, 10))) setDuration(String(SHARED_SLOT_MIN))
  }, [shared, time, duration])

  const weeks = live ? 1 : Math.max(1, Math.min(520, parseInt(repeat, 10) || 1))
  const minutes = Math.max(1, parseInt(duration, 10) || 90)
  const dates = useMemo(() => date && time ? showDates(new Date(`${date}T${time}`), weeks, days) : [], [date, time, weeks, days])

  // What's already booked on the shared calendar over the dates this show would use.
  useEffect(() => {
    if (!stage || !dates.length) { setBooked([]); return }
    let alive = true
    const from = new Date(dates[0]); from.setHours(0, 0, 0, 0)
    const to = new Date(dates[dates.length - 1].getTime() + 2 * 86400000)
    const load = () => loadSlots(stage.id, from, to).then(s => { if (alive) setBooked(s) }, () => { if (alive) setBooked([]) })
    load()
    // Someone cancels or deletes a live: their time shows as open here the moment it happens.
    const stop = watchSlots(stage.id, load)
    return () => { alive = false; stop() }
  }, [stage, dates])

  const mine = new Set(mySlots.map(s => s.id))
  const clashes = shared ? dates.map(d => ({ d, s: booked.find(b => !mine.has(b.id) && clashAt([b], d, minutes)) })).filter(x => x.s) : []
  const openDates = shared ? dates.filter(d => !clashes.some(c => c.d === d)) : dates
  const firstDay = date ? new Date(`${date}T00:00`) : null
  const takenStart = (t: string) => !!firstDay && (new Date(`${date}T${t}`).getTime() < Date.now() || !!clashAt(booked.filter(b => !mine.has(b.id)), new Date(`${date}T${t}`), minutes))
  const timeChanged = !!live && (Date.parse(live.starts_at) !== new Date(`${date}T${time}`).getTime() || live.duration_min !== minutes)

  async function save(e: FormEvent) {
    e.preventDefault()
    if (!shop || !date) return
    const start = new Date(`${date}T${time || '19:00'}`)
    const future = start.getTime() > Date.now()
    if (timeLocked && (!live || timeChanged)) { toast('The shop owner schedules lives, because each one books time on the shared calendar.', { kind: 'bad' }); return }
    if (shared && !live && !future) { toast('Pick a time from now on. To go live right now, use Go live now on the shared Page.', { kind: 'bad' }); return }
    if (shared && !live && !openDates.length) { toast('Those times are all taken on the shared calendar. Pick another time.', { kind: 'bad' }); return }
    if (shared && live && future && (timeChanged || !mySlots.length) && clashes.length) { toast(`That time is taken on the shared calendar by ${clashes[0].s!.seller_name}. Pick another time.`, { kind: 'bad' }); return }
    setBusy(true)
    const base = { shop_id: shop.id, title: title.trim() || theme || 'Live sale', theme: theme || null, host: host || null, duration_min: minutes, notes: notes.trim() || null }
    let id = live?.id ?? ''
    if (live) {
      // The shared time comes first: if it can't be had, the live stays exactly as it was.
      const rebook = shared && !!stage && future && (timeChanged || !mySlots.length || mySlots.some(s => s.status === 'booked' && s.title !== base.title))
      if (rebook) {
        const why = await moveSlotForLive(stage!.id, live.id, mySlots, base.title, start, minutes)
        if (why) { toast(`Nothing changed. ${why}`, { kind: 'bad' }); setMySlots(await upcomingSlotsFor(live.id).catch(() => mySlots)); setBusy(false); return }
      }
      const { error } = await supabase.from('lives').update({ ...base, starts_at: start.toISOString() }).eq('id', live.id)
      if (error) { toast(error.message, { kind: 'bad' }); setMySlots(await upcomingSlotsFor(live.id).catch(() => mySlots)); setBusy(false); return }
      if (catsTouched && cats) await saveCategories(live.id, cats).catch(() => toast('Saved, but the key categories didn\'t. Open the live and try them again.', { kind: 'bad' }))
      toast(rebook ? `Saved on your calendar and the shared calendar, ${fmtDay(start)} ${fmtTime(start)}` : 'Saved', { kind: 'ok' })
    } else {
      const when = shared ? openDates : dates
      const rows = when.map(d => ({ ...base, ...(preset?.plan || (catsTouched && cats) ? { plan: { ...preset?.plan, ...(catsTouched && cats ? { categories: cats } : {}) } } : {}), starts_at: d.toISOString() }))
      const { data, error } = await supabase.from('lives').insert(rows).select('id,starts_at')
      if (error) { toast(error.message.includes('lives') ? 'The calendar needs a quick database update first.' : error.message, { kind: 'bad' }); setBusy(false); return }
      const made = (data ?? []) as { id: string; starts_at: string }[]
      id = made[0].id
      if (shared && stage) {
        // Book each show on the shared calendar. If someone grabbed a time a second ago, that show is taken back off.
        const lost: { id: string; starts_at: string }[] = []
        let why = ''
        for (const l of made) {
          const r = await bookSlotForLive(stage.id, l.id, base.title, new Date(l.starts_at), minutes)
          if (r.error) { lost.push(l); why = r.error }
        }
        if (lost.length) await supabase.from('lives').delete().in('id', lost.map(l => l.id))
        const ok = made.length - lost.length
        if (!ok) { toast(`Not scheduled. ${why}`, { kind: 'bad' }); setBusy(false); return }
        id = made.find(l => !lost.includes(l))!.id
        const skipped = clashes.length + lost.length
        toast(`${ok === 1 ? 'Live scheduled' : `Scheduled ${ok} lives`} on your calendar and the shared calendar${skipped ? `. Skipped ${skipped} taken time${skipped === 1 ? '' : 's'}` : ''}`, { kind: 'ok' })
      } else toast(made.length > 1 ? `Scheduled ${made.length} lives` : 'Live scheduled', { kind: 'ok' })
    }
    setBusy(false)
    onSaved(id)
    onClose()
  }

  return (
    <Sheet open={open} onClose={onClose} title={live ? 'Edit live' : 'Schedule a live'}>
      <form className="stack" onSubmit={save}>
        <label>Title<input value={title} onChange={e => setTitle(e.target.value)} placeholder={theme || '$2 Tuesday'} /></label>
        <div className="row2">
          <label>Theme
            <select value={theme} onChange={e => setTheme(e.target.value)}>
              <option value="">No theme</option>
              {[...new Set([...settings.liveThemes, ...(theme ? [theme] : [])])].map(t => <option key={t}>{t}</option>)}
            </select>
          </label>
          <label>Host
            <select value={host} onChange={e => setHost(e.target.value)}>
              <option value="">—</option>
              {[...new Set([...settings.hosts, ...(host ? [host] : [])])].map(t => <option key={t}>{t}</option>)}
            </select>
          </label>
        </div>
        <KeyCategories on={open} theme={`${theme} ${title}`} value={cats} onChange={c => { setCats(c); setCatsTouched(true) }} />
        {shared && pages.length > 1 && (
          <label>Which Page?
            <select value={stage!.id} onChange={e => { rememberStage(e.target.value); setStage(pages.find(p => p.id === e.target.value) ?? null) }}>
              {pages.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
        )}
        <div className="row3">
          <label>Date<input type="date" required disabled={timeLocked} value={date} onChange={e => setDate(e.target.value)} /></label>
          {shared
            ? <label>Start
                <select value={time} onChange={e => setTime(e.target.value)}>
                  {HALF_HOURS.map(t => <option key={t} value={t} disabled={takenStart(t)}>{halfText(t)}{takenStart(t) ? ' (taken)' : ''}</option>)}
                </select>
              </label>
            : <label>Start<input type="time" required disabled={timeLocked} value={time} onChange={e => setTime(e.target.value)} /></label>}
          <label>Length
            <select value={duration} disabled={timeLocked} onChange={e => setDuration(e.target.value)}>
              {(shared ? SHARED_LENGTHS : [...new Set([30, 45, 60, 90, 120, 150, 180, 240, parseInt(duration, 10) || 120])].sort((a, b) => a - b)).map(m => <option key={m} value={m}>{m < 60 ? `${m} min` : `${Math.floor(m / 60)} hr${m % 60 ? ` ${m % 60} min` : ''}`}</option>)}
            </select>
          </label>
        </div>
        {!live && (
          <label>Repeat every week
            <select value={repeat} onChange={e => setRepeat(e.target.value)}>
              <option value="1">Just this once</option>
              {[4, 8, 13, 26, 52, 104].map(n => <option key={n} value={n}>For {n} weeks{n === 13 ? ' (3 months)' : n === 26 ? ' (6 months)' : n === 52 ? ' (1 year)' : n === 104 ? ' (2 years)' : ''}</option>)}
            </select>
          </label>
        )}
        {!live && weeks > 1 && firstDay && (
          <div className="stack tight-gap">
            <span className="muted small">On these days each week (same time)</span>
            <div className="row-gap">
              {DAYS.map((n, i) => {
                const on = i === firstDay.getDay() || days.includes(i)
                return <button key={n} type="button" className={`chip ${on ? 'on' : ''}`} aria-pressed={on} disabled={i === firstDay.getDay()}
                  onClick={() => setDays(d => d.includes(i) ? d.filter(x => x !== i) : [...d, i])}>{n}</button>
              })}
            </div>
          </div>
        )}
        {noRead && (
          <div className="warn-box stack tight-gap" role="alert">
            <span>We couldn't reach the shared calendar, so we can't tell which times are open yet. Check your internet and try again.</span>
            <button type="button" className="btn ghost small self-start" onClick={() => setAgain(n => n + 1)}>Try again</button>
          </div>
        )}
        {timeLocked && <p className="warn-box">{live ? 'You can fix the details here. The shop owner changes the date and time, because it also moves the time on the shared calendar.' : 'The shop owner schedules lives, because each one books time on the shared calendar. Ask them to add this one.'}</p>}
        {shared && dates.length > 0 && (
          <div className={`card stack tight-gap ${clashes.length ? 'warn-box' : ''}`} role="status">
            {clashes.length === 0
              ? <span className="small"><b className="ok-text">✓ Open on the shared calendar.</b> {live ? 'Your time stays booked on the shared Page too.' : `${dates.length === 1 ? 'This live' : `All ${dates.length} lives`} will be booked on ${stage!.name} too.`}</span>
              : <>
                  <span className="small"><b>{clashes.length === dates.length ? 'That time is taken on the shared calendar.' : `${clashes.length} of ${dates.length} times are taken on the shared calendar.`}</b> {clashes.length < dates.length && !live ? `Schedule now and only the ${openDates.length} open ones are booked.` : 'Pick another time.'}</span>
                  {clashes.slice(0, 6).map(c => <span key={c.d.toISOString()} className="muted small">{fmtDay(c.d)} {fmtTime(c.d)} · {c.s!.seller_name}</span>)}
                  {clashes.length > 6 && <span className="muted small">and {clashes.length - 6} more</span>}
                </>}
            <span className="muted small">Lives on the shared Page are {MINI_SHOW_MIN} minutes to 1.5 hours and start on the hour or the half hour. To go live right now, use Go live now on the shared Page.</span>
          </div>
        )}
        <label>Notes<textarea rows={2} value={notes} onChange={e => setNotes(e.target.value)} placeholder="Giveaways, special guests, shipping cutoff…" /></label>
        <button className="btn primary big" disabled={busy || stage === undefined || (timeLocked && !live) || (shared && !live && dates.length > 0 && !openDates.length)}>{busy ? 'Saving…' : stage === undefined && !noRead ? 'Checking the shared calendar…' : live ? 'Save changes' : shared && clashes.length && openDates.length ? `Schedule the ${openDates.length} open time${openDates.length === 1 ? '' : 's'}` : 'Schedule'}</button>
      </form>
    </Sheet>
  )
}
