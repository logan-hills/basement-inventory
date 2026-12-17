/**
 * Supabase hands back at most 1,000 rows per request. A shop with a big stock has more tags than that,
 * so totals (pieces, shelf value, damage costs, bin counts) would quietly stop at 1,000.
 * selectAll asks again, 1,000 at a time, until it has every row.
 *
 *   const rows = await selectAll<Row>((from, to) => supabase.from('units').select('id,status').order('id').range(from, to))
 *
 * Always give the query an .order(), so the pages line up with no gaps or repeats.
 */
export const PAGE = 1000

export async function selectAll<T>(page: (from: number, to: number) => PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await page(from, from + PAGE - 1)
    if (error) throw new Error(error.message)
    const rows = (data ?? []) as T[]
    out.push(...rows)
    if (rows.length < PAGE) return out
  }
}
