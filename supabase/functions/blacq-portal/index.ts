// blacq-portal: our own invite-only sign-in for the VIP Blacq Access page on dynamicdazzle.com (Logan, 2026-12-11).
//
// Works like GoDaddy's "Account sign in" (Email, Password, Sign in, Reset password) but there is NO sign-up.
// Only shoppers whose Blacq application Logan approved (037 blacq_applications.status = 'approved') get in:
//   1. Logan taps Send VIP invite in the app. The email's button opens the VIP page with a one-time key.
//   2. The member creates a password there and is signed in.
//   3. Next time: email + password. "Reset password" emails a fresh one-time key (30 minutes).
// A signed-in browser stays signed in for 30 days.
//
// Actions (POST JSON):
//   { action: 'sign_in', email, password }    -> { session, first_name }
//   { action: 'request_link', email }         Reset password; always answers the same way (never says who is a member)
//   { action: 'check_key', key }              is this one-time key still good? -> { first_name, invite }
//   { action: 'set_password', key, password } uses the key, saves the password -> { session, first_name }
//   { action: 'content', session }            signed-in member -> { first_name, content, store }
//   { action: 'claim', session, id, qty, note } VIP store: hold a piece for the member (040 vip_claim) and email LaVerne
//   { action: 'sign_out', session }
//   { action: 'invite', id }                  platform owner only (Authorization: Bearer <their app session JWT>)
//   { action: 'preview_link' }                platform owner only -> { url } that opens the lounge in preview mode
//   { action: 'preview', key }                preview link -> { session } (12 hours; view only, claims are blocked)
// Preview keys and sessions are HMAC-signed with the service key (no table needed): 'pv.' + expiry + '.' + signature.
//
// Deploy with Verify JWT OFF (the website calls it without a Supabase session). Secrets: RESEND_API_KEY.
// VIP store (Logan, 2026-12-11): pieces switched to the "VIP store" sales channel in NovaScan (040 vip_store_items,
// owned by the shop sync work) show only here, behind the sign-in. Members tap Claim this piece: the stock is held
// as an open NovaScan order and LaVerne gets an email to invoice them.
// Tables: supabase/037, 038, 039, 040. Keys and sessions are stored as SHA-256 hashes, passwords as PBKDF2 hashes.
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
const LAVERNE = 'LaVerne_q@hotmail.com'
const COMING_SOON = 'https://raw.githubusercontent.com/logan-hills/basement-inventory/9eaee8dda72c6d89e9e185ff329d54aabfe048d8/public/coming-soon.jpg'
const money = (cents: number) => '$' + (cents / 100).toFixed(2)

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

const ITER = 150000
const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b))
async function pbkdf2(password: string, salt: Uint8Array, iterations: number) {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, k, 256)
  return b64(new Uint8Array(bits))
}
function sameText(a: string, b: string) {
  if (a.length !== b.length) return false
  let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return d === 0
}
function passwordProblem(p: string) {
  if (p.length < 8) return 'Please use at least 8 characters for your password.'
  if (p.length > 200) return 'That password is too long.'
  return ''
}

async function hmac(text: string) {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode('blacq-preview:' + SERVICE_KEY), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(text)))
  return btoa(String.fromCharCode(...sig)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
async function makePreview(kind: 'key' | 'ses', ms: number) {
  const exp = String(Date.now() + ms)
  return `pv.${kind}.${exp}.${await hmac(kind + exp)}`
}
async function checkPreview(t: unknown, kind: 'key' | 'ses') {
  if (typeof t !== 'string' || !t.startsWith(`pv.${kind}.`) || t.length > 200) return false
  const [, k, exp, sig] = t.split('.')
  return Number(exp) > Date.now() && sameText(sig ?? '', await hmac(k + exp))
}

type App = { id: string; first_name: string; last_name: string; email: string; status: string }

async function sendLink(to: string, firstName: string, url: string, invite: boolean) {
  if (!RESEND_KEY) return false
  const title = invite ? 'Welcome to Blacq Access' : 'Reset your Blacq Access password'
  const intro = invite
    ? `You're in! You've been chosen as one of our top shoppers for <b>Blacq Access</b>: custom pricing, private offers, first looks at new arrivals and a members-only coupon every quarter. Tap the button to create your password and step inside.`
    : `Someone (hopefully you) asked to reset the password for your Blacq Access membership. Tap the button to choose a new one.`
  const html = `<div style="background:#000;padding:24px 12px;font-family:Georgia,'Times New Roman',serif">
  <div style="max-width:560px;margin:auto;background:#0B0B0B;color:#F6F1E4;border:1px solid #3A3220;border-radius:18px;padding:30px 26px">
    <div style="color:#22B074;letter-spacing:3px;font-size:13px;font-family:Arial,sans-serif;font-weight:bold">VIP BLACQ ACCESS</div>
    <h1 style="color:#E2BE5A;font-size:28px;margin:8px 0 14px">${title}</h1>
    <p style="font-size:19px;line-height:1.55;margin:0 0 14px;font-family:Arial,sans-serif">Hi ${esc(firstName)},</p>
    <p style="font-size:19px;line-height:1.55;margin:0 0 22px;font-family:Arial,sans-serif">${intro}</p>
    <p style="margin:0 0 22px"><a href="${url}" style="display:inline-block;background:#E2BE5A;color:#1B1405;text-decoration:none;font-family:Arial,sans-serif;font-weight:bold;font-size:20px;padding:16px 28px;border-radius:14px">${invite ? 'Create my password' : 'Choose a new password'}</a></p>
    <p style="font-size:16px;line-height:1.5;color:#CFC5AE;margin:0 0 8px;font-family:Arial,sans-serif">This button works once and ${invite ? `is good for ${INVITE_DAYS} days` : `is good for ${LINK_MINUTES} minutes`}. After that, sign in any time at dynamicdazzle.com/vip-blacq-access with this email and your password. Forgot it? Tap "Reset password" there.</p>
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

async function sendMail(to: string, subject: string, html: string) {
  if (!RESEND_KEY) return false
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST', headers: { Authorization: `Bearer ${RESEND_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: 'Dynamic Dazzle: The Basement <hello@dynamicdazzle.com>', to: [to], subject, html }),
  }).catch(() => null)
  return !!res?.ok
}
const box = (inner: string) => `<div style="background:#000;padding:24px 12px;font-family:Arial,sans-serif"><div style="max-width:560px;margin:auto;background:#0B0B0B;color:#F6F1E4;border:1px solid #3A3220;border-radius:18px;padding:28px 24px;font-size:18px;line-height:1.55">${inner}<p style="color:#E2BE5A;margin:18px 0 0;font-family:Georgia,serif">Dynamic Dazzle: The Basement</p><p style="color:#8f876f;margin:6px 0 0;font-size:13px">930 North 4th Street, Allentown, PA</p></div></div>`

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

  // VIP store pieces (040). Photos live in the private item-photos bucket, so each gets a short-lived signed link.
  async function vipStore() {
    const { data, error } = await db.rpc('vip_store_items')
    if (error || !Array.isArray(data)) return []
    const rows = data.slice(0, 200) as { id: string; title: string; description: string | null; category: string | null; price_cents: number; photo_path: string | null; qty_available: number }[]
    const paths = rows.map(r => r.photo_path).filter((x): x is string => !!x)
    const signed: Record<string, string> = {}
    if (paths.length) {
      const { data: urls } = await db.storage.from('item-photos').createSignedUrls(paths, 6 * 3600)
      for (const u of urls ?? []) if (u.path && u.signedUrl) signed[u.path] = u.signedUrl
    }
    return rows.map(r => ({ id: r.id, title: r.title, description: r.description ?? '', category: r.category ?? '', price: money(r.price_cents ?? 0),
      qty: Math.max(0, r.qty_available ?? 0), photo: (r.photo_path && signed[r.photo_path]) || COMING_SOON }))
  }

  async function startSession(a: App) {
    const session = newToken()
    await db.from('blacq_tokens').insert({ application_id: a.id, kind: 'session', token_hash: await hash(session), expires_at: new Date(Date.now() + SESSION_DAYS * 86400e3).toISOString() })
    await db.from('blacq_applications').update({ last_sign_in_at: new Date().toISOString() }).eq('id', a.id)
    await db.from('blacq_tokens').delete().eq('application_id', a.id).lt('expires_at', new Date().toISOString())   // tidy up old ones
    return { session, first_name: a.first_name }
  }

  try {
    if (action === 'sign_in') {
      const email = String(body.email ?? '').trim().toLowerCase()
      const password = String(body.password ?? '')
      const bad = { ok: false, error: "That email and password don't match. First time here? Use the button in your invite email. Forgot your password? Tap Reset password." }
      if (!email || !password || email.length > 200 || password.length > 200) return json(bad)
      const { data: a } = await db.from('blacq_applications').select('id, first_name, last_name, email, status').eq('email', email).maybeSingle()
      const { data: pw } = a ? await db.from('blacq_passwords').select('hash, salt, iterations, failed_count, locked_until').eq('application_id', a.id).maybeSingle() : { data: null }
      if (!a || !pw) { await pbkdf2(password, new Uint8Array(16), ITER); return json(bad) }   // same work either way
      if (pw.locked_until && new Date(pw.locked_until) > new Date())
        return json({ ok: false, error: 'Too many tries. For your safety, sign-in is paused for 15 minutes. You can tap Reset password to choose a new one.' })
      const salt = Uint8Array.from(atob(pw.salt), c => c.charCodeAt(0))
      if (!sameText(await pbkdf2(password, salt, pw.iterations), pw.hash)) {
        const fails = pw.failed_count + 1
        await db.from('blacq_passwords').update({ failed_count: fails >= 5 ? 0 : fails, locked_until: fails >= 5 ? new Date(Date.now() + 15 * 60e3).toISOString() : null }).eq('application_id', a.id)
        return json(bad)
      }
      if (a.status !== 'approved') return json({ ok: false, error: 'This membership isn\'t active right now. Please message Dynamic Dazzle Bargain Basement on Messenger.' })
      if (pw.failed_count || pw.locked_until) await db.from('blacq_passwords').update({ failed_count: 0, locked_until: null }).eq('application_id', a.id)
      return json({ ok: true, ...(await startSession(a as App)) })
    }

    if (action === 'request_link') {
      const email = String(body.email ?? '').trim().toLowerCase()
      const same = { ok: true, message: "If that email belongs to a Blacq Access member, a reset link is on its way. Check your inbox (and spam) in a minute." }
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.length > 200) return json({ ok: false, error: 'Please type the email address you applied with.' })
      const { data: a } = await db.from('blacq_applications').select('id, first_name, last_name, email, status').eq('email', email).maybeSingle()
      if (!a || a.status !== 'approved') return json(same)
      // At most one email a minute and five an hour per member, so nobody can flood a member's inbox.
      const { data: recent } = await db.from('blacq_tokens').select('created_at').eq('application_id', a.id).eq('kind', 'link')
        .gte('created_at', new Date(Date.now() - 3600e3).toISOString())
      if ((recent ?? []).length >= 5 || (recent ?? []).some(r => Date.now() - new Date(r.created_at).getTime() < 60e3)) return json(same)
      await makeLink(a as App, false)
      return json(same)
    }

    if (action === 'check_key' || action === 'set_password') {
      const key = String(body.key ?? '')
      const bad = { ok: false, expired: true, error: 'That link has expired or was already used. Tap Reset password and we\'ll email you a fresh one.' }
      if (key.length < 20 || key.length > 200) return json(bad)
      const { data: t } = await db.from('blacq_tokens').select('id, application_id, created_at, expires_at, used_at')
        .eq('token_hash', await hash(key)).eq('kind', 'link').maybeSingle()
      if (!t || t.used_at || new Date(t.expires_at) < new Date()) return json(bad)
      const { data: a } = await db.from('blacq_applications').select('id, first_name, last_name, email, status').eq('id', t.application_id).maybeSingle()
      if (!a || a.status !== 'approved') return json({ ok: false, error: 'This membership isn\'t active right now. Please message Dynamic Dazzle Bargain Basement on Messenger.' })
      const { data: has } = await db.from('blacq_passwords').select('application_id').eq('application_id', a.id).maybeSingle()
      if (action === 'check_key') return json({ ok: true, first_name: a.first_name, email: a.email, firstTime: !has })
      const password = String(body.password ?? '')
      const problem = passwordProblem(password)
      if (problem) return json({ ok: false, error: problem })
      // Use the key up first, so it can't be used twice even if two requests race.
      const { data: used } = await db.from('blacq_tokens').update({ used_at: new Date().toISOString() }).eq('id', t.id).is('used_at', null).select('id')
      if (!used?.length) return json(bad)
      const salt = new Uint8Array(16); crypto.getRandomValues(salt)
      const { error } = await db.from('blacq_passwords').upsert({ application_id: a.id, hash: await pbkdf2(password, salt, ITER), salt: b64(salt), iterations: ITER, failed_count: 0, locked_until: null, updated_at: new Date().toISOString() })
      if (error) throw new Error(error.message)
      // A new password signs every other browser out.
      await db.from('blacq_tokens').delete().eq('application_id', a.id).eq('kind', 'session')
      await db.from('blacq_applications').update({ password_set_at: new Date().toISOString() }).eq('id', a.id)
      return json({ ok: true, ...(await startSession(a as App)) })
    }

    if (action === 'preview') {
      if (!(await checkPreview(body.key, 'key'))) return json({ ok: false, expired: true, error: 'That preview link has expired. Open a fresh one from the app: Menu > VIP Blacq members > Preview the members lounge.' })
      return json({ ok: true, session: await makePreview('ses', 12 * 3600e3), first_name: 'Preview' })
    }

    if (action === 'content' && await checkPreview(body.session, 'ses')) {
      const { data: c } = await db.from('blacq_content').select('welcome, coupon_code, coupon_note, deals, updated_at').eq('id', 1).maybeSingle()
      return json({ ok: true, preview: true, first_name: 'Queen', last_name: 'Preview', content: c ?? {}, store: await vipStore() })
    }
    if (action === 'claim' && await checkPreview(body.session, 'ses'))
      return json({ ok: false, error: 'Preview mode: this is what members see. Members tap Claim it here to hold a piece.' })

    if (action === 'content') {
      const a = await memberFor(body.session)
      if (!a) return json({ ok: false, signedOut: true })
      const { data: c } = await db.from('blacq_content').select('welcome, coupon_code, coupon_note, deals, updated_at').eq('id', 1).maybeSingle()
      return json({ ok: true, first_name: a.first_name, last_name: a.last_name, content: c ?? {}, store: await vipStore() })
    }

    if (action === 'claim') {
      const a = await memberFor(body.session)
      if (!a) return json({ ok: false, signedOut: true })
      const id = String(body.id ?? '')
      const qty = Math.min(5, Math.max(1, Math.floor(Number(body.qty) || 1)))
      const note = String(body.note ?? '').trim().slice(0, 500) || null
      if (!/^[0-9a-f-]{36}$/i.test(id)) return json({ ok: false, error: 'That piece could not be found.' })
      const { data: full } = await db.from('blacq_applications').select('phone, address1, address2, city, state, zip, facebook_name').eq('id', a.id).maybeSingle()
      const { data, error } = await db.rpc('vip_claim', { p_variant: id, p_qty: qty, p_name: `${a.first_name} ${a.last_name}`, p_email: a.email, p_phone: full?.phone ?? null, p_note: note })
      if (error) {
        if (/sold_out/.test(error.message)) return json({ ok: false, soldOut: true, error: 'So sorry, someone just claimed the last one.' })
        if (/not_vip/.test(error.message)) return json({ ok: false, error: 'That piece is no longer in the VIP store.' })
        throw new Error(error.message)
      }
      const o = (Array.isArray(data) ? data[0] : data) as { order_code: string; title: string; qty: number; price: number }
      const total = '$' + (Number(o.price ?? 0) * Number(o.qty ?? qty)).toFixed(2)
      const addr = full ? [full.address1, full.address2, `${full.city}, ${full.state} ${full.zip}`].filter(Boolean).map(esc).join('<br>') : ''
      await sendMail(LAVERNE, `VIP claim ${o.order_code}: ${o.title} for ${a.first_name} ${a.last_name}`, box(`
        <div style="color:#22B074;letter-spacing:3px;font-size:13px;font-weight:bold">VIP STORE CLAIM</div>
        <h1 style="color:#E2BE5A;font-size:24px;margin:8px 0 14px;font-family:Georgia,serif">${esc(o.title)} x ${o.qty}</h1>
        <p style="margin:0 0 12px">A Blacq Access member claimed this piece. It is held in NovaScan as order <b>${esc(o.order_code)}</b>. Please send the member an invoice for <b>${total}</b> plus shipping.</p>
        <p style="margin:0 0 4px"><b>${esc(a.first_name)} ${esc(a.last_name)}</b>${full?.facebook_name ? ` (shops as ${esc(full.facebook_name)})` : ''}</p>
        <p style="margin:0 0 4px">${esc(a.email)}${full?.phone ? ` · ${esc(full.phone)}` : ''}</p>
        <p style="margin:0 0 12px">${addr}</p>
        ${note ? `<p style="margin:0;color:#CFC5AE">Member note: ${esc(note)}</p>` : ''}`))
      await sendMail(a.email, `It's yours: ${o.title}`, box(`
        <div style="color:#22B074;letter-spacing:3px;font-size:13px;font-weight:bold">VIP BLACQ ACCESS</div>
        <h1 style="color:#E2BE5A;font-size:26px;margin:8px 0 14px;font-family:Georgia,serif">It's held for you!</h1>
        <p style="margin:0 0 12px">Hi ${esc(a.first_name)}, you claimed <b>${esc(o.title)}</b> (${o.qty}) from the VIP store. We're holding it for you as order <b>${esc(o.order_code)}</b>.</p>
        <p style="margin:0">Watch your email: we'll send your invoice (${total} plus shipping) shortly. Questions? Message Dynamic Dazzle Bargain Basement on Messenger.</p>`))
      return json({ ok: true, order_code: o.order_code, title: o.title, qty: o.qty, total })
    }

    if (action === 'sign_out') {
      if (typeof body.session === 'string') await db.from('blacq_tokens').delete().eq('token_hash', await hash(body.session)).eq('kind', 'session')
      return json({ ok: true })
    }

    if (action === 'preview_link') {
      const jwt = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '')
      const asUser = createClient(URL_, ANON_KEY, { global: { headers: { Authorization: `Bearer ${jwt}` } }, auth: { persistSession: false } })
      const { data: owner } = await asUser.rpc('is_platform_owner')
      if (owner !== true) return json({ ok: false, error: 'Only the platform owner can preview the members lounge.' }, 403)
      return json({ ok: true, url: `${PORTAL}?preview=${encodeURIComponent(await makePreview('key', 10 * 60e3))}` })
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
