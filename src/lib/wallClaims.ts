// Reading claims under a regular Facebook post (a wall drop). Plain logic, no database or Facebook calls: the
// wall-drops Edge Function uses it (bundled in by scripts/bundle-function.mjs), and it can be tested on its own.
import { ALWAYS_PREFIX, parseComment, passWords, type BotRules, type Parsed } from './livebot'

const FILLER = ['please', 'pls', 'plz', 'plse', 'me', 'this', 'it', 'one', 'i', 'ill', 'take', 'want', 'need', 'the', 'to', 'for', 'and', 'yes', 'on', 'thanks', 'thank', 'you', 'ty', 'qty', 'x', 'my', 'have']
const words = (s: string) => s.toLowerCase().replace(/[’']/g, '').split(/[^a-z0-9]+/).filter(Boolean)

/**
 * One comment under a wall drop. `known` = the Live #s in this drop, `here` = the piece this comment sits under (its own
 * post, or its photo in a post with every piece). A Live # in the comment always wins. With no number, a comment that is
 * nothing but a claim or pass word ("Sold!", "mine please", "DD x2", "pass") counts for the piece it's under.
 * Numbers that aren't in this drop are never claims here.
 */
export function parseWallComment(text: string, rules: BotRules, known: Set<string>, here: string | null): Parsed {
  const only = (p: Parsed): Parsed => {
    if (p.kind === 'none') return p
    const items = p.items.filter(i => known.has(i.liveNumber))
    return items.length ? { kind: p.kind, items } : { kind: 'none' }
  }
  const direct = only(parseComment(text, rules, known))
  if (direct.kind !== 'none' || !here || text.includes('?')) return direct
  const say = new Set([...rules.claimWords, ...ALWAYS_PREFIX, ...(rules.prefixes ?? []), ...passWords(rules)].flatMap(words))
  const all = words(text)
  if (!all.some(w => say.has(w))) return { kind: 'none' }
  if (all.some(w => !say.has(w) && !FILLER.includes(w) && !/^(x\d{1,2}|\d{1,2}x)$/.test(w))) return { kind: 'none' }
  return only(parseComment(`${text} ${here}`, rules, known))
}

/** Facebook can show one comment under both a post and its photo, with a different first half: the last part is the same. */
export const commentTail = (id: string | null | undefined) => (id ?? '').split('~')[0].split('_').pop() ?? ''
