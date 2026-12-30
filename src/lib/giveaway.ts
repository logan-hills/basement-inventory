/* Live giveaways: a spin wheel, a name draw, a lucky number, a first-to-comment freebie, a countdown and mystery boxes.
   Viewers get in by commenting on the live (see giveawayStore.ts, which reads the comments and keeps the entries).
   The seller runs everything from /giveaways or On Air. The same "show" is pushed to Supabase so the private
   overlay link (the one already used for the product card) can pop it up on stream in Prism, OBS
   or Streamlabs. Setup lives on this device (localStorage); nothing here is secret. */
import { supabase } from './supabase'

export type Game = 'wheel' | 'names' | 'number' | 'first' | 'countdown' | 'boxes'
export const GAMES: { id: Game; name: string; emoji: string; blurb: string }[] = [
  { id: 'wheel', name: 'Spin the wheel', emoji: '🎡', blurb: 'Viewers comment to get on the wheel. Spin it live.' },
  { id: 'names', name: 'Name draw', emoji: '🎟️', blurb: 'Names flash by and stop on a winner. Best for big crowds.' },
  { id: 'number', name: 'Lucky number', emoji: '🎲', blurb: 'Viewers comment a number. Closest one wins.' },
  { id: 'first', name: 'First to comment', emoji: '⚡', blurb: 'A freebie for the first person, or the first few.' },
  { id: 'countdown', name: 'Countdown', emoji: '⏰', blurb: 'A big timer for "comment to enter" or flash deals.' },
  { id: 'boxes', name: 'Mystery boxes', emoji: '🎁', blurb: 'Buyers call a box, you open it on screen.' },
]

export type Entrant = { id: string; name: string; slots: number }
/** One spin: who won, where on their slice the pointer stops (degrees from the top, clockwise), when it started. */
export type Spin = { id: string; winnerId: string; stop: number; turns: number; at: number }
export type Roll = { id: string; value: number; at: number; winner?: { name: string; guess: number } | null }
export type NameDraw = { id: string; winnerId: string; at: number }

/** How viewers get in: a word, a guess at the lucky number, or being among the first to comment the word. */
export type EntryKind = 'word' | 'number' | 'first'
export const entryKind = (g: Game): EntryKind | null => (g === 'wheel' || g === 'names' ? 'word' : g === 'number' ? 'number' : g === 'first' ? 'first' : null)

/** One person who got in. `key` is who they are to Facebook, so nobody gets in twice. */
export type Person = { id: string; name: string; key: string; commentId: string | null; at: number; guess?: number; hidden?: boolean }
export type Entry = {
  kind: EntryKind; word: string
  /** Close by itself after this many minutes (0 = the seller closes it). */
  minutes: number
  openedAt: number | null; closesAt: number | null; closedAt: number | null
  practice: boolean
  people: Person[]
  /** Taken off by the seller, or already won: they can't come back in this round. */
  removed: string[]
}
/** The prize from the seller's stock. */
export type PrizeItem = { live_number: string; photo: string | null; value: number | null }

/** One giveaway in tonight's list. */
export type Setup = {
  id: string; game: Game; title: string; prize: string; item: PrizeItem | null
  word: string; minutes: number; count: number; min: number; max: number; autoReset: boolean
  doneAt?: number; winner?: string
}

export type Show = {
  game: Game
  /** Shown on stream (overlay link) when true. */
  visible: boolean
  /** Where the popup sits on the overlay. */
  spot: 'middle' | 'corner'
  title: string
  prize: string
  item: PrizeItem | null
  entry: Entry
  /** Clear the entries by itself after the winner has been on screen for a while. */
  autoReset: boolean
  /** The draw that finished last: who won, and when. */
  done: { id: string; at: number; names: string[] } | null
  /** Tonight's giveaways, and which one is up. */
  lineup: Setup[]
  setupId: string | null
  /** For the giveaway rules viewers can read. */
  rules: { host: string; who: string; claim: string }
  /** Lucky number rounds so far, so a guess like "42" is never read as a claim for Live # 42. */
  rounds: { from: number; to: number | null; min: number; max: number }[]
  names: { draw: NameDraw | null }
  first: { count: number }
  /** comments = everyone who commented the word, one chance each. slots = the seller's own list. */
  wheel: { source: 'comments' | 'slots'; entrants: Entrant[]; spin: Spin | null }
  number: { min: number; max: number; roll: Roll | null }
  /** endsAt while running; left (ms) while paused or before it starts. */
  countdown: { seconds: number; message: string; endsAt: number | null; left: number }
  /** prizes stay on this device; only opened boxes go to the overlay. */
  boxes: { count: number; prizes: string; deck: string[]; opened: Record<string, string> }
  /** A big "We have a winner!" banner. */
  winner: { name: string; detail: string; at: number } | null
}

export const SPIN_MS = 7000
export const ROLL_MS = 3200
export const DRAW_MS = 5000
/** After entries close, wait this long for comments that were already on their way. */
export const SETTLE_MS = 6000
/** How long the winner stays up before an automatic reset. */
export const RESET_MS = 30000
/** The most people in one round (it closes by itself when it's full). */
export const MAX_PEOPLE = 1500

export const blankEntry = (kind: EntryKind = 'word', word = 'ENTER', minutes = 0): Entry =>
  ({ kind, word, minutes, openedAt: null, closesAt: null, closedAt: null, practice: false, people: [], removed: [] })

export const blankShow = (): Show => ({
  game: 'wheel', visible: false, spot: 'middle', title: 'Giveaway time!', prize: '',
  item: null, entry: blankEntry(), autoReset: true, done: null, lineup: [], setupId: null, rounds: [],
  rules: { host: '', who: 'Anyone 18 or older who lives in the United States', claim: 'We say the winner\'s name on the live. Message our Page within 48 hours to claim your prize.' },
  names: { draw: null }, first: { count: 1 },
  wheel: { source: 'comments', entrants: [], spin: null },
  number: { min: 1, max: 100, roll: null },
  countdown: { seconds: 120, message: 'Comment ENTER to get in!', endsAt: null, left: 120000 },
  boxes: { count: 9, prizes: 'Free bag\nFree shipping\n$10 off\nMystery jewelry\nTry again', deck: [], opened: {} },
  winner: null,
})

/** Bright, high-contrast slice colors that read well on a phone stream. */
export const WHEEL_COLORS = ['#FF7A59', '#FFD36E', '#E85D8E', '#22B074', '#8E3BB8', '#3FA9F5', '#F2A93B', '#E8455B', '#14B8A6', '#B565E0', '#FF9F1C', '#2DD4BF']
/** Dark text on light slices, white on dark ones. */
export const sliceInk = (color: string) => ['#FFD36E', '#F2A93B', '#FF9F1C', '#2DD4BF', '#3FA9F5', '#14B8A6'].includes(color) ? '#2A1A0C' : '#FFFFFF'

export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4)

/** A fair random number in [0, 1), from the browser's secure random source. */
export function fairRandom() {
  const a = new Uint32Array(1)
  crypto.getRandomValues(a)
  return a[0] / 2 ** 32
}

export const totalSlots = (list: Entrant[]) => list.reduce((s, e) => s + Math.max(0, e.slots), 0)

/** Each person's slice: start and end angle in degrees, clockwise from the top. */
export function slices(list: Entrant[]) {
  const total = totalSlots(list)
  let at = 0
  return list.filter(e => e.slots > 0).map((e, i) => {
    const size = total ? (e.slots / total) * 360 : 0
    const s = { entrant: e, start: at, end: at + size, color: WHEEL_COLORS[i % WHEEL_COLORS.length] }
    at += size
    return s
  })
}

/** Weighted pick: 3 slots = 3 chances. Returns a spin that lands somewhere inside the winner's slice. */
export function makeSpin(list: Entrant[]): Spin | null {
  const parts = slices(list)
  if (!parts.length) return null
  const point = fairRandom() * 360
  const hit = parts.find(p => point >= p.start && point < p.end) ?? parts[parts.length - 1]
  // Keep the pointer off the very edge of a slice, so nobody squints at a line.
  const size = hit.end - hit.start
  const pad = Math.min(size * 0.15, 4)
  const stop = hit.start + pad + fairRandom() * Math.max(0, size - pad * 2)
  return { id: uid(), winnerId: hit.entrant.id, stop, turns: 6 + Math.floor(fairRandom() * 3), at: Date.now() }
}

export function makeRoll(min: number, max: number): Roll {
  const lo = Math.min(min, max), hi = Math.max(min, max)
  return { id: uid(), value: lo + Math.floor(fairRandom() * (hi - lo + 1)), at: Date.now() }
}

/** Shuffle the prize list into the boxes. Empty boxes say "Try again". */
export function dealBoxes(count: number, prizes: string): string[] {
  const list = prizes.split('\n').map(s => s.trim()).filter(Boolean)
  const deck = Array.from({ length: count }, (_, i) => list[i] ?? list[list.length - 1] ?? 'Try again')
  for (let i = deck.length - 1; i > 0; i--) { const j = Math.floor(fairRandom() * (i + 1)); [deck[i], deck[j]] = [deck[j], deck[i]] }
  return deck
}

/** Read a pasted list, one person per line: "Tasha 3", "Tasha, 3", "Tasha x3" or just "Tasha" (1 slot).
    The same name twice adds the slots together. */
export function parseEntrants(text: string, existing: Entrant[] = []): Entrant[] {
  const out = existing.map(e => ({ ...e }))
  for (const raw of text.split(/\n|;/)) {
    const line = raw.trim()
    if (!line) continue
    const m = line.match(/^(.+?)(?:\s*[,:\-–]\s*|\s+)(?:x|×)?\s*(\d+)\s*(?:slots?|spots?)?$/i)
    const name = (m ? m[1] : line).trim()
    const slots = m ? Math.max(1, Math.min(999, parseInt(m[2], 10))) : 1
    const same = out.find(e => e.name.toLowerCase() === name.toLowerCase())
    if (same) same.slots += slots
    else out.push({ id: uid(), name, slots })
  }
  return out
}

/* ---------- Getting in by comment ---------- */
/** Words the comment bot already uses for something else. */
const TAKEN = ['sold', 'deal', 'mine', 'claim', 'wanted', 'dd', 'duo', 'pass', 'passing', 'cancel', 'unsold', 'nevermind', 'register', 'registered', 'registering', 'rule', 'rules']
export const cleanWord = (w: string) => w.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 16)
/** Why a word can't be used to enter, or '' when it's fine. `also` = the shop's own claim and pass words. */
export function wordProblem(word: string, also: string[] = []): string {
  const w = cleanWord(word)
  if (w.length < 2 || !/[A-Z]/.test(w)) return 'Pick a word with at least 2 letters, like ENTER.'
  if ([...TAKEN, ...also.map(x => x.trim().toLowerCase())].includes(w.toLowerCase())) return `${w} already means something to your comment bot. Pick a different word, like ENTER.`
  return ''
}
/** "ENTER", "enter!!" or "Enter me please" gets in. "How do I enter?" is a question, so it doesn't. */
export function saysWord(text: string, word: string): boolean {
  const t = text.toLowerCase(), w = cleanWord(word).toLowerCase()
  if (!w || !new RegExp(`(^|[^a-z0-9])${w}([^a-z0-9]|$)`).test(t)) return false
  return !t.includes('?') || t.replace(/[^a-z0-9]/g, '') === w
}
const FILLER = new Set(['my', 'number', 'numbers', 'guess', 'is', 'i', 'im', 'pick', 'say', 'choose', 'going', 'go', 'with', 'for', 'the', 'please', 'pls', 'lucky', 'and', 'its', 'ill'])
/** The one number in a comment like "42", "#42" or "my number is 42". Null when it's anything else, like "sold 42". */
export function readGuess(text: string, min: number, max: number): number | null {
  const nums = text.match(/\d+/g)
  if (nums?.length !== 1 || nums[0].length > 6 || /[$%]|\d\.\d/.test(text)) return null
  const words = text.toLowerCase().replace(/[’']/g, '').match(/[a-z]+/g) ?? []
  if (words.some(w => !FILLER.has(w))) return null
  const n = Number(nums[0])
  return n >= Math.min(min, max) && n <= Math.max(min, max) ? n : null
}
/** Closest guess wins. Two just as close: the one who commented first. */
export function closest(people: Person[], value: number): Person | null {
  return [...people].filter(p => p.guess != null).sort((a, b) => Math.abs(a.guess! - value) - Math.abs(b.guess! - value) || a.at - b.at)[0] ?? null
}
export const firstIn = (s: Pick<Show, 'entry' | 'first'>) => [...s.entry.people].sort((a, b) => a.at - b.at).slice(0, Math.max(1, s.first.count))

/** Entries are open right now. */
export const isOpen = (e: Entry) => !!e.openedAt && !e.closedAt
/** Closed, and the last comments on their way have landed. */
export const isSettled = (e: Entry, now = Date.now()) => !!e.closedAt && now - e.closedAt >= SETTLE_MS
/** Does this game take its people from the comments right now? */
export const byComment = (s: Pick<Show, 'game' | 'wheel'>) => entryKind(s.game) !== null && !(s.game === 'wheel' && s.wheel.source === 'slots')
/** Who is on the wheel (or in the name draw): one chance each by comment, or the seller's own list. */
export function entrantsOf(s: Show): Entrant[] {
  if (s.game === 'wheel' && s.wheel.source === 'slots') return s.wheel.entrants
  return s.entry.kind === 'word' ? s.entry.people.map(p => ({ id: p.id, name: p.name, slots: 1 })) : []
}
/** The draw on screen, and when it lands. */
export function currentDraw(s: Show): { id: string; landsAt: number } | null {
  if (s.game === 'wheel' && s.wheel.spin) return { id: s.wheel.spin.id, landsAt: s.wheel.spin.at + SPIN_MS }
  if (s.game === 'names' && s.names.draw) return { id: s.names.draw.id, landsAt: s.names.draw.at + DRAW_MS }
  if (s.game === 'number' && s.number.roll) return { id: s.number.roll.id, landsAt: s.number.roll.at + ROLL_MS }
  if (s.game === 'first' && s.entry.kind === 'first' && s.entry.closedAt && s.entry.people.length) return { id: `first-${s.entry.openedAt}`, landsAt: s.entry.closedAt + SETTLE_MS }
  return null
}
/** Everyone has the same chance: a plain fair pick. */
export function makeNameDraw(list: Entrant[]): NameDraw | null {
  return list.length ? { id: uid(), winnerId: list[Math.floor(fairRandom() * list.length)].id, at: Date.now() } : null
}

/** The rules viewers can read for the giveaway that's up. Null when there's nothing to enter by comment. */
export function giveawayRules(p: PublicShow): { title: string; lines: string[] } | null {
  const e = p.entry
  if (!e?.openedAt || e.practice || !byComment(p)) return null
  const n = p.first?.count ?? 1
  const lo = Math.min(p.number.min, p.number.max), hi = Math.max(p.number.min, p.number.max)
  const value = p.item?.value ? ` Approximate value: $${p.item.value.toFixed(2)}.` : ''
  return {
    title: p.title || 'Giveaway',
    lines: [
      ...(p.prize ? [`Prize: ${p.prize}.${value}`] : []),
      e.kind === 'number' ? `How to enter: comment one number from ${lo} to ${hi} on the live while entries are open. Your first number counts.`
        : `How to enter: comment ${e.word} on the live while entries are open.${e.kind === 'word' ? ' One entry per person.' : ''}`,
      'It is free. You do not need to buy anything, and buying does not help you win. You do not need to share or tag anyone.',
      e.kind === 'number' ? 'How the winner is picked: the app draws a number at random. The closest number wins. If two are just as close, the one commented first wins.'
        : e.kind === 'first' ? `How the winner is picked: the first ${n === 1 ? 'person' : `${n} people`} to comment ${e.word}, by the time on the comment.`
        : 'How the winner is picked: the app picks at random from everyone who entered. Every entry has the same chance, so your odds depend on how many people enter.',
      `Who can enter: ${p.rules?.who || 'anyone 18 or older'}. Void where prohibited.`,
      ...(p.rules?.claim ? [`Claiming the prize: ${p.rules.claim}`] : []),
      `This giveaway is run by ${p.rules?.host || 'the seller on this live'}. It is not sponsored, endorsed or run by, or connected with, Facebook or Meta. By entering, you release Facebook and Meta from any responsibility for it.`,
    ],
  }
}

export const pct = (n: number, total: number) => total ? `${(Math.round((n / total) * 1000) / 10).toString()}%` : '0%'

/* ---------- Saving ---------- */
const KEY = 'dz-giveaway-show'
const WINNERS = 'dz-giveaway-winners'

export function loadShow(): Show {
  try {
    const raw = localStorage.getItem(KEY)
    if (raw) {
      const b = blankShow(), s = JSON.parse(raw)
      // Saved before entries came from the comments: keep the seller's own list, and forget old draws.
      if (!s.entry) { s.wheel = { ...s.wheel, spin: null, source: s.wheel?.entrants?.length ? 'slots' : 'comments' }; s.number = { ...s.number, roll: null }; s.winner = null }
      return { ...b, ...s, entry: { ...b.entry, ...s.entry }, rules: { ...b.rules, ...s.rules }, names: { ...b.names, ...s.names }, first: { ...b.first, ...s.first }, wheel: { ...b.wheel, ...s.wheel }, number: { ...b.number, ...s.number }, countdown: { ...b.countdown, ...s.countdown }, boxes: { ...b.boxes, ...s.boxes } }
    }
  } catch { /* start fresh */ }
  return blankShow()
}
export function saveShow(s: Show) { try { localStorage.setItem(KEY, JSON.stringify(s)) } catch { /* private window */ } }

export type WinnerLog = { name: string; game: string; prize: string; at: number; entries?: number; live_number?: string; commentId?: string | null }
export function loadWinners(): WinnerLog[] { try { return JSON.parse(localStorage.getItem(WINNERS) || '[]') } catch { return [] } }
export function saveWinners(list: WinnerLog[]) { try { localStorage.setItem(WINNERS, JSON.stringify(list.slice(0, 200))) } catch { /* private window */ } }

const cut = (n: string) => (n.length > 28 ? n.slice(0, 27) + '…' : n)
/** What the stream sees. Hidden box prizes, tonight's list, and people's Facebook ids never leave this device. */
export function publicShow(s: Show) {
  const e = s.entry
  return {
    game: s.game, visible: s.visible, spot: s.spot, title: s.title, prize: s.prize, item: s.item, rules: s.rules, winner: s.winner,
    number: s.number, countdown: s.countdown, names: s.names, first: s.first,
    wheel: { source: s.wheel.source, spin: s.wheel.spin, entrants: s.game === 'wheel' || s.game === 'names' ? entrantsOf(s).map(x => ({ ...x, name: cut(x.name) })) : [] },
    boxes: { count: s.boxes.count, opened: s.boxes.opened },
    entry: {
      kind: e.kind, word: e.word, openedAt: e.openedAt, closesAt: e.closesAt, closedAt: e.closedAt, practice: e.practice, count: e.people.length,
      first: s.game === 'first' ? firstIn(s).map(p => cut(p.name)) : [],
    },
    sent_at: Date.now(),
  }
}
export type PublicShow = ReturnType<typeof publicShow> & { saved_at?: number; server_now?: number }

/** Send the show to the overlay link. Returns false if the database step (015) hasn't been run yet. */
export async function pushShow(s: Show): Promise<boolean> {
  const { error } = await supabase.rpc('set_giveaway', { p_state: publicShow(s) })
  return !error
}

/** Turn a time from the seller's clock into this screen's clock (they can be different devices). */
export function clockShift(p: PublicShow, receivedAt: number) {
  if (!p.saved_at || !p.server_now) return 0
  return (p.saved_at - p.sent_at) - (p.server_now - receivedAt)
}

/* ---------- Sounds (a bonus: a soft tick while spinning, a fanfare for the winner) ---------- */
let ctx: AudioContext | null = null
function audio() {
  try {
    const Ctx = (window as any).AudioContext || (window as any).webkitAudioContext
    ctx = ctx ?? new Ctx()
    return ctx
  } catch { return null }
}
export function tick() {
  const c = audio(); if (!c) return
  const o = c.createOscillator(), g = c.createGain(), t = c.currentTime
  o.type = 'triangle'; o.frequency.value = 1400
  g.gain.setValueAtTime(0.12, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05)
  o.connect(g).connect(c.destination); o.start(t); o.stop(t + 0.06)
}
export function fanfare() {
  const c = audio(); if (!c) return
  const notes = [523, 659, 784, 1047, 784, 1047]
  notes.forEach((f, i) => {
    const o = c.createOscillator(), g = c.createGain(), t = c.currentTime + i * 0.13
    o.type = 'square'; o.frequency.value = f
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.09, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + (i === notes.length - 1 ? 0.6 : 0.14))
    o.connect(g).connect(c.destination); o.start(t); o.stop(t + 0.7)
  })
  navigator.vibrate?.([120, 60, 120])
}
