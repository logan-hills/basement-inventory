// Wall drop sales that aren't on an order yet, for Orders > To be filled (Logan, 2026-12-30).
import { supabase } from './supabase'
import { selectAll } from './selectAll'
import { batchesOf } from './orders'
import { loadLive } from './lives'
import { loadLiveProducts } from './liveStock'
import { groupBuyers } from './botOrders'
import { allocate, isHiddenName, type Claim } from './livebot'

export type WaitingDrop = { id: string; title: string; pieces: number; buyers: number; /** Pieces whose buyer still needs a name. */ nameless: number }

/** The newest drops with pieces won and not ordered yet. People only waiting in line don't count. */
export async function loadWaitingDrops(max = 12): Promise<WaitingDrop[]> {
  const open = await selectAll<{ live_id: string }>((from, to) => supabase.from('live_claims').select('id,live_id, live:lives!inner(kind)')
    .eq('live.kind', 'wall').eq('state', 'active').is('order_id', null).is('passed_at', null).order('id').range(from, to) as any)
  const lives = [...new Set(open.map(c => c.live_id))]
  if (!lives.length) return []
  const drops: { id: string; title: string; live_id: string; post_at: string }[] = []
  for (const ids of batchesOf(lives)) {
    const { data, error } = await supabase.from('wall_drops').select('id,title,live_id,post_at').in('live_id', ids)
    if (error) throw new Error(error.message)
    drops.push(...(data ?? []))
  }
  const newest = drops.sort((a, b) => b.post_at.localeCompare(a.post_at)).slice(0, max)
  const out = await Promise.all(newest.map(async (d): Promise<WaitingDrop | null> => {
    const [l, claims] = await Promise.all([loadLive(d.live_id), selectAll<Claim>((from, to) => supabase.from('live_claims')
      .select('id,live_number,variant_id,buyer_fb_id,buyer_name,qty,state,commented_at,created_at,comment_text,comment_id,source,order_id,passed_at')
      .eq('live_id', d.live_id).order('commented_at').order('id').range(from, to))])
    if (!l) return null
    const products = await loadLiveProducts(l.live, l.items)
    const won = [...allocate(claims, new Map([...products.values()].map(p => [p.liveNumber, p.available]))).values()]
      .filter(a => a.won > 0 && !a.claim.order_id && !a.claim.passed_at)
    if (!won.length) return null
    const count = (list: typeof won) => list.reduce((s, a) => s + a.won, 0)
    return { id: d.id, title: d.title, pieces: count(won), buyers: groupBuyers(won).size, nameless: count(won.filter(a => isHiddenName(a.claim.buyer_name))) }
  }))
  return out.filter(d => d !== null)
}
