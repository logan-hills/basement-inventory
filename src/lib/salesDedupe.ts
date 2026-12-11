// Re-uploading the same live's sales sheet (say, after buyers kept shopping the replay) must only add the NEW sales.
// Plain logic, no database calls: give it what's already ordered for that live, and the sheet's lines.

export type SheetLine = { live: string; desc: string; qty: number }
export type PriorLine = { live_number: string | null; description: string | null; qty: number }

/** One key per thing sold: the Live # when there is one, otherwise the item's description. */
export const saleKey = (l: { live?: string | null; desc?: string | null }) =>
  l.live ? `n:${l.live}` : `d:${(l.desc ?? '').trim().toLowerCase()}`

/**
 * Splits one buyer's lines from the sheet into what's new and what was already counted.
 * Counting works by quantity, so if a buyer had 1 of #4821 last time and the new sheet shows 2,
 * only the 1 extra is new.
 */
export function splitNew<T extends SheetLine>(lines: T[], prior: PriorLine[]): { fresh: T[]; counted: number; newQty: number[] } {
  const left = new Map<string, number>()
  for (const p of prior) {
    const k = saleKey({ live: p.live_number, desc: p.description })
    left.set(k, (left.get(k) ?? 0) + (p.qty || 0))
  }
  const fresh: T[] = []
  const newQty: number[] = []
  let counted = 0
  for (const l of lines) {
    const k = saleKey(l)
    const had = left.get(k) ?? 0
    const already = Math.min(had, l.qty)
    if (already) left.set(k, had - already)
    counted += already
    newQty.push(l.qty - already)
    if (l.qty - already > 0) fresh.push({ ...l, qty: l.qty - already })
  }
  return { fresh, counted, newQty }
}
