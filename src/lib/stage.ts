import { supabase } from './supabase'
import { SITE_URL } from './site'
import { prettyCode } from './team'
import { selectAll } from './selectAll'

export type Stage = {
  id: string; name: string; fb_page_id: string | null; fb_page_name: string | null
  warn_min: number; prep_min: number; invite_code: string; created_by: string
  open_to_all?: boolean; guidelines?: string | null; late_cancel_min?: number
  /** Hosts let the Page's other sellers post wall drops on it. */
  wall_drops_open?: boolean
}
export type StageMember = { stage_id: string; user_id: string; display_name: string; role: 'host' | 'seller'; shop_id: string | null }
export type Slot = {
  id: string; stage_id: string; user_id: string; live_id: string | null; seller_name: string; title: string
  starts_at: string; ends_at: string; status: string; fb_live_video_id: string | null
  went_live_at: string | null; ended_at: string | null; last_error: string | null
}

export const SLOT_FIELDS = 'id,stage_id,user_id,live_id,seller_name,title,starts_at,ends_at,status,fb_live_video_id,went_live_at,ended_at,last_error'

/** The shared Pages this person belongs to. */
export async function loadMyStages(): Promise<{ stage: Stage; me: StageMember }[]> {
  const { data: u, error: uErr } = await supabase.auth.getUser()
  // Weak internet isn't the same as "on no Page": say so, so nothing gets scheduled without its shared time.
  if (!u.user) { if (uErr) throw uErr; return [] }
  const { data, error } = await supabase.from('stage_members').select('stage_id,user_id,display_name,role,shop_id, stage:stages(*)').eq('user_id', u.user.id).order('created_at')
  if (error) throw error
  return (data ?? []).filter((r: any) => r.stage).map((r: any) => ({ stage: r.stage as Stage, me: { stage_id: r.stage_id, user_id: r.user_id, display_name: r.display_name, role: r.role, shop_id: r.shop_id } }))
}

export async function loadMembers(stageId: string): Promise<StageMember[]> {
  const { data, error } = await supabase.from('stage_members').select('stage_id,user_id,display_name,role,shop_id').eq('stage_id', stageId).order('created_at')
  if (error) throw error
  return (data ?? []) as StageMember[]
}

export async function loadSlots(stageId: string, from: Date, to: Date): Promise<Slot[]> {
  const { data, error } = await supabase.from('live_slots').select(SLOT_FIELDS)
    .eq('stage_id', stageId).neq('status', 'cancelled')
    .lt('starts_at', to.toISOString()).gt('ends_at', from.toISOString()).order('starts_at')
  if (error) throw error
  return (data ?? []) as Slot[]
}

/** Calls `onChange` the moment anyone books, cancels or deletes a live on this shared calendar. Returns a stop function. */
let slotWatchN = 0
export function watchSlots(stageId: string, onChange: () => void): () => void {
  const ch = supabase.channel(`slot-watch-${stageId}-${++slotWatchN}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'live_slots', filter: `stage_id=eq.${stageId}` }, () => onChange())
    .subscribe()
  return () => { supabase.removeChannel(ch) }
}

export async function loadSlot(id: string): Promise<Slot | null> {
  const { data, error } = await supabase.from('live_slots').select(SLOT_FIELDS).eq('id', id).maybeSingle()
  if (error) throw error
  return data as Slot | null
}

/** My next slot that hasn't finished, on any shared Page or just the one given. */
export async function loadMyNextSlot(stageId?: string): Promise<Slot | null> {
  const { data: u } = await supabase.auth.getUser()
  if (!u.user) return null
  let q = supabase.from('live_slots').select(SLOT_FIELDS).eq('user_id', u.user.id)
    .in('status', ['booked', 'preparing', 'ready', 'live', 'ending']).gt('ends_at', new Date().toISOString())
  if (stageId) q = q.eq('stage_id', stageId)
  const { data } = await q.order('starts_at').limit(1)
  return (data?.[0] as Slot) ?? null
}

export async function loadSlotKey(slotId: string): Promise<string | null> {
  const { data } = await supabase.from('live_slot_keys').select('stream_url').eq('slot_id', slotId).maybeSingle()
  return data?.stream_url ?? null
}

/** Facebook gives one URL; streaming apps want it as "server" + "stream key". */
export function splitStreamUrl(url: string) {
  const i = url.indexOf('/rtmp/')
  if (i < 0) return { server: url, key: '' }
  return { server: url.slice(0, i + 6), key: url.slice(i + 6) }
}

/** Ask the server timer to run now (used at the exact start/stop second). Harmless if early. */
export function pokeTimer() {
  return supabase.functions.invoke('live-slots-tick', { body: {} }).catch(() => null)
}

export function friendlySlotError(msg: string) {
  if (msg.includes('live_slots_90_min')) return 'Shared Page lives are 1.5 hours until a quick database update (supabase/046_mini_shows.sql) turns on shorter mini shows.'
  if (msg.includes('live_slots_length')) return 'Shared Page lives are 30 minutes to 1.5 hours.'
  if (msg.includes('live_slots_past')) return 'That time has already passed. Pick a time from now on.'
  if (msg.includes('live_slots_minute')) return 'Pick a time in whole minutes.'
  if (msg.includes('live_slots_half_hour') || msg.includes('live_slots_check')) return 'Slots start on the hour or the half hour, like 7:00 or 7:30.'
  if (msg.includes('live_slots_no_overlap')) return 'Someone already has that time. Pick a time that does not overlap.'
  if (msg.includes('stage') && (msg.includes('does not exist') || msg.includes('schema cache'))) return 'Shared Page needs a quick database update first (supabase/010_shared_page_slots.sql).'
  return msg
}

export const STATUS_LABEL: Record<string, string> = {
  booked: 'Booked', preparing: 'Getting key', ready: 'Key ready', live: 'On air', ending: 'Wrapping up',
  ended: 'Done', missed: 'Missed', cancelled: 'Cancelled',
}

export const fmtTime = (d: Date | string | number) => new Date(d).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
export const fmtDay = (d: Date | string | number) => new Date(d).toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' })

export function fmtCountdown(ms: number) {
  const s = Math.max(0, Math.ceil(ms / 1000))
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60
  const p = (n: number) => String(n).padStart(2, '0')
  return h > 0 ? `${h}:${p(m)}:${p(sec)}` : `${m}:${p(sec)}`
}

/** A short two-tone chime, so a seller hears the wrap-up warning while talking to the camera. */
export function chime(times = 2) {
  try {
    const Ctx = (window as any).AudioContext || (window as any).webkitAudioContext
    const ctx = new Ctx()
    for (let i = 0; i < times; i++) {
      for (const [f, off] of [[880, 0], [1320, 0.18]] as const) {
        const o = ctx.createOscillator(), g = ctx.createGain()
        o.frequency.value = f; o.type = 'sine'
        const t = ctx.currentTime + i * 0.6 + off
        g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.3, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.35)
        o.connect(g).connect(ctx.destination); o.start(t); o.stop(t + 0.4)
      }
    }
    navigator.vibrate?.([200, 100, 200])
  } catch { /* sound is a bonus */ }
}

// ---- Booking lives from the seller's own calendar -------------------------------------------------------------
// A seller on a shared Page schedules a live on their calendar, and the app books the same time on the shared
// calendar too. Only open times can be picked, every repeat gets its own slot, and the two stay in step.

/** Every shared Page live is one 1.5-hour slot, starting on the hour or the half hour. */
export const SHARED_SLOT_MIN = 90
const SHARED_SLOT_MS = SHARED_SLOT_MIN * 60000

/** The shared Page this seller picked last on this device. Remembered so every booking screen opens on the same one. */
const PAGE_KEY = 'shared-page-pick'
export const pickedStageId = () => { try { return localStorage.getItem(PAGE_KEY) } catch { return null } }
export const rememberStage = (id: string) => { try { localStorage.setItem(PAGE_KEY, id) } catch { /* private mode */ } }

/**
 * Every shared Page this seller can book on, the one they used last first. Every seller belongs on the community
 * calendar, so someone who isn't on any Page yet joins it here. Throws when it can't be read: a live must never be
 * scheduled without its shared time just because the internet blinked.
 */
export async function myBookingStages(): Promise<Stage[]> {
  let all = await loadMyStages()
  if (!all.length) {
    const { error } = await supabase.rpc('join_open_stages')
    if (error) throw error
    all = await loadMyStages()
  }
  const mine = all.map(m => m.stage)
  const last = pickedStageId()
  return [...mine.filter(s => s.id === last), ...mine.filter(s => s.id !== last)]
}

/** The shortest live on the shared Page: a 30-minute mini show. */
export const MINI_SHOW_MIN = 30

/** Only coming-up or on-air slots hold time. Cancelled, missed and ended ones free the calendar (matches live_slots_no_overlap). */
export const holdsTime = (s: Pick<Slot, 'status'>) => ['booked', 'preparing', 'ready', 'live'].includes(s.status)

/** The slot already booked over a time (`minutes` long, from `start`), if any. `ignore` skips our own slot. */
export function clashAt(slots: Slot[], start: Date, minutes = SHARED_SLOT_MIN, ignore?: string | null): Slot | undefined {
  const a = start.getTime(), b = a + minutes * 60000
  return slots.find(s => s.id !== ignore && holdsTime(s) && Date.parse(s.starts_at) < b && Date.parse(s.ends_at) > a)
}

/** Book one slot on the shared calendar for a live. Returns an error message, or the slot's id when it's booked. */
export async function bookSlotForLive(stageId: string, liveId: string | null, title: string, start: Date, minutes = SHARED_SLOT_MIN): Promise<{ id?: string; error?: string }> {
  const { data, error } = await supabase.from('live_slots').insert({
    stage_id: stageId, title, live_id: liveId,
    starts_at: start.toISOString(), ends_at: new Date(start.getTime() + minutes * 60000).toISOString(),
  }).select('id,live_id').single()
  if (error) return { error: friendlySlotError(error.message) }
  const made = data as { id: string; live_id: string | null }
  // Sellers who joined the calendar before naming their shop get the slot without its live. Tie them together here.
  if (liveId && !made.live_id) {
    const { error: linkErr } = await supabase.rpc('link_slot_live', { p_slot: made.id, p_live: liveId })
    if (linkErr) {
      await supabase.rpc('cancel_slot', { p_slot: made.id })
      return { error: linkErr.message }
    }
  }
  return { id: made.id }
}

/**
 * Going live right now (an impromptu mini show): how long the shared Page is open from this minute,
 * up to 1.5 hours, and who is next. Open for less than 30 minutes = no room for a show.
 */
export async function openNow(stageId: string): Promise<{ start: Date; minutes: number; next: Slot | null; onNow: Slot | null }> {
  const start = new Date(); start.setSeconds(0, 0)
  const slots = await loadSlots(stageId, new Date(start.getTime() - 3 * 3600000), new Date(start.getTime() + SHARED_SLOT_MS))
  const live = slots.filter(holdsTime)
  const onNow = live.find(s => Date.parse(s.starts_at) <= start.getTime() + 60000 && Date.parse(s.ends_at) > start.getTime()) ?? null
  const next = live.filter(s => Date.parse(s.starts_at) > start.getTime()).sort((a, b) => a.starts_at.localeCompare(b.starts_at))[0] ?? null
  const until = Math.min(start.getTime() + SHARED_SLOT_MS, next ? Date.parse(next.starts_at) : Infinity)
  const minutes = onNow ? 0 : Math.max(0, Math.floor((until - start.getTime()) / 60000))
  return { start, minutes, next, onNow }
}

/** Books a mini show starting this minute. Returns the slot id, or an error message. */
export async function goLiveNow(stageId: string, liveId: string | null, title: string, minutes: number): Promise<{ id?: string; error?: string }> {
  const { start, minutes: open } = await openNow(stageId)
  if (open < MINI_SHOW_MIN) return { error: 'Someone else is on the Page right now, or starts in less than 30 minutes.' }
  const r = await bookSlotForLive(stageId, liveId, title, start, Math.min(minutes, open))
  if (r.error && /hour or the half hour|half_hour|1\.5 hours until/.test(r.error)) return { error: 'Going live right now needs a quick database update first (supabase/046_mini_shows.sql).' }
  return r
}

/** The live's slots that haven't started yet (booked, getting a key, or in preview). Throws when they can't be read. */
export async function upcomingSlotsFor(liveId: string): Promise<Slot[]> {
  const { data, error } = await supabase.from('live_slots').select(SLOT_FIELDS).eq('live_id', liveId)
    .in('status', ['booked', 'preparing', 'ready']).order('starts_at')
  if (error) throw error
  return (data ?? []) as Slot[]
}

/**
 * Moves a live's shared time (or books its first one). If the new time can't be had, the old time is booked again
 * and the reason comes back, so a seller never loses her spot by trying to move.
 */
export async function moveSlotForLive(stageId: string, liveId: string, old: Slot[], title: string, start: Date, minutes: number): Promise<string | null> {
  for (const s of old) {
    const { error } = await supabase.rpc('cancel_slot', { p_slot: s.id })
    if (error) return error.message
  }
  const r = await bookSlotForLive(stageId, liveId, title, start, minutes)
  if (!r.error) return null
  for (const s of old) await bookSlotForLive(s.stage_id, liveId, s.title, new Date(s.starts_at), (Date.parse(s.ends_at) - Date.parse(s.starts_at)) / 60000)
  return r.error
}

/** Frees the live's shared-calendar times that haven't started, so someone else can book them. */
export async function cancelSlotsFor(liveId: string): Promise<number> {
  let n = 0
  for (const s of await upcomingSlotsFor(liveId).catch(() => [] as Slot[])) {
    const { error } = await supabase.rpc('cancel_slot', { p_slot: s.id })
    if (!error) n++
  }
  return n
}

/** Add minutes to a live that has started, in its last 30 minutes, as long as nobody else has that time booked (supabase/050, 059). */
export async function extendSlot(slotId: string, minutes = 30): Promise<string> {
  const { data, error } = await supabase.rpc('extend_slot', { p_slot: slotId, p_minutes: minutes })
  if (error) {
    const m = error.message || ''
    if (/extend_slot|function .* does not exist|schema cache/i.test(m) && !/extend_(clash|over|not_yours|not_started|early|missing|minutes)/.test(m)) throw new Error('Extending needs one quick update on the server first (supabase/050_extend_live.sql).')
    throw new Error(m.replace(/^extend_\w+:\s*/, '').replace(/^./, c => c.toUpperCase()))
  }
  return data as string
}

// ---- Planned lives that aren't on the shared calendar yet --------------------------------------------------------
// Lives planned before scheduling booked both calendars, or whose shared time was cancelled. Nothing is booked, moved
// or dropped until the seller says so: SharedSync.tsx shows the list and one button.

/** A shared time for a planned live: same start, its length rounded up to 30 minutes, 1.5 hours at most. */
export const sharedMinutes = (min: number) => Math.min(SHARED_SLOT_MIN, Math.max(MINI_SHOW_MIN, Math.ceil(min / 30) * 30))
export const onHalfHour = (d: Date | string) => new Date(d).getTime() % 1800000 === 0

export type PlannedLive = { id: string; title: string; starts_at: string; duration_min: number }

/** This shop's coming-up planned lives with no shared time booked. */
export async function livesWithoutSlot(shopId: string): Promise<PlannedLive[]> {
  const now = new Date().toISOString()
  const [lives, slots] = await Promise.all([
    selectAll<PlannedLive>((from, to) => supabase.from('lives').select('id,title,starts_at,duration_min')
      .eq('shop_id', shopId).eq('kind', 'live').eq('status', 'planned').gt('starts_at', now).order('starts_at').order('id').range(from, to)),
    selectAll<{ live_id: string }>((from, to) => supabase.from('live_slots').select('live_id')
      .not('live_id', 'is', null).in('status', ['booked', 'preparing', 'ready', 'live']).gt('ends_at', now).order('id').range(from, to)),
  ])
  const has = new Set(slots.map(s => s.live_id))
  return lives.filter(l => !has.has(l.id))
}

/** Where each planned live stands on a Page: free to book, already the seller's own time, taken, or an odd start time. */
export type Fit = { live: PlannedLive; minutes: number; state: 'open' | 'mine' | 'taken' | 'odd'; slot?: Slot; by?: string }

export async function fitLives(stageId: string, lives: PlannedLive[]): Promise<Fit[]> {
  if (!lives.length) return []
  const { data: u, error } = await supabase.auth.getUser()
  if (error) throw error
  const first = Date.parse(lives[0].starts_at), last = Date.parse(lives[lives.length - 1].starts_at)
  const slots = (await selectAll<Slot>((from, to) => supabase.from('live_slots').select(SLOT_FIELDS).eq('stage_id', stageId)
    .in('status', ['booked', 'preparing', 'ready', 'live'])
    .lt('starts_at', new Date(last + SHARED_SLOT_MS).toISOString()).gt('ends_at', new Date(first).toISOString()).order('id').range(from, to)))
  const used = new Set<string>()
  // Two of the seller's own lives can want the same time. The first one gets it and the other one is shown.
  const ours: { a: number; b: number; title: string }[] = []
  return lives.map(live => {
    const minutes = sharedMinutes(live.duration_min), a = Date.parse(live.starts_at), b = a + minutes * 60000
    if (!onHalfHour(live.starts_at)) return { live, minutes, state: 'odd' as const }
    const slot = clashAt(slots, new Date(a), minutes)
    // She booked this time on the shared Page herself without picking the live: tie the two together.
    if (slot && slot.user_id === u.user?.id && !slot.live_id && Date.parse(slot.starts_at) === a && !used.has(slot.id)) {
      used.add(slot.id)
      return { live, minutes: Math.round((Date.parse(slot.ends_at) - a) / 60000), state: 'mine' as const, slot }
    }
    if (slot) return { live, minutes, state: 'taken' as const, by: slot.user_id === u.user?.id ? `your own “${slot.title}”` : slot.seller_name }
    const own = ours.find(o => o.a < b && o.b > a)
    if (own) return { live, minutes, state: 'taken' as const, by: `your own “${own.title}”` }
    ours.push({ a, b, title: live.title })
    return { live, minutes, state: 'open' as const }
  })
}

/** Puts one planned live on the shared calendar. Returns an error message, or null when it's there. */
export async function putOnShared(stageId: string, f: Fit): Promise<string | null> {
  if (f.state === 'mine' && f.slot) {
    const { error } = await supabase.rpc('link_slot_live', { p_slot: f.slot.id, p_live: f.live.id })
    if (error) return error.message
  } else {
    const r = await bookSlotForLive(stageId, f.live.id, f.live.title, new Date(f.live.starts_at), f.minutes)
    if (r.error) return r.error
  }
  // Both calendars show the same length.
  if (f.minutes !== f.live.duration_min) await supabase.from('lives').update({ duration_min: f.minutes }).eq('id', f.live.id)
  return null
}

// ---- Facebook Live Codes (Enterprise, supabase/054) -------------------------------------------------------------
// A Page owner with an Enterprise account makes a one-time code for each seller. The seller types it and can book
// time and go live on that Page. Codes share the calendar only: never stock, customers, orders or sales.

export type LiveCode = { code: string; name: string | null; created_at: string; expires_at: string }

const needs054 = (m: string) => /live_code|may_share_pages/.test(m) && /does not exist|schema cache|could not find/i.test(m)
function codeError(e: { message: string } | null) {
  if (e) throw new Error(needs054(e.message) ? 'Facebook Live Codes need one quick update on the server first (supabase/054_live_codes.sql).' : e.message)
}

/** May this account share its own Facebook Page? (Enterprise and Founder shop owners.) */
export async function maySharePages(): Promise<boolean> {
  const { data } = await supabase.rpc('may_share_pages')
  return data === true
}

/** Codes nobody has used yet, newest first. Only a Page's hosts get any back. */
export async function loadLiveCodes(stageId: string): Promise<LiveCode[]> {
  const { data, error } = await supabase.from('live_codes').select('code,name,created_at,expires_at').eq('stage_id', stageId)
    .is('used_at', null).gt('expires_at', new Date().toISOString()).order('created_at', { ascending: false })
  codeError(error)
  return (data ?? []) as LiveCode[]
}
export async function createLiveCode(stageId: string, name: string): Promise<string> {
  const { data, error } = await supabase.rpc('create_live_code', { p_stage: stageId, p_name: name.trim() || null })
  codeError(error)
  return data as string
}
/** Sellers on this owner's Pages, codes waiting, and how many sellers her Enterprise size allows (null = no limit). */
export type PageSeats = { used: number; waiting: number; seat_limit: number | null }
export async function loadPageSeats(stageId: string): Promise<PageSeats | null> {
  const { data } = await supabase.rpc('page_seats', { p_stage: stageId })
  return (data as PageSeats | null) ?? null
}
export async function cancelLiveCode(code: string) { codeError((await supabase.rpc('cancel_live_code', { p_code: code })).error) }

/** Join a Page with its code. Returns the Page's id. */
export async function joinWithCode(code: string): Promise<string> {
  const { data, error } = await supabase.rpc('join_stage', { p_code: tidyCode(code) })
  codeError(error)
  return data as string
}
export const tidyCode = (c: string) => c.toUpperCase().replace(/[^A-Z0-9]/g, '')

/** The message a Page owner sends a seller, with a link that opens the app with the code filled in. */
export const liveCodeInvite = (page: string, code: string) =>
  `You're invited to go live on ${page}! Your Facebook Live Code is ${prettyCode(code)}. Open ${SITE_URL}#/shared-page?code=${code} and sign in, or join free, then tap Join this Page. The code works once and expires in 14 days.`
