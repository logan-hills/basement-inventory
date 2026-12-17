// Online shop sync: keeps the GoDaddy online store (dynamicdazzle.com) in step with NovaScan.
// Founder shops only (see supabase/035_online_store.sql). Runs every 5 minutes from pg_cron and can be
// poked by the app's "Sync now" button. Each run, for every ENABLED link:
//
//   1. Orders in:  new website orders become NovaScan orders (source 'online') with one line per piece,
//                  so they land on the pick list and count against stock like live sales do.
//   2. Stock out:  every variation switched to "Sell online" gets a product in the online store (made once,
//                  SKU code = Live #), and its online stock is moved to NovaScan's free-to-sell count.
//                  Switching "Sell online" off sets the online stock to 0.
//
// Deploy with "Verify JWT" OFF. The function returns only counts, never shop data.
// Secrets (Edge Functions -> Secrets): GODADDY_PAT = a GoDaddy Personal Access Token with scopes
//   commerce.product:read, commerce.product:write, commerce.order:read
//          RESEND_API_KEY = a Resend API key (sends the 'new website order' email to the link's alert_email)
// Never put either key in the repo.
//
// POST {}                    -> normal run (skipped if one ran in the last 60 seconds)
// POST {"inspect": true}     -> runs each GoDaddy read once and shows the answer (for setup), no changes
// POST {"dryRun": true}      -> works out what it would do, changes nothing
import { createClient } from 'npm:@supabase/supabase-js@2'

function envKey(legacy: string, modern: string) {
  const v = Deno.env.get(legacy)
  if (v) return v
  try { const o = JSON.parse(Deno.env.get(modern) ?? '{}'); return (o.default ?? Object.values(o)[0]) as string } catch { return '' }
}
const SERVICE_KEY = envKey('SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_SECRET_KEYS')
const PAT = Deno.env.get('GODADDY_PAT') ?? ''
const API = 'https://api.godaddy.com'

const RESEND_KEY = Deno.env.get('RESEND_API_KEY') ?? ''
const COMING_SOON = 'https://raw.githubusercontent.com/logan-hills/basement-inventory/9eaee8dda72c6d89e9e185ff329d54aabfe048d8/public/coming-soon.jpg'
const esc = (t: unknown) => String(t ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' } as Record<string, string>)[c])

/** "Pack and ship" email for one new website order. Best effort: a failed email never stops the sync. */
async function emailOrder(to: string, o: { number: string; code: string; name: string; address: string; lines: { live: string | null; text: string; qty: number }[]; total: number }) {
  if (!RESEND_KEY || !to) return false
  const rows = o.lines.map(l => `<tr><td style="padding:6px 10px;font-weight:700">${l.live ? '#' + esc(l.live) : ''}</td><td style="padding:6px 10px">${esc(l.text)}</td><td style="padding:6px 10px;text-align:right">x${l.qty}</td></tr>`).join('')
  const html = `<div style="font-family:Georgia,serif;max-width:560px;margin:auto;background:#0B0B0C;color:#f5efe0;padding:28px;border-radius:14px">
    <h1 style="color:#E2BE5A;font-size:24px;margin:0 0 6px">New website order to pack and ship</h1>
    <p style="margin:0 0 16px">Website order #${esc(o.number)} &middot; box label <b>${esc(o.code)}</b></p>
    <p style="margin:0 0 4px"><b>${esc(o.name)}</b></p><p style="margin:0 0 16px;color:#cfc6b0">${esc(o.address)}</p>
    <table style="width:100%;border-collapse:collapse;background:#16161a;border-radius:10px">${rows}</table>
    <p style="margin:16px 0 0">Total paid online: <b>$${o.total.toFixed(2)}</b></p>
    <p style="margin:16px 0 0;color:#cfc6b0">It's already in Orders and on the pick list. Pick it, pack it, and ship it like a live order.</p>
    <p style="margin:20px 0 0;color:#E2BE5A">Dynamic Dazzle: The Basement</p></div>`
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST', headers: { Authorization: `Bearer ${RESEND_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: 'Dynamic Dazzle <hello@dynamicdazzle.com>', to: [to], subject: `New website order #${o.number}: pack and ship`, html }),
  }).catch(() => null)
  return !!res?.ok
}
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' }
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

type Link = { alert_email?: string | null; shop_id: string; store_id: string; location_id: string | null; channel_id: string | null; enabled: boolean; orders_since: string; last_run_at: string | null }

/** One GraphQL call to a GoDaddy Commerce subgraph. Throws with GoDaddy's own message on errors. */
async function gql(storeId: string, which: 'catalog' | 'orders', query: string, variables: Record<string, unknown> = {}) {
  const url = which === 'catalog' ? `${API}/v2/commerce/stores/${storeId}/catalog-subgraph` : `${API}/v1/commerce/order-subgraph`
  const res = await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${PAT}`, 'x-store-id': storeId, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, variables }),
  })
  const body = await res.json().catch(() => ({}))
  if (!res.ok || body.errors?.length) {
    const e = body.errors?.[0]
    throw new Error(`GoDaddy ${which} ${res.status}: ${e?.message ?? body.message ?? 'error'}${e?.extensions?.code ? ` (${e.extensions.code})` : ''}`)
  }
  return body.data
}

const money = (n: number) => ({ currencyCode: 'USD', value: Math.round(n * 100) }) // minor units: 1999 = $19.99

/** Setup check: runs each read the sync uses once and reports GoDaddy's answer (GoDaddy turns schema browsing off,
 *  so a wrong field name shows up here as GoDaddy's "Cannot query field" message). Reads only, changes nothing. */
const PROBES: [string, 'catalog' | 'orders', string][] = [
  ['locations', 'catalog', `{ locations(first: 5) { edges { node { id name status } } } }`],
  ['skuGroups', 'catalog', `{ skuGroups(first: 2) { edges { node { id label skus { edges { node { id code } } } } } } }`],
  ['orders', 'orders', `{ orders(first: 1) { edges { node { id number createdAt statuses { status }
      lineItems { id name quantity skuId status unitAmount { value currencyCode } }
      billing { email phone firstName lastName }
      shipping { email phone firstName lastName address { addressLine1 addressLine2 adminArea1 adminArea2 postalCode countryCode } } } }
      pageInfo { hasNextPage endCursor } } }`],
]
async function inspect(storeId: string) {
  const out: Record<string, unknown> = {}
  for (const [name, which, q] of PROBES) {
    // Only 'ok' plus a count and ids comes back, never order or customer details (the endpoint is public).
    try {
      const d = await gql(storeId, which, q); const conn = d[name]
      out[name] = { ok: true, count: conn?.edges?.length ?? 0, ids: name === 'orders' ? undefined : (conn?.edges ?? []).map((e: any) => ({ id: e.node.id, name: e.node.name ?? e.node.label, status: e.node.status })) }
    } catch (e) { out[name] = String((e as Error).message ?? e) }
  }
  return out
}

/** Finds (and remembers) the store's inventory location and Online Store channel. */
async function ensureIds(db: any, link: Link) {
  if (!link.location_id) {
    const d = await gql(link.store_id, 'catalog', `{ locations(first: 20) { edges { node { id name status } } } }`)
    const nodes = (d.locations?.edges ?? []).map((e: any) => e.node)
    const loc = nodes.find((n: any) => n.status === 'ACTIVE') ?? nodes[0]
    if (!loc) throw new Error('The online store has no inventory location yet')
    link.location_id = loc.id
    await db.from('online_store_links').update({ location_id: loc.id }).eq('shop_id', link.shop_id)
  }
}

type OrderNode = { id: string; number?: string; statuses?: { status: string }; createdAt?: string; lineItems?: any; shipping?: any; billing?: any }

async function pullOrders(db: any, link: Link, dryRun: boolean, report: any) {
  const { data: known } = await db.from('online_orders').select('external_id').eq('shop_id', link.shop_id)
  const seen = new Set((known ?? []).map((r: any) => r.external_id))
  const { data: listings } = await db.from('online_listings').select('variant_id, sku_id').eq('shop_id', link.shop_id)
  const bySku = new Map((listings ?? []).filter((l: any) => l.sku_id).map((l: any) => [l.sku_id, l.variant_id]))
  const since = new Date(link.orders_since).getTime()

  let after: string | null = null
  for (let page = 0; page < 20; page++) {
    const d = await gql(link.store_id, 'orders', `query($after: ID) { orders(first: 50, after: $after) {
      edges { node { id number createdAt statuses { status }
        lineItems { id name quantity skuId status unitAmount { value currencyCode } }
        billing { email phone firstName lastName }
        shipping { email phone firstName lastName address { addressLine1 addressLine2 adminArea1 adminArea2 postalCode countryCode } }
      } }
      pageInfo { hasNextPage endCursor } } }`, { after })
    const conn = d.orders
    for (const { node } of (conn?.edges ?? []) as { node: OrderNode }[]) {
      if (seen.has(node.id)) continue
      const status = node.statuses?.status ?? ''
      if (status === 'DRAFT') continue // not placed yet; look again next run
      if (node.createdAt && new Date(node.createdAt).getTime() < since) continue
      seen.add(node.id)
      if (status === 'CANCELED') { if (!dryRun) await db.from('online_orders').insert({ shop_id: link.shop_id, external_id: node.id, number: node.number ?? null, status }); continue }
      const items = Array.isArray(node.lineItems) ? node.lineItems : (node.lineItems?.edges ?? []).map((e: any) => e.node)
      const lines = items.filter((li: any) => li.status !== 'CANCELED').map((li: any) => ({ li, variant: bySku.get(li.skuId) ?? null }))
      report.ordersNew++
      if (dryRun) continue

      // Customer: reuse by email, else create.
      let customerId: string | null = null
      // GoDaddy keeps the buyer's details on billing and shipping (there is no customer object on an order).
      const b = node.billing ?? {}, sh = node.shipping ?? {}, a = sh.address
      const c = { email: b.email ?? sh.email, phone: b.phone ?? sh.phone, firstName: sh.firstName ?? b.firstName, lastName: sh.lastName ?? b.lastName }
      const name = [c?.firstName, c?.lastName].filter(Boolean).join(' ') || c?.email || `Website order ${node.number ?? ''}`.trim()
      if (c?.email) {
        const { data: found } = await db.from('customers').select('id').eq('shop_id', link.shop_id).ilike('email', c.email).limit(1)
        customerId = found?.[0]?.id ?? null
      }
      if (!customerId) {
        const { data: made } = await db.from('customers').insert({
          shop_id: link.shop_id, name, first_name: c?.firstName ?? null, last_name: c?.lastName ?? null, email: c?.email ?? null, phone: c?.phone ?? null,
          address1: a?.addressLine1 ?? null, address2: a?.addressLine2 ?? null, city: a?.adminArea2 ?? null, state: a?.adminArea1 ?? null, zip: a?.postalCode ?? null, country: a?.countryCode ?? null,
        }).select('id').single()
        customerId = made?.id ?? null
      }

      const { data: vrows } = await db.from('variants').select('id, live_number, label, item:items(name)').in('id', lines.map((l: any) => l.variant).filter(Boolean))
      const vmap = new Map((vrows ?? []).map((v: any) => [v.id, v]))
      const total = lines.reduce((s: number, { li }: any) => s + (Number(li.unitAmount?.value ?? 0) / 100) * Number(li.quantity ?? 1), 0)
      const { data: order, error } = await db.from('orders').insert({
        shop_id: link.shop_id, customer_id: customerId, external_ref: `Website #${node.number ?? node.id}`, source: 'online', status: 'open',
        live_date: (node.createdAt ?? new Date().toISOString()).slice(0, 10), total,
      }).select('id, code').single()
      if (error) throw new Error(`Could not save website order ${node.number}: ${error.message}`)
      const rows = lines.map(({ li, variant }: any) => {
        const v: any = variant ? vmap.get(variant) : null
        return {
          shop_id: link.shop_id, order_id: order.id, variant_id: variant, live_number: v?.live_number ?? null,
          description: v ? `${v.item?.name ?? ''}${v.label && v.label !== 'Default' ? ` (${v.label})` : ''}` : (li.name ?? 'Website item'),
          qty: Math.max(1, Number(li.quantity ?? 1)), price: Number(li.unitAmount?.value ?? 0) / 100,
          sale_key: `web:${li.id}`,
        }
      })
      if (rows.length) await db.from('order_lines').insert(rows)
      await db.from('online_orders').insert({ shop_id: link.shop_id, external_id: node.id, number: node.number ?? null, order_id: order.id, status })
      report.ordersAdded++
      if (link.alert_email && await emailOrder(link.alert_email, {
        number: String(node.number ?? ''), code: order.code, name,
        address: [a?.addressLine1, a?.addressLine2, [a?.adminArea2, a?.adminArea1, a?.postalCode].filter(Boolean).join(' ')].filter(Boolean).join(', '),
        lines: rows.map((r: any) => ({ live: r.live_number, text: r.description, qty: r.qty })), total,
      })) report.emailsSent++
      if (lines.some((l: any) => !l.variant)) report.ordersUnmatchedLines++
    }
    if (!conn?.pageInfo?.hasNextPage) break
    after = conn.pageInfo.endCursor
  }
}

async function availableOnline(link: Link, skuId: string) {
  const d = await gql(link.store_id, 'catalog', `query($l:String!,$s:String!){ inventoryCount(locationId:$l, skuId:$s, type:"AVAILABLE"){ quantity } }`, { l: link.location_id, s: skuId })
  const c = d.inventoryCount; const rows = Array.isArray(c) ? c : c ? [c] : []  // GoDaddy answers with a list
  return rows.reduce((n: number, r: any) => n + Number(r?.quantity ?? 0), 0)
}

/** The variation's own photo first, else the item's first shared photo (one with no variation). */
function pickPhoto(v: any): { path: string } | undefined {
  const by = (a: any, b: any) => a.sort - b.sort
  return [...(v.photos ?? [])].sort(by)[0] ?? [...(v.item?.photos ?? [])].filter((x: any) => !x.variant_id).sort(by)[0]
}

/** GoDaddy only takes its own adjustment reason names. Pick a recount/correction one, else the first. */
let reasonCache: string | null = null
async function adjustReason(storeId: string) {
  if (reasonCache) return reasonCache
  const d = await gql(storeId, 'catalog', `{ inventoryAdjustmentReasons(first: 50) { edges { node { id name } } } }`)
  const names: string[] = (d.inventoryAdjustmentReasons?.edges ?? []).map((e: any) => e.node.name).filter(Boolean)
  reasonCache = names.find(n => /recount|correct|sync|adjust|cycle/i.test(n)) ?? names[0] ?? null
  if (!reasonCache) throw new Error('GoDaddy has no inventory adjustment reasons')
  return reasonCache
}

async function pushStock(db: any, link: Link, dryRun: boolean, report: any, limit = 0) {
  const { data: free } = await db.rpc('free_to_sell', { p_shop: link.shop_id })
  const freeBy = new Map((free ?? []).map((r: any) => [r.variant_id, Number(r.free)]))
  const { data: vars } = await db.from('variants')
    .select('id, label, live_number, price, sale_price, upc, weight_lb, sell_online, item:items(name, description, photos:item_photos(path, sort, variant_id)), photos:item_photos(path, sort)')
    .eq('shop_id', link.shop_id)
  const { data: listed } = await db.from('online_listings').select('*').eq('shop_id', link.shop_id)
  const listing = new Map((listed ?? []).map((l: any) => [l.variant_id, l]))

  for (const v of (vars ?? []) as any[]) {
    const have = listing.get(v.id) as any
    if (!v.sell_online && !have?.sku_id) continue
    // Made on GoDaddy before but no SKU id saved: never make it again (that would double-list it).
    if (!have?.sku_id && have?.sku_group_id) { report.errors.push(`Live # ${v.live_number}: listed on GoDaddy but its SKU id is missing`); continue }
    if (limit && !have?.sku_id && report.created >= limit) continue
    const want = v.sell_online ? (freeBy.get(v.id) ?? 0) : 0
    const price = sellPrice(v)
    try {
      let skuId: string | null = have?.sku_id ?? null
      if (!skuId) {
        if (!(price > 0)) { report.skippedNoPrice++; continue }
        report.created++
        if (dryRun) continue
        const slug = `novascan-${String(v.live_number).trim()}-${String(v.id).slice(0, 8)}`.toLowerCase().replace(/[^a-z0-9_-]/g, '-')
        const title = `${v.item?.name ?? 'Item'}${v.label && v.label !== 'Default' ? ` - ${v.label}` : ''}`
        const photo = pickPhoto(v)
        let mediaObjects: any[] | undefined
        if (photo) {
          const { data: signed } = await db.storage.from('item-photos').createSignedUrl(photo.path, 60 * 60 * 24 * 365 * 5)
          if (signed?.signedUrl) mediaObjects = [{ type: 'IMAGE', url: signed.signedUrl, label: title, position: 0 }]
        }
        // No photo yet: the branded Coming soon picture. A real photo replaces it later.
        if (!mediaObjects) mediaObjects = [{ type: 'IMAGE', url: COMING_SOON, label: `${title} - photo coming soon`, position: 0 }]
        const d = await gql(link.store_id, 'catalog', `mutation($input: MutationCreateSkuGroupInput!){ createSkuGroup(input:$input){ id skus { edges { node { id code } } } } }`, {
          input: {
            label: title, name: slug, type: 'PHYSICAL', status: 'ACTIVE', description: v.item?.description ?? undefined,
            ...(link.channel_id ? { channels: [{ channelId: link.channel_id }] } : {}),
            ...(mediaObjects ? { mediaObjects } : {}),
            references: [{ origin: 'novascan', value: v.id }],
            skus: [{
              label: title, code: v.live_number, status: 'ACTIVE', prices: [{ value: money(price) }],
              ...(v.upc ? { upcCode: v.upc } : {}), ...(v.weight_lb ? { weight: Number(v.weight_lb), unitOfWeight: 'LB' } : {}),
              references: [{ origin: 'novascan', value: v.id }],
            }],
          },
        })
        const g = d.createSkuGroup
        skuId = g?.skus?.edges?.[0]?.node?.id ?? null
        await db.from('online_listings').upsert({ variant_id: v.id, shop_id: link.shop_id, sku_group_id: g?.id ?? null, sku_id: skuId, last_price: price, last_error: skuId ? null : 'No SKU id came back' })
        if (!skuId) continue
      }
      const now = await availableOnline(link, skuId)
      const delta = want - now
      if (delta !== 0) {
        report.stockMoves++
        if (!dryRun) await gql(link.store_id, 'catalog', `mutation($input: MutationAdjustInventoryInput!){ adjustInventory(input:$input){ id delta } }`, {
          input: { skuId, locationId: link.location_id, delta, reasonName: await adjustReason(link.store_id), references: [{ origin: 'novascan', value: v.id }] },
        })
      }
      if (!dryRun) await db.from('online_listings').update({ last_qty: want, last_synced_at: new Date().toISOString(), last_error: null }).eq('variant_id', v.id)
    } catch (e) {
      report.errors.push(`Live # ${v.live_number}: ${String((e as Error).message ?? e)}`.slice(0, 300))
      if (!dryRun) await db.from('online_listings').upsert({ variant_id: v.id, shop_id: link.shop_id, last_error: String((e as Error).message ?? e).slice(0, 500) })
    }
  }
}

/** What a piece sells for: its sale price when it has a discount (lower than the regular price), else the regular price. */
const sellPrice = (v: any) =>
  v.sale_price != null && v.price != null && Number(v.sale_price) < Number(v.price) ? Number(v.sale_price) : Number(v.price ?? 0)

/** Keeps each website product tidy after it's listed: its category list (so shoppers can filter), and its picture
 *  (the branded Coming soon picture until a real photo exists, then the real photo replaces it). Reads GoDaddy's
 *  current state every run, so it fixes itself and never adds the same thing twice. */
async function polishListings(db: any, link: Link, report: any) {
  const { data: listed } = await db.from('online_listings').select('variant_id, sku_group_id').eq('shop_id', link.shop_id).not('sku_group_id', 'is', null)
  if (!listed?.length) return
  const ids = listed.map((l: any) => l.variant_id)
  const { data: vars } = await db.from('variants').select('id, label, price, sale_price, item:items(name, category, description, photos:item_photos(path, sort, variant_id)), photos:item_photos(path, sort)').in('id', ids)
  const byVariant = new Map((vars ?? []).map((v: any) => [v.id, v]))

  // GoDaddy's side: every product's pictures and lists, plus the store's lists.
  const groups = new Map<string, { label: string; description: string; media: { id: string; url: string; label?: string }[]; lists: string[]; skus: { id: string; label: string; prices: { id: string; cents: number }[] }[] }>()
  let after: string | null = null
  for (let page = 0; page < 20; page++) {
    const d: any = await gql(link.store_id, 'catalog', `query($after: String) { skuGroups(first: 100, after: $after) { edges { node { id
      label description mediaObjects { edges { node { id url label } } } lists { edges { node { id } } }
      skus { edges { node { id label prices { edges { node { id value { value } } } } } } } } } pageInfo { hasNextPage endCursor } } }`, { after })
    for (const { node } of d.skuGroups?.edges ?? []) groups.set(node.id, { label: node.label ?? '', description: node.description ?? '',
      skus: (node.skus?.edges ?? []).map((e: any) => ({ id: e.node.id, label: e.node.label ?? '', prices: (e.node.prices?.edges ?? []).map((p: any) => ({ id: p.node.id, cents: Number(p.node.value?.value ?? -1) })) })),
      media: (node.mediaObjects?.edges ?? []).map((e: any) => e.node), lists: (node.lists?.edges ?? []).map((e: any) => e.node.id) })
    if (!d.skuGroups?.pageInfo?.hasNextPage) break
    after = d.skuGroups.pageInfo.endCursor
  }
  const ld: any = await gql(link.store_id, 'catalog', `{ lists(first: 100) { edges { node { id label } } } }`)
  const listId = new Map<string, string>((ld.lists?.edges ?? []).map((e: any) => [String(e.node.label).toLowerCase(), e.node.id]))

  const toAdd = new Map<string, string[]>() // list id -> product ids
  const toRemove = new Map<string, string[]>()
  for (const l of listed as any[]) {
    const v: any = byVariant.get(l.variant_id); const g = groups.get(l.sku_group_id)
    if (!v || !g) continue
    try {
      // 1. Category -> GoDaddy list
      const cat = String(v.item?.category ?? '').trim()
      if (cat) {
        let id = listId.get(cat.toLowerCase())
        if (!id) {
          const name = cat.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'category'
          const c: any = await gql(link.store_id, 'catalog', `mutation($input: MutationCreateListInput!){ createList(input:$input){ id } }`, { input: { label: cat, name, status: 'ACTIVE' } })
          id = c.createList?.id; if (id) { listId.set(cat.toLowerCase(), id); report.listsMade = (report.listsMade ?? 0) + 1 }
        }
        if (id && !g.lists.includes(id)) toAdd.set(id, [...(toAdd.get(id) ?? []), l.sku_group_id])
      }
      // A category change in NovaScan moves it: out of every other category list.
      const keep = cat ? listId.get(cat.toLowerCase()) : undefined
      for (const old of g.lists) if (old !== keep && [...listId.values()].includes(old)) toRemove.set(old, [...(toRemove.get(old) ?? []), l.sku_group_id])
      // Name and price: NovaScan is the source of truth.
      const want = `${v.item?.name ?? 'Item'}${v.label && v.label !== 'Default' ? ` - ${v.label}` : ''}`
      if (want && want !== g.label) {
        await gql(link.store_id, 'catalog', `mutation($id: String!, $input: MutationUpdateSkuGroupInput!){ updateSkuGroup(id:$id, input:$input){ id } }`, { id: l.sku_group_id, input: { label: want } })
        for (const k of g.skus) if (k.label !== want) await gql(link.store_id, 'catalog', `mutation($id: String!, $input: MutationUpdateSkuInput!){ updateSku(id:$id, input:$input){ id } }`, { id: k.id, input: { label: want } })
        g.label = want; report.renamed = (report.renamed ?? 0) + 1
      }
      const cents = Math.round(sellPrice(v) * 100)
      if (cents > 0) for (const k of g.skus) {
        const pr = k.prices[0]
        if (pr && pr.cents === cents) continue
        if (pr) await gql(link.store_id, 'catalog', `mutation($id: String!, $input: MutationUpdateSkuPriceInput!){ updateSkuPrice(id:$id, input:$input){ id } }`, { id: pr.id, input: { value: { value: cents, currencyCode: 'USD' } } })
        else await gql(link.store_id, 'catalog', `mutation($input: MutationCreateSkuPriceInput!){ createSkuPrice(input:$input){ id } }`, { input: { skuId: k.id, value: { value: cents, currencyCode: 'USD' } } })
        report.repriced = (report.repriced ?? 0) + 1
        await db.from('online_listings').update({ last_price: sellPrice(v) }).eq('variant_id', l.variant_id)
      }
      // 2. Description: the item's description in NovaScan is the website copy
      const desc = String(v.item?.description ?? '').trim()
      if (desc && desc !== g.description.trim()) {
        await gql(link.store_id, 'catalog', `mutation($id: String!, $input: MutationUpdateSkuGroupInput!){ updateSkuGroup(id:$id, input:$input){ id } }`, { id: l.sku_group_id, input: { description: desc } })
        g.description = desc; report.descriptions = (report.descriptions ?? 0) + 1
      }
      // 3. Picture
      const title = `${v.item?.name ?? 'Item'}${v.label && v.label !== 'Default' ? ` - ${v.label}` : ''}`
      const photo = pickPhoto(v)
      const placeholders = g.media.filter(m => /coming-soon/.test(m.url ?? '') || /photo coming soon/i.test(m.label ?? ''))
      const real = g.media.length - placeholders.length
      if (photo && real === 0) {
        const { data: signed } = await db.storage.from('item-photos').createSignedUrl(photo.path, 60 * 60 * 24 * 365 * 5)
        if (signed?.signedUrl) {
          await gql(link.store_id, 'catalog', `mutation($id: String!, $input: MutationAddMediaObjectsToSkuGroupInput!){ addMediaObjectsToSkuGroup(id:$id, input:$input){ id } }`,
            { id: l.sku_group_id, input: { mediaObjects: [{ type: 'IMAGE', url: signed.signedUrl, label: title, position: 0 }] } })
          report.photosAdded = (report.photosAdded ?? 0) + 1
          if (placeholders.length) await gql(link.store_id, 'catalog', `mutation($id: String!, $input: MutationRemoveMediaObjectsFromSkuGroupInput!){ removeMediaObjectsFromSkuGroup(id:$id, input:$input){ id } }`,
            { id: l.sku_group_id, input: { mediaObjectIds: placeholders.map(m => m.id) } })
        }
      } else if (!photo && g.media.length === 0) {
        await gql(link.store_id, 'catalog', `mutation($id: String!, $input: MutationAddMediaObjectsToSkuGroupInput!){ addMediaObjectsToSkuGroup(id:$id, input:$input){ id } }`,
          { id: l.sku_group_id, input: { mediaObjects: [{ type: 'IMAGE', url: COMING_SOON, label: `${title} - photo coming soon`, position: 0 }] } })
        report.comingSoonAdded = (report.comingSoonAdded ?? 0) + 1
      }
    } catch (e) { report.errors.push(`Tidy ${l.variant_id.slice(0, 8)}: ${String((e as Error).message ?? e)}`.slice(0, 300)) }
  }
  for (const [id, groupIds] of toRemove) {
    try {
      await gql(link.store_id, 'catalog', `mutation($id: String!, $input: MutationRemoveSkuGroupsFromListInput!){ removeSkuGroupsFromList(id:$id, input:$input){ id } }`, { id, input: { skuGroupIds: groupIds } })
      report.movedOutOfLists = (report.movedOutOfLists ?? 0) + groupIds.length
    } catch (e) { report.errors.push(`Category list: ${String((e as Error).message ?? e)}`.slice(0, 300)) }
  }
  for (const [id, groupIds] of toAdd) {
    try {
      await gql(link.store_id, 'catalog', `mutation($id: String!, $input: MutationAddSkuGroupsToListInput!){ addSkuGroupsToList(id:$id, input:$input){ id } }`, { id, input: { skuGroupIds: groupIds } })
      report.addedToLists = (report.addedToLists ?? 0) + groupIds.length
    } catch (e) { report.errors.push(`Category list: ${String((e as Error).message ?? e)}`.slice(0, 300)) }
  }
}

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  const body = await req.json().catch(() => ({}))
  const dryRun = !!body.dryRun
  // Test run: list at most this many new pieces (1 to 3), even while the sync is off. Does not pull orders.
  const testLimit = Math.min(3, Math.max(0, Math.floor(Number(body.testLimit) || 0)))
  const db = createClient(Deno.env.get('SUPABASE_URL')!, SERVICE_KEY)
  if (!PAT) return json({ ok: false, error: 'GODADDY_PAT secret is not set yet' })

  const { data: links, error: linkErr } = await db.from('online_store_links').select('*')
  if (linkErr) return json({ ok: false, error: `Could not read the store link: ${linkErr.message}` })
  // Setup helper: run one READ query and see only its shape (field names and value types, never values).
  if (body.probe && typeof body.probe.q === 'string' && !/mutation|subscription/i.test(body.probe.q)) {
    const first = (links ?? [])[0] as Link | undefined
    if (!first) return json({ ok: false, error: 'No store linked' })
    const shape = (v: any): any => Array.isArray(v) ? v.slice(0, 1).map(shape) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, shape(x)])) : v === null ? null : typeof v
    try { return json({ ok: true, shape: shape(await gql(first.store_id, body.probe.which === 'orders' ? 'orders' : 'catalog', body.probe.q)) }) }
    catch (e) { return json({ ok: false, error: String((e as Error).message ?? e) }) }
  }
  // One-time setup: make the store's first inventory location from the shop's address. Only works while the
  // store has NO location, so it can't be used to change anything else. Address comes in the request, not the code.
  if (body.setupLocation && typeof body.setupLocation === 'object') {
    const first = (links ?? [])[0] as Link | undefined
    if (!first) return json({ ok: false, error: 'No store linked' })
    const a = body.setupLocation as Record<string, string>
    const have = await gql(first.store_id, 'catalog', `{ locations(first: 5) { edges { node { id } } } }`)
    if ((have.locations?.edges ?? []).length) return json({ ok: false, error: 'The store already has a location' })
    const input = { label: String(a.label || 'The Basement').slice(0, 100), status: 'ACTIVE',
      address: { addressLine1: String(a.addressLine1 ?? ''), addressLine2: a.addressLine2 ? String(a.addressLine2) : undefined,
        adminArea1: String(a.adminArea1 ?? ''), adminArea2: String(a.adminArea2 ?? ''), postalCode: String(a.postalCode ?? ''), countryCode: 'US' } }
    const tries: string[] = []
    for (const t of ['MutationCreateLocationInput', 'CreateLocationInput', 'LocationInput']) {
      try {
        const d = await gql(first.store_id, 'catalog', `mutation($input: ${t}!) { createLocation(input: $input) { id } }`, { input })
        const id = d.createLocation?.id
        if (id) await db.from('online_store_links').update({ location_id: id }).eq('shop_id', first.shop_id)
        return json({ ok: !!id, id })
      } catch (e) { tries.push(`${t}: ${String((e as Error).message ?? e).slice(0, 200)}`) }
    }
    return json({ ok: false, tries })
  }
  // Setup helper: learn a mutation's argument names WITHOUT running it. The made-up argument zzzNovaScanProbe
  // always fails GraphQL validation, and validation happens before anything runs, so this never changes data.
  if (typeof body.checkMutation === 'string' && /^\w+$/.test(body.checkMutation)) {
    const first = (links ?? [])[0] as Link | undefined
    if (!first) return json({ ok: false, error: 'No store linked' })
    const lit = typeof body.inputLiteral === 'string' && /^[\w\s{}:"\[\],.\-]*$/.test(body.inputLiteral) ? `input: ${body.inputLiteral}, ` : ''
    const url = `${API}/v2/commerce/stores/${first.store_id}/catalog-subgraph`
    const res = await fetch(url, { method: 'POST', headers: { Authorization: `Bearer ${PAT}`, 'x-store-id': first.store_id, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: `mutation { ${body.checkMutation}(${lit}zzzNovaScanProbe: 1) { __typename } }` }) })
    const out = await res.json().catch(() => ({}))
    return json({ ok: true, messages: (out.errors ?? []).map((e: any) => e.message) })
  }
  // Setup helper: the picture labels and file names on the first few website products (public product images only).
  if (body.mediaPeek) {
    const first = (links ?? [])[0] as Link | undefined
    if (!first) return json({ ok: false, error: 'No store linked' })
    const d: any = await gql(first.store_id, 'catalog', `{ skuGroups(first: 100) { edges { node { label mediaObjects { edges { node { label url } } } } } } }`)
    return json({ ok: true, media: (d.skuGroups?.edges ?? []).map((e: any) => ({ g: e.node.label, m: (e.node.mediaObjects?.edges ?? []).map((x: any) => `${x.node.label ?? ''} | ${String(x.node.url ?? '').split('?')[0].slice(-60)}`) })) })
  }
  if (body.inspect) {
    const first = (links ?? [])[0] as Link | undefined
    // keyKind says which kind of database key the function got (never the key itself), for setup checks.
    const keyKind = SERVICE_KEY.startsWith('sb_secret_') ? 'secret' : (() => { try { return JSON.parse(atob(SERVICE_KEY.split('.')[1])).role } catch { return SERVICE_KEY ? 'unknown' : 'missing' } })()
    return json(first ? { ok: true, schema: await inspect(first.store_id) } : { ok: false, error: 'No store linked', keyKind })
  }

  const results: any[] = []
  for (const link of (links ?? []) as Link[]) {
    if (testLimit && !dryRun) {
      const report = { created: 0, stockMoves: 0, skippedNoPrice: 0, errors: [] as string[], dryRun, testLimit }
      try { await ensureIds(db, link); await pushStock(db, link, false, report, testLimit); if (body.polish) await polishListings(db, link, report) } catch (e) { report.errors.push(String((e as Error).message ?? e).slice(0, 500)) }
      results.push(report); continue
    }
    if (!link.enabled && !dryRun) continue
    if (!dryRun && link.last_run_at && Date.now() - new Date(link.last_run_at).getTime() < 60_000) { results.push({ skipped: 'ran under a minute ago' }); continue }
    const report = { emailsSent: 0, ordersNew: 0, ordersAdded: 0, ordersUnmatchedLines: 0, created: 0, stockMoves: 0, skippedNoPrice: 0, errors: [] as string[], dryRun }
    if (!dryRun) await db.from('online_store_links').update({ last_run_at: new Date().toISOString() }).eq('shop_id', link.shop_id)
    try {
      await ensureIds(db, link)
      await pullOrders(db, link, dryRun, report) // orders first, so stock sent out already counts them
      await pushStock(db, link, dryRun, report)
      if (!dryRun) await polishListings(db, link, report)
      if (!dryRun) await db.from('online_store_links').update({ last_ok_at: new Date().toISOString(), last_error: report.errors[0] ?? null, last_report: report }).eq('shop_id', link.shop_id)
    } catch (e) {
      report.errors.push(String((e as Error).message ?? e).slice(0, 500))
      if (!dryRun) await db.from('online_store_links').update({ last_error: report.errors.at(-1), last_report: report }).eq('shop_id', link.shop_id)
    }
    results.push(report)
  }
  return json({ ok: true, results })
})
