import { useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import StreamSetup from '../components/StreamSetup'
import GoLiveStudio, { useStudio } from '../components/GoLiveStudio'
import { endLive, setStudioEnd, studioReady } from '../lib/studio'
import LiveControl from '../components/LiveControl'
import LiveBot from './LiveBot'
import CommentDock from '../components/CommentDock'
import { liveCommentsFor } from '../lib/liveComments'
import { supabase } from '../lib/supabase'
import { useSession } from '../lib/session'
import { useToast } from '../lib/toast'
import { can } from '../lib/plan'
import { useBot } from '../lib/botEngine'
import {
  loadSlot, loadSlotKey, extendSlot, holdsTime, loadMyStages, pokeTimer, chime, fmtCountdown, fmtTime, fmtDay, SLOT_FIELDS,
  type Slot, type Stage,
} from '../lib/stage'

const EXTEND_MS = 30 * 60000

/** The seller's screen for one slot: stream key, countdown, wrap-up warning, hard stop. */
/** The slot whose bot should turn itself on as soon as its video reaches Facebook (survives a reload). */
const WAIT_KEY = 'nova-bot-wait'

export default function OnAir() {
  const { id = '' } = useParams()
  const { session, shop } = useSession()
  const toast = useToast()
  const [linking, setLinking] = useState(false)
  const [slot, setSlot] = useState<Slot | null | undefined>(undefined)
  const mySlot = !!slot && slot.user_id === session?.user.id
  const hasBot = can(shop?.plan, 'bot')
  // The same bot as the comment bot screen: turn it on here or there, it keeps going either way.
  const bot = useBot(mySlot && slot.status !== 'cancelled' && hasBot ? slot.live_id : null, slot?.id)
  const dockScope = slot ? (slot.live_id ?? slot.id) : ''
  useEffect(() => { if (dockScope) liveCommentsFor(dockScope) }, [dockScope])
  const [stage, setStage] = useState<Stage | null>(null)
  const [key, setKey] = useState<string | null>(null)
  const [next, setNext] = useState<Slot | null | undefined>(undefined) // undefined = not checked yet
  const [now, setNow] = useState(Date.now())
  const warned = useRef(false)
  const [extending, setExtending] = useState(false)
  const lastMin = useRef(false)
  const poked = useRef<Set<string>>(new Set())
  const studio = useStudio()
  // Is going live from inside the app switched on? (If not, the streaming-app way shows instead.)
  const [inApp, setInApp] = useState<boolean | null>(null)
  useEffect(() => { if (id) studioReady(id).then(r => setInApp(r.ready)) }, [id])

  // Clock.
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 250); return () => clearInterval(t) }, [])

  // Slot + stage, refreshed every 5 seconds and whenever it changes.
  useEffect(() => {
    let alive = true
    async function load() {
      const s = await loadSlot(id).catch(() => null)
      if (!alive) return
      setSlot(s)
      if (!s) return
      if (['ready', 'live', 'ending'].includes(s.status)) setKey(await loadSlotKey(s.id))
      const st = (await loadMyStages().catch(() => [])).find(x => x.stage.id === s.stage_id)
      if (alive && st) setStage(st.stage)
      const { data, error } = await supabase.from('live_slots').select(SLOT_FIELDS).eq('stage_id', s.stage_id).neq('status', 'cancelled')
        .gte('starts_at', s.ends_at).order('starts_at').limit(5)
      if (alive && !error) setNext(((data ?? []) as Slot[]).find(holdsTime) ?? null)
    }
    load()
    const t = setInterval(load, 5000)
    const ch = supabase.channel(`slot-${id}`)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'live_slots', filter: `id=eq.${id}` }, () => load())
      .subscribe()
    return () => { alive = false; clearInterval(t); supabase.removeChannel(ch) }
  }, [id])

  const start = slot ? Date.parse(slot.starts_at) : 0
  const end = slot ? Date.parse(slot.ends_at) : 0
  const warnMs = (stage?.warn_min ?? 5) * 60000
  const prepMs = (stage?.prep_min ?? 5) * 60000

  // Nudge the server timer at the exact moments that matter, so start and stop land on the second.
  useEffect(() => {
    if (!slot) return
    const moments: [string, number][] = [['prep', start - prepMs], ['start', start], ['end', end]]
    for (const [name, at] of moments) {
      if (now >= at && now < at + 60000 && !poked.current.has(name)) { poked.current.add(name); pokeTimer() }
    }
  }, [now, slot, start, end, prepMs])

  // Wrap-up warning sound, then a last-minute sound.
  const left = end - now
  const onAir = now >= start && now < end
  useEffect(() => {
    if (!onAir) return
    if (left <= warnMs && !warned.current) { warned.current = true; chime(2) }
    if (left <= 60000 && !lastMin.current) { lastMin.current = true; chime(3) }
  }, [onAir, left, warnMs])

  // The live is over: turn the camera off and stop sending.
  const isOver = !!slot && (now >= end || ['ended', 'missed', 'cancelled'].includes(slot.status))
  useEffect(() => {
    if (isOver && studio.slotId === id && studio.step !== 'off') endLive()
  }, [isOver, studio.slotId, studio.step, id])

  /**
   * The live this slot's claims are saved on. A slot booked by itself gets one the first time the bot is needed:
   * the show you already planned for this time when there is exactly one, else a new live with the slot's title.
   */
  async function ensureLive(): Promise<string | null> {
    if (!slot || !shop) return null
    if (slot.live_id) return slot.live_id
    const at = Date.parse(slot.starts_at), near = 45 * 60000
    const { data: planned } = await supabase.from('lives').select('id').eq('shop_id', shop.id).eq('status', 'planned')
      .gte('starts_at', new Date(at - near).toISOString()).lte('starts_at', new Date(at + near).toISOString()).limit(2)
    let liveId = planned?.length === 1 ? planned[0].id as string : null
    if (liveId) {
      const { data: taken } = await supabase.from('live_slots').select('id').eq('live_id', liveId).neq('status', 'cancelled').limit(1)
      if (taken?.length) liveId = null
    }
    const made = !liveId
    if (!liveId) {
      const { data: l, error } = await supabase.from('lives').insert({
        shop_id: shop.id, title: slot.title, starts_at: slot.starts_at,
        duration_min: Math.round((Date.parse(slot.ends_at) - Date.parse(slot.starts_at)) / 60000),
      }).select('id').single()
      if (error) throw error
      liveId = l.id as string
    }
    const { error: linkErr } = await supabase.rpc('link_slot_live', { p_slot: slot.id, p_live: liveId })
    if (linkErr) {
      if (made) await supabase.from('lives').delete().eq('id', liveId)
      throw new Error(/link_slot_live|schema cache|function/i.test(linkErr.message) ? 'The bot needs a quick database update first (supabase/045_link_slot_live.sql).' : linkErr.message)
    }
    setSlot(x => x && { ...x, live_id: liveId })
    return liveId
  }

  /** Runs `then` once this slot has a live, one tap at a time. */
  async function withLive(then: (liveId: string) => void) {
    if (linking) return
    setLinking(true)
    try { const l = await ensureLive(); if (l) then(l) } catch (e: any) { toast(e?.message ?? String(e), { kind: 'bad' }) } finally { setLinking(false) }
  }

  // Activate bot works at any time: before your video reaches Facebook it waits, then turns itself on.
  const [waiting, setWaiting] = useState(() => localStorage.getItem(WAIT_KEY) === id)
  function wait(on: boolean) {
    setWaiting(on)
    if (on) localStorage.setItem(WAIT_KEY, id); else if (localStorage.getItem(WAIT_KEY) === id) localStorage.removeItem(WAIT_KEY)
  }
  const canStart = !!bot && (bot.slotReadable || !!bot.state.pageLive) && bot.state.mode !== 'facebook'
  useEffect(() => {
    if (!waiting || !bot) return
    if (bot.state.mode === 'facebook') { wait(false); return }
    if (canStart) void bot.start().catch((e: any) => toast(e?.message ?? String(e), { kind: 'bad' })).finally(() => wait(false))
  }, [waiting, bot, canStart, bot?.state.mode]) // eslint-disable-line react-hooks/exhaustive-deps

  if (slot === undefined) return <div className="center-page"><p className="muted">Loading…</p></div>
  if (slot === null) return <div className="stack"><h1>Slot not found</h1><Link to="/shared-page">Back to Shared Page lives</Link></div>

  const before = now < start
  const after = now >= end || ['ended', 'missed'].includes(slot.status)
  // Extend: only your own live, once it has really started (your video reached Facebook), in its last 30 minutes, and only when
  // the next 30 minutes are open on the Page. Never ahead of time, so nobody can hold the Page for hours (supabase/059).
  const canExtend = !after && slot.user_id === session?.user.id && !before && slot.status === 'live' && !!slot.went_live_at && end - now <= EXTEND_MS
    && next !== undefined && (!next || Date.parse(next.starts_at) >= end + EXTEND_MS)
  async function extend() {
    if (!slot) return
    setExtending(true)
    try {
      const to = await extendSlot(slot.id, 30)
      warned.current = false; lastMin.current = false
      if (studio.slotId === slot.id) setStudioEnd(slot.id, to)
      setSlot({ ...slot, ends_at: to })
      // Your calendar and the bot follow the new end time too.
      if (slot.live_id) {
        const { data: l } = await supabase.from('lives').select('starts_at,duration_min').eq('id', slot.live_id).maybeSingle()
        const min = l ? Math.round((Date.parse(to) - Date.parse(l.starts_at)) / 60000) : 0
        if (l && min > l.duration_min) await supabase.from('lives').update({ duration_min: min }).eq('id', slot.live_id)
      }
      toast(`Extended! Your live now ends at ${fmtTime(to)}.`, { kind: 'ok' })
    } catch (e) { toast((e as Error).message, { kind: 'bad' }) }
    finally { setExtending(false) }
  }
  const wrap = onAir && left <= warnMs
  const keyOpen = now >= start - prepMs

  let phase: string, big: string, sub: string
  if (slot.status === 'cancelled') { phase = 'off'; big = 'Cancelled'; sub = 'This slot was cancelled.' }
  else if (after) { phase = 'off'; big = 'Time is up'; sub = slot.went_live_at ? `Your live ended at ${fmtTime(slot.ends_at)}. Great show!` : slot.status === 'missed' && slot.last_error ? slot.last_error : 'This slot is over.' }
  else if (before) { phase = keyOpen ? 'ready' : 'wait'; big = fmtCountdown(start - now); sub = `until your live. Start a test live any time to see your camera, banner and bot. Go live unlocks at exactly ${fmtTime(start)}.` }
  else if (slot.status === 'live' && slot.went_live_at) { phase = wrap ? 'wrap' : 'live'; big = fmtCountdown(left); sub = wrap ? 'Wrap it up! Last call, thank your buyers, and say goodbye.' : `left. Hard stop at ${fmtTime(end)}.` }
  else { phase = 'waiting'; big = fmtCountdown(left); sub = `It's your time! ${inApp === false ? 'Paste your key into your streaming app and start.' : 'Tap Go live on Facebook below.'} You go live the moment your video arrives. Running late? You can still go live any time until ${fmtTime(end)}.` }

  // Your camera (or your streaming app's key). It sits beside the bot and the comments, so one screen runs the whole live.
  const camera = (
    <>
      {!after && slot.status !== 'cancelled' && slot.user_id === session?.user.id && inApp !== false && (
        <div className="card stack onair-go">
          <h2>{before ? 'Test live' : 'Go live now'}</h2>
          <GoLiveStudio slotId={slot.id} open={keyOpen && !!key} publicAt={slot.starts_at} endsAt={slot.ends_at} streaming={slot.status === 'live' && !!slot.went_live_at} />
          <details className="other-app">
            <summary>Use a different streaming app instead (Prism, OBS)</summary>
            <StreamSetup url={keyOpen ? key : null} />
          </details>
        </div>
      )}
      {!after && slot.status !== 'cancelled' && (inApp === false || slot.user_id !== session?.user.id) && keyOpen && (
        <div className="card stack onair-go">
          <h2>Go live now</h2>
          <StreamSetup url={key} />
        </div>
      )}
      {!after && slot.status !== 'cancelled' && (inApp === false || slot.user_id !== session?.user.id) && !keyOpen && (
        <div className="card stack">
          <h2>Get your streaming app ready</h2>
          <p className="muted">Your Go Live key unlocks 5 minutes before your start time, only on the night you booked, for a private test. You go public at your exact start time. Set up your app now so you just paste and go.</p>
          <StreamSetup url={null} />
        </div>
      )}
    </>
  )

  return (
    <div className={`stack wide-gap onair has-comment-dock ${mySlot && !after ? 'has-side-comments' : ''} phase-${phase}`}>
      <div className="page-head">
        <div>
          <span className="eyebrow">{stage?.name ?? 'Shared Page'} · {fmtDay(slot.starts_at)}</span>
          <h1>{slot.title}</h1>
          <p className="muted small">{fmtTime(slot.starts_at)} to {fmtTime(slot.ends_at)} · {slot.seller_name}</p>
        </div>
        <Link className="btn ghost" to="/shared-page">All slots</Link>
      </div>

      <div className="onair-hero">
        {phase === 'live' || phase === 'wrap' ? <span className="onair-badge">● ON AIR</span> : phase === 'ready' || phase === 'wait' ? <span className="onair-badge soft">Test live time · not public yet</span> : null}
        <div className="onair-clock" aria-live="off">{big}</div>
        <p className="onair-sub">{sub}</p>
        {wrap && <div className="onair-wrap" role="alert">⏰ {Math.ceil(left / 60000)} minute{Math.ceil(left / 60000) === 1 ? '' : 's'} left · hard stop at {fmtTime(end)}</div>}
        {slot.last_error && !after && <p className="onair-error">{slot.last_error}</p>}
        {!slot.last_error && !after && slot.status !== 'cancelled' && keyOpen && !key && now > start - prepMs + 90000 && (
          <p className="onair-error">Your Go Live key is taking longer than it should. Keep this screen open: it checks again every few seconds. If it still hasn’t shown up in a couple of minutes, ask a host to check that the Page is connected.</p>
        )}
        {next && !after && <p className="muted small">Up next: {next.seller_name} at {fmtTime(next.starts_at)}</p>}
        {canExtend && (
          <button className="btn gold onair-extend" disabled={extending} onClick={extend}>{extending ? 'Adding time…' : `Extend 30 minutes (to ${fmtTime(new Date(end + EXTEND_MS).toISOString())})`}</button>
        )}
      </div>

      {mySlot && !after && slot.status !== 'cancelled' ? (
        <LiveControl slotId={slot.id} liveId={slot.live_id ?? null} active={keyOpen && !!slot.fb_live_video_id} bot={bot}
          hasBot={hasBot} onActivate={() => withLive(() => wait(true))} onCancel={() => wait(false)} waiting={waiting} opening={linking}>
          {camera}
        </LiveControl>
      ) : camera}

      {/* After the show, the claims stay right here: check the replay, message buyers and make the orders. */}
      {after && bot && slot.live_id && slot.fb_live_video_id && <LiveBot embed={{ liveId: slot.live_id, slotId: slot.id }} />}
      <CommentDock />
    </div>
  )
}
