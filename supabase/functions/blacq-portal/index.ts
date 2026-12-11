// blacq-portal: our own invite-only sign-in for the VIP Blacq Access page on dynamicdazzle.com (Logan, 2026-12-11).
//
// There is no sign-up. Only shoppers whose Blacq application Logan approved (037 blacq_applications.status =
// 'approved') can get in. They type their email on the VIP page and we email them a one-time sign-in link from
// hello@dynamicdazzle.com. The link signs that browser in for 30 days. Logan can also send the first link as a
// welcome invite from the app (VIP Blacq members > Send VIP invite).
//
// Actions (POST JSON):
//   { action: 'request_link', email }        anyone; always answers the same way, so it never says who is a member
//   { action: 'redeem', key }                 one-time link -> { session, first_name }
//   { action: 'content', session }            signed-in member -> { first_name, content }
//   { action: 'sign_out', session }
//   { action: 'invite', id }                  platform owner only (Authorization: Bearer <their app session JWT>)
//
// Deploy with Verify JWT OFF (the website calls it without a Supabase session). Secrets: RESEND_API_KEY.
// Tables: supabase/037_blacq_members.sql, supabase/038_blacq_portal.sql. Tokens are stored as SHA-256 hashes.
import { createClient } from 'npm:@supabase/supabase-js@2'

function envKey(legacy: string, modern: string) {
  const v = Deno.env.get(legacy)
  if (v) return v
  try { const o = JSON.parse(Deno.env.get(modern) ?? '{}'); return (o.default ?? Object.values(o)[0]) as string } catch { return '' }
}
const URL_ = Deno.env.get('SUPABASE_URL')!
const SERVICE_KEY = envKey('SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_SECRET_KEYS')
const ANON_KEY = envKey('SUPABASE_ANON_KEY', 'SUPABASE_PUBLISHABLE_KEYS')
const RESEND_KEY = Deno.env.get('RESEND_API_KEY') ?? ''
const PORTAL = 'https://dynamicdazzle.com/vip-blacq-access'
const LINK_MINUTES = 30          // a sign-in link from the VIP page
const INVITE_DAYS = 7            // the welcome invite Logan sends from the app
const SESSION_DAYS = 30

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' }
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })
const esc = (t: unknown) => String(t ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' } as Record<string, string>)[c])

function newToken() {
  const b = new Uint8Array(32); crypto.getRandomValues(b)
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
async function hash(t: string) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t))
  return Array.from(new Uint8Array(d)).map(x => x.toString(16).padStart(2, '0')).join('')
}

type App = { id: string; first_name: string; last_name: string; email: string; status: string }

async function sendLink(to: string, firstName: string, url: string, invite: boolean) {
  if (!RESEND_KEY) return false
  const title = invite ? 'Welcome to Blacq Access' : 'Your Blacq Access sign-in link'
  const intro = invite
    ? `You're in! You've been chosen as one of our top shoppers for <b>Blacq Access</b>: custom pricing, private offers, first looks at new arrivals and a members-only coupon every quarter.`
    : `Here's your link to sign in to the Blacq Access members lounge.`
  const html = `<div style="background:#000;padding:24px 12px;font-family:Georgia,'Times New Roman',serif">
  <div style="max-width:560px;margin:auto;background:#0B0B0B;color:#F6F1E4;border:1px solid #3A3220;border-radius:18px;padding:30px 26px">
    <div style="color:#22B074;letter-spacing:3px;font-size:13px;font-family:Arial,sans-serif;font-weight:bold">VIP BLACQ ACCESS</div>
    <h1 style="color:#E2BE5A;font-size:28px;margin:8px 0 14px">${title}</h1>
    <p style="font-size:19px;line-height:1.55;margin:0 0 14px;font-family:Arial,sans-serif">Hi ${esc(firstName)},</p>
    <p style="font-size:19px;line-height:1.55;margin:0 0 22px;font-family:Arial,sans-serif">${intro}</p>
    <p style="margin:0 0 22px"><a href="${url}" style="display:inline-block;background:#E2BE5A;color:#1B1405;text-decoration:none;font-family:Arial,sans-serif;font-weight:bold;font-size:20px;padding:16px 28px;border-radius:14px">Enter Blacq Access</a></p>
    <p style="font-size:16px;line-height:1.5;color:#CFC5AE;margin:0 0 8px;font-family:Arial,sans-serif">This button works once and ${invite ? `is good for ${INVITE_DAYS} days` : `is good for ${LINK_MINUTES} minutes`}. After that, go to dynamicdazzle.com/vip-blacq-access, type this email address and we'll send a fresh one. No password needed.</p>
    <p style="font-size:16px;line-height:1.5;color:#CFC5AE;margin:0 0 18px;font-family:Arial,sans-serif">Didn't ask for this? You can ignore this email.</p>
    <p style="color:#E2BE5A;margin:0;font-size:18px">Dynamic Dazzle: The Basement</p>
    <p style="color:#8f876f;margin:6px 0 0;font-size:13px;font-family:Arial,sans-serif">930 North 4th Street, Allentown, PA</p>
  </div></div>`
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST', headers: { Authorization: `Bearer ${RESEND_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: 'Dynamic Dazzle: The Basement <hello@dynamicdazzle.com>', to: [to], subject: title, html }),
  }).catch(() => null)
  return !!res?.ok
}

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json({ ok: false, error: 'POST only' }, 405)
  const body = await req.json().catch(() => ({})) as Record<string, unknown>
  const db = createClient(URL_, SERVICE_KEY, { auth: { persistSession: false } })
  const action = String(body.action ?? '')

  // A member (approved application) for a session token, or null.
  async function memberFor(session: unknown): Promise<App | null> {
    if (typeof session !== 'string' || session.length < 20 || session.length > 200) return null
    const { data: t } = await db.from('blacq_tokens').select('application_id, expires_at')
      .eq('token_hash', await hash(session)).eq('kind', 'session').maybeSingle()
    if (!t || new Date(t.expires_at) < new Date()) return null
    const { data: a } = await db.from('blacq_applications').select('id, first_name, last_name, email, status').eq('id', t.application_id).maybeSingle()
    return a && a.status === 'approved' ? a as App : null
  }

  async function makeLink(a: App, invite: boolean) {
    const key = newToken()
    const ms = invite ? INVITE_DAYS * 86400e3 : LINK_MINUTES * 60e3
    const { error } = await db.from('blacq_tokens').insert({ application_id: a.id, kind: 'link', token_hash: await hash(key), expires_at: new Date(Date.now() + ms).toISOString() })
    if (error) throw new Error(error.message)
    return sendLink(a.email, a.first_name, `${PORTAL}?key=${encodeURIComponent(key)}`, invite)
  }

  try {
    if (action === 'request_link') {
      const email = String(body.email ?? '').trim().toLowerCase()
      const same = { ok: true, message: "If that email belongs to a Blacq Access member, a sign-in link is on its way. Check your inbox (and spam) in a minute." }
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.length > 200) return json({ ok: false, error: 'Please type the email address you applied with.' })
      const { data: a } = await db.from('blacq_applications').select('id, first_name, last_name, email, status').eq('email', email).maybeSingle()
      if (!a || a.status !== 'approved') return json(same)
      // At most one link a minute and five an hour per member, so nobody can flood a member's inbox.
      const { data: recent } = await db.from('blacq_tokens').select('created_at').eq('application_id', a.id).eq('kind', 'link')
        .gte('created_at', new Date(Date.now() - 3600e3).toISOString())
      if ((recent ?? []).length >= 5 || (recent ?? []).some(r => Date.now() - new Date(r.created_at).getTime() < 60e3)) return json(same)
      await makeLink(a as App, false)
      return json(same)
    }

    if (action === 'redeem') {
      const key = String(body.key ?? '')
      const bad = { ok: false, error: 'That sign-in link has expired or was already used. Type your email below and we\'ll send a fresh one.' }
      if (key.length < 20 || key.length > 200) return json(bad)
      const { data: t } = await db.from('blacq_tokens').select('id, application_id, expires_at, used_at')
        .eq('token_hash', await hash(key)).eq('kind', 'link').maybeSingle()
      if (!t || t.used_at || new Date(t.expires_at) < new Date()) return json(bad)
      // Use it up first, so the same link can't sign in twice even if two requests race.
      const { data: used } = await db.from('blacq_tokens').update({ used_at: new Date().toISOString() }).eq('id', t.id).is('used_at', null).select('id')
      if (!used?.length) return json(bad)
      const { data: a } = await db.from('blacq_applications').select('id, first_name, last_name, email, status').eq('id', t.application_id).maybeSingle()
      if (!a || a.status !== 'approved') return json({ ok: false, error: 'This membership isn\'t active right now. Please message Dynamic Dazzle Bargain Basement on Messenger.' })
      const session = newToken()
      await db.from('blacq_tokens').insert({ application_id: a.id, kind: 'session', token_hash: await hash(session), expires_at: new Date(Date.now() + SESSION_DAYS * 86400e3).toISOString() })
      await db.from('blacq_applications').update({ last_sign_in_at: new Date().toISOString() }).eq('id', a.id)
      // Tidy up: expired links and sessions for this member.
      await db.from('blacq_tokens').delete().eq('application_id', a.id).lt('expires_at', new Date().toISOString())
      return json({ ok: true, session, first_name: a.first_name })
    }

    if (action === 'content') {
      const a = await memberFor(body.session)
      if (!a) return json({ ok: false, signedOut: true })
      const { data: c } = await db.from('blacq_content').select('welcome, coupon_code, coupon_note, deals, updated_at').eq('id', 1).maybeSingle()
      return json({ ok: true, first_name: a.first_name, last_name: a.last_name, content: c ?? {} })
    }

    if (action === 'sign_out') {
      if (typeof body.session === 'string') await db.from('blacq_tokens').delete().eq('token_hash', await hash(body.session)).eq('kind', 'session')
      return json({ ok: true })
    }

    if (action === 'invite') {
      // Only the platform owner, signed in to the app, can invite.
      const jwt = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '')
      const asUser = createClient(URL_, ANON_KEY, { global: { headers: { Authorization: `Bearer ${jwt}` } }, auth: { persistSession: false } })
      const { data: owner } = await asUser.rpc('is_platform_owner')
      if (owner !== true) return json({ ok: false, error: 'Only the platform owner can send VIP invites.' }, 403)
      const { data: a } = await db.from('blacq_applications').select('id, first_name, last_name, email, status').eq('id', String(body.id ?? '')).maybeSingle()
      if (!a) return json({ ok: false, error: 'Application not found.' })
      if (a.status !== 'approved') return json({ ok: false, error: 'Approve this application first, then send the invite.' })
      const sent = await makeLink(a as App, true)
      if (!sent) return json({ ok: false, error: 'The invite email could not be sent. Please try again in a minute.' })
      await db.from('blacq_applications').update({ invited_at: new Date().toISOString() }).eq('id', a.id)
      return json({ ok: true })
    }

    return json({ ok: false, error: 'Unknown action' }, 400)
  } catch (e) {
    return json({ ok: false, error: 'Something went wrong. Please try again in a minute.', detail: String((e as Error).message ?? e).slice(0, 200) })
  }
})
