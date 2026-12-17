/**
 * The Facebook comments of the live you're running, shared by every screen (On Air, the comment bot)
 * so the comment dock can show them wherever the seller is. Newest last. Kept in memory only.
 */
export type LiveComment = { id: string; name: string; text: string; at: string; claim?: boolean }

let list: LiveComment[] = []
const subs = new Set<(l: LiveComment[]) => void>()

export const liveComments = () => list
export function onLiveComments(f: (l: LiveComment[]) => void) { subs.add(f); return () => { subs.delete(f) } }

/** Adds comments (any order); repeats are skipped. Keeps the newest 300. */
export function addLiveComments(fresh: LiveComment[]) {
  if (!fresh.length) return
  const seen = new Set(list.map(c => c.id))
  const add = fresh.filter(c => !seen.has(c.id))
  if (!add.length) return
  list = [...list, ...add].sort((a, b) => a.at.localeCompare(b.at)).slice(-300)
  subs.forEach(f => f(list))
}

export function clearLiveComments() { list = []; subs.forEach(f => f(list)) }

/** Which live the comments belong to: switching to another live starts a fresh list. */
let scope: string | null = null
export function liveCommentsFor(id: string | null | undefined) {
  if (!id || id === scope) return
  scope = id; clearLiveComments()
}
