// Live comment bot: reads comments like "DD7384" or "sold 4821", decides who gets each item, keeps a waitlist,
// and hands a piece to the next person in line when someone writes "Pass 7384" (during the live or after it).
// Everything here is plain logic with no database or Facebook calls, so it can be tested on its own.

export type BotRules = {
  /** Words that mean "I want this". Any one of them counts. */
  claimWords: string[]
  /** Pass words: "I changed my mind, give it to the next person". "pass" always works, even if it's not in the list. */
  cancelWords: string[]
  /** Count a comment that is only a Live # (like "4821") as a claim, without a claim word. */
  plainNumbers: boolean
  /** Claim words (Settings > Claim and pass words): what buyers put in front of the Live #, like "DD 7384", "DD7384"
   *  or "Duo7384". A claim word + Live # always counts as a claim. */
  prefixes?: string[]
  /** The thank-you message for each buyer. {name}, {first}, {items}, {count}, {total} and {live} are filled in. */
  message?: string
}

export const DEFAULT_BUYER_MESSAGE = 'Hi {first}! 👑 Thank you for shopping {live} with us. You got:\n{items}\nTotal: {total}\nYour invoice is on the way. 💚'

type MsgLine = { liveNumber: string; title: string; qty: number; price: number }

/** Fills in a buyer's thank-you message. */
export function buyerMessage(template: string, v: { name: string; live: string; lines: MsgLine[] }) {
  const money = (n: number) => `$${n.toFixed(2)}`
  const total = v.lines.reduce((s, l) => s + l.qty * l.price, 0)
  const items = v.lines.map(l => `#${l.liveNumber} ${l.title}${l.qty > 1 ? ` x${l.qty}` : ''} ${money(l.qty * l.price)}`).join('\n')
  const first = v.name.trim().split(/\s+/)[0] || v.name
  return (template || DEFAULT_BUYER_MESSAGE)
    .replaceAll('{name}', v.name).replaceAll('{first}', first)
    .replaceAll('{items}', items).replaceAll('{count}', String(v.lines.reduce((s, l) => s + l.qty, 0)))
    .replaceAll('{total}', money(total)).replaceAll('{live}', v.live)
}

export const DEFAULT_BOT_RULES: BotRules = {
  claimWords: ['sold', 'deal', 'mine', 'claim', 'wanted'],
  cancelWords: ['pass', 'cancel', 'unsold', 'nevermind', 'never mind'],
  plainNumbers: true,
  prefixes: ['dd', 'deal', 'sold', 'duo'],
}

/** "Pass 7384" and "Pass7384" always hand the piece to the next person in line, whatever the shop's settings say. */
export const ALWAYS_PASS = ['pass', 'passing']
export const passWords = (rules: BotRules) => [...new Set([...ALWAYS_PASS, ...rules.cancelWords.map(w => w.trim().toLowerCase()).filter(Boolean)])]

/** "DD4821", "DEAL 4821" and "Sold4821" (any case, space or not) always claim, whatever the shop's settings say (Logan, Dec 17 2026). */
export const ALWAYS_PREFIX = ['dd', 'deal', 'sold']

export type BotComment = { id: string; text: string; fromId: string | null; fromName: string; at: string }

export type Parsed =
  | { kind: 'claim'; items: { liveNumber: string; qty: number }[] }
  | { kind: 'cancel'; items: { liveNumber: string; qty: number }[] }
  | { kind: 'none' }

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** "How much is 4821 deal?" is a question, not a claim. A claim word right before the number ("DD 4821?") always counts. */
function isQuestion(text: string, claimWords: string[]) {
  const end = text.lastIndexOf('?')
  if (end < 0 || !/^\W*(how|what|whats|which|why|when|where|who|is|are|was|were|does|do|did|has|have|any)\b/.test(text)) return false
  if (claimWords.some(w => new RegExp(`(^|[^a-z])${esc(w)}[\\s#:-]*\\d`).test(text))) return false
  return !hasWord(text.slice(end), claimWords) // "is it leather? 4821 sold" is still a claim
}
const hasWord = (text: string, words: string[]) =>
  words.some(w => w.trim() && new RegExp(`(^|[^a-z])${esc(w.trim().toLowerCase())}([^a-z]|$)`).test(text))

/**
 * Reads one comment. `known` is the set of Live Numbers the shop has; short numbers like "42" only count
 * when they pad to a known Live # (so "I'm 2 minutes late" is never a claim).
 */
export function parseComment(raw: string, rules: BotRules, known: Set<string>): Parsed {
  const full = raw.toLowerCase().replace(/[’']/g, '').trim()
  if (!full) return { kind: 'none' }
  const claimWords = [...new Set([...rules.claimWords, ...ALWAYS_PREFIX, ...(rules.prefixes ?? [])].map(w => w.trim().toLowerCase()).filter(Boolean))]
  // "not sold 4821?" isn't a claim: the claim word after "not" doesn't count.
  const text = full.replace(new RegExp(`\\b(not|isnt|wasnt|arent|didnt|dont)\\s+(${claimWords.map(esc).join('|')})(?![a-z])`, 'g'), '$1')

  // Live #s, each with an optional quantity written like "x2", "2x", "qty 2" or "(2)".
  const items: { liveNumber: string; qty: number }[] = []
  const re = /(\d{1,2})\s*x(?=[\s#]|\d{3}|$)|x\s*(\d{1,2})\b|(?<![a-z])q(?:ty)?\s*(\d{1,2})\b|\((\d{1,2})\)|(\$?)#?(\d+)/g
  let m: RegExpExecArray | null
  let pendingQty: number | null = null // "2x 4821": the quantity comes first
  let lastWasNumber = false
  while ((m = re.exec(text))) {
    const q = m[1] ?? m[2] ?? m[3] ?? m[4]
    if (q !== undefined) {
      const qty = Math.max(1, Math.min(Number(q), 20))
      if (m[1] !== undefined || !lastWasNumber || !items.length) pendingQty = qty
      else items[items.length - 1].qty = qty
      lastWasNumber = false
      continue
    }
    const n = m[6]
    lastWasNumber = false
    if (m[5] || n.length > 4) continue // prices like $15 and phone numbers
    const padded = n.padStart(4, '0')
    if (n.length < 4 && !known.has(padded)) continue
    if (items.some(i => i.liveNumber === padded)) continue
    items.push({ liveNumber: padded, qty: pendingQty ?? 1 })
    pendingQty = null
    lastWasNumber = true
  }
  const real = items.filter(i => known.has(i.liveNumber))
  const found = real.length ? real : items
  if (!found.length) return { kind: 'none' }

  if (hasWord(text, passWords(rules))) return { kind: 'cancel', items: found }
  if (isQuestion(text, claimWords)) return { kind: 'none' }
  if (hasWord(text, [...rules.claimWords, ...ALWAYS_PREFIX])) return { kind: 'claim', items: found }
  // "DD 4821", "DD4821", "dd-4821", "DD #4821"
  const prefixes = [...new Set([...ALWAYS_PREFIX, ...(rules.prefixes ?? []).map(p => p.trim().toLowerCase()).filter(Boolean)])]
  if (prefixes.some(p => new RegExp(`(^|[^a-z])${esc(p)}[\\s#:-]*\\d`).test(text))) return { kind: 'claim', items: found }
  if (rules.plainNumbers) {
    // Only numbers, #, x, commas, "and", "please" and emoji-ish leftovers: treat as a claim.
    const noPrefix = prefixes.reduce((t, p) => p.trim() ? t.replace(new RegExp(`(^|[^a-z])${esc(p.trim().toLowerCase())}(?=[\\s#:-]*\\d)`, 'g'), '$1') : t, text)
    const leftover = noPrefix.replace(/#?\d+|\bx\b|\bq(?:ty)?\d*\b|\band\b|\bplease\b|\bpls\b|\bplz\b|[\s,.&+!()x-]/g, '').replace(/[^a-z]/g, '')
    if (!leftover && real.length) return { kind: 'claim', items: real }
  }
  return { kind: 'none' }
}

/**
 * Reads one comment on a wall drop (a regular post, not a live). When the comment sits on one piece's own post or photo
 * (`only`), "SOLD", "mine please" or "pass" is enough: the shopper doesn't have to type the Live #.
 */
export function parseWallComment(raw: string, rules: BotRules, known: Set<string>, only: string | null): Parsed {
  // On a wall drop CLAIMED counts too, with or without a Live #. "4821 claimed?" is somebody asking if it's gone.
  if (!raw.includes('?')) rules = { ...rules, claimWords: [...rules.claimWords, 'claimed', 'claim'] }
  const parsed = parseComment(raw, rules, known)
  if (parsed.kind !== 'none' || !only || raw.includes('?')) return parsed
  const text = raw.toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9]+/g, ' ').trim()
  const qty = text.match(/(?:^| )(?:x ?(\d{1,2})|(\d{1,2}) ?x|q(?:ty)? ?(\d{1,2}))(?= |$)/)
  // Only the words, a quantity and good manners. "I sold mine last week" is talk, not a claim.
  const left = (qty ? text.replace(qty[0], ' ') : text).replace(/(^| )(please|pls|plz|for me|me|thanks|thank you)(?= |$)/g, ' ').replace(/ +/g, ' ').trim()
  const is = (words: string[]) => words.some(w => w.trim().toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim() === left)
  const n = Math.max(1, Math.min(20, Number(qty?.[1] ?? qty?.[2] ?? qty?.[3] ?? 1)))
  if (!left) return parsed
  if (is(passWords(rules))) return { kind: 'cancel', items: [{ liveNumber: only, qty: 1 }] }
  if (is([...rules.claimWords, ...ALWAYS_PREFIX, ...(rules.prefixes ?? [])])) return { kind: 'claim', items: [{ liveNumber: only, qty: n }] }
  return parsed
}

/** A saved claim, as kept in the live_claims table. */
export type Claim = {
  id: string
  live_number: string
  variant_id: string | null
  buyer_fb_id: string | null
  buyer_name: string
  qty: number
  /** cancelled = taken back by the seller; passed = the buyer wrote "Pass 7384" (the next in line gets it). */
  state: 'active' | 'cancelled' | 'passed'
  commented_at: string
  /** When the bot saved it. Facebook's comment times only go down to the second, so this settles two claims in the same second. */
  created_at?: string
  comment_text: string | null
  /** Facebook's id for the comment that made this claim (none for claims added by hand). */
  comment_id?: string | null
  source: string
  order_id: string | null
  /** When the buyer passed (supabase/032). Set with state still active when the piece was already packed: check by hand. */
  passed_at?: string | null
  /** The pass comment, like "Pass 7384". */
  pass_text?: string | null
}

/** Facebook hides some commenters (no id, no name). Each of their comments is its own shopper, so two hidden
 *  shoppers are never mixed up (one can't "already have" the other's piece, or pass it away). */
export const isHiddenName = (name: string) => /name hidden by facebook/i.test(name)

/**
 * A buyer who asked for 2 and got 1 has their claim split when orders are made: the piece they won is ordered, and
 * the one they still want keeps their place in line. The second half remembers the same comment, marked "~2".
 */
export const commentOf = (commentId: string | null | undefined) => commentId?.split('~')[0] ?? null
export const splitCommentId = (commentId: string | null | undefined, taken: (string | null | undefined)[]) => {
  const base = commentOf(commentId)
  if (!base) return null
  let n = 2
  while (taken.includes(`${base}~${n}`)) n++
  return `${base}~${n}`
}
export const buyerKey = (c: { buyer_fb_id: string | null; buyer_name: string; comment_id?: string | null; id?: string }) =>
  c.buyer_fb_id ? `fb:${c.buyer_fb_id}`
    : isHiddenName(c.buyer_name) ? `comment:${commentOf(c.comment_id) ?? c.id ?? Math.random()}`
    : `name:${c.buyer_name.trim().toLowerCase()}`

export type Allocation = { claim: Claim; won: number; waiting: number }

/**
 * First come, first served. Each Live # has a number available (from tonight's list, or what's on the shelf).
 * Practice claims always come after real ones, so a pretend buyer never holds a piece a real shopper wants.
 * Claims already on an order are settled: they keep their pieces, whatever happens to the stock afterwards.
 * The rest are filled in comment order; whatever doesn't fit waits in line and moves up when someone drops out.
 */
export function allocate(claims: Claim[], available: Map<string, number>): Map<string, Allocation> {
  const left = new Map(available)
  const out = new Map<string, Allocation>()
  const ordered = [...claims].filter(c => c.state === 'active')
    .sort((a, b) => Number(!a.order_id) - Number(!b.order_id) || Number(a.source === 'practice') - Number(b.source === 'practice') || a.commented_at.localeCompare(b.commented_at) || (a.created_at ?? '').localeCompare(b.created_at ?? '') || a.id.localeCompare(b.id))
  for (const c of ordered) {
    const has = left.get(c.live_number)
    if (c.order_id) { left.set(c.live_number, Math.max(0, (has ?? 0) - c.qty)); out.set(c.id, { claim: c, won: c.qty, waiting: 0 }); continue }
    if (has === undefined) { out.set(c.id, { claim: c, won: 0, waiting: 0 }); continue } // not a Live # we know
    const won = Math.min(c.qty, has)
    left.set(c.live_number, has - won)
    out.set(c.id, { claim: c, won, waiting: c.qty - won })
  }
  return out
}

/**
 * How many of each Live # can be sold. `base` comes from tonight's list or the shelf. With no stock in the app (Bot Only),
 * every Live # someone claims is one piece: the first comment wins and the rest wait in line as backups.
 */
export function availability(base: Map<string, number>, claims: Claim[], oneEach: boolean): Map<string, number> {
  const m = new Map(base)
  if (oneEach) for (const c of claims) if (c.state === 'active' && !m.has(c.live_number)) m.set(c.live_number, 1)
  return m
}

/** Who got a piece after a change that they didn't have before (the next in line moving up after a pass). */
export function movedUp(before: Map<string, Allocation>, after: Map<string, Allocation>, liveNumbers: Set<string>): Allocation[] {
  return [...after.values()].filter(a => liveNumbers.has(a.claim.live_number) && a.won > (before.get(a.claim.id)?.won ?? 0))
}

/**
 * What a new comment should do to the claims, given what's already saved.
 * Returns new claims to add and claim ids to cancel.
 */
export function applyComment(
  comment: BotComment,
  parsed: Parsed,
  existing: Claim[],
): { add: { live_number: string; qty: number }[]; cancel: string[] } {
  if (parsed.kind === 'none') return { add: [], cancel: [] }
  const who = buyerKey({ buyer_fb_id: comment.fromId, buyer_name: comment.fromName, comment_id: comment.id })
  const mine = existing.filter(c => c.state === 'active' && buyerKey(c) === who)
  if (parsed.kind === 'cancel') {
    const nums = new Set(parsed.items.map(i => i.liveNumber))
    // Only claims made before this comment: reading the same "Pass" again later (say, when catching up on
    // the replay) never drops a claim the buyer made after it. A pass after the show counts too, even when the
    // claim is already on an order: the app takes it off the order and the next person in line gets it.
    return { add: [], cancel: mine.filter(c => nums.has(c.live_number) && !c.passed_at && Date.parse(c.commented_at) <= Date.parse(comment.at)).map(c => c.id) }
  }
  // Repeating "sold 4821" doesn't buy a second one. Asking for more ("4821 x2") tops it up.
  const add: { live_number: string; qty: number }[] = []
  for (const it of parsed.items) {
    const have = mine.filter(c => c.live_number === it.liveNumber).reduce((s, c) => s + c.qty, 0)
    if (have === 0) add.push({ live_number: it.liveNumber, qty: it.qty })
    else if (it.qty > have) add.push({ live_number: it.liveNumber, qty: it.qty - have })
  }
  return { add, cancel: [] }
}

/** True when this comment already made a claim that's saved, so reading it again (replay catch-up) adds nothing. */
export const alreadyCounted = (comment: BotComment, existing: Claim[]) =>
  existing.some(c => commentOf(c.comment_id) === comment.id)

/** A fake live for practice: tonight's Live #s get claimed, a line forms, someone passes and the next person moves up. */
export function practiceComments(numbers: string[]): Omit<BotComment, 'id' | 'at'>[] {
  const people = ['Keisha Monroe', 'Tasha Greene', 'Brenda Lewis', 'Monique Carter', 'Aaliyah Brooks', 'Denise Hall', 'Shanice Price', 'Gloria James', 'Renee Walker', 'Toni Baker']
  const chatter = ['Hey LaVerne! 👑', 'Love that color 😍', 'Is that real leather?', 'Hi from Atlanta!', 'Show the back please', 'Yesss queen', 'What size is that?', 'Just joined!', 'Those earrings 🔥']
  const say = (i: number, text: string) => ({ text, fromId: `practice-${i % people.length}`, fromName: people[i % people.length] })
  const nums = (numbers.length ? numbers : ['4821']).slice(0, 5)
  const out: Omit<BotComment, 'id' | 'at'>[] = [say(3, chatter[0]), say(7, chatter[3]), say(8, 'REGISTER')]
  nums.forEach((n, k) => {
    const a = k * 3, b = k * 3 + 1, c = k * 3 + 2
    out.push(say(a + 4, chatter[(k + 1) % chatter.length]))
    out.push(say(a, k % 2 ? `DD${n}` : `DD ${n}`))      // first one in gets it ("DD7384" or "DD 7384")
    out.push(say(b, k === 1 ? `Sold #${n} x2` : `Duo${n}`)) // next in line
    out.push(say(a, `DD ${n}`))                          // a repeat doesn't buy a second one
    out.push(say(c, k === 2 ? `Duo ${n}` : `${n}`))      // waits in line if it's sold out
    if (k === 0) out.push(say(a, `Pass ${n}`))           // passes: the next person in line gets it
    if (k === 1) out.push(say(b, `pass${n}`))            // no space works too
  })
  out.push(say(9, 'Thank you LaVerne!! 💚'))
  return out
}
