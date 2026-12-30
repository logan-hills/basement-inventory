/* The giveaway that's running, kept outside React (like the comment bot) so entries keep counting while the seller
   closes the giveaway pop-up to talk, sell or check claims. Comments come from lib/liveComments, which gets every
   comment on the live whether the bot is on, off, or not part of the plan. */
import { useSyncExternalStore } from 'react'
import { supabase } from './supabase'
import { HIDDEN_NAME } from './fbcomments'
import { onFreshComments, type LiveComment } from './liveComments'
import {
  GAMES, MAX_PEOPLE, RESET_MS, blankEntry, byComment, closest, currentDraw, entrantsOf, entryKind, firstIn, isOpen, isSettled,
  loadShow, loadWinners, makeNameDraw, makeRoll, makeSpin, pushShow, readGuess, saveShow, saveWinners, saysWord, uid,
  type Game, type Person, type Setup, type Show, type WinnerLog,
} from './giveaway'

let show = loadShow()
let winners = loadWinners()
let synced: boolean | null = null
const subs = new Set<() => void>()
const tell = () => subs.forEach(f => f())
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f) } }

export const useGiveaway = () => useSyncExternalStore(subscribe, () => show)
export const useWinners = () => useSyncExternalStore(subscribe, () => winners)
export const useSynced = () => useSyncExternalStore(subscribe, () => synced)

/** Send it to the stream after a short pause, so typing doesn't send every letter. */
let pushTimer: ReturnType<typeof setTimeout> | null = null
export function pushSoon() {
  if (pushTimer) return
  pushTimer = setTimeout(() => {
    pushTimer = null
    void pushShow(show).then(ok => { if (ok !== synced) { synced = ok; tell() } }, () => null)
  }, 250)
}

export function setGiveaway(fn: (s: Show) => Show) {
  const next = fn(show)
  if (next === show) return
  show = next
  saveShow(show); tell(); pushSoon(); watch()
}

let shopId: string | null = null
/** Which shop is running it (for the saved record of each draw, and the name in the rules). */
export function setGiveawayShop(id: string | null, name: string) {
  shopId = id
  if (name && !show.rules.host) setGiveaway(s => ({ ...s, rules: { ...s.rules, host: name } }))
}

/* ---------- Clock ---------- */
/** Server time minus this device's time. Comments carry Facebook's time, so a phone with a slow clock still counts them right. */
let clockOff = 0
export async function syncClock(token: string) {
  const t0 = Date.now()
  const { data } = await supabase.rpc('giveaway_state', { p_token: token })
  const server = Number((data as { server_now?: number } | null)?.server_now)
  if (server) clockOff = server - (t0 + Date.now()) / 2
}
const localTime = (iso: string) => Date.parse(iso) - clockOff

/* ---------- Entries ---------- */
/** Was this comment made while this round was open? Facebook's times are whole seconds. */
const inRound = (at: number, from: number | null, to: number | null) => !!from && at >= from - 1000 && at <= (to ?? Infinity)

function personFrom(c: LiveComment, s: Show): Person | null {
  const e = s.entry, at = localTime(c.at)
  if (!byComment(s) || !inRound(at, e.openedAt, e.closedAt)) return null
  let guess: number | undefined
  if (e.kind === 'number') {
    const g = readGuess(c.text, s.number.min, s.number.max)
    if (g == null) return null
    guess = g
  } else if (!saysWord(c.text, e.word)) return null
  const hidden = !c.fromId && (!c.name || c.name === HIDDEN_NAME)
  // No id and no name from Facebook: all we can go by is the comment itself.
  const key = c.fromId ? `id:${c.fromId}` : hidden ? `c:${c.id}` : `n:${c.name.trim().toLowerCase()}`
  return { id: uid(), name: c.name, key, commentId: c.id, at, ...(guess != null ? { guess } : {}), ...(hidden ? { hidden } : {}) }
}

function addPeople(s: Show, list: Person[]): Show {
  const e = s.entry
  const have = new Map(e.people.map(p => [p.key, p])), gone = new Set(e.removed)
  let changed = false
  for (const p of [...list].sort((a, b) => a.at - b.at)) {
    if (gone.has(p.key)) continue
    const old = have.get(p.key)
    if (old) {
      // An earlier comment that arrived late is the one that counts.
      if (p.at < old.at) { have.set(p.key, { ...p, id: old.id, name: old.name }); changed = true }
      continue
    }
    if (have.size >= MAX_PEOPLE) break
    have.set(p.key, p.hidden ? { ...p, name: `Shopper ${have.size + 1}` } : p)
    changed = true
  }
  if (!changed) return s
  const people = [...have.values()]
  const full = people.length >= MAX_PEOPLE && !e.closedAt
  return { ...s, entry: { ...e, people, ...(full ? { closedAt: Date.now() } : {}) } }
}

function take(list: LiveComment[], practice: boolean) {
  const s = show
  if (!s.entry.openedAt || s.entry.practice !== practice || s.done || (currentDraw(s) && s.game !== 'first')) return
  const people = list.map(c => personFrom(c, s)).filter((p): p is Person => !!p)
  if (people.length) setGiveaway(x => addPeople(x, people))
}
onFreshComments(list => take(list.filter(c => !c.id.startsWith('practice-')), false))

/** What the comment bot should say about a comment that was for the giveaway. `guess`: never read it as a claim. */
export function giveawayNote(c: { text: string; at: string }): { note: string; guess: boolean } | null {
  const at = localTime(c.at)
  const round = show.rounds.find(r => inRound(at, r.from, r.to) && readGuess(c.text, r.min, r.max) != null)
  if (round) return { note: 'Lucky number guess 🎲', guess: true }
  const e = show.entry
  if (e.practice || e.kind === 'number' || !byComment(show) || !inRound(at, e.openedAt, e.closedAt) || !saysWord(c.text, e.word)) return null
  return { note: 'Entered the giveaway 🎁', guess: false }
}

const noDraw = (s: Show): Show => ({ ...s, winner: null, done: null, wheel: { ...s.wheel, spin: null }, names: { draw: null }, number: { ...s.number, roll: null } })
const endRound = (s: Show, at: number): Show => ({ ...s, rounds: s.rounds.map(r => (r.to ? r : { ...r, to: at })) })

export function openEntries(practice = false) {
  stopPractice()
  setGiveaway(s0 => {
    const s = noDraw(endRound(s0, Date.now())), kind = entryKind(s.game)
    if (!kind) return s0
    const now = Date.now()
    return {
      ...s, visible: !practice, // pretend names stay off the stream unless the seller turns it on
      entry: { ...blankEntry(kind, s.entry.word, s.entry.minutes), openedAt: now, closesAt: s.entry.minutes ? now + s.entry.minutes * 60000 : null, practice },
      rounds: kind === 'number' && !practice ? [...s.rounds, { from: now, to: null, min: s.number.min, max: s.number.max }].slice(-20) : s.rounds,
    }
  })
  if (practice) startPractice()
}
export function closeEntries(at = Date.now()) {
  stopPractice()
  setGiveaway(s => (isOpen(s.entry) ? endRound({ ...s, entry: { ...s.entry, closedAt: at } }, at) : s))
}
/** Clears everyone out for a fresh round. Keeps the game, the prize and the word. */
export function resetEntries() {
  stopPractice()
  setGiveaway(s => ({ ...noDraw(endRound(s, Date.now())), entry: blankEntry(entryKind(s.game) ?? 'word', s.entry.word, s.entry.minutes) }))
}
export function addByHand(name: string, guess?: number) {
  const n = name.trim()
  if (!n) return
  setGiveaway(s => addPeople(s, [{ id: uid(), name: n, key: `n:${n.toLowerCase()}`, commentId: null, at: Date.now(), ...(guess != null ? { guess } : {}) }]))
}
export function removePerson(id: string) {
  setGiveaway(s => {
    const p = s.entry.people.find(x => x.id === id)
    return p ? { ...s, entry: { ...s.entry, people: s.entry.people.filter(x => x.id !== id), removed: [...s.entry.removed, p.key] } } : s
  })
}

/** Switch games. The wheel and the name draw share the same entries; any other switch starts clean. */
export function pickGame(game: Game) {
  if (game === show.game) return
  const same = entryKind(game) !== null && entryKind(game) === entryKind(show.game) && show.entry.people.length > 0
  if (!same) stopPractice()
  setGiveaway(s => {
    const n = { ...noDraw(s), game, setupId: null }
    return same ? n : { ...endRound(n, Date.now()), entry: blankEntry(entryKind(game) ?? 'word', s.entry.word, s.entry.minutes) }
  })
}

/* ---------- Drawing ---------- */
/** Can we draw yet? By comment: entries must be closed, with the last ones in. */
export const readyToDraw = (s: Show, now = Date.now()) => !byComment(s) || isSettled(s.entry, now)
export const drawing = (s: Show) => { const d = currentDraw(s); return !!d && s.done?.id !== d.id }

/** Spins, draws a name, or draws the number. False when there's nobody to draw from. */
export function draw(): boolean {
  const s = show
  if (drawing(s) || !readyToDraw(s)) return false
  const visible = s.entry.practice && byComment(s) ? s.visible : true
  if (s.game === 'number') {
    const roll = makeRoll(s.number.min, s.number.max), w = closest(s.entry.people, roll.value)
    setGiveaway(x => ({ ...noDraw(x), visible, number: { ...x.number, roll: { ...roll, winner: w ? { name: w.name, guess: w.guess! } : null } } }))
    return true
  }
  const list = entrantsOf(s)
  if (s.game === 'wheel') {
    const spin = makeSpin(list)
    if (spin) setGiveaway(x => { const n = noDraw(x); return { ...n, visible, wheel: { ...n.wheel, spin } } })
    return !!spin
  }
  const d = s.game === 'names' ? makeNameDraw(list) : null
  if (d) setGiveaway(x => ({ ...noDraw(x), visible, names: { draw: d } }))
  return !!d
}
/** Another prize: the last winner comes off, everyone else stays in. */
export function drawAgain(): boolean {
  const id = show.game === 'wheel' ? show.wheel.spin?.winnerId : show.names.draw?.winnerId
  if (!id || drawing(show)) return false
  if (show.game === 'wheel' && show.wheel.source === 'slots') setGiveaway(s => { const n = noDraw(s); return { ...n, wheel: { ...n.wheel, entrants: n.wheel.entrants.filter(e => e.id !== id) } } })
  else { removePerson(id); setGiveaway(noDraw) }
  return draw()
}

export function logWinner(w: Omit<WinnerLog, 'at'>) { winners = [{ ...w, at: Date.now() }, ...winners]; saveWinners(winners); tell() }
export function clearWinners() { winners = []; saveWinners(winners); tell() }

/** The draw has landed: write down who won, tick it off tonight's list, and save the record. */
function finish(id: string) {
  const s = show, people = s.entry.people, comment = byComment(s)
  const list = entrantsOf(s)
  let won: { name: string; commentId?: string | null }[] = []
  if (s.game === 'first') won = firstIn(s)
  else if (s.game === 'number') { const w = s.number.roll && closest(people, s.number.roll.value); won = w ? [w] : [] }
  else {
    const wid = s.game === 'wheel' ? s.wheel.spin?.winnerId : s.names.draw?.winnerId
    const w = comment ? people.find(p => p.id === wid) : list.find(e => e.id === wid)
    won = w ? [w] : []
  }
  const names = won.map(w => w.name), entries = comment ? people.length : list.length
  const game = GAMES.find(g => g.id === s.game)!.name
  const practice = comment && s.entry.practice
  setGiveaway(x => ({
    ...x, done: { id, at: Date.now(), names },
    lineup: practice || !names.length ? x.lineup : x.lineup.map(l => (l.id === x.setupId ? { ...l, doneAt: Date.now(), winner: names.join(', ') } : l)),
  }))
  if (practice) return
  if (!won.length && s.game === 'number' && s.number.roll) logWinner({ name: `Lucky number ${s.number.roll.value}`, game, prize: s.prize })
  for (const w of [...won].reverse()) logWinner({ name: w.name, game, prize: s.prize, entries, live_number: s.item?.live_number, commentId: w.commentId })
  if (!won.length) return
  // The record of the draw, kept on the server where nobody can change it. The giveaway goes on without it (057 not run yet).
  void supabase.rpc('log_giveaway_draw', { p_shop: shopId, p_draw: {
    game: s.game, prize: s.prize, live_number: s.item?.live_number ?? null, by_comment: comment, entry_word: comment && s.entry.kind !== 'number' ? s.entry.word : null,
    number: s.game === 'number' ? s.number.roll?.value ?? null : null, opened_at: comment ? s.entry.openedAt : null, closed_at: comment ? s.entry.closedAt : null,
    entries, winners: names, entrants: comment ? people.map(p => p.name) : list.map(e => `${e.name} (${e.slots})`),
  } }).then(() => null, () => null)
}

/* ---------- Tonight's list ---------- */
const toSetup = (s: Show, id: string): Setup => ({
  id, game: s.game, title: s.title, prize: s.prize, item: s.item, word: s.entry.word, minutes: s.entry.minutes,
  count: s.first.count, min: s.number.min, max: s.number.max, autoReset: s.autoReset,
})
/** Saves what's on screen to tonight's list (or updates it, if it's already there). */
export function saveSetup() {
  setGiveaway(s => {
    const had = s.lineup.find(l => l.id === s.setupId && !l.doneAt)
    if (had) return { ...s, lineup: s.lineup.map(l => (l.id === had.id ? toSetup(s, had.id) : l)) }
    const id = uid()
    return { ...s, setupId: id, lineup: [...s.lineup, toSetup(s, id)] }
  })
}
/** A blank one to fill in next, with the same tool. */
export function newSetup() {
  stopPractice()
  setGiveaway(s => ({ ...noDraw(endRound(s, Date.now())), prize: '', item: null, setupId: null, visible: false, entry: blankEntry(entryKind(s.game) ?? 'word', s.entry.word, s.entry.minutes) }))
}
const applySetup = (s: Show, l: Setup): Show => ({
  ...noDraw(endRound(s, Date.now())), game: l.game, title: l.title, prize: l.prize, item: l.item, autoReset: l.autoReset, setupId: l.id, visible: false,
  first: { count: l.count }, number: { min: l.min, max: l.max, roll: null }, entry: blankEntry(entryKind(l.game) ?? 'word', l.word, l.minutes),
})
export function loadSetup(id: string) {
  stopPractice()
  setGiveaway(s => { const l = s.lineup.find(x => x.id === id); return l ? applySetup(s, l) : s })
}
export function removeSetup(id: string) { setGiveaway(s => ({ ...s, lineup: s.lineup.filter(l => l.id !== id), setupId: s.setupId === id ? null : s.setupId })) }

/** After a winner: clear the entries, take it off the stream, and line up the next one on tonight's list. */
function autoReset() {
  stopPractice()
  setGiveaway(s => {
    const next = s.entry.practice ? null : s.lineup.find(l => !l.doneAt && l.id !== s.setupId)
    if (next && s.setupId) return applySetup(s, next)
    return { ...noDraw(endRound(s, Date.now())), visible: false, entry: blankEntry(entryKind(s.game) ?? 'word', s.entry.word, s.entry.minutes) }
  })
}

/* ---------- Things that happen by themselves ---------- */
let ticker: ReturnType<typeof setInterval> | null = null
const waiting = (s: Show) => isOpen(s.entry) || drawing(s) || (!!s.done && s.autoReset && byComment(s))
function watch() {
  if (!waiting(show)) { if (ticker) { clearInterval(ticker); ticker = null } return }
  ticker ??= setInterval(step, 250)
}
function step() {
  const s = show, now = Date.now()
  if (isOpen(s.entry)) {
    if (s.entry.closesAt && now >= s.entry.closesAt) closeEntries(s.entry.closesAt)
    else if (s.game === 'first' && s.entry.people.length >= s.first.count) closeEntries()
    return
  }
  const d = currentDraw(s)
  if (d && s.done?.id !== d.id) { if (now >= d.landsAt) finish(d.id); return }
  if (s.done && s.autoReset && byComment(s) && now - s.done.at >= RESET_MS) autoReset()
  watch()
}
watch()

/* ---------- Practice ---------- */
let practiceTimer: ReturnType<typeof setInterval> | null = null
function stopPractice() { if (practiceTimer) { clearInterval(practiceTimer); practiceTimer = null } }
/** Pretend viewers get in, one of them twice, so the seller sees one entry per person at work. */
function startPractice() {
  const who = ['Keisha M.', 'Tasha G.', 'Brenda L.', 'Monique C.', 'Tasha G.', 'Aaliyah B.', 'Denise H.', 'Shanice P.', 'Gloria J.', 'Renee W.', 'Toni B.', 'Yolanda R.', 'Simone D.']
  let i = 0
  practiceTimer = setInterval(() => {
    if (i >= who.length || !show.entry.practice || !isOpen(show.entry)) { stopPractice(); return }
    const name = who[i++], { min, max } = show.number, lo = Math.min(min, max), hi = Math.max(min, max)
    const text = show.entry.kind === 'number' ? String(lo + Math.floor(Math.random() * (hi - lo + 1))) : i % 3 ? show.entry.word : `${show.entry.word.toLowerCase()} please!`
    take([{ id: `practice-${uid()}`, name, fromId: `practice-${name}`, text, at: new Date(Date.now() + clockOff).toISOString() }], true)
  }, 700)
}

// The next person to sign in on this device never sees this one's entries.
supabase.auth.onAuthStateChange(ev => { if (ev === 'SIGNED_OUT') { stopPractice(); setGiveaway(s => ({ ...noDraw(s), visible: false, entry: blankEntry(entryKind(s.game) ?? 'word') })) } })
