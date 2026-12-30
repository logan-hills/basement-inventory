// Wall drops: regular posts on the shared Facebook Page (not lives) that shoppers claim from in the comments.
//
//   Timer (supabase/058, once a minute): { action: 'tick' }  finishes posting, then reads new comments on every drop that's due.
//   Seller (signed in):
//     { action: 'create', stage_id, title, intro, mode, how, ends_at, time_zone, pieces: [{ variant_id, qty, price, image }] } -> { id }
//     { action: 'check' | 'close' | 'retry' | 'find' | 'remove', drop_id }
//
// The Page token never leaves this function. Claims are saved in live_claims on the drop's own `lives` row (status 'wall'),
// by the same rules as the comment bot. Those rules and the post words are copied in below by `npm run wall:sync`.
//
// Needs the Page connected with pages_manage_posts (to post), pages_read_user_content (to read comments) and
// pages_manage_engagement (to answer them). Until Meta approves the app and it is switched to Live, posts it makes are
// seen only by people with a role on the app.
//
// Deploy with "Verify JWT" OFF (the timer has no user; seller actions check the sign-in themselves). No extra secrets.
import { createClient } from 'npm:@supabase/supabase-js@2'

function envKey(legacy: string, modern: string) {
  const v = Deno.env.get(legacy)
  if (v) return v
  try { const o = JSON.parse(Deno.env.get(modern) ?? '{}'); return (o.default ?? Object.values(o)[0]) as string } catch { return '' }
}
const SERVICE_KEY = envKey('SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_SECRET_KEYS')
const ANON_KEY = envKey('SUPABASE_ANON_KEY', 'SUPABASE_PUBLISHABLE_KEYS')
const GRAPH = Deno.env.get('GRAPH_URL') ?? 'https://graph.facebook.com/v21.0'
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' }
const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

const HIDDEN = 'Shopper (name hidden by Facebook)'
const MIN = 60000, DAY = 86400000
/** After a drop closes, passes are still read for this long, so the next person in line can get the piece. */
const AFTER_CLOSE = 3 * DAY

type Drop = {
  id: string; shop_id: string; live_id: string; stage_id: string; mode: WallMode; how: 'app' | 'self'
  status: string; ends_at: string; closed_at: string | null; next_check_at: string; created_at: string
}
type Post = {
  id: string; drop_id: string; live_numbers: string[]; variant_ids: string[]; message: string
  photos: { path: string; live_number: string; caption: string }[]
  fb_post_id: string | null; fb_photos: { id: string; live_number: string | null }[]; status: string; read_to: string | null
}
type Page = { id: string; token: string; canReply: boolean }
type RawComment = { id: string; message?: string; created_time?: string; permalink_url?: string; from?: { id?: string; name?: string } }

const DROP = 'id,shop_id,live_id,stage_id,mode,how,status,ends_at,closed_at,next_check_at,created_at'
const POST = 'id,drop_id,live_numbers,variant_ids,message,photos,fb_post_id,fb_photos,status,read_to'

// ---- Facebook --------------------------------------------------------------------------------------------------------
class FbError extends Error {}
/** Plain words for the Facebook errors sellers will actually meet. */
function friendly(msg: string) {
  if (/pages_manage_posts|publish_to|\(#200\)|permission/i.test(msg)) return 'The Page connection isn’t allowed to post yet. A host reconnects the Page once (Shared Page, Host tools, Reconnect) and leaves every switch on.'
  if (/session has expired|access token|validating/i.test(msg)) return 'Facebook signed the Page out. A host reconnects it (Shared Page, Host tools, Reconnect).'
  if (/\(#(4|17|32|613)\)|limit|too many|spam|temporarily blocked/i.test(msg)) return 'Facebook is asking us to slow down. Wait an hour, then tap Try again.'
  return msg
}
async function fb(path: string, params: Record<string, string>, page: Page, method: 'GET' | 'POST' | 'DELETE' = 'GET') {
  const q = new URLSearchParams({ ...params, access_token: page.token })
  const url = path.startsWith('http') ? path : `${GRAPH}/${path}`
  const r = method === 'POST' ? await fetch(url, { method, body: q }) : await fetch(path.startsWith('http') ? path : `${url}?${q}`, { method })
  const j = await r.json().catch(() => ({}))
  if (!r.ok || j.error) throw new FbError(j.error?.message ?? `Facebook error ${r.status}`)
  return j
}
async function pageOf(db: any, stageId: string): Promise<Page | null> {
  const [{ data: tok }, { data: st }] = await Promise.all([
    db.from('stage_page_tokens').select('page_token,scopes').eq('stage_id', stageId).maybeSingle(),
    db.from('stages').select('fb_page_id').eq('id', stageId).maybeSingle(),
  ])
  return tok?.page_token && st?.fb_page_id ? { id: st.fb_page_id, token: tok.page_token, canReply: (tok.scopes ?? []).includes('pages_manage_engagement') } : null
}

// ---- Posting ---------------------------------------------------------------------------------------------------------
/** Moves the drop's clock forward and says whether we got it: two timers (or two taps) never work on one drop at once. */
async function lease(db: any, d: Drop, ms: number): Promise<boolean> {
  const { data } = await db.from('wall_drops').update({ next_check_at: new Date(Date.now() + ms).toISOString() })
    .eq('id', d.id).eq('next_check_at', d.next_check_at).select('next_check_at')
  if (!data?.length) return false
  d.next_check_at = data[0].next_check_at
  return true
}

async function sendPost(db: any, page: Page, p: Post) {
  const urls: string[] = []
  for (const ph of p.photos) {
    const { data, error } = await db.storage.from('item-photos').createSignedUrl(ph.path, 3600)
    if (error || !data?.signedUrl) throw new Error('One of the photos couldn’t be read. Check the piece’s photo, then tap Try again.')
    urls.push(data.signedUrl)
  }
  let postId: string, photos: Post['fb_photos'] = []
  if (!urls.length) postId = (await fb(`${page.id}/feed`, { message: p.message }, page, 'POST')).id
  else if (urls.length === 1) {
    const j = await fb(`${page.id}/photos`, { url: urls[0], message: p.message }, page, 'POST')
    postId = j.post_id ?? j.id
  } else {
    // Photos go up hidden first, then one post shows them all.
    for (const [i, url] of urls.entries()) {
      const j = await fb(`${page.id}/photos`, { url, published: 'false', message: p.photos[i].caption }, page, 'POST')
      photos.push({ id: String(j.id), live_number: p.photos[i].live_number })
    }
    postId = (await fb(`${page.id}/feed`, { message: p.message, ...Object.fromEntries(photos.map((x, i) => [`attached_media[${i}]`, JSON.stringify({ media_fbid: x.id })])) }, page, 'POST')).id
  }
  // Saved before anything else can go wrong: from here on we know the post is up.
  await db.from('wall_posts').update({ status: 'posted', fb_post_id: String(postId), fb_photos: photos, posted_at: new Date().toISOString(), error: null }).eq('id', p.id)
  const link = await fb(String(postId), { fields: 'permalink_url' }, page).then(j => j.permalink_url, () => null)
  if (link) await db.from('wall_posts').update({ permalink: link }).eq('id', p.id)
}

/** Puts up every post that's still waiting. Safe to run again after a crash: a post Facebook was asked for is never asked for twice. */
async function publish(db: any, d: Drop, page: Page | null, until: number): Promise<void> {
  // Left on "sending" by a run that died: it may or may not be on the Page, so a person looks before it's posted again.
  await db.from('wall_posts').update({ status: 'failed', error: 'We lost touch with Facebook while posting this one. Look on the Page first: if it’s not there, tap Try again.' }).eq('drop_id', d.id).eq('status', 'sending')
  const { data } = await db.from('wall_posts').select(POST).eq('drop_id', d.id).eq('status', 'waiting').order('sort')
  const list = (data ?? []) as Post[]
  let stop = page ? '' : 'The Facebook Page isn’t connected yet. A host connects it on Shared Page, Host tools.'
  let left = list.length
  for (const p of list) {
    if (stop) { await db.from('wall_posts').update({ status: 'failed', error: stop }).eq('id', p.id); left--; continue }
    if (Date.now() > until) break
    const { data: mine } = await db.from('wall_posts').update({ status: 'sending' }).eq('id', p.id).eq('status', 'waiting').select('id')
    if (!mine?.length) { left--; continue }
    try { await sendPost(db, page!, p) } catch (e) {
      const raw = (e as Error).message, error = friendly(raw)
      await db.from('wall_posts').update({ status: 'failed', error }).eq('id', p.id).eq('status', 'sending')
      // The Page connection or a limit is the trouble: the rest would fail the same way.
      if (e instanceof FbError && error !== raw) stop = error
    }
    left--
  }
  if (left <= 0) await db.from('wall_drops').update({ status: 'open', last_error: stop || null }).eq('id', d.id).eq('status', 'posting')
}

/** The host posted by hand: find each post on the Page by the Live #s written in it. */
async function findPosts(db: any, d: Drop, page: Page): Promise<number> {
  const { data } = await db.from('wall_posts').select(POST).eq('drop_id', d.id).eq('status', 'waiting').order('sort')
  const waiting = (data ?? []) as Post[]
  if (!waiting.length) return 0
  const j = await fb(`${page.id}/published_posts`, { fields: 'id,message,created_time,permalink_url,attachments{subattachments.limit(20){target{id}}}', limit: '50' }, page)
  const { data: known } = await db.from('wall_posts').select('fb_post_id').in('fb_post_id', ((j.data ?? []) as any[]).map(x => String(x.id)))
  const taken = new Set((known ?? []).map((x: any) => x.fb_post_id))
  const all = waiting.flatMap(p => p.live_numbers)
  const says = (m: string, n: string) => new RegExp(`(?<![\\d.$])${n}(?![\\d]|\\.\\d)`).test(m)
  let found = 0
  for (const p of waiting) {
    const hit = ((j.data ?? []) as any[]).find(x => !taken.has(String(x.id)) && Date.parse(x.created_time) > Date.parse(d.created_at) - 10 * MIN
      && p.live_numbers.every(n => says(x.message ?? '', n)) && all.every(n => p.live_numbers.includes(n) || !says(x.message ?? '', n)))
    if (!hit) continue
    taken.add(String(hit.id)); found++
    const subs = (hit.attachments?.data ?? []).flatMap((a: any) => a.subattachments?.data ?? []).map((s: any) => s.target?.id).filter(Boolean)
    await db.from('wall_posts').update({
      status: 'posted', fb_post_id: String(hit.id), permalink: hit.permalink_url ?? null, posted_at: hit.created_time, error: null,
      fb_photos: subs.map((id: string) => ({ id: String(id), live_number: p.live_numbers.length === 1 ? p.live_numbers[0] : null })),
    }).eq('id', p.id)
  }
  return found
}

// ---- Reading comments --------------------------------------------------------------------------------------------------
/** New comments on one post (or one of its photos), newest first, back to the last one we read. */
async function newComments(page: Page, objectId: string, since: number): Promise<RawComment[]> {
  const out: RawComment[] = []
  let next: string | null = objectId
  let params: Record<string, string> = { fields: 'id,message,created_time,permalink_url,from{id,name}', filter: 'stream', order: 'reverse_chronological', limit: '100' }
  if (next === objectId) next = `${objectId}/comments`
  for (let n = 0; next && n < 30; n++) {
    const j: any = await fb(next, params, page)
    const list = (j.data ?? []) as RawComment[]
    out.push(...list)
    if (!list.length || Date.parse(list[list.length - 1].created_time ?? '') < since) break
    next = j.paging?.next ?? null; params = {}
  }
  return out
}

async function readDrop(db: any, d: Drop, page: Page): Promise<string | null> {
  const { data } = await db.from('wall_posts').select(POST).eq('drop_id', d.id).order('sort')
  const posts = (data ?? []) as Post[]
  const up = posts.filter(p => p.status === 'posted' && p.fb_post_id)
  let trouble: string | null = null
  // Look a little further back than the newest comment, so nothing slips between two checks. Repeats are dropped by their id.
  const read = async (p: Post) => {
    const since = p.read_to ? Date.parse(p.read_to) - 10 * MIN : 0
    try {
      const spots = [{ id: p.fb_post_id!, only: p.live_numbers.length === 1 ? p.live_numbers[0] : null }, ...p.fb_photos.map(x => ({ id: x.id, only: x.live_number }))]
      const rows = new Map<string, any>()
      for (const s of spots) for (const c of await newComments(page, s.id, since)) {
        // The Page's own answers aren't shoppers.
        if (!c.id || !c.message || c.from?.id === page.id || rows.has(c.id)) continue
        rows.set(c.id, {
          comment_id: c.id, drop_id: d.id, shop_id: d.shop_id, post_id: p.id, only_number: s.only, from_id: c.from?.id ?? null, from_name: c.from?.name ?? null,
          text: c.message, at: new Date(c.created_time ?? Date.now()).toISOString(), permalink: c.permalink_url ?? null,
        })
      }
      if (!rows.size) return
      const { error } = await db.from('wall_comments').upsert([...rows.values()], { onConflict: 'comment_id', ignoreDuplicates: true })
      if (error) throw new Error(error.message)
      const newest = [...rows.values()].reduce((m, r) => (r.at > m ? r.at : m), p.read_to ?? '')
      await db.from('wall_posts').update({ read_to: newest }).eq('id', p.id)
    } catch (e) {
      const m = (e as Error).message
      // Someone deleted the post on Facebook: stop asking for it.
      if (/does not exist|cannot be loaded due to missing/i.test(m) && !/permission.*pages_/i.test(m)) await db.from('wall_posts').update({ status: 'removed', error: 'This post isn’t on the Page any more, so its comments can’t be read.' }).eq('id', p.id)
      else trouble = friendly(m)
    }
  }
  for (let i = 0; i < up.length; i += 5) await Promise.all(up.slice(i, i + 5).map(read))
  await countClaims(db, d, page, posts)
  return trouble
}

const CLAIM = 'id,live_number,variant_id,buyer_fb_id,buyer_name,qty,state,commented_at,created_at,comment_text,comment_id,source,order_id,passed_at,pass_text'

/** Turns comments nobody has handled yet into claims and passes, oldest first, by the same rules as the live comment bot. */
async function countClaims(db: any, d: Drop, page: Page, posts: Post[]) {
  const { data: todo } = await db.from('wall_comments').select('*').eq('drop_id', d.id).eq('handled', false).order('at').order('comment_id').limit(500)
  if (!todo?.length) return
  const [{ data: shop }, { data: stock, error: sErr }, { data: saved, error: cErr }] = await Promise.all([
    db.from('shops').select('settings').eq('id', d.shop_id).maybeSingle(),
    db.rpc('wall_stock', { p_live: d.live_id }),
    db.from('live_claims').select(CLAIM).eq('live_id', d.live_id).order('commented_at').order('created_at').limit(5000),
  ])
  if (sErr || cErr) throw new Error((sErr ?? cErr).message)
  const rules: BotRules = { ...DEFAULT_BOT_RULES, ...(shop?.settings?.botRules ?? {}) }
  const items = (stock ?? []) as { live_number: string; variant_id: string; name: string; available: number }[]
  const byVariant = new Map(items.map(s => [s.variant_id, s]))
  // The post keeps the Live # it was written with, even if the piece was renumbered since.
  const now = new Map<string, string>(items.map(s => [s.live_number, s.live_number]))
  for (const p of posts) p.live_numbers.forEach((n, i) => { const s = byVariant.get(p.variant_ids[i]); if (s) now.set(n, s.live_number) })
  const info = new Map(items.map(s => [s.live_number, s]))
  const available = new Map(items.map(s => [s.live_number, s.available]))
  let claims = (saved ?? []) as Claim[]
  const closes = Date.parse(d.closed_at && d.closed_at < d.ends_at ? d.closed_at : d.ends_at)

  for (const row of todo) {
    const c: BotComment = { id: row.comment_id, text: row.text, fromId: row.from_id, fromName: row.from_name ?? HIDDEN, at: new Date(row.at).toISOString() }
    const parsed = parseWallComment(c.text, rules, new Set(now.keys()), row.only_number)
    let note = ''
    if (parsed.kind !== 'none') parsed.items = parsed.items.map(i => ({ ...i, liveNumber: now.get(i.liveNumber) ?? i.liveNumber }))
    const answers: { event: 'won' | 'waiting' | 'passed' | 'moved_up'; to: string; name: string; num: string; spot?: number }[] = []

    if (parsed.kind === 'none') { if (/\bregister\b/i.test(c.text)) note = 'Wants to sign up. Send your registration link in Messenger.' }
    else if (alreadyCounted(c, claims)) note = 'Counted'
    else if (parsed.kind === 'claim' && Date.parse(c.at) > closes) note = 'Came in after the drop closed, so it isn’t counted. Add it by hand if you want to honor it.'
    else {
      const wrong = parsed.items.filter(i => !info.has(i.liveNumber)).map(i => `#${i.liveNumber}`)
      parsed.items = parsed.items.filter(i => info.has(i.liveNumber))
      const { add, cancel } = parsed.items.length ? applyComment(c, parsed, claims) : { add: [], cancel: [] }
      if (add.length) {
        const { data: made, error } = await db.from('live_claims').insert(add.map(a => ({
          shop_id: d.shop_id, live_id: d.live_id, fb_video_id: null, comment_id: c.id, comment_text: c.text, commented_at: c.at,
          buyer_fb_id: c.fromId, buyer_name: c.fromName, live_number: a.live_number, variant_id: info.get(a.live_number)!.variant_id, qty: a.qty, source: 'facebook',
        }))).select(CLAIM)
        if (error && error.code !== '23505') throw new Error(error.message) // stays unhandled: the next check tries again
        claims = [...claims, ...((made ?? []) as Claim[])]
        const a = allocate(claims, available)
        for (const cl of (made ?? []) as Claim[]) {
          const got = a.get(cl.id)
          if (got?.won) answers.push({ event: 'won', to: c.id, name: c.fromName, num: cl.live_number })
          else if (got?.waiting) {
            const spot = [...a.values()].filter(x => x.claim.live_number === cl.live_number && x.waiting > 0).findIndex(x => x.claim.id === cl.id) + 1
            answers.push({ event: 'waiting', to: c.id, name: c.fromName, num: cl.live_number, spot })
          }
        }
        note = add.map(x => `#${x.live_number}${x.qty > 1 ? ` ×${x.qty}` : ''}`).join(', ')
      } else if (cancel.length) {
        const mark = { passed_at: c.at, pass_text: c.text }
        const before = allocate(claims, available)
        const { data: free, error } = await db.from('live_claims').update({ ...mark, state: 'passed' }).in('id', cancel).eq('state', 'active').is('order_id', null).select('id,live_number')
        if (error) throw new Error(error.message)
        // Already on an order: flagged on the drop's page, where the seller takes it off the order with one tap.
        const { data: held } = await db.from('live_claims').update(mark).in('id', cancel).eq('state', 'active').is('passed_at', null).select('id,live_number')
        const gone = new Set((free ?? []).map((x: any) => x.id)), flagged = new Set((held ?? []).map((x: any) => x.id))
        claims = claims.map(x => gone.has(x.id) ? { ...x, ...mark, state: 'passed' as const } : flagged.has(x.id) ? { ...x, ...mark } : x)
        const nums = new Set<string>((free ?? []).map((x: any) => x.live_number))
        for (const n of nums) answers.push({ event: 'passed', to: c.id, name: c.fromName, num: n })
        const up = movedUp(before, allocate(claims, available), nums)
        for (const m of up) { const to = commentOf(m.claim.comment_id); if (to) answers.push({ event: 'moved_up', to, name: m.claim.buyer_name, num: m.claim.live_number }) }
        note = [nums.size && `Passed on ${[...nums].map(n => `#${n}`).join(', ')}${up.length ? `. Next in line gets it: ${up.map(m => m.claim.buyer_name).join(', ')}` : ''}`,
          held?.length && `Passed on ${held.map((x: any) => `#${x.live_number}`).join(', ')}, but it’s already on an order. Check by hand.`].filter(Boolean).join('. ')
      } else if (parsed.items.length) note = parsed.kind === 'claim' ? 'Already claimed' : 'Pass, but they had no claim on it'
      if (wrong.length) note = [note, `${wrong.join(', ')} isn’t in this drop`].filter(Boolean).join('. ')
    }
    await db.from('wall_comments').update({ handled: true, kind: parsed.kind, note: note || null }).eq('comment_id', c.id)
    if (page.canReply) for (const a of answers) await fb(`${a.to}/comments`, { message: words(a, info.get(a.num)?.name ?? '') }, page, 'POST').catch(() => null)
  }
}

/** The Page's answer under a comment. Only a first name, the piece, and the shopper's own place in line. */
function words(a: { event: string; name: string; num: string; spot?: number }, title: string) {
  const first = isHiddenName(a.name) ? '' : a.name.trim().split(/\s+/)[0]
  const hi = first ? `${first}, ` : ''
  const item = `#${a.num}${title ? ` (${title.replace(/\s+/g, ' ').trim().slice(0, 60)})` : ''}`
  const n = a.spot ?? 1
  const ord = `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`
  return a.event === 'won' ? `🎉 ${hi}you snagged ${item}! It's yours. We'll message you your total 💛`
    : a.event === 'waiting' ? `I'm sorry ${first || 'love'}, ${item} is already claimed. If someone passes, you are ${ord} in line for it 💛`
    : a.event === 'passed' ? `👍 Got it${first ? `, ${first}` : ''}! You passed on ${item}, so it's open for the next person.`
    : `🎉 Good news ${first || 'love'}! Someone passed, so ${item} is yours now. We'll message you your total 💛`
}

// ---- One drop's turn ---------------------------------------------------------------------------------------------------
async function closeDrop(db: any, d: Drop) {
  const at = new Date(Math.min(Date.now(), Date.parse(d.ends_at))).toISOString()
  const { data } = await db.from('wall_drops').update({ status: 'closed', closed_at: at }).eq('id', d.id).in('status', ['posting', 'open']).select('id')
  if (!data?.length) return
  d.status = 'closed'; d.closed_at = at
  await db.from('lives').update({ duration_min: Math.max(1, Math.ceil((Date.parse(at) - Date.parse(d.created_at)) / MIN)) }).eq('id', d.live_id)
}

/** Everything that's due for one drop. The caller already holds its lease. */
async function work(db: any, d: Drop, until: number): Promise<string | null> {
  let trouble: string | null = null
  try {
    const page = await pageOf(db, d.stage_id)
    if (d.status === 'posting') { await publish(db, d, page, until); d.status = 'open' }
    if (!page) trouble = 'The Facebook Page isn’t connected, so comments can’t be read. A host reconnects it on Shared Page, Host tools.'
    else {
      if (d.how === 'self' && d.status === 'open') await findPosts(db, d, page)
      trouble = await readDrop(db, d, page)
    }
    if (d.status === 'open' && Date.parse(d.ends_at) <= Date.now()) await closeDrop(db, d)
  } catch (e) { trouble = e instanceof FbError ? friendly((e as Error).message) : (e as Error).message }
  const { data: left } = await db.from('wall_posts').select('id').eq('drop_id', d.id).eq('status', 'waiting').limit(1)
  // Busy while it's fresh, calmer later, and just a glance now and then for passes once it's closed.
  const wait = left?.length && d.how === 'app' ? 0 : d.status === 'closed' ? 30 * MIN : Date.now() - Date.parse(d.created_at) < 6 * 60 * MIN ? 45000 : 3 * MIN
  const next = Math.min(Date.now() + wait, d.status === 'open' ? Math.max(Date.now(), Date.parse(d.ends_at)) : Infinity)
  await db.from('wall_drops').update({ last_checked_at: new Date().toISOString(), last_error: trouble, next_check_at: new Date(next).toISOString() }).eq('id', d.id)
  return trouble
}

async function tick(db: any) {
  const until = Date.now() + 45000
  const { data } = await db.from('wall_drops').select(DROP).lte('next_check_at', new Date().toISOString())
    .or(`status.in.(posting,open),and(status.eq.closed,closed_at.gt."${new Date(Date.now() - AFTER_CLOSE).toISOString()}")`)
    .order('next_check_at').limit(40)
  let done = 0
  for (const d of (data ?? []) as Drop[]) {
    if (Date.now() > until) break
    if (!(await lease(db, d, 3 * MIN))) continue
    await work(db, d, until); done++
  }
  return done
}

// ---- Seller actions ----------------------------------------------------------------------------------------------------
async function create(db: any, userId: string, b: any): Promise<Response> {
  const bad = (m: string, s = 400) => answer({ error: m }, s)
  const { data: owned } = await db.from('shop_members').select('shop_id, shop:shops(id,name)').eq('user_id', userId).eq('role', 'owner').order('created_at').limit(1)
  const shop = owned?.[0]?.shop as { id: string; name: string } | undefined
  if (!shop) return bad('Only the shop owner can put up a wall drop.', 403)
  const { data: me } = await db.from('stage_members').select('role, stage_id').eq('stage_id', String(b.stage_id ?? '')).eq('user_id', userId).maybeSingle()
  if (me?.role !== 'host') return bad('Only a host of this Page can put wall drops on it.', 403)
  const stage = { id: me.stage_id as string }
  const how = b.how === 'self' ? 'self' : 'app'

  const mode: WallMode = b.mode === 'together' ? 'together' : 'each'
  const title = String(b.title ?? '').replace(/\s+/g, ' ').trim().slice(0, 80), intro = String(b.intro ?? '').trim().slice(0, WALL_INTRO_MAX)
  if (!title) return bad('Give your drop a name.')
  const ends = Date.parse(b.ends_at)
  if (!(ends > Date.now() + 30 * MIN && ends < Date.now() + 14 * DAY + 5 * MIN)) return bad('Claims can close between 30 minutes and 14 days from now.')
  const want = (Array.isArray(b.pieces) ? b.pieces : []) as { variant_id: string; qty: number; price: number; image?: string }[]
  if (!want.length || new Set(want.map(w => w.variant_id)).size !== want.length) return bad('Pick at least one piece.')
  if (want.length > WALL_MAX[mode]) return bad(`${mode === 'each' ? 'One drop' : 'One post'} holds up to ${WALL_MAX[mode]} pieces.`)

  // Names, numbers and photos come from the shop's own stock, never from the browser.
  const { data: vs, error: vErr } = await db.from('variants').select('id,live_number,label, item:items!inner(id,name, photos:item_photos(path,sort,variant_id)), units(status)').eq('shop_id', shop.id).in('id', want.map(w => String(w.variant_id)))
  if (vErr) return bad(vErr.message, 500)
  const pieces: (WallPiece & { id: string; photo: string | null })[] = []
  for (const w of want) {
    const v = ((vs ?? []) as any[]).find(x => x.id === w.variant_id)
    if (!v) return bad('One of those pieces isn’t in your stock any more. Open the page again.')
    const qty = Math.floor(Number(w.qty)), price = Math.round(Number(w.price) * 100) / 100, name = `#${v.live_number} ${v.item.name}`
    const shelf = v.units.filter((u: any) => u.status === 'in_stock').length
    if (v.live_number === '0100') return bad('Free items (Live # 100) can’t go on a wall drop.')
    if (!(price > 0 && price < 100000)) return bad(`Give ${name} a price first.`)
    if (!(qty >= 1 && qty <= shelf)) return bad(`You have ${shelf} of ${name} on the shelf.`)
    const ph = [...v.item.photos].sort((a: any, z: any) => a.sort - z.sort)
    const photo = ph.filter((x: any) => x.variant_id === v.id).pop() ?? ph.find((x: any) => !x.variant_id) ?? ph[0]
    // The app draws the number on the photo and saves it in this shop's own folder. Any other path is ignored.
    const own = String(w.image ?? '').startsWith(`${shop.id}/wall/`) && /^[0-9a-f-]+\/wall\/[0-9a-f-]+\.jpg$/.test(w.image!) ? w.image! : null
    pieces.push({ id: v.id, liveNumber: v.live_number, name: v.item.name, label: v.label, price, qty, photo: own ?? photo?.path ?? null })
  }

  const now = new Date(), endsAt = new Date(ends).toISOString()
  const { data: live, error: lErr } = await db.from('lives').insert({ shop_id: shop.id, title, status: 'wall', starts_at: now.toISOString(), duration_min: Math.ceil((ends - now.getTime()) / MIN) }).select('id').single()
  if (lErr) return bad(lErr.message, 500)
  const undo = async (m: string) => { await db.from('lives').delete().eq('id', live.id); return bad(m, 500) }
  // The price on the post is the price they pay, even if the piece's price changes later.
  const li = await db.from('live_items').insert(pieces.map((p, i) => ({ shop_id: shop.id, live_id: live.id, variant_id: p.id, qty: p.qty, sale_price: p.price, sort: i })))
  if (li.error) return undo(li.error.message)
  // Something may be promised to an order or claimed somewhere else already.
  const { data: stock, error: kErr } = await db.rpc('wall_stock', { p_live: live.id })
  if (kErr) return undo(kErr.message)
  const short = pieces.map(p => ({ p, n: ((stock ?? []) as any[]).find(s => s.variant_id === p.id)?.available ?? 0 })).filter(x => x.n < x.p.qty)
  if (short.length) {
    await db.from('lives').delete().eq('id', live.id)
    return bad(short.map(({ p, n }) => `#${p.liveNumber} ${p.name}: ${n ? `only ${n} left` : 'none left'} after your orders and other claims`).join('. ') + '.')
  }
  const { data: drop, error: dErr } = await db.from('wall_drops').insert({
    shop_id: shop.id, live_id: live.id, stage_id: stage.id, created_by: userId, title, intro, mode, how, ends_at: endsAt, status: how === 'self' ? 'open' : 'posting',
  }).select(DROP).single()
  if (dErr) return undo(dErr.message)
  const texts = wallMessages({ mode, title, intro, shop: shop.name, closes: wallCloses(endsAt, String(b.time_zone ?? 'America/New_York')), pieces })
  const po = await db.from('wall_posts').insert(texts.map((t, i) => {
    const mine = mode === 'each' ? [pieces[i]] : pieces
    return {
      drop_id: drop.id, shop_id: shop.id, sort: i, live_numbers: t.liveNumbers, variant_ids: mine.map(p => p.id), message: t.message,
      photos: mine.filter(p => p.photo).map(p => ({ path: p.photo, live_number: p.liveNumber, caption: wallCaption(p) })),
    }
  }))
  if (po.error) return undo(po.error.message)
  if (how === 'app') later(run(db, drop as Drop))
  return answer({ id: drop.id })
}

const run = async (db: any, d: Drop) => { if (await lease(db, d, 3 * MIN)) await work(db, d, Date.now() + 100000) }
/** Keeps working after the answer went back, so the seller isn't left staring at a spinner. The timer picks up anything left. */
function later(p: Promise<unknown>) {
  const q = p.catch(e => console.error('wall-drops', (e as Error).message))
  const rt = (globalThis as any).EdgeRuntime
  if (rt?.waitUntil) rt.waitUntil(q)
}

async function act(db: any, asUser: any, userId: string, b: any): Promise<Response> {
  // One person's tool for now (supabase/058, wall_users). Everybody else is told no here, whatever their screen shows.
  const { data: allowed } = await asUser.rpc('has_wall_drops')
  if (allowed !== true) return answer({ error: 'Wall drops aren’t on for this account' }, 403)
  if (b.action === 'create') return create(db, userId, b)
  const { data } = await db.from('wall_drops').select(DROP).eq('id', String(b.drop_id ?? '')).maybeSingle()
  const d = data as Drop | null
  if (!d) return answer({ error: 'That drop wasn’t found' }, 404)
  const { data: member } = await asUser.rpc('is_shop_member', { p_shop: d.shop_id })
  if (member !== true) return answer({ error: 'Only this shop can do that' }, 403)

  if (b.action === 'check' || b.action === 'find') {
    // Another check is running this second: its results show up by themselves.
    if (!(await lease(db, d, 3 * MIN))) return answer({ ok: true })
    const trouble = await work(db, d, Date.now() + 60000)
    return trouble ? answer({ error: trouble }, 502) : answer({ ok: true })
  }
  if (b.action === 'retry') {
    if (d.status !== 'open' && d.status !== 'posting') return answer({ error: 'This drop is closed' }, 400)
    await db.from('wall_posts').update({ status: 'waiting', error: null }).eq('drop_id', d.id).eq('status', 'failed')
    await db.from('wall_drops').update({ status: 'posting' }).eq('id', d.id)
    d.status = 'posting'
    later(run(db, d))
    return answer({ ok: true })
  }
  if (b.action === 'close') {
    // Count everything said up to now first, so nobody who claimed in time is missed.
    if (await lease(db, d, 3 * MIN)) await work(db, d, Date.now() + 30000)
    await closeDrop(db, d)
    return answer({ ok: true })
  }
  if (b.action === 'remove') {
    const page = await pageOf(db, d.stage_id)
    const { data: posts } = await db.from('wall_posts').select('id,fb_post_id').eq('drop_id', d.id).eq('status', 'posted')
    let left = 0
    for (const p of posts ?? []) {
      try {
        if (!page) throw new Error('The Facebook Page isn’t connected')
        await fb(p.fb_post_id, {}, page, 'DELETE')
      } catch (e) { if (!/does not exist/i.test((e as Error).message)) { left++; continue } }
      await db.from('wall_posts').update({ status: 'removed' }).eq('id', p.id)
    }
    await db.from('wall_posts').update({ status: 'removed' }).eq('drop_id', d.id).in('status', ['waiting', 'failed'])
    if (left) return answer({ error: `${left} post${left === 1 ? '' : 's'} couldn’t be taken down. Delete ${left === 1 ? 'it' : 'them'} on Facebook, then tap Take down again.` }, 502)
    await closeDrop(db, d)
    await db.from('wall_drops').update({ status: 'removed' }).eq('id', d.id)
    return answer({ ok: true })
  }
  return answer({ error: 'Unknown action' }, 400)
}

export async function handle(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  try {
    const url = Deno.env.get('SUPABASE_URL')!
    const db = createClient(url, SERVICE_KEY, { auth: { persistSession: false } })
    const b = await req.json().catch(() => ({}))
    if (b.action === 'tick') return answer({ ok: true, checked: await tick(db) })
    const asUser = createClient(url, ANON_KEY, { auth: { persistSession: false }, global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } })
    const { data: u } = await asUser.auth.getUser()
    if (!u.user) return answer({ error: 'Please sign in first' }, 401)
    return await act(db, asUser, u.user.id, b)
  } catch (e) {
    return answer({ error: (e as Error).message }, 500)
  }
}
Deno.serve(handle)

// ==== COPIED FROM THE APP by scripts/wall-sync.mjs. Do not edit below this line ====
// ---- src/lib/livebot.ts ----
// Live comment bot: reads comments like "DD7384" or "sold 4821", decides who gets each item, keeps a waitlist,
// and hands a piece to the next person in line when someone writes "Pass 7384" (during the live or after it).
// Everything here is plain logic with no database or Facebook calls, so it can be tested on its own.

export type BotRules = {
  /** Words that mean "I want this". Any one of them counts. */
  claimWords: string[]
  /** Pass words: "I changed my mind, give it to the next person". "pass" always works, even if it's not in the list. */
  cancelWords: string[]
  /** Count a comment that is only a Live # (like "4821") as a claim, without a claim word. */
  plainNumbers: boolean
  /** Claim words (Settings > Claim and pass words): what buyers put in front of the Live #, like "DD 7384", "DD7384"
   *  or "Duo7384". A claim word + Live # always counts as a claim. */
  prefixes?: string[]
  /** The thank-you message for each buyer. {name}, {first}, {items}, {count}, {total} and {live} are filled in. */
  message?: string
}

export const DEFAULT_BUYER_MESSAGE = 'Hi {first}! 👑 Thank you for shopping {live} with us. You got:\n{items}\nTotal: {total}\nYour invoice is on the way. 💚'

type MsgLine = { liveNumber: string; title: string; qty: number; price: number }

/** Fills in a buyer's thank-you message. */
export function buyerMessage(template: string, v: { name: string; live: string; lines: MsgLine[] }) {
  const money = (n: number) => `$${n.toFixed(2)}`
  const total = v.lines.reduce((s, l) => s + l.qty * l.price, 0)
  const items = v.lines.map(l => `#${l.liveNumber} ${l.title}${l.qty > 1 ? ` x${l.qty}` : ''} ${money(l.qty * l.price)}`).join('\n')
  const first = v.name.trim().split(/\s+/)[0] || v.name
  return (template || DEFAULT_BUYER_MESSAGE)
    .replaceAll('{name}', v.name).replaceAll('{first}', first)
    .replaceAll('{items}', items).replaceAll('{count}', String(v.lines.reduce((s, l) => s + l.qty, 0)))
    .replaceAll('{total}', money(total)).replaceAll('{live}', v.live)
}

export const DEFAULT_BOT_RULES: BotRules = {
  claimWords: ['sold', 'deal', 'mine', 'claim', 'wanted'],
  cancelWords: ['pass', 'cancel', 'unsold', 'nevermind', 'never mind'],
  plainNumbers: true,
  prefixes: ['dd', 'deal', 'sold', 'duo'],
}

/** "Pass 7384" and "Pass7384" always hand the piece to the next person in line, whatever the shop's settings say. */
export const ALWAYS_PASS = ['pass', 'passing']
export const passWords = (rules: BotRules) => [...new Set([...ALWAYS_PASS, ...rules.cancelWords.map(w => w.trim().toLowerCase()).filter(Boolean)])]

/** "DD4821", "DEAL 4821" and "Sold4821" (any case, space or not) always claim, whatever the shop's settings say (Logan, Dec 17 2026). */
export const ALWAYS_PREFIX = ['dd', 'deal', 'sold']

export type BotComment = { id: string; text: string; fromId: string | null; fromName: string; at: string }

export type Parsed =
  | { kind: 'claim'; items: { liveNumber: string; qty: number }[] }
  | { kind: 'cancel'; items: { liveNumber: string; qty: number }[] }
  | { kind: 'none' }

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** "How much is 4821 deal?" is a question, not a claim. A claim word right before the number ("DD 4821?") always counts. */
function isQuestion(text: string, claimWords: string[]) {
  const end = text.lastIndexOf('?')
  if (end < 0 || !/^\W*(how|what|whats|which|why|when|where|who|is|are|was|were|does|do|did|has|have|any)\b/.test(text)) return false
  if (claimWords.some(w => new RegExp(`(^|[^a-z])${esc(w)}[\\s#:-]*\\d`).test(text))) return false
  return !hasWord(text.slice(end), claimWords) // "is it leather? 4821 sold" is still a claim
}
const hasWord = (text: string, words: string[]) =>
  words.some(w => w.trim() && new RegExp(`(^|[^a-z])${esc(w.trim().toLowerCase())}([^a-z]|$)`).test(text))

/**
 * Reads one comment. `known` is the set of Live Numbers the shop has; short numbers like "42" only count
 * when they pad to a known Live # (so "I'm 2 minutes late" is never a claim).
 */
export function parseComment(raw: string, rules: BotRules, known: Set<string>): Parsed {
  const full = raw.toLowerCase().replace(/[’']/g, '').trim()
  if (!full) return { kind: 'none' }
  const claimWords = [...new Set([...rules.claimWords, ...ALWAYS_PREFIX, ...(rules.prefixes ?? [])].map(w => w.trim().toLowerCase()).filter(Boolean))]
  // "not sold 4821?" isn't a claim: the claim word after "not" doesn't count.
  const text = full.replace(new RegExp(`\\b(not|isnt|wasnt|arent|didnt|dont)\\s+(${claimWords.map(esc).join('|')})(?![a-z])`, 'g'), '$1')

  // Live #s, each with an optional quantity written like "x2", "2x", "qty 2" or "(2)".
  const items: { liveNumber: string; qty: number }[] = []
  const re = /(\d{1,2})\s*x(?=[\s#]|\d{3}|$)|x\s*(\d{1,2})\b|(?<![a-z])q(?:ty)?\s*(\d{1,2})\b|\((\d{1,2})\)|(\$?)#?(\d+)/g
  let m: RegExpExecArray | null
  let pendingQty: number | null = null // "2x 4821": the quantity comes first
  let lastWasNumber = false
  while ((m = re.exec(text))) {
    const q = m[1] ?? m[2] ?? m[3] ?? m[4]
    if (q !== undefined) {
      const qty = Math.max(1, Math.min(Number(q), 20))
      if (m[1] !== undefined || !lastWasNumber || !items.length) pendingQty = qty
      else items[items.length - 1].qty = qty
      lastWasNumber = false
      continue
    }
    const n = m[6]
    lastWasNumber = false
    if (m[5] || n.length > 4) continue // prices like $15 and phone numbers
    const padded = n.padStart(4, '0')
    if (n.length < 4 && !known.has(padded)) continue
    if (items.some(i => i.liveNumber === padded)) continue
    items.push({ liveNumber: padded, qty: pendingQty ?? 1 })
    pendingQty = null
    lastWasNumber = true
  }
  const real = items.filter(i => known.has(i.liveNumber))
  const found = real.length ? real : items
  if (!found.length) return { kind: 'none' }

  if (hasWord(text, passWords(rules))) return { kind: 'cancel', items: found }
  if (isQuestion(text, claimWords)) return { kind: 'none' }
  if (hasWord(text, [...rules.claimWords, ...ALWAYS_PREFIX])) return { kind: 'claim', items: found }
  // "DD 4821", "DD4821", "dd-4821", "DD #4821"
  const prefixes = [...new Set([...ALWAYS_PREFIX, ...(rules.prefixes ?? []).map(p => p.trim().toLowerCase()).filter(Boolean)])]
  if (prefixes.some(p => new RegExp(`(^|[^a-z])${esc(p)}[\\s#:-]*\\d`).test(text))) return { kind: 'claim', items: found }
  if (rules.plainNumbers) {
    // Only numbers, #, x, commas, "and", "please" and emoji-ish leftovers: treat as a claim.
    const noPrefix = prefixes.reduce((t, p) => p.trim() ? t.replace(new RegExp(`(^|[^a-z])${esc(p.trim().toLowerCase())}(?=[\\s#:-]*\\d)`, 'g'), '$1') : t, text)
    const leftover = noPrefix.replace(/#?\d+|\bx\b|\bq(?:ty)?\d*\b|\band\b|\bplease\b|\bpls\b|\bplz\b|[\s,.&+!()x-]/g, '').replace(/[^a-z]/g, '')
    if (!leftover && real.length) return { kind: 'claim', items: real }
  }
  return { kind: 'none' }
}

/**
 * Reads one comment on a wall drop (a regular post, not a live). When the comment sits on one piece's own post or photo
 * (`only`), "SOLD", "mine please" or "pass" is enough: the shopper doesn't have to type the Live #.
 */
export function parseWallComment(raw: string, rules: BotRules, known: Set<string>, only: string | null): Parsed {
  // On a wall drop CLAIMED counts too, with or without a Live #. "4821 claimed?" is somebody asking if it's gone.
  if (!raw.includes('?')) rules = { ...rules, claimWords: [...rules.claimWords, 'claimed', 'claim'] }
  const parsed = parseComment(raw, rules, known)
  if (parsed.kind !== 'none' || !only || raw.includes('?')) return parsed
  const text = raw.toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9]+/g, ' ').trim()
  const qty = text.match(/(?:^| )(?:x ?(\d{1,2})|(\d{1,2}) ?x|q(?:ty)? ?(\d{1,2}))(?= |$)/)
  // Only the words, a quantity and good manners. "I sold mine last week" is talk, not a claim.
  const left = (qty ? text.replace(qty[0], ' ') : text).replace(/(^| )(please|pls|plz|for me|me|thanks|thank you)(?= |$)/g, ' ').replace(/ +/g, ' ').trim()
  const is = (words: string[]) => words.some(w => w.trim().toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim() === left)
  const n = Math.max(1, Math.min(20, Number(qty?.[1] ?? qty?.[2] ?? qty?.[3] ?? 1)))
  if (!left) return parsed
  if (is(passWords(rules))) return { kind: 'cancel', items: [{ liveNumber: only, qty: 1 }] }
  if (is([...rules.claimWords, ...ALWAYS_PREFIX, ...(rules.prefixes ?? [])])) return { kind: 'claim', items: [{ liveNumber: only, qty: n }] }
  return parsed
}

/** A saved claim, as kept in the live_claims table. */
export type Claim = {
  id: string
  live_number: string
  variant_id: string | null
  buyer_fb_id: string | null
  buyer_name: string
  qty: number
  /** cancelled = taken back by the seller; passed = the buyer wrote "Pass 7384" (the next in line gets it). */
  state: 'active' | 'cancelled' | 'passed'
  commented_at: string
  /** When the bot saved it. Facebook's comment times only go down to the second, so this settles two claims in the same second. */
  created_at?: string
  comment_text: string | null
  /** Facebook's id for the comment that made this claim (none for claims added by hand). */
  comment_id?: string | null
  source: string
  order_id: string | null
  /** When the buyer passed (supabase/032). Set with state still active when the piece was already packed: check by hand. */
  passed_at?: string | null
  /** The pass comment, like "Pass 7384". */
  pass_text?: string | null
}

/** Facebook hides some commenters (no id, no name). Each of their comments is its own shopper, so two hidden
 *  shoppers are never mixed up (one can't "already have" the other's piece, or pass it away). */
export const isHiddenName = (name: string) => /name hidden by facebook/i.test(name)

/**
 * A buyer who asked for 2 and got 1 has their claim split when orders are made: the piece they won is ordered, and
 * the one they still want keeps their place in line. The second half remembers the same comment, marked "~2".
 */
export const commentOf = (commentId: string | null | undefined) => commentId?.split('~')[0] ?? null
export const splitCommentId = (commentId: string | null | undefined, taken: (string | null | undefined)[]) => {
  const base = commentOf(commentId)
  if (!base) return null
  let n = 2
  while (taken.includes(`${base}~${n}`)) n++
  return `${base}~${n}`
}
export const buyerKey = (c: { buyer_fb_id: string | null; buyer_name: string; comment_id?: string | null; id?: string }) =>
  c.buyer_fb_id ? `fb:${c.buyer_fb_id}`
    : isHiddenName(c.buyer_name) ? `comment:${commentOf(c.comment_id) ?? c.id ?? Math.random()}`
    : `name:${c.buyer_name.trim().toLowerCase()}`

export type Allocation = { claim: Claim; won: number; waiting: number }

/**
 * First come, first served. Each Live # has a number available (from tonight's list, or what's on the shelf).
 * Practice claims always come after real ones, so a pretend buyer never holds a piece a real shopper wants.
 * Claims already on an order are settled: they keep their pieces, whatever happens to the stock afterwards.
 * The rest are filled in comment order; whatever doesn't fit waits in line and moves up when someone drops out.
 */
export function allocate(claims: Claim[], available: Map<string, number>): Map<string, Allocation> {
  const left = new Map(available)
  const out = new Map<string, Allocation>()
  const ordered = [...claims].filter(c => c.state === 'active')
    .sort((a, b) => Number(!a.order_id) - Number(!b.order_id) || Number(a.source === 'practice') - Number(b.source === 'practice') || a.commented_at.localeCompare(b.commented_at) || (a.created_at ?? '').localeCompare(b.created_at ?? '') || a.id.localeCompare(b.id))
  for (const c of ordered) {
    const has = left.get(c.live_number)
    if (c.order_id) { left.set(c.live_number, Math.max(0, (has ?? 0) - c.qty)); out.set(c.id, { claim: c, won: c.qty, waiting: 0 }); continue }
    if (has === undefined) { out.set(c.id, { claim: c, won: 0, waiting: 0 }); continue } // not a Live # we know
    const won = Math.min(c.qty, has)
    left.set(c.live_number, has - won)
    out.set(c.id, { claim: c, won, waiting: c.qty - won })
  }
  return out
}

/**
 * How many of each Live # can be sold. `base` comes from tonight's list or the shelf. With no stock in the app (Bot Only),
 * every Live # someone claims is one piece: the first comment wins and the rest wait in line as backups.
 */
export function availability(base: Map<string, number>, claims: Claim[], oneEach: boolean): Map<string, number> {
  const m = new Map(base)
  if (oneEach) for (const c of claims) if (c.state === 'active' && !m.has(c.live_number)) m.set(c.live_number, 1)
  return m
}

/** Who got a piece after a change that they didn't have before (the next in line moving up after a pass). */
export function movedUp(before: Map<string, Allocation>, after: Map<string, Allocation>, liveNumbers: Set<string>): Allocation[] {
  return [...after.values()].filter(a => liveNumbers.has(a.claim.live_number) && a.won > (before.get(a.claim.id)?.won ?? 0))
}

/**
 * What a new comment should do to the claims, given what's already saved.
 * Returns new claims to add and claim ids to cancel.
 */
export function applyComment(
  comment: BotComment,
  parsed: Parsed,
  existing: Claim[],
): { add: { live_number: string; qty: number }[]; cancel: string[] } {
  if (parsed.kind === 'none') return { add: [], cancel: [] }
  const who = buyerKey({ buyer_fb_id: comment.fromId, buyer_name: comment.fromName, comment_id: comment.id })
  const mine = existing.filter(c => c.state === 'active' && buyerKey(c) === who)
  if (parsed.kind === 'cancel') {
    const nums = new Set(parsed.items.map(i => i.liveNumber))
    // Only claims made before this comment: reading the same "Pass" again later (say, when catching up on
    // the replay) never drops a claim the buyer made after it. A pass after the show counts too, even when the
    // claim is already on an order: the app takes it off the order and the next person in line gets it.
    return { add: [], cancel: mine.filter(c => nums.has(c.live_number) && !c.passed_at && Date.parse(c.commented_at) <= Date.parse(comment.at)).map(c => c.id) }
  }
  // Repeating "sold 4821" doesn't buy a second one. Asking for more ("4821 x2") tops it up.
  const add: { live_number: string; qty: number }[] = []
  for (const it of parsed.items) {
    const have = mine.filter(c => c.live_number === it.liveNumber).reduce((s, c) => s + c.qty, 0)
    if (have === 0) add.push({ live_number: it.liveNumber, qty: it.qty })
    else if (it.qty > have) add.push({ live_number: it.liveNumber, qty: it.qty - have })
  }
  return { add, cancel: [] }
}

/** True when this comment already made a claim that's saved, so reading it again (replay catch-up) adds nothing. */
export const alreadyCounted = (comment: BotComment, existing: Claim[]) =>
  existing.some(c => commentOf(c.comment_id) === comment.id)

/** A fake live for practice: tonight's Live #s get claimed, a line forms, someone passes and the next person moves up. */
export function practiceComments(numbers: string[]): Omit<BotComment, 'id' | 'at'>[] {
  const people = ['Keisha Monroe', 'Tasha Greene', 'Brenda Lewis', 'Monique Carter', 'Aaliyah Brooks', 'Denise Hall', 'Shanice Price', 'Gloria James', 'Renee Walker', 'Toni Baker']
  const chatter = ['Hey LaVerne! 👑', 'Love that color 😍', 'Is that real leather?', 'Hi from Atlanta!', 'Show the back please', 'Yesss queen', 'What size is that?', 'Just joined!', 'Those earrings 🔥']
  const say = (i: number, text: string) => ({ text, fromId: `practice-${i % people.length}`, fromName: people[i % people.length] })
  const nums = (numbers.length ? numbers : ['4821']).slice(0, 5)
  const out: Omit<BotComment, 'id' | 'at'>[] = [say(3, chatter[0]), say(7, chatter[3]), say(8, 'REGISTER')]
  nums.forEach((n, k) => {
    const a = k * 3, b = k * 3 + 1, c = k * 3 + 2
    out.push(say(a + 4, chatter[(k + 1) % chatter.length]))
    out.push(say(a, k % 2 ? `DD${n}` : `DD ${n}`))      // first one in gets it ("DD7384" or "DD 7384")
    out.push(say(b, k === 1 ? `Sold #${n} x2` : `Duo${n}`)) // next in line
    out.push(say(a, `DD ${n}`))                          // a repeat doesn't buy a second one
    out.push(say(c, k === 2 ? `Duo ${n}` : `${n}`))      // waits in line if it's sold out
    if (k === 0) out.push(say(a, `Pass ${n}`))           // passes: the next person in line gets it
    if (k === 1) out.push(say(b, `pass${n}`))            // no space works too
  })
  out.push(say(9, 'Thank you LaVerne!! 💚'))
  return out
}

// ---- src/lib/wallText.ts ----
// The words on a wall drop's posts. The app shows them as a preview and the wall-drops function posts the very same ones,
// so what a seller sees is what goes on the Page. No imports here: scripts/wall-sync.mjs copies this file into the function.

export type WallPiece = { liveNumber: string; name: string; label: string; price: number; qty: number }
export type WallMode = 'each' | 'together'

/** The seller's own message at the top of the post. */
export const WALL_INTRO_MAX = 2000

/** How many pieces one drop can hold. One post with every piece stops at 10, so shoppers can still read it. */
export const WALL_MAX: Record<WallMode, number> = { each: 20, together: 10 }

const usd = (n: number) => `$${n.toFixed(2)}`
export const wallName = (p: WallPiece) => `${p.name}${p.label && p.label !== 'One size' && p.label !== 'Default' ? ` - ${p.label}` : ''}`

/** "Friday, Jan 2 at 9:00 PM EST", in the seller's own time zone. */
export function wallCloses(endsAt: string, timeZone: string) {
  const d = new Date(endsAt)
  const f = (o: Intl.DateTimeFormatOptions) => {
    try { return d.toLocaleString('en-US', { ...o, timeZone }) } catch { return d.toLocaleString('en-US', { ...o, timeZone: 'America/New_York' }) }
  }
  return `${f({ weekday: 'long', month: 'short', day: 'numeric' })} at ${f({ hour: 'numeric', minute: '2-digit', timeZoneName: 'short' })}`
}

export function wallMessages(o: { mode: WallMode; title: string; intro: string; shop: string; closes: string; pieces: WallPiece[] }): { liveNumbers: string[]; message: string }[] {
  const head = [`✨ ${o.title.trim()} ✨`, o.intro.trim()].filter(Boolean).join('\n\n')
  const foot = `Claims close ${o.closes}.\nSold by ${o.shop}`
  if (o.mode === 'each') return o.pieces.map(p => ({
    liveNumbers: [p.liveNumber],
    message: `${head}\n\n${wallName(p)}\n🏷️ Live # ${p.liveNumber}\n💰 ${usd(p.price)}${p.qty > 1 ? ` each · ${p.qty} available` : ' · only 1'}\n\nWant it? Comment SOLD ${p.liveNumber} or CLAIMED ${p.liveNumber}. First comment gets it.\nChanged your mind? Comment PASS ${p.liveNumber}.\n${foot}`,
  }))
  const first = o.pieces[0]?.liveNumber ?? '4821'
  return [{
    liveNumbers: o.pieces.map(p => p.liveNumber),
    message: `${head}\n\n${o.pieces.map(p => `🏷️ ${p.liveNumber} · ${wallName(p)} · ${usd(p.price)}${p.qty > 1 ? ` each (${p.qty} available)` : ''}`).join('\n')}\n\nWant one? Its number is on its photo. Comment SOLD or CLAIMED and the number, like SOLD ${first}. First comment gets it.\nChanged your mind? Comment PASS and the number.\n${foot}`,
  }]
}

/** The line under one photo when every piece is in the same post. */
export const wallCaption = (p: WallPiece) => `${wallName(p)}\nLive # ${p.liveNumber} · ${usd(p.price)}\nComment SOLD ${p.liveNumber} or CLAIMED ${p.liveNumber}`
