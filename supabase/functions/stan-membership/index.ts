// Stan Store memberships -> NovaScan plans (website payments; the iPhone app uses Apple, see revenuecat-webhook).
//
// The Queen sells each NovaScan plan as a Stan "Recurring Membership" (monthly and yearly). Stan can't call us
// directly, so each membership has a small free Zapier zap:
//   Stan "New Customer" (filtered to that product) -> Code by Zapier: POST here {"plan":"crown","email":<email>}
//   Stan "Cancelled Membership" (fires when a cancelled membership runs out) -> POST here {"cancel":true,"email":<email>}
// Header:  x-novascan-key: <STAN_HOOK_KEY>
//
// We look up the NovaScan shop OWNED by that email and set its plan (plan_source 'stan'). A cancel moves the
// shop back to Basic only if its plan came from Stan. Founder shops are never touched. If no NovaScan account
// has that email yet, we answer "no account" and the Queen's team can set the plan by hand on the Host desk.
//
// Deploy with "Verify JWT" OFF. Secret (Edge Functions -> Secrets), never in the repo: STAN_HOOK_KEY.
import { createClient } from 'npm:@supabase/supabase-js@2'

function envKey(legacy: string, modern: string) {
  const v = Deno.env.get(legacy)
  if (v) return v
  try { const o = JSON.parse(Deno.env.get(modern) ?? '{}'); return (o.default ?? Object.values(o)[0]) as string } catch { return '' }
}
const SERVICE_KEY = envKey('SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_SECRET_KEYS')
const KEY = Deno.env.get('STAN_HOOK_KEY') ?? ''
const PLANS = ['bot', 'gem', 'crown', 'empire']
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

Deno.serve(async (req) => {
  if (req.method !== 'POST') return reply(405, { error: 'POST only' })
  if (!KEY) return reply(500, { error: 'Secret not set' })
  if ((req.headers.get('x-novascan-key') ?? '') !== KEY) return reply(401, { error: 'Not allowed' })

  const body = await req.json().catch(() => null)
  const email = String(body?.email ?? '').trim().toLowerCase()
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return reply(400, { error: 'No email' })
  const cancel = body?.cancel === true
  const plan = String(body?.plan ?? '').toLowerCase()
  if (!cancel && !PLANS.includes(plan)) return reply(400, { error: 'Unknown plan' })

  const db = createClient(Deno.env.get('SUPABASE_URL')!, SERVICE_KEY, { auth: { persistSession: false } })

  // Find the user by email (auth admin API, paged), then the shop she owns.
  let userId: string | null = null
  for (let page = 1; page <= 50 && !userId; page++) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: 200 })
    if (error) return reply(500, { error: 'Lookup failed' })
    userId = data.users.find(u => (u.email ?? '').toLowerCase() === email)?.id ?? null
    if (data.users.length < 200) break
  }
  if (!userId) return reply(200, { ok: true, result: 'no account' })

  const { data: own } = await db.from('shop_members').select('shop_id').eq('user_id', userId).eq('role', 'owner')
  const ids = (own ?? []).map(r => r.shop_id)
  if (!ids.length) return reply(200, { ok: true, result: 'no shop' })

  const { data: shops } = await db.from('shops').select('id,plan,plan_source').in('id', ids)
  let changed = 0
  for (const s of shops ?? []) {
    if (s.plan === 'founder') continue
    if (cancel) {
      if (s.plan_source !== 'stan' || s.plan === 'stream') continue
      const { error } = await db.from('shops').update({ plan: 'stream' }).eq('id', s.id)
      if (!error) changed++
    } else {
      const { error } = await db.from('shops').update({ plan, plan_source: 'stan' }).eq('id', s.id)
      if (!error) changed++
    }
  }
  return reply(200, { ok: true, result: cancel ? 'cancelled' : plan, changed })
})
