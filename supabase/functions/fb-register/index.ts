// A shopper commented REGISTER on a live. This sends them ONE private Messenger message from the Page
// (Facebook's "private reply") with their own registration link (Logan, Dec 18 2026): a short form for name,
// email, phone and shipping address (src/pages/BuyerRegister.tsx, saved by the buyer-register function).
// What they fill in lands ONLY in the shop whose live they commented on. Nobody else on the live sees any of it.
//
// Also RULES (Logan, Dec 17 2026): a shopper who comments RULES gets the room rules in one private message,
// since nobody can tap anything on a Facebook video. Body { ..., kind: 'rules' }. Works on every bot plan.
//
// Also CLAIM replies: { ..., kind: 'claim', event: 'won' | 'waiting' | 'passed' | 'moved_up', live_number, title?, position? }
// posts a reply under the claim or pass comment (needs pages_manage_engagement).
// Called by the comment bot screen. Body: { comment_id, live_id, slot_id?, kind?: 'register' | 'rules' | 'claim' }
//   -> { ok, status: 'sent' | 'already' } or { error }
// The comment is read again here with the Page token, so the browser can't fake who wrote it.
// Needs the Page connected with the pages_messaging permission. Until Meta approves the app (App Review),
// Facebook only lets the Page message people who have a role on the app (admins, developers, testers).
import { createClient } from 'npm:@supabase/supabase-js@2'

function envKey(legacy: string, modern: string) {
  const v = Deno.env.get(legacy)
  if (v) return v
  try { const o = JSON.parse(Deno.env.get(modern) ?? '{}'); return (o.default ?? Object.values(o)[0]) as string } catch { return '' }
}
const ANON_KEY = envKey('SUPABASE_ANON_KEY', 'SUPABASE_PUBLISHABLE_KEYS')
const SERVICE_KEY = envKey('SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_SECRET_KEYS')

const GRAPH = 'https://graph.facebook.com/v21.0'
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' }
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

/** Plain words for the Facebook errors sellers will actually meet. */
function friendly(msg: string) {
  if (/pages_messaging|permission/i.test(msg)) return 'The Page connection needs the Messenger permission. A host reconnects the Page once (Host tools > Connect Facebook Page).'
  if (/outside of allowed window|7 days|too old/i.test(msg)) return 'That comment is more than 7 days old, so Facebook won\'t allow a private message for it.'
  if (/already.*replied|only.*one/i.test(msg)) return 'Facebook already sent this person a private message for that comment.'
  if (/role|development|tester|not.*available/i.test(msg)) return 'While the app is waiting for Meta\'s approval, Facebook only lets the Page message people who have a role on the app.'
  return msg
}

const SITE = (Deno.env.get('SITE_URL') ?? 'https://www.novascanapp.com').replace(/\/$/, '')

/** Reply under the shopper's comment, as the Page, so everyone sees they were answered (needs pages_manage_engagement). Best effort. */
async function hasEngagement(admin: any, stageId: string) {
  const { data } = await admin.from('stage_page_tokens').select('scopes').eq('stage_id', stageId).maybeSingle()
  return (data?.scopes ?? []).includes('pages_manage_engagement')
}
async function publicReply(admin: any, commentId: string, pageToken: string, stageId: string, message: string) {
  try {
    if (!(await hasEngagement(admin, stageId))) return false
    const r = await fetch(`${GRAPH}/${encodeURIComponent(commentId)}/comments`, { method: 'POST', body: new URLSearchParams({ message, access_token: pageToken }) })
    return r.ok
  } catch { return false }
}

/** A long random token for a shopper's registration link (not guessable). */
function newToken() {
  const b = new Uint8Array(18); crypto.getRandomValues(b)
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

async function rulesLink(admin: any, userId: string) {
  const { data } = await admin.from('overlay_links').select('token').eq('user_id', userId).maybeSingle()
  return data?.token ? `${SITE}/#/rules/${data.token}` : null
}

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  try {
    const url = Deno.env.get('SUPABASE_URL')!
    const asUser = createClient(url, ANON_KEY, { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } })
    const admin = createClient(url, SERVICE_KEY)
    const { data: u } = await asUser.auth.getUser()
    if (!u.user) return reply({ error: 'Please sign in first' }, 401)

    const body = await req.json().catch(() => ({}))
    const { comment_id, live_id, slot_id, kind } = body
    const rulesOnly = kind === 'rules' || kind === 'claim'
    if (!comment_id || !live_id) return reply({ error: 'Missing comment or live' }, 400)

    // The live must belong to the caller's shop.
    const { data: live } = await admin.from('lives').select('id,shop_id').eq('id', live_id).maybeSingle()
    if (!live) return reply({ error: 'Live not found' }, 404)
    const { data: member } = await asUser.rpc('is_shop_member', { p_shop: live.shop_id })
    if (!member) return reply({ error: 'Only this shop can register its shoppers' }, 403)
    // REGISTER fills in the shop's Customers list, which comes with Crown and up (supabase/031_plan_locks.sql).
    const { data: allowed } = rulesOnly ? { data: true } : await asUser.rpc('shop_can', { p_shop: live.shop_id, p_feature: 'toolkit' })
    if (allowed === false) return reply({ error: 'REGISTER sign-ups come with the Crown plan and up' }, 403)

    // Which Page: the booked slot's shared Page, or a Page this person hosts (their own lives on it).
    let stageId: string | null = null
    if (slot_id) {
      const { data: slot } = await admin.from('live_slots').select('stage_id,live_id').eq('id', slot_id).maybeSingle()
      if (slot && slot.live_id === live_id) stageId = slot.stage_id
    }
    if (!stageId) {
      const { data: hosts } = await admin.from('stage_members').select('stage_id').eq('user_id', u.user.id).eq('role', 'host').order('created_at')
      for (const h of hosts ?? []) {
        const { data: t } = await admin.from('stage_page_tokens').select('stage_id').eq('stage_id', h.stage_id).maybeSingle()
        if (t) { stageId = h.stage_id; break }
      }
    }
    if (!stageId) return reply({ error: 'This live isn\'t on a connected Facebook Page' }, 404)
    const { data: tok } = await admin.from('stage_page_tokens').select('page_token').eq('stage_id', stageId).maybeSingle()
    const { data: stage } = await admin.from('stages').select('fb_page_id').eq('id', stageId).maybeSingle()
    if (!tok || !stage?.fb_page_id) return reply({ error: 'The Facebook Page is not connected yet' }, 404)

    // CLAIM replies (Logan, Dec 17 2026): the Page answers under a claim or pass comment, so the shopper knows
    // where they stand. The words are built here from a few safe fields, never sent in by the browser.
    if (kind === 'claim') {
      const event = String(body.event ?? '')
      const num = String(body.live_number ?? '').replace(/[^0-9A-Za-z]/g, '').slice(0, 8)
      const title = String(body.title ?? '').replace(/\s+/g, ' ').trim().slice(0, 60)
      const pos = Math.max(1, Math.min(99, Number(body.position) || 1))
      if (!num || !['won', 'waiting', 'passed', 'moved_up'].includes(event)) return reply({ error: 'Nothing to reply' }, 400)
      const cr = await fetch(`${GRAPH}/${encodeURIComponent(comment_id)}?fields=from{id,name}&access_token=${encodeURIComponent(tok.page_token)}`)
      const c = await cr.json().catch(() => ({}))
      const first = String(c.from?.name ?? '').trim().split(/\s+/)[0]
      const hi = first ? `${first}, ` : ''
      const item = `#${num}${title ? ` (${title})` : ''}`
      const ord = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`
      const text = event === 'won' ? `🎉 ${hi}you snagged ${item}! It's yours. Your invoice will come after the show 💛`
        : event === 'waiting' ? `I'm sorry ${first || 'love'}, ${item} is no longer available. If someone passes, you are ${ord(pos)} in line for this item 💛`
        : event === 'passed' ? `👍 Got it${first ? `, ${first}` : ''}! You passed on ${item}, so it goes to the next person in line.`
        : `🎉 Good news ${first || 'love'}! Someone passed, so ${item} is yours now. Your invoice will come after the show 💛`
      if (!(await hasEngagement(admin, stageId))) return reply({ error: 'Replies under comments need the pages_manage_engagement permission on the Page connection' }, 403)
      const ok = await publicReply(admin, comment_id, tok.page_token, stageId, text)
      return ok ? reply({ ok: true, status: 'replied', text }) : reply({ error: 'Facebook didn\'t take the reply' }, 502)
    }

    if (rulesOnly) {
      const cr = await fetch(`${GRAPH}/${encodeURIComponent(comment_id)}?fields=message,from{id,name}&access_token=${encodeURIComponent(tok.page_token)}`)
      const c = await cr.json().catch(() => ({}))
      if (!cr.ok || c.error) return reply({ error: friendly(c.error?.message ?? `Facebook error ${cr.status}`) }, 502)
      if (!/\brules?\b/i.test(String(c.message ?? ''))) return reply({ error: 'That comment doesn\'t say RULES' }, 400)
      const { data: card } = await admin.from('stream_cards').select('rules').eq('shop_id', live.shop_id).maybeSingle()
      const r = (card?.rules ?? {}) as { title?: string; lines?: string[] }
      const lines = (r.lines ?? []).filter(Boolean)
      if (!lines.length) return reply({ error: 'This shop hasn\'t written its room rules yet' }, 404)
      const first = String(c.from?.name ?? '').trim().split(/\s+/)[0] || 'there'
      const text = `Hi ${first}! 👑 Here are the room rules:\n\n${r.title ? `${r.title}\n\n` : ''}${lines.map((l, i) => `${i + 1}. ${l}`).join('\n')}\n\nNew here? Comment REGISTER on the live and we'll set you up privately. Happy shopping! 💛`
      const sr = await fetch(`${GRAPH}/${stage.fb_page_id}/messages?access_token=${encodeURIComponent(tok.page_token)}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ recipient: { comment_id }, message: { text: text.slice(0, 1990) } }),
      })
      const sent = await sr.json().catch(() => ({}))
      // The seller running the bot is the one whose rules page to link.
      const link = await rulesLink(admin, u.user.id).catch(() => null)
      const replied = await publicReply(admin, comment_id, tok.page_token, stageId, `📝 Hi ${first}! Here are the room rules: ${link ?? 'check your messages'}${link ? '\nWe also sent them to your messages 💌' : ' 💌'}`)
      if (!sr.ok || sent.error) {
        const err = friendly(sent.error?.message ?? `Facebook error ${sr.status}`)
        if (replied) return reply({ ok: true, status: 'replied' })
        return /already/i.test(err) ? reply({ ok: true, status: 'already' }) : reply({ error: err }, 502)
      }
      return reply({ ok: true, status: 'sent', replied })
    }

    const { data: done } = await admin.from('fb_registrations').select('id,step').eq('comment_id', comment_id).maybeSingle()
    if (done && done.step !== 'failed') return reply({ ok: true, status: 'already' })

    // Read the comment ourselves: who wrote it, and does it really say REGISTER.
    const cr = await fetch(`${GRAPH}/${encodeURIComponent(comment_id)}?fields=message,from{id,name}&access_token=${encodeURIComponent(tok.page_token)}`)
    const c = await cr.json().catch(() => ({}))
    if (!cr.ok || c.error) return reply({ error: friendly(c.error?.message ?? `Facebook error ${cr.status}`) }, 502)
    if (!/\bregister\b/i.test(String(c.message ?? ''))) return reply({ error: 'That comment doesn\'t say REGISTER' }, 400)

    const { data: shop } = await admin.from('shops').select('name').eq('id', live.shop_id).maybeSingle()
    const first = String(c.from?.name ?? '').trim().split(/\s+/)[0] || 'there'
    // Their own secret link. It knows which shop and which Facebook account it belongs to, so nobody has to type that.
    const token = done?.token ?? newToken()
    const link = `${SITE}/#/r/${token}`
    const text = `Hi ${first}! 👑 Thanks for registering with ${shop?.name ?? 'us'}. This message is private, just you and us.\n\nTap your link to add your name, email, phone and shipping address, so your orders can ship to you:\n${link}\n\nIt takes about a minute. Only ${shop?.name ?? 'this shop'} sees what you type.`

    const row = {
      shop_id: live.shop_id, live_id, page_id: stage.fb_page_id, comment_id, token,
      fb_user_id: c.from?.id ?? null, fb_name: c.from?.name ?? null, step: 'sent', error: null, updated_at: new Date().toISOString(),
    }
    const sr = await fetch(`${GRAPH}/${stage.fb_page_id}/messages?access_token=${encodeURIComponent(tok.page_token)}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ recipient: { comment_id }, message: { text } }),
    })
    const s = await sr.json().catch(() => ({}))
    if (!sr.ok || s.error) {
      const err = friendly(s.error?.message ?? `Facebook error ${sr.status}`)
      await admin.from('fb_registrations').upsert({ ...row, step: 'failed', error: err }, { onConflict: 'comment_id' })
      return reply({ error: err }, 502)
    }
    await admin.from('fb_registrations').upsert({ ...row, psid: s.recipient_id ?? null, step: 'link' }, { onConflict: 'comment_id' })
    const replied = await publicReply(admin, comment_id, tok.page_token, stageId, `💌 Hi ${first}! Check your messages: we just sent you a private link to set up your account.`)
    return reply({ ok: true, status: 'sent', replied })
  } catch (e) {
    return reply({ error: (e as Error).message }, 500)
  }
})
