/**
 * The Facebook comments of the live you're running, shared by every screen (On Air, the comment bot)
 * so the comment dock can show them wherever the seller is. Newest last. Kept in memory only.
 */
export type LiveComment = { id: string; name: string; text: string; at: string; claim?: boolean; fromId?: string | null }

let list: LiveComment[] = []
const subs = new Set<(l: LiveComment[]) => void>()

/** Every batch as it arrives, before anything is trimmed (the giveaway counts entries from these). Repeats are possible. */
const freshSubs = new Set<(l: LiveComment[]) => void>()
export function onFreshComments(f: (l: LiveComment[]) => void) { freshSubs.add(f); return () => { freshSubs.delete(f) } }

/** Which live the comments belong to: switching to another live starts a fresh list. */
let scope: string | null = null
export function liveCommentsFor(id: string | null | undefined) {
  if (!id || id === scope) return
  scope = id; clearLiveComments()
}

export const liveComments = () => list
export function onLiveComments(f: (l: LiveComment[]) => void) { subs.add(f); return () => { subs.delete(f) } }

/**
 * Adds comments (any order); repeats are skipped, but a comment that turns out to be a claim gets marked.
 * Keeps the newest 300. `from` is the live they belong to: comments from a live that isn't on screen are left out.
 */
export function addLiveComments(fresh: LiveComment[], from?: string) {
  if (!fresh.length || (from && scope && from !== scope)) return
  freshSubs.forEach(f => f(fresh))
  const have = new Map(list.map(c => [c.id, c]))
  let changed = false
  for (const c of fresh) {
    const old = have.get(c.id)
    if (old && (old.claim || !c.claim)) continue
    have.set(c.id, c); changed = true
  }
  if (!changed) return
  list = [...have.values()].sort((a, b) => a.at.localeCompare(b.at)).slice(-300)
  subs.forEach(f => f(list))
}

export function clearLiveComments() { list = []; subs.forEach(f => f(list)) }

/** Pretend comments from a practice live never sit among real ones. */
export function dropPracticeComments() {
  const left = list.filter(c => !c.id.startsWith('practice-'))
  if (left.length === list.length) return
  list = left
  subs.forEach(f => f(list))
}
