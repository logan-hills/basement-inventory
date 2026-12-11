// Re-uploading the same live's sales sheet (say, after buyers kept shopping the replay) must only add the NEW sales,
// even when sellers upload the full export again and again, and even after pieces were picked, packed or shipped.
// Plain logic, no database calls, so it can be tested on its own.

export type SheetLine = { live: string; desc: string; qty: number; key?: string | null }
export type PriorLine = { live_number: string | null; description: string | null; qty: number; sale_key?: string | null }

/** One key per thing sold: the Live # when there is one, otherwise the item's description. */
export const saleKey = (l: { live?: string | null; desc?: string | null }) =>
  l.live ? `n:${l.live}` : `d:${(l.desc ?? '').trim().toLowerCase()}`

/**
 * The sheet row's fingerprint: who bought it, what, and when they claimed it. The same row in a later export of
 * the same live gets the same fingerprint, so it's recognised however many times the file is uploaded.
 * Returns null when the file has no claim time (then counting by quantity is used instead).
 */
export function rowFingerprint(who: string, item: string, claimedAt: string) {
  const w = who.trim().toLowerCase(), t = claimedAt.trim()
  if (!w || !t) return null
  return `${w}|${item.trim().toLowerCase()}|${t}`
}

/** Two identical rows (same buyer, item and second) are two sales: number them so each keeps its own key. */
export function numberRepeats(keys: (string | null)[]): (string | null)[] {
  const seen = new Map<string, number>()
  return keys.map(k => {
    if (!k) return null
    const n = (seen.get(k) ?? 0) + 1
    seen.set(k, n)
    return n === 1 ? k : `${k}#${n}`
  })
}

/**
 * Splits one buyer's lines from the sheet into what's new and what was already counted.
 * 1. A row whose fingerprint is already on an order is counted, whatever its order's status.
 * 2. Everything else is counted by quantity against the buyer's other lines for that live, so if she had
 *    1 of #4821 and the sheet now shows 2, only the 1 extra is new.
 * `prior` should include every line already saved for this buyer and live, plus any line with a matching fingerprint.
 */
export function splitNew<T extends SheetLine>(lines: T[], prior: PriorLine[]): { fresh: T[]; counted: number; newQty: number[] } {
  // Pass 1: exact fingerprints.
  const byKey = new Map<string, number>()
  for (const p of prior) if (p.sale_key) byKey.set(p.sale_key, (byKey.get(p.sale_key) ?? 0) + (p.qty || 0))
  const used = new Map<string, number>() // how much of each prior fingerprinted line a sheet row claimed
  const exact = lines.map(l => {
    if (!l.key) return 0
    const have = (byKey.get(l.key) ?? 0) - (used.get(l.key) ?? 0)
    const take = Math.max(0, Math.min(have, l.qty))
    if (take) used.set(l.key, (used.get(l.key) ?? 0) + take)
    return take
  })
  // Pass 2: quantities, against what wasn't claimed by a fingerprint (older uploads, the comment bot, split free items).
  const left = new Map<string, number>()
  const spare = new Map(byKey)
  for (const [k, n] of used) spare.set(k, (spare.get(k) ?? 0) - n)
  for (const p of prior) {
    let q = p.qty || 0
    if (p.sale_key) { const s = spare.get(p.sale_key) ?? 0; q = Math.min(q, Math.max(0, s)); spare.set(p.sale_key, s - q) }
    if (!q) continue
    const k = saleKey({ live: p.live_number, desc: p.description })
    left.set(k, (left.get(k) ?? 0) + q)
  }
  const fresh: T[] = []
  const newQty: number[] = []
  let counted = 0
  lines.forEach((l, i) => {
    const need = l.qty - exact[i]
    const k = saleKey(l)
    const had = left.get(k) ?? 0
    // A fingerprinted row that wasn't found only falls back to counting when the old line has no fingerprint of its own
    // (handled above: fingerprinted lines left over are still in the pool, in case the export changed its time format).
    const already = Math.min(had, need)
    if (already) left.set(k, had - already)
    const n = need - already
    counted += l.qty - n
    newQty.push(n)
    if (n > 0) fresh.push({ ...l, qty: n })
  })
  return { fresh, counted, newQty }
}
