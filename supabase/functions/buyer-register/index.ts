// Buyer registration form (Logan, Dec 18 2026). Public: shoppers are not NovaScan users.
//   GET  ?t=<token>     (or POST { action: 'info', t | s })  a personal link from a REGISTER comment (knows the shop and the shopper's Facebook account)
//   GET  ?s=<code>   a shop's own store link (shops.register_code), shared anywhere
//     -> { shop: name, fb_name?, saved?: { first_name, ... } }
//   POST { t | s, first_name, last_name, email, phone, address1, address2, city, state, zip }
//     -> { ok: true } or { error }
// What a shopper types is saved ONLY as a customer of that one shop. Customers are private to each seller.
// Safety: only a personal link (whose Facebook account Facebook told us) may change an existing customer's
// details, and only that same account's customer. A store link, or a match by email, only fills in blanks,
// so nobody can change someone else's shipping address by typing their email.
// Deploy with "Verify JWT" OFF (shoppers have no account).
import { createClient } from 'npm:@supabase/supabase-js@2'

function envKey(legacy: string, modern: string) {
  const v = Deno.env.get(legacy)
  if (v) return v
  try { const o = JSON.parse(Deno.env.get(modern) ?? '{}'); return (o.default ?? Object.values(o)[0]) as string } catch { return '' }
}
const SERVICE_KEY = envKey('SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_SECRET_KEYS')
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' }
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

const FIELDS = ['first_name', 'last_name', 'email', 'phone', 'address1', 'address2', 'city', 'state', 'zip'] as const
const LINK_DAYS = 30
const clean = (v: unknown, max = 120) => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max)

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  try {
    const admin = createClient(Deno.env.get('SUPABASE_URL')!, SERVICE_KEY)
    const input = req.method === 'GET' ? Object.fromEntries(new URL(req.url).searchParams) : await req.json().catch(() => ({}))
    const t = clean(input.t, 80), s = clean(input.s, 40)

    // Which shop (and which Facebook account) is this link for?
    let shopId = '', reg: any = null
    if (t) {
      const { data } = await admin.from('fb_registrations').select('id,shop_id,fb_user_id,fb_name,customer_id,created_at').eq('token', t).maybeSingle()
      if (!data) return reply({ error: 'This link isn\'t right. Comment REGISTER on the live again for a fresh one.' }, 404)
      if (Date.now() - Date.parse(data.created_at) > LINK_DAYS * 86400000) return reply({ error: 'This link has expired. Comment REGISTER on a live for a fresh one.' }, 410)
      reg = data; shopId = data.shop_id
    } else if (s) {
      const { data } = await admin.from('shops').select('id').eq('register_code', s).maybeSingle()
      if (!data) return reply({ error: 'This shop link isn\'t right. Ask the seller for their link.' }, 404)
      shopId = data.id
    } else return reply({ error: 'Missing link' }, 400)
    const { data: shop } = await admin.from('shops').select('name').eq('id', shopId).maybeSingle()

    // The customer this Facebook account already is in this shop, if any.
    const mine = async () => {
      if (reg?.customer_id) { const { data } = await admin.from('customers').select('*').eq('id', reg.customer_id).eq('shop_id', shopId).maybeSingle(); if (data) return data }
      if (reg?.fb_user_id) { const { data } = await admin.from('customers').select('*').eq('shop_id', shopId).eq('facebook_id', reg.fb_user_id).limit(1); if (data?.[0]) return data[0] }
      return null
    }

    if (req.method === 'GET' || input.action === 'info') {
      const c = await mine()
      return reply({ shop: shop?.name ?? 'this shop', fb_name: reg?.fb_name ?? null, saved: c ? Object.fromEntries(FIELDS.map(f => [f, c[f] ?? ''])) : null })
    }

    // ---- Save ----
    const v: Record<string, string> = {}
    for (const f of FIELDS) v[f] = clean(input[f], f === 'address1' || f === 'address2' ? 160 : 120)
    v.email = v.email.toLowerCase()
    v.state = v.state.toUpperCase().slice(0, 30)
    if (!v.first_name || !v.last_name) return reply({ error: 'Please add your first and last name.' }, 400)
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.email)) return reply({ error: 'Please check your email address.' }, 400)
    if (!v.address1 || !v.city || !v.state || !v.zip) return reply({ error: 'Please add your full shipping address.' }, 400)
    const name = `${v.first_name} ${v.last_name}`.trim()
    const now = new Date().toISOString()

    let cust: any = await mine()
    let trusted = !!cust // a personal link updating its own Facebook account's customer
    if (!cust) {
      const { data } = await admin.from('customers').select('*').eq('shop_id', shopId).ilike('email', v.email).limit(1)
      cust = data?.[0] ?? null
      // Same email but tied to a DIFFERENT Facebook account: don't touch it, make a new one.
      if (cust && reg?.fb_user_id && cust.facebook_id && cust.facebook_id !== reg.fb_user_id) cust = null
    }
    let customerId: string
    if (cust) {
      const patch: Record<string, unknown> = { registered_at: now }
      for (const f of FIELDS) if (trusted || !String(cust[f] ?? '').trim()) patch[f] = v[f] || cust[f] || null
      if (trusted || !String(cust.name ?? '').trim()) patch.name = name
      if (reg?.fb_user_id && !cust.facebook_id) patch.facebook_id = reg.fb_user_id
      if (reg?.fb_name && !cust.handle) patch.handle = reg.fb_name
      const { error } = await admin.from('customers').update(patch).eq('id', cust.id)
      if (error) throw error
      customerId = cust.id
    } else {
      const { data, error } = await admin.from('customers').insert({
        shop_id: shopId, name, handle: reg?.fb_name ?? null, facebook_id: reg?.fb_user_id ?? null, registered_at: now,
        ...Object.fromEntries(FIELDS.map(f => [f, v[f] || null])),
      }).select('id').single()
      if (error) throw error
      customerId = data.id
    }
    if (reg) await admin.from('fb_registrations').update({ step: 'done', customer_id: customerId, name, email: v.email, phone: v.phone || null, updated_at: now }).eq('id', reg.id)
    return reply({ ok: true, shop: shop?.name ?? 'this shop' })
  } catch (e) {
    return reply({ error: (e as Error).message }, 500)
  }
})
