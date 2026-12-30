// Wall drops: sell from regular posts on the connected Facebook Page (Logan, 2026-12-30).
//
// Runs every minute (supabase/057_wall_drops.sql) and when the seller taps "Check comments now". Each run:
//   scheduled -> its time comes -> posts each piece (photos, words, Live #)              -> open
//   open      -> reads new comments, saves claims in comment order, answers under them, marks sold-out posts
//   open      -> its closing time comes -> reads the comments one last time              -> closed
// The Page token never leaves this function, and it answers with counts only, so it's safe without a sign-in. A lock
// on each drop means two runs at once never post, count or answer anything twice.
//
// Body: {} (everything due) or { drop_id } (this one now). Deploy with "Verify JWT" OFF. No extra secrets.
// It shares the claim rules with the app, so deploy the built file: node scripts/bundle-function.mjs wall-drops
import { createClient } from 'npm:@supabase/supabase-js@2'
import { allocate, applyComment, commentOf, DEFAULT_BOT_RULES, movedUp, type Allocation, type BotComment, type BotRules, type Claim } from '../../../src/lib/livebot'
import { commentTail, parseWallComment } from '../../../src/lib/wallClaims'

function envKey(legacy: string, modern: string) {
  const v = Deno.env.get(legacy)
  if (v) return v
  try { const o = JSON.parse(Deno.env.get(modern) ?? '{}'); return (o.default ?? Object.values(o)[0]) as string } catch { return '' }
}
const GRAPH = Deno.env.get('FB_GRAPH_URL') ?? 'https://graph.facebook.com/v25.0'
const SITE = (Deno.env.get('SITE_URL') ?? 'https://www.novascanapp.com').replace(/\/$/, '')
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' }
const HIDDEN_NAME = 'Shopper (name hidden by Facebook)' // must match src/lib/fbcomments.ts
const SOLD_OUT = '🔴 SOLD OUT 🔴'
const RUN_MS = 45000          // stop starting new work after this; the next run carries on
const LOCK_MS = 3 * 60000
const MAX_REPLIES = 40        // per drop and run, so the Page never floods

type Drop = { id: string; shop_id: string; live_id: string; stage_id: string | null; title: string; style: 'each' | 'album'; status: string; post_at: string; close_at: string; last_read_at: string | null }
type Post = { id: string; live_number: string | null; message: string; photos: { path: string; live_number: string }[]; status: string; fb_post_id: string | null; fb_photos: Record<string, string>; sold_out_at: string | null; updated_at: string }
type Reply = { commentId: string; name: string; event: 'won' | 'waiting' | 'passed' | 'moved_up'; num: string; pos?: number }
type Page = { id: string; token: string; scopes: string[] }

class FbError extends Error { code: number; sub: number; constructor(m: string, code = 0, sub = 0) { super(m); this.code = code; this.sub = sub } }
async function graph(path: string, params: Record<string, string>, method: 'GET' | 'POST' = 'POST') {
  const q = new URLSearchParams(params)
  const res = method === 'GET' ? await fetch(path.startsWith('http') ? path : `${GRAPH}/${path}?${q}`) : await fetch(`${GRAPH}/${path}`, { method, body: q })
  const json = await res.json().catch(() => ({}))
  if (!res.ok || json.error) throw new FbError(json.error?.error_user_msg || json.error?.message || `Facebook error ${res.status}`, json.error?.code, json.error?.error_subcode)
  return json
}
/** The post isn't on the Page any more (someone deleted it on Facebook). */
const isGone = (e: unknown) => e instanceof FbError && e.code === 100 && e.sub === 33
function plain(e: unknown) {
  const m = (e as Error).message ?? String(e), code = e instanceof FbError ? e.code : 0
  if (code === 190) return 'The Facebook connection ran out. A host reconnects the Page once: Shared Page > Host tools > Reconnect.'
  if (code === 10 || (code >= 200 && code < 300)) return 'The Page connection needs permission to post and read comments. A host reconnects the Page once: Shared Page > Host tools > Reconnect.'
  if ([4, 17, 32, 368, 613].includes(code)) return 'Facebook asked us to slow down. We\'ll keep trying.'
  return m
}

const showNum = (n: string) => (n === '0100' ? '100' : n)
const nth = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  const db = createClient(Deno.env.get('SUPABASE_URL')!, envKey('SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_SECRET_KEYS'), { auth: { persistSession: false } })
  const must = <T>(r: { data: T; error: { message: string } | null }) => { if (r.error) throw new Error(r.error.message); return r.data }
  const started = Date.now()
  const timeLeft = () => Date.now() - started < RUN_MS
  const out = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

  const setDrop = async (id: string, patch: Record<string, unknown>) => { must(await db.from('wall_drops').update(patch).eq('id', id)) }
  const setPost = async (id: string, patch: Record<string, unknown>) => { must(await db.from('wall_posts').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', id)) }

  async function pageOf(d: Drop): Promise<Page> {
    const [{ data: t }, { data: s }] = await Promise.all([
      db.from('stage_page_tokens').select('page_token,scopes').eq('stage_id', d.stage_id ?? '00000000-0000-0000-0000-000000000000').maybeSingle(),
      db.from('stages').select('fb_page_id').eq('id', d.stage_id ?? '00000000-0000-0000-0000-000000000000').maybeSingle(),
    ])
    if (!t || !s?.fb_page_id) throw new Error('The Facebook Page is not connected. A host connects it in Shared Page > Host tools.')
    return { id: s.fb_page_id, token: t.page_token, scopes: t.scopes ?? [] }
  }
  const available = async (d: Drop) => new Map(((must(await db.rpc('live_available', { p_live: d.live_id })) ?? []) as { live_number: string; available: number }[]).map(a => [a.live_number, a.available]))

  // ---- Posting ---------------------------------------------------------------------------------------------------
  async function publish(d: Drop, page: Page) {
    const posts = must(await db.from('wall_posts').select('*').eq('drop_id', d.id).order('sort')) as Post[]
    // A run that stopped mid-post may or may not have reached Facebook. Never post it again by itself.
    for (const p of posts) if (p.status === 'posting' && Date.now() - Date.parse(p.updated_at) > LOCK_MS) {
      p.status = 'failed'
      await setPost(p.id, { status: 'failed', error: 'We lost the connection while posting this one. Look on your Page first: if it isn\'t there, tap Try again.' })
    }
    const have = await available(d)
    let trouble = ''
    for (const p of posts) {
      if (p.status !== 'waiting') continue
      if (!timeLeft()) return // the next run carries on
      if (p.live_number && !(have.get(p.live_number) ?? 0)) { p.status = 'removed'; await setPost(p.id, { status: 'removed', error: 'Sold before it was posted, so we left it out.' }); continue }
      p.status = 'posting'; await setPost(p.id, { status: 'posting', error: null })
      try {
        const photos: { fb: string; num: string }[] = []
        if (p.photos.length) {
          const { data: urls, error } = await db.storage.from('item-photos').createSignedUrls(p.photos.map(x => x.path), 3600)
          if (error) throw new Error(`The photos didn't load: ${error.message}`)
          for (const [i, x] of p.photos.entries()) {
            const url = urls?.[i]?.signedUrl
            if (!url) continue
            // On a post with every piece, each photo carries its own Live #, so shoppers can claim right under it.
            const up = await graph(`${page.id}/photos`, { url, published: 'false', ...(d.style === 'album' ? { caption: `#${showNum(x.live_number)}` } : {}), access_token: page.token })
            photos.push({ fb: up.id, num: x.live_number })
          }
        }
        const made = await graph(`${page.id}/feed`, { message: p.message, access_token: page.token, ...Object.fromEntries(photos.map((x, i) => [`attached_media[${i}]`, JSON.stringify({ media_fbid: x.fb })])) })
        p.status = 'posted'
        await setPost(p.id, { status: 'posted', fb_post_id: made.id, fb_photos: Object.fromEntries(photos.map(x => [x.fb, x.num])), posted_at: new Date().toISOString() })
        const link = await graph(made.id, { fields: 'permalink_url', access_token: page.token }, 'GET').catch(() => null)
        if (link?.permalink_url) await setPost(p.id, { permalink: link.permalink_url })
      } catch (e) {
        trouble = plain(e); p.status = 'failed'
        await setPost(p.id, { status: 'failed', error: trouble })
        // The connection itself is the problem: the rest would fail the same way.
        if (e instanceof FbError && (e.code === 190 || e.code === 10 || e.code === 368 || (e.code >= 200 && e.code < 300))) {
          for (const r of posts) if (r.status === 'waiting') { r.status = 'failed'; await setPost(r.id, { status: 'failed', error: trouble }) }
          break
        }
      }
    }
    const up = posts.some(p => p.status === 'posted')
    d.status = up ? 'open' : 'failed'
    await setDrop(d.id, { status: d.status, last_error: trouble || (up ? null : 'Nothing was posted: every piece had already sold.') })
  }

  // ---- Reading ---------------------------------------------------------------------------------------------------
  async function readObject(id: string, since: number, page: Page): Promise<BotComment[]> {
    const list: BotComment[] = []
    let next: string | null = null
    for (let n = 0; n < 30; n++) {
      const j: any = next ? await graph(next, {}, 'GET') : await graph(`${id}/comments`, { fields: 'id,message,created_time,from{id,name}', filter: 'stream', order: 'chronological', limit: '100', ...(since ? { since: String(since) } : {}), access_token: page.token }, 'GET')
      for (const c of j.data ?? []) {
        if (!c.id || !c.message || c.from?.id === page.id) continue // our own replies
        list.push({ id: c.id, text: c.message, fromId: c.from?.id ?? null, fromName: c.from?.name ?? HIDDEN_NAME, at: new Date(c.created_time ?? Date.now()).toISOString() })
      }
      next = j.paging?.next ?? null
      if (!next) break
    }
    return list
  }

  async function read(d: Drop, page: Page) {
    const [posts, claimRows, shop, have] = await Promise.all([
      db.from('wall_posts').select('*').eq('drop_id', d.id).eq('status', 'posted').order('sort').then(must) as Promise<Post[]>,
      loadClaims(d.live_id),
      db.from('shops').select('name,plan,settings').eq('id', d.shop_id).single().then(must) as Promise<{ name: string; plan: string | null; settings: any }>,
      available(d),
    ])
    let claims = claimRows
    const items = must(await db.from('live_items').select('variant_id, variant:variants(live_number, item:items(name))').eq('live_id', d.live_id)) as any[]
    const byNum = new Map(items.filter(i => i.variant).map(i => [i.variant.live_number as string, { variantId: i.variant_id as string, name: (i.variant.item?.name ?? '') as string }]))
    const known = new Set(byNum.keys())
    const rules: BotRules = { ...DEFAULT_BOT_RULES, ...(shop.settings?.botRules ?? {}) }

    // Every comment under every post and photo, once, oldest first: the first shopper to comment is first in line.
    const readAt = new Date().toISOString()
    const since = d.last_read_at ? Math.floor(Date.parse(d.last_read_at) / 1000) - 600 : 0
    const seen = new Map<string, { c: BotComment; here: string | null }>()
    let trouble = '', missed = false
    const targets = posts.flatMap(p => [{ p, id: p.fb_post_id!, here: p.live_number, main: true }, ...Object.entries(p.fb_photos ?? {}).map(([id, num]) => ({ p, id, here: num, main: false }))])
    for (let i = 0; i < targets.length; i += 6) {
      await Promise.all(targets.slice(i, i + 6).map(async t => {
        try {
          for (const c of await readObject(t.id, since, page)) {
            const tail = commentTail(c.id), had = seen.get(tail)
            if (!had) seen.set(tail, { c, here: t.here }); else had.here ??= t.here
          }
        } catch (e) {
          if (isGone(e)) { if (t.main) await setPost(t.p.id, { status: 'removed', error: 'This post was deleted on Facebook.' }) } // a photo alone: its post still counts
          else { missed = true; trouble = plain(e) }
        }
      }))
    }
    // Someone earlier in line could be on the post that didn't load. Wait for the next run, so nobody is skipped.
    if (missed) { await setDrop(d.id, { last_error: `We couldn't read the comments just now: ${trouble}` }); return { claims: 0, failed: true } }

    const replies: Reply[] = []
    const say = (cl: Pick<Claim, 'comment_id' | 'buyer_name' | 'live_number'>, event: Reply['event'], pos?: number) => { const id = commentOf(cl.comment_id); if (id) replies.push({ commentId: id, name: cl.buyer_name, event, num: cl.live_number, pos }) }
    const counted = new Set(claims.map(c => commentTail(c.comment_id)))
    let fresh = 0
    const toRegister: BotComment[] = []
    for (const { c, here } of [...seen.values()].sort((a, b) => a.c.at.localeCompare(b.c.at) || a.c.id.localeCompare(b.c.id))) {
      if (counted.has(commentTail(c.id)) || Date.parse(c.at) > Date.parse(d.close_at) + 60000) continue
      if (/\bregister(ed|ing)?\b/i.test(c.text)) { toRegister.push(c); continue }
      const parsed = parseWallComment(c.text, rules, known, here)
      const { add, cancel } = applyComment(c, parsed, claims)
      if (add.length) {
        const rows = add.map(a => ({ shop_id: d.shop_id, live_id: d.live_id, fb_video_id: null, comment_id: c.id, comment_text: c.text, commented_at: c.at, buyer_fb_id: c.fromId, buyer_name: c.fromName, live_number: a.live_number, variant_id: byNum.get(a.live_number)!.variantId, qty: a.qty, source: 'facebook' }))
        const r = await db.from('live_claims').insert(rows).select(CLAIM_SELECT)
        if (r.error) { if (r.error.code === '23505') continue; throw new Error(r.error.message) }
        const mine = r.data as Claim[]
        claims = [...claims, ...mine]; fresh += mine.length
        const a = allocate(claims, have)
        for (const cl of mine) {
          const got = a.get(cl.id)
          if (got?.won) say(cl, 'won')
          else if (got?.waiting) say(cl, 'waiting', [...a.values()].filter(x => x.claim.live_number === cl.live_number && x.waiting > 0).findIndex(x => x.claim.id === cl.id) + 1)
        }
      } else if (cancel.length) {
        const before = allocate(claims, have)
        const mark = { passed_at: c.at, pass_text: c.text }
        // Already on an order: only flag it. The seller takes it off the order, because it may be in a box already.
        const free = must(await db.from('live_claims').update({ ...mark, state: 'passed' }).in('id', cancel).eq('state', 'active').is('passed_at', null).is('order_id', null).select('id')) as { id: string }[]
        const held = must(await db.from('live_claims').update(mark).in('id', cancel).eq('state', 'active').is('passed_at', null).select('id')) as { id: string }[]
        const gone = new Set(free.map(x => x.id)), flagged = new Set(held.map(x => x.id))
        claims = claims.map(x => (gone.has(x.id) ? { ...x, ...mark, state: 'passed' as const } : flagged.has(x.id) ? { ...x, ...mark } : x))
        const nums = new Set(claims.filter(x => gone.has(x.id)).map(x => x.live_number))
        for (const n of nums) say({ comment_id: c.id, buyer_name: c.fromName, live_number: n }, 'passed')
        for (const u of movedUp(before, allocate(claims, have), nums)) if (u.claim.source === 'facebook') say(u.claim, 'moved_up')
      }
    }
    // Everything is saved: only now move the clock, so a run that dies halfway reads the same comments again.
    await setDrop(d.id, { last_read_at: readAt, last_error: null })
    d.last_read_at = readAt

    const replyError = await answer(replies, page, byNum)
    for (const c of toRegister) await register(d, page, shop, c)
    await markSold(posts, allocate(claims, have), have, page)
    if (replyError !== null) await setDrop(d.id, { reply_error: replyError || null })
    return { claims: fresh, failed: false }
  }

  const CLAIM_SELECT = 'id,live_number,variant_id,buyer_fb_id,buyer_name,qty,state,commented_at,created_at,comment_text,comment_id,source,order_id,passed_at,pass_text'
  async function loadClaims(liveId: string): Promise<Claim[]> {
    const list: Claim[] = []
    for (let from = 0; ; from += 1000) {
      const rows = must(await db.from('live_claims').select(CLAIM_SELECT).eq('live_id', liveId).order('id').range(from, from + 999)) as Claim[]
      list.push(...rows)
      if (rows.length < 1000) return list
    }
  }

  // ---- Answering -------------------------------------------------------------------------------------------------
  /** Answers under each claim, as the Page. Returns null when there was nothing to say, '' when all went out, or what went wrong. */
  async function answer(replies: Reply[], page: Page, byNum: Map<string, { name: string }>): Promise<string | null> {
    if (!replies.length) return null
    if (!page.scopes.includes('pages_manage_engagement')) return 'The Page connection needs permission to reply to comments. A host reconnects the Page once: Shared Page > Host tools > Reconnect.'
    let bad = ''
    for (const r of replies.slice(0, MAX_REPLIES)) {
      const first = r.name === HIDDEN_NAME ? '' : r.name.trim().split(/\s+/)[0]
      const hi = first ? `${first}, ` : '', name = byNum.get(r.num)?.name.replace(/\s+/g, ' ').trim().slice(0, 60)
      const item = `#${showNum(r.num)}${name ? ` (${name})` : ''}`
      const message = r.event === 'won' ? `🎉 ${hi}you snagged ${item}! It's yours. Your invoice is on the way 💛`
        : r.event === 'waiting' ? `I'm sorry ${first || 'love'}, ${item} is already claimed. If someone passes, you are ${nth(r.pos ?? 1)} in line 💛`
        : r.event === 'passed' ? `👍 Got it${first ? `, ${first}` : ''}! You passed on ${item}, so it goes to the next person in line.`
        : `🎉 Good news ${first || 'love'}! Someone passed, so ${item} is yours now. Your invoice is on the way 💛`
      try { await graph(`${r.commentId}/comments`, { message, access_token: page.token }) } catch (e) { if (!isGone(e)) bad = plain(e) }
    }
    return bad
  }

  /** REGISTER: one private message with their own sign-up link, the same as on a live (fb-register). Crown and up. */
  async function register(d: Drop, page: Page, shop: { name: string }, c: BotComment) {
    if (!page.scopes.includes('pages_messaging')) return
    const { data: ok } = await db.rpc('shop_can', { p_shop: d.shop_id, p_feature: 'toolkit' })
    if (!ok) return
    const { data: done } = await db.from('fb_registrations').select('id').eq('comment_id', c.id).maybeSingle()
    if (done) return
    const b = new Uint8Array(18); crypto.getRandomValues(b)
    const token = btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
    const row = { shop_id: d.shop_id, live_id: d.live_id, page_id: page.id, comment_id: c.id, token, fb_user_id: c.fromId, fb_name: c.fromId ? c.fromName : null, step: 'sent' }
    const { error } = await db.from('fb_registrations').insert(row)
    if (error) return // another run has it
    const first = c.fromId ? c.fromName.trim().split(/\s+/)[0] : 'there'
    const text = `Hi ${first}! 👑 Thanks for registering with ${shop.name}. This message is private, just you and us.\n\nTap your link to add your name, email, phone and shipping address, so your orders can ship to you:\n${SITE}/#/r/${token}\n\nIt takes about a minute. Only ${shop.name} sees what you type.`
    try {
      const s = await graph(`${page.id}/messages`, { recipient: JSON.stringify({ comment_id: c.id }), message: JSON.stringify({ text }), access_token: page.token })
      await db.from('fb_registrations').update({ psid: s.recipient_id ?? null, step: 'link' }).eq('comment_id', c.id)
      if (page.scopes.includes('pages_manage_engagement')) await graph(`${c.id}/comments`, { message: `💌 Hi ${first}! Check your messages: we just sent you a private link to set up your account.`, access_token: page.token }).catch(() => null)
    } catch (e) { await db.from('fb_registrations').update({ step: 'failed', error: plain(e) }).eq('comment_id', c.id) }
  }

  /** Puts SOLD OUT on top of a piece's own post, and takes it off again when someone passes. */
  async function markSold(posts: Post[], a: Map<string, Allocation>, have: Map<string, number>, page: Page) {
    for (const p of posts) {
      if (!p.live_number || !p.fb_post_id) continue
      const won = [...a.values()].reduce((n, x) => n + (x.claim.live_number === p.live_number ? x.won : 0), 0)
      const out = won >= (have.get(p.live_number) ?? 0)
      if (out === !!p.sold_out_at) continue
      try {
        await graph(p.fb_post_id, { message: out ? `${SOLD_OUT}\n\n${p.message}` : p.message, access_token: page.token })
        await setPost(p.id, { sold_out_at: out ? new Date().toISOString() : null })
      } catch { /* the claims still count; the next run tries again */ }
    }
  }

  // ---- The run ---------------------------------------------------------------------------------------------------
  try {
    const { drop_id } = await req.json().catch(() => ({}))
    const nowIso = new Date().toISOString()
    let q = db.from('wall_drops').select('*').in('status', ['scheduled', 'posting', 'open']).lte('post_at', nowIso).order('last_read_at', { ascending: true, nullsFirst: true }).limit(100)
    if (typeof drop_id === 'string') q = q.eq('id', drop_id)
    let ran = 0, claims = 0, failed = 0
    for (const d of must(await q) as Drop[]) {
      if (!timeLeft()) break
      const age = Date.now() - Date.parse(d.last_read_at ?? d.post_at), young = Date.now() - Date.parse(d.post_at) < 24 * 3600000
      const closing = Date.parse(d.close_at) <= Date.now()
      // Every minute on the first day, then every 10 minutes. "Check now" waits 5 seconds between checks.
      const due = d.status !== 'open' || !d.last_read_at || closing || age > (drop_id ? 5000 : young ? 50000 : 9.5 * 60000)
      if (!due) continue
      const mine = must(await db.from('wall_drops').update({ lock_until: new Date(Date.now() + LOCK_MS).toISOString() }).eq('id', d.id).eq('status', d.status).lt('lock_until', new Date().toISOString()).select('id')) as unknown[]
      if (!mine.length) continue
      ran++
      try {
        const page = await pageOf(d)
        if (d.status === 'scheduled') {
          const { data: paid } = await db.rpc('shop_has_addon', { p_shop: d.shop_id, p_addon: 'wall_drops' })
          if (!paid) { await setDrop(d.id, { status: 'failed', last_error: 'Wall drops isn\'t on your plan right now, so nothing was posted.' }); await db.from('wall_posts').update({ status: 'failed', error: 'Not posted' }).eq('drop_id', d.id).eq('status', 'waiting'); continue }
          await setDrop(d.id, { status: 'posting' }); d.status = 'posting'
        }
        if (d.status === 'posting') await publish(d, page)
        else {
          const r = await read(d, page)
          claims += r.claims; if (r.failed) failed++
          // Close after a last good read. If Facebook stays down for a day, close anyway.
          if (closing && (!r.failed || Date.now() - Date.parse(d.close_at) > 24 * 3600000)) must(await db.from('wall_drops').update({ status: 'closed' }).eq('id', d.id).eq('status', 'open'))
        }
      } catch (e) {
        failed++; console.error('wall drop', d.id, (e as Error).message)
        await db.from('wall_drops').update({ last_error: plain(e), ...(d.status === 'scheduled' ? { status: 'failed' } : {}) }).eq('id', d.id)
        if (d.status === 'scheduled') await db.from('wall_posts').update({ status: 'failed', error: plain(e) }).eq('drop_id', d.id).eq('status', 'waiting')
      } finally {
        await db.from('wall_drops').update({ lock_until: new Date(0).toISOString() }).eq('id', d.id)
      }
    }
    return out({ ok: true, ran, claims, failed })
  } catch (e) {
    console.error('wall-drops', (e as Error).message)
    return out({ error: 'Wall drops hit a snag. Try again in a minute.' }, 500)
  }
})
