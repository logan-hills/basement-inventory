// Facebook calls this when someone messages the Page in Messenger. It ONLY answers people who are in the
// middle of registering (they commented REGISTER on a live in the last 24 hours). Every other message is
// left alone, so the Page's normal Messenger chats with customers are never touched.
//
// The conversation: full name -> email -> phone -> "Is this right?" (Yes / Fix something) -> saved as a customer.
// Typing STOP at any point ends it.
//
// Setup (once): deploy with "Verify JWT" OFF (Facebook can't sign in). In the Meta app: Webhooks > Page >
// callback URL https://<project>.supabase.co/functions/v1/messenger-webhook, verify token below, and
// subscribe to "messages" and "messaging_postbacks". Every POST is checked against FB_APP_SECRET.
import { createClient } from 'npm:@supabase/supabase-js@2'

function envKey(legacy: string, modern: string) {
  const v = Deno.env.get(legacy)
  if (v) return v
  try { const o = JSON.parse(Deno.env.get(modern) ?? '{}'); return (o.default ?? Object.values(o)[0]) as string } catch { return '' }
}
const SERVICE_KEY = envKey('SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_SECRET_KEYS')
const GRAPH = 'https://graph.facebook.com/v21.0'

// Not a secret: it only lets Facebook confirm it found the right address. Every real message is
// checked with the app secret's signature instead.
const VERIFY_TOKEN = Deno.env.get('MESSENGER_VERIFY_TOKEN') || 'dazzle-warehouse-register'

const enc = new TextEncoder()
async function validSignature(raw: string, header: string | null) {
  const secret = Deno.env.get('FB_APP_SECRET')
  if (!secret || !header?.startsWith('sha256=')) return false
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(raw)))
  const hex = [...sig].map(b => b.toString(16).padStart(2, '0')).join('')
  const given = header.slice(7)
  if (given.length !== hex.length) return false
  let diff = 0
  for (let i = 0; i < hex.length; i++) diff |= hex.charCodeAt(i) ^ given.charCodeAt(i)
  return diff === 0
}

// ---- The conversation (plain logic) ----
type Reg = { id: string; shop_id: string; page_id: string; psid: string; step: string; name: string | null; email: string | null; phone: string | null; fb_user_id: string | null; fb_name: string | null }
type Out = { text: string; quick?: { title: string; payload: string }[] }

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/
export function cleanPhone(t: string) {
  let d = t.replace(/\D/g, '')
  if (d.length === 11 && d.startsWith('1')) d = d.slice(1)
  return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : null
}
const cleanName = (t: string) => t.trim().replace(/\s+/g, ' ').replace(/^(my name is|i am|i'm|it's|its)\s+/i, '')
const summary = (r: Pick<Reg, 'name' | 'email' | 'phone'>) =>
  `Here is what I have:\n\n👤 Name: ${r.name}\n✉️ Email: ${r.email}\n📞 Phone: ${r.phone}\n\nIs this right?`
const CONFIRM: Out['quick'] = [{ title: '✅ Yes, that\'s right', payload: 'YES' }, { title: '✏️ Fix something', payload: 'FIX' }]
const WHICH: Out['quick'] = [{ title: 'Name', payload: 'FIX_NAME' }, { title: 'Email', payload: 'FIX_EMAIL' }, { title: 'Phone', payload: 'FIX_PHONE' }]
const ASK = {
  name: 'What is your full name? (first and last)',
  email: 'What email should your invoices go to?',
  phone: 'And the best phone number to reach you?',
}

/** Given the current step and what they typed (or tapped), returns the changes to save and what to say. */
export function nextStep(r: Reg, text: string, payload: string | null): { patch: Partial<Reg>; say: Out[]; finish?: boolean } {
  const t = text.trim()
  const p = (payload ?? '').toUpperCase()
  if (/^(stop|cancel|quit)$/i.test(t) || p === 'STOP') return { patch: { step: 'stopped' }, say: [{ text: 'No problem, I stopped. Comment REGISTER on any live to start again. 💛' }] }
  const fixing = r.step.startsWith('fix_')
  const field = fixing ? r.step.slice(4) : r.step
  const afterSave = (patch: Partial<Reg>, next: 'email' | 'phone'): { patch: Partial<Reg>; say: Out[] } => {
    const merged = { ...r, ...patch }
    if (fixing) return { patch: { ...patch, step: 'confirm' }, say: [{ text: summary(merged), quick: CONFIRM }] }
    return { patch: { ...patch, step: next }, say: [{ text: ASK[next] }] }
  }
  switch (field) {
    case 'name': {
      const n = cleanName(t)
      if (n.length < 2 || !/[a-z]/i.test(n) || n.length > 80) return { patch: {}, say: [{ text: `Sorry, I didn't catch that. ${ASK.name}` }] }
      return afterSave({ name: n }, 'email')
    }
    case 'email': {
      const e = t.toLowerCase().replace(/\s+/g, '')
      if (!EMAIL.test(e)) return { patch: {}, say: [{ text: 'Hmm, that doesn\'t look like an email. Please type it like name@gmail.com' }] }
      return afterSave({ email: e }, 'phone')
    }
    case 'phone': {
      const ph = cleanPhone(t)
      if (!ph) return { patch: {}, say: [{ text: 'Please type a 10-digit phone number, like 555 123 4567' }] }
      const merged = { ...r, phone: ph }
      return { patch: { phone: ph, step: 'confirm' }, say: [{ text: summary(merged), quick: CONFIRM }] }
    }
    case 'confirm': {
      if (p === 'YES' || /^(y|yes|yeah|yep|yes ma'?am|correct|right|that'?s right|ok|okay)\b/i.test(t))
        return { patch: { step: 'done' }, finish: true, say: [{ text: `You're all set, ${String(r.name).split(' ')[0]}! 🎉 You're registered, so your invoices will find you. Now go claim your favorites on the live. 💛` }] }
      if (p === 'FIX' || /^(n|no|nope|fix|change|wrong)\b/i.test(t)) return { patch: { step: 'fix' }, say: [{ text: 'Which one should I fix?', quick: WHICH }] }
      return { patch: {}, say: [{ text: summary(r), quick: CONFIRM }] }
    }
    case 'fix': {
      const which = p.startsWith('FIX_') ? p.slice(4).toLowerCase() : /name/i.test(t) ? 'name' : /mail/i.test(t) ? 'email' : /phone|number/i.test(t) ? 'phone' : ''
      if (which === 'name' || which === 'email' || which === 'phone') return { patch: { step: `fix_${which}` }, say: [{ text: ASK[which] }] }
      return { patch: {}, say: [{ text: 'Which one should I fix?', quick: WHICH }] }
    }
  }
  return { patch: {}, say: [] }
}

// ---- Facebook plumbing ----
async function send(pageId: string, token: string, psid: string, out: Out) {
  const message: Record<string, unknown> = { text: out.text }
  if (out.quick) message.quick_replies = out.quick.map(q => ({ content_type: 'text', title: q.title, payload: q.payload }))
  const r = await fetch(`${GRAPH}/${pageId}/messages?access_token=${encodeURIComponent(token)}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ recipient: { id: psid }, messaging_type: 'RESPONSE', message }),
  })
  if (!r.ok) console.error('send failed', r.status, await r.text().catch(() => ''))
}

Deno.serve(async req => {
  const u = new URL(req.url)
  if (req.method === 'GET') {
    if (u.searchParams.get('hub.mode') === 'subscribe' && u.searchParams.get('hub.verify_token') === VERIFY_TOKEN)
      return new Response(u.searchParams.get('hub.challenge') ?? '', { status: 200 })
    return new Response('Forbidden', { status: 403 })
  }
  if (req.method !== 'POST') return new Response('ok')

  const raw = await req.text()
  if (!(await validSignature(raw, req.headers.get('x-hub-signature-256')))) return new Response('Bad signature', { status: 401 })
  const body = JSON.parse(raw || '{}')
  if (body.object !== 'page') return new Response('ok')

  const admin = createClient(Deno.env.get('SUPABASE_URL')!, SERVICE_KEY)
  const tokens = new Map<string, string | null>()
  const pageToken = async (pageId: string) => {
    if (!tokens.has(pageId)) {
      const { data: st } = await admin.from('stages').select('id').eq('fb_page_id', pageId)
      let tok: string | null = null
      for (const s of st ?? []) {
        const { data } = await admin.from('stage_page_tokens').select('page_token').eq('stage_id', s.id).maybeSingle()
        if (data?.page_token) { tok = data.page_token; break }
      }
      tokens.set(pageId, tok)
    }
    return tokens.get(pageId) ?? null
  }

  for (const entry of body.entry ?? []) {
    for (const ev of entry.messaging ?? []) {
      try {
        const pageId = String(ev.recipient?.id ?? entry.id ?? '')
        const psid = String(ev.sender?.id ?? '')
        if (!pageId || !psid || ev.message?.is_echo) continue
        const text: string = ev.message?.text ?? ev.postback?.title ?? ''
        const payload: string | null = ev.message?.quick_reply?.payload ?? ev.postback?.payload ?? null
        if (!text && !payload) continue

        // Only people registering right now (last 24 hours). Everyone else is a normal chat: leave it alone.
        const since = new Date(Date.now() - 24 * 3600000).toISOString()
        const { data: regs } = await admin.from('fb_registrations').select('*')
          .eq('page_id', pageId).eq('psid', psid).not('step', 'in', '(done,failed,stopped,sent,link)')
          .gte('updated_at', since).order('updated_at', { ascending: false }).limit(1)
        const reg = regs?.[0] as Reg | undefined
        if (!reg) continue
        const token = await pageToken(pageId)
        if (!token) continue

        const { patch, say, finish } = nextStep(reg, text, payload)
        const merged = { ...reg, ...patch }
        if (finish) {
          // Save them as this shop's customer: matched by their Facebook id, then by email.
          let cust: { id: string; handle: string | null } | null = null
          if (reg.fb_user_id) cust = (await admin.from('customers').select('id,handle').eq('shop_id', reg.shop_id).eq('facebook_id', reg.fb_user_id).limit(1)).data?.[0] ?? null
          if (!cust && merged.email) cust = (await admin.from('customers').select('id,handle').eq('shop_id', reg.shop_id).ilike('email', merged.email).limit(1)).data?.[0] ?? null
          const fields = { name: merged.name, email: merged.email, phone: merged.phone, facebook_id: reg.fb_user_id }
          if (cust) {
            await admin.from('customers').update({ ...fields, handle: cust.handle ?? reg.fb_name ?? merged.name }).eq('id', cust.id)
          } else {
            const { data } = await admin.from('customers').insert({ shop_id: reg.shop_id, handle: reg.fb_name ?? merged.name, ...fields }).select('id').single()
            cust = data as { id: string; handle: string | null } | null
          }
          ;(patch as Record<string, unknown>).customer_id = cust?.id ?? null
        }
        if (Object.keys(patch).length) await admin.from('fb_registrations').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', reg.id)
        for (const out of say) await send(pageId, token, psid, out)
      } catch (e) {
        console.error('messenger event failed', (e as Error).message)
      }
    }
  }
  return new Response('ok')
})
