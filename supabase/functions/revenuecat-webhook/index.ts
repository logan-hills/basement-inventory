// RevenueCat webhook: turns a seller's plan on or off when she buys, renews, changes, cancels or runs out of
// an Apple subscription in the iPhone app.
//
// The iPhone app logs in to RevenueCat with the SHOP's id, so every event's app_user_id is a shops.id.
// On any event we ask RevenueCat for that shop's active entitlements (bot, gem, crown, empire), take the
// highest, and set shops.plan with plan_source = 'apple'. Nothing active any more -> back to Basic ('stream'),
// but only when the plan came from Apple: plans set by hand (Square on the website) and Founder shops are
// never touched.
//
// Deploy with "Verify JWT" OFF. Secrets (Edge Functions -> Secrets), never in the repo:
//   REVENUECAT_WEBHOOK_AUTH = the same long random text typed in RevenueCat's webhook "Authorization header"
//   REVENUECAT_SECRET_KEY   = a RevenueCat secret API key (v1, starts with sk_)
import { createClient } from 'npm:@supabase/supabase-js@2'

function envKey(legacy: string, modern: string) {
  const v = Deno.env.get(legacy)
  if (v) return v
  try { const o = JSON.parse(Deno.env.get(modern) ?? '{}'); return (o.default ?? Object.values(o)[0]) as string } catch { return '' }
}
const SERVICE_KEY = envKey('SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_SECRET_KEYS')
const AUTH = Deno.env.get('REVENUECAT_WEBHOOK_AUTH') ?? ''
const RC_KEY = Deno.env.get('REVENUECAT_SECRET_KEY') ?? ''
const LADDER = ['bot', 'gem', 'crown', 'empire'] as const
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

/** The highest plan this shop is paying Apple for right now, or null. */
async function activePlan(appUserId: string): Promise<string | null> {
  const r = await fetch(`https://api.revenuecat.com/v1/subscribers/${encodeURIComponent(appUserId)}`, {
    headers: { Authorization: `Bearer ${RC_KEY}`, 'X-Platform': 'ios' },
  })
  if (!r.ok) throw new Error(`RevenueCat answered ${r.status}`)
  const ents = (await r.json())?.subscriber?.entitlements ?? {}
  const now = Date.now()
  let best = -1
  for (const [id, e] of Object.entries<any>(ents)) {
    const live = !e.expires_date || Date.parse(e.expires_date) > now
    const i = LADDER.indexOf(id as typeof LADDER[number])
    if (live && i > best) best = i
  }
  return best >= 0 ? LADDER[best] : null
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return reply(405, { error: 'POST only' })
  if (!AUTH || !RC_KEY) return reply(500, { error: 'Secrets not set' })
  if ((req.headers.get('authorization') ?? '') !== AUTH) return reply(401, { error: 'Not allowed' })

  const body = await req.json().catch(() => null)
  const ev = body?.event
  if (!ev) return reply(400, { error: 'No event' })
  if (ev.type === 'TEST') return reply(200, { ok: true, test: true })

  // A transfer moves a subscription between app users: re-check everyone involved.
  const ids = new Set<string>([ev.app_user_id, ...(ev.transferred_from ?? []), ...(ev.transferred_to ?? [])].filter((x: unknown) => typeof x === 'string' && UUID.test(x as string)))
  if (!ids.size) return reply(200, { ok: true, skipped: 'not a shop id' })

  const db = createClient(Deno.env.get('SUPABASE_URL')!, SERVICE_KEY, { auth: { persistSession: false } })
  const done: Record<string, string> = {}
  for (const id of ids) {
    const plan = await activePlan(id)
    const { data: shop } = await db.from('shops').select('plan,plan_source').eq('id', id).maybeSingle()
    if (!shop) { done[id] = 'no shop'; continue }
    if (shop.plan === 'founder') { done[id] = 'founder, untouched'; continue }
    if (plan) {
      const { error } = await db.from('shops').update({ plan, plan_source: 'apple' }).eq('id', id)
      done[id] = error ? `error: ${error.message}` : plan
    } else if (shop.plan_source === 'apple' && shop.plan !== 'stream') {
      const { error } = await db.from('shops').update({ plan: 'stream' }).eq('id', id)
      done[id] = error ? `error: ${error.message}` : 'stream'
    } else done[id] = 'no change'
  }
  return reply(200, { ok: true, done: Object.keys(done).length })
})
