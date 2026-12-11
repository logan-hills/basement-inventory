// Buy shipping labels inside the app, through EasyPost (Logan's pick, 2026-12-11).
// Every shop gets its OWN EasyPost sub-account ("shipping wallet"): the seller adds her card on EasyPost's own
// secure page and postage is charged to her, never to the platform. Comes with Crown, Empire and Founder.
//
// Secrets (Supabase > Edge Functions > Secrets, never in the repo):
//   EASYPOST_API_KEY   the platform's EasyPost PRODUCTION key (parent account, Forge). Creates the sub-accounts.
//   EASYPOST_MODE      optional. 'test' = labels are free practice labels made with each sub-account's test key.
//
// Body: { action, ...}
//   status                                  -> { ready, connected, has_card, balance, from_ok, mode }
//   connect { name, phone }                 -> { ok }            owner only; makes the shop's wallet
//   wallet  { return_url }                  -> { link }          owner only; EasyPost's page to add a card / money
//   rates   { order_id, weight_oz, length?, width?, height?, is_return? } -> { shipment_id, rates[], messages[] }
//   buy     { order_id, shipment_id, rate_id, is_return? }      -> { label }
//   void    { label_id }                    -> { status }
//   image   { label_id }                    -> { data_url }       the 4x6 label picture, for printing
import { createClient } from 'npm:@supabase/supabase-js@2'

function envKey(legacy: string, modern: string) {
  const v = Deno.env.get(legacy)
  if (v) return v
  try { const o = JSON.parse(Deno.env.get(modern) ?? '{}'); return (o.default ?? Object.values(o)[0]) as string } catch { return '' }
}
const ANON_KEY = envKey('SUPABASE_ANON_KEY', 'SUPABASE_PUBLISHABLE_KEYS')
const SERVICE_KEY = envKey('SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_SECRET_KEYS')
const PARENT_KEY = Deno.env.get('EASYPOST_API_KEY') ?? ''
const TEST_MODE = (Deno.env.get('EASYPOST_MODE') ?? '').toLowerCase() === 'test'
const EP = 'https://api.easypost.com/v2'

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' }
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

class Oops extends Error { constructor(msg: string, public status = 400) { super(msg) } }

async function ep(key: string, method: string, path: string, body?: unknown) {
  const res = await fetch(EP + path, {
    method,
    headers: { Authorization: 'Basic ' + btoa(key + ':'), 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Oops(friendly(data?.error?.message ?? `Shipping service error (${res.status})`, data?.error?.code), 400)
  return data
}

/** Plain words for the EasyPost errors sellers will actually meet. */
function friendly(msg: string, code?: string) {
  const m = `${code ?? ''} ${msg}`
  if (/insufficient|funds|balance|payment/i.test(m)) return 'Your shipping wallet needs money or a card first. Open Shipping > Shipping wallet and add a card.'
  if (/address/i.test(m) && /verif|invalid|not found|deliverable/i.test(m)) return `The address didn't check out with the carrier: ${msg}. Fix it on the customer, then try again.`
  if (/weight/i.test(m)) return 'Add the package weight first.'
  return msg
}

const CROWN_UP = new Set(['crown', 'empire', 'founder'])
const n = (v: unknown) => { const x = Number(v); return Number.isFinite(x) && x > 0 ? x : null }

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  try {
    const url = Deno.env.get('SUPABASE_URL')!
    const asUser = createClient(url, ANON_KEY, { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } })
    const admin = createClient(url, SERVICE_KEY)
    const { data: u } = await asUser.auth.getUser()
    if (!u.user) return reply({ error: 'Please sign in first' }, 401)
    const body = await req.json().catch(() => ({}))
    const action = String(body.action ?? '')

    // Which shop: the one the app has open (body.shop_id), and the caller must belong to it.
    const { data: mem } = await admin.from('shop_members').select('shop_id,role').eq('user_id', u.user.id)
    const mine = (mem ?? []).find(m => m.shop_id === body.shop_id) ?? (body.shop_id ? null : (mem ?? []).find(m => m.role === 'owner') ?? (mem ?? [])[0])
    if (!mine) return reply({ error: 'Open your shop first' }, 403)
    const shopId: string = mine.shop_id
    const isOwner = mine.role === 'owner'
    const { data: shop } = await admin.from('shops').select('id,name,plan').eq('id', shopId).maybeSingle()
    if (!shop) return reply({ error: 'Shop not found' }, 404)
    const planOk = shop.plan == null || CROWN_UP.has(shop.plan)

    const { data: acct } = await admin.from('ship_accounts').select('*').eq('shop_id', shopId).maybeSingle()
    const key = acct ? (TEST_MODE ? acct.test_key : acct.prod_key) : null
    const { data: from } = await admin.from('ship_settings').select('*').eq('shop_id', shopId).maybeSingle()
    const fromOk = !!(from?.from_name && from?.from_street1 && from?.from_city && from?.from_state && from?.from_zip)

    if (action === 'status') {
      let hasCard = false, balance: string | null = null
      if (acct?.prod_key) {
        try { const me = await ep(acct.prod_key, 'GET', '/users'); hasCard = !!me.has_billing_method; balance = me.balance ?? null } catch { /* show as not ready */ }
      }
      return reply({ ready: !!PARENT_KEY, connected: !!acct, has_card: hasCard, balance, from_ok: fromOk, mode: TEST_MODE ? 'test' : 'live', plan_ok: planOk, owner: isOwner })
    }

    if (!PARENT_KEY) throw new Oops('In-app labels aren\'t switched on yet. Use the Pirate Ship download for now.', 503)
    if (!planOk) throw new Oops('Buying labels in the app comes with the Crown and Empire plans.', 403)

    if (action === 'connect') {
      if (!isOwner) throw new Oops('Only the shop owner can set up the shipping wallet.', 403)
      if (acct) return reply({ ok: true })
      const name = String(body.name ?? '').trim(), phone = String(body.phone ?? '').replace(/\D/g, '')
      if (!name) throw new Oops('Add your name')
      if (phone.length < 10) throw new Oops('Add a 10-digit phone number')
      const made = await ep(PARENT_KEY, 'POST', '/referral_customers', { user: { name, email: u.user.email, phone_number: phone } })
      const keys = (made.api_keys ?? []) as { mode: string; key: string }[]
      const { error } = await admin.from('ship_accounts').insert({
        shop_id: shopId, easypost_user_id: made.id, created_by: u.user.id,
        prod_key: keys.find(k => k.mode === 'production')?.key ?? null, test_key: keys.find(k => k.mode === 'test')?.key ?? null,
      })
      if (error) throw new Oops(error.message, 500)
      return reply({ ok: true })
    }

    if (action === 'wallet') {
      if (!isOwner) throw new Oops('Only the shop owner can open the shipping wallet.', 403)
      if (!acct) throw new Oops('Set up your shipping wallet first.')
      const back = String(body.return_url ?? '')
      if (!/^https:\/\//.test(back)) throw new Oops('Missing return link')
      const link = await ep(PARENT_KEY, 'POST', '/customer_portal/account_link', {
        session_type: 'account_management', user_id: acct.easypost_user_id, refresh_url: back, return_url: back, metadata: { target: 'wallet' },
      })
      return reply({ link: link.link })
    }

    if (!acct || !key) throw new Oops('Set up your shipping wallet first (Shipping > Shipping wallet).')

    // The order must belong to this shop.
    async function orderFor(id: unknown) {
      const { data: o } = await admin.from('orders').select('id,shop_id,code,status,customer:customers(*)').eq('id', String(id ?? '')).maybeSingle()
      if (!o || o.shop_id !== shopId) throw new Oops('Order not found', 404)
      return o as any
    }

    if (action === 'rates') {
      if (!fromOk) throw new Oops('Add your ship-from address first (Shipping > Shipping wallet).')
      const o = await orderFor(body.order_id)
      const c = o.customer
      if (!c?.address1 || !c?.city || !c?.state || !c?.zip) throw new Oops('This customer is missing an address. Add it on the order first.')
      const weight = n(body.weight_oz)
      if (!weight) throw new Oops('Add the package weight first.')
      const L = n(body.length), W = n(body.width), H = n(body.height)
      const buyer = { name: c.name, street1: c.address1, street2: c.address2 || undefined, city: c.city, state: c.state, zip: c.zip, country: c.country || 'US', phone: c.phone || undefined, email: c.email || undefined }
      const seller = { name: from!.from_name, company: from!.from_company || undefined, street1: from!.from_street1, street2: from!.from_street2 || undefined, city: from!.from_city, state: from!.from_state, zip: from!.from_zip, country: 'US', phone: from!.from_phone || undefined }
      const s = await ep(key, 'POST', '/shipments', { shipment: {
        to_address: buyer, from_address: seller,
        parcel: { weight, ...(L && W && H ? { length: L, width: W, height: H } : {}) },
        is_return: !!body.is_return,
        reference: o.code,
        options: { label_format: 'PNG', label_size: '4x6', print_custom_1: o.code },
      } })
      const rates = (s.rates ?? []).map((r: any) => ({ id: r.id, carrier: r.carrier, service: r.service, rate: Number(r.rate), days: r.delivery_days ?? r.est_delivery_days ?? null }))
        .sort((a: any, b: any) => a.rate - b.rate)
      const messages = (s.messages ?? []).map((m: any) => `${m.carrier ?? ''}: ${m.message}`).slice(0, 4)
      return reply({ shipment_id: s.id, rates, messages, weight_oz: weight })
    }

    if (action === 'buy') {
      const o = await orderFor(body.order_id)
      const sid = String(body.shipment_id ?? ''), rid = String(body.rate_id ?? '')
      if (!/^shp_/.test(sid) || !/^rate_/.test(rid)) throw new Oops('Pick a rate first')
      const s = await ep(key, 'POST', `/shipments/${sid}/buy`, { rate: { id: rid } })
      if (s.reference && s.reference !== o.code) throw new Oops('That label belongs to another order.', 409)
      const isReturn = !!body.is_return
      const row = {
        shop_id: shopId, order_id: o.id, kind: isReturn ? 'return' : 'outbound', shipment_id: s.id,
        carrier: s.selected_rate?.carrier ?? null, service: s.selected_rate?.service ?? null, rate: Number(s.selected_rate?.rate ?? 0) || null,
        tracking: s.tracking_code ?? null, label_url: s.postage_label?.label_url ?? null,
        weight_oz: Number(s.parcel?.weight ?? 0) || null, test: TEST_MODE, created_by: u.user.id,
      }
      const { data: saved, error } = await admin.from('shipping_labels').insert(row).select().single()
      if (error) throw new Oops(error.message, 500)
      if (!isReturn) {
        await admin.from('orders').update({ tracking: row.tracking, carrier: row.carrier, status: 'shipped', updated_at: new Date().toISOString() }).eq('id', o.id)
        await admin.from('units').update({ status: 'shipped' }).eq('order_id', o.id)
      }
      return reply({ label: saved })
    }

    // Labels are looked up within this shop only.
    async function labelFor(id: unknown) {
      const { data: l } = await admin.from('shipping_labels').select('*').eq('id', String(id ?? '')).maybeSingle()
      if (!l || l.shop_id !== shopId) throw new Oops('Label not found', 404)
      return l as any
    }

    if (action === 'void') {
      const l = await labelFor(body.label_id)
      if (l.status !== 'bought') return reply({ status: l.status })
      const s = await ep(key, 'POST', `/shipments/${l.shipment_id}/refund`)
      const status = s.refund_status === 'refunded' ? 'voided' : 'void_pending'
      await admin.from('shipping_labels').update({ status }).eq('id', l.id)
      if (l.kind === 'outbound' && l.order_id) {
        await admin.from('orders').update({ status: 'packed', tracking: null, carrier: null, updated_at: new Date().toISOString() }).eq('id', l.order_id).eq('tracking', l.tracking)
        await admin.from('units').update({ status: 'packed' }).eq('order_id', l.order_id)
      }
      return reply({ status })
    }

    if (action === 'image') {
      const l = await labelFor(body.label_id)
      // Only fetch label pictures from EasyPost's own file hosts.
      let host = ''
      try { const p = new URL(l.label_url ?? ''); if (p.protocol === 'https:') host = p.hostname } catch { /* no picture */ }
      if (!/(^|\.)easypost\.com$|(^|\.)amazonaws\.com$/i.test(host)) throw new Oops('No label picture')
      const img = await fetch(l.label_url)
      if (!img.ok) throw new Oops('Couldn\'t load the label picture. Try again.', 502)
      const bytes = new Uint8Array(await img.arrayBuffer())
      let bin = ''
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
      return reply({ data_url: `data:${img.headers.get('content-type') ?? 'image/png'};base64,${btoa(bin)}` })
    }

    return reply({ error: 'Unknown action' }, 400)
  } catch (e) {
    const status = e instanceof Oops ? e.status : 500
    return reply({ error: (e as Error).message || 'Something went wrong' }, status)
  }
})
