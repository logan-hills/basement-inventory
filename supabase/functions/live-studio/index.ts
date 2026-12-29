// Go live from inside NovaScan: the seller's camera goes to a LiveKit room (WebRTC, works in any
// browser and inside the iPhone/Android apps), and LiveKit sends it on to the slot's Facebook
// stream key (RTMPS). The stream key never leaves the server.
//
// Body: { live_slot_id, action: 'join' | 'start' | 'stop' | 'status', shape?: 'tall' | 'wide' }
//   join   -> { url, token }          lets the seller's device send camera + mic into the slot's room
//   start  -> { sending: true }       starts sending that video to the slot's Facebook live
//   stop   -> { sending: false }      stops sending (the Facebook live itself ends at the stop time)
//   status -> { ready, sending }      ready = LiveKit is set up on the server
//
// Only the seller who booked the slot can use it, only from the moment the stream key exists
// (preview / start time) until the stop time.
//
// Secrets (Supabase > Edge Functions > Secrets): LIVEKIT_URL (wss://<project>.livekit.cloud),
// LIVEKIT_API_KEY, LIVEKIT_API_SECRET. Deploy with "Verify JWT" ON (default).
import { createClient } from 'npm:@supabase/supabase-js@2'
import {
  AccessToken, EgressClient, StreamOutput, StreamProtocol, EncodingOptions, AudioCodec, VideoCodec,
} from 'npm:livekit-server-sdk@2'

function envKey(legacy: string, modern: string) {
  const v = Deno.env.get(legacy)
  if (v) return v
  try { const o = JSON.parse(Deno.env.get(modern) ?? '{}'); return (o.default ?? Object.values(o)[0]) as string } catch { return '' }
}
const ANON_KEY = envKey('SUPABASE_ANON_KEY', 'SUPABASE_PUBLISHABLE_KEYS')
const SERVICE_KEY = envKey('SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_SECRET_KEYS')

const LK_URL = Deno.env.get('LIVEKIT_URL') ?? ''
const LK_KEY = Deno.env.get('LIVEKIT_API_KEY') ?? ''
const LK_SECRET = Deno.env.get('LIVEKIT_API_SECRET') ?? ''
const READY = !!(LK_URL && LK_KEY && LK_SECRET)

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' }
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

const SITE_URL = (Deno.env.get('SITE_URL') ?? 'https://www.novascanapp.com').replace(/\/$/, '')

/** The seller's private overlay token (same one their Prism/OBS link uses). */
async function overlayToken(admin: ReturnType<typeof createClient>, userId: string): Promise<string | null> {
  await admin.from('overlay_links').upsert({ user_id: userId }, { onConflict: 'user_id', ignoreDuplicates: true })
  const { data } = await admin.from('overlay_links').select('token').eq('user_id', userId).maybeSingle()
  return (data as { token?: string } | null)?.token ?? null
}

const GRAPH = 'https://graph.facebook.com/v21.0'
async function graph(path: string, params: Record<string, string>, method = 'POST') {
  const res = await fetch(`${GRAPH}/${path}`, method === 'GET' ? { method } : { method, body: new URLSearchParams(params) })
  const json = await res.json().catch(() => ({}))
  if (!res.ok || json.error) throw new Error(json.error?.error_user_msg || json.error?.message || `Facebook error ${res.status}`)
  return json
}

// Facebook closes a live video for good once its stream stops for a while (a dropped stream, End my live).
// Sending to a closed video fails ("connection closed remotely"), so before going live we check it and,
// if it's closed, make a fresh live video on the Page for the same slot and swap in its stream key.
const CLOSED_STATUSES = ['LIVE_STOPPED', 'VOD', 'PROCESSING', 'SCHEDULED_EXPIRED', 'SCHEDULED_CANCELED']
async function freshKeyIfClosed(admin: ReturnType<typeof createClient>, slot: { id: string; stage_id: string; user_id: string; title: string; seller_name: string; starts_at: string; fb_live_video_id: string | null }, force = false): Promise<string | null> {
  const { data: tok } = await admin.from('stage_page_tokens').select('page_token').eq('stage_id', slot.stage_id).maybeSingle()
  const token = (tok as { page_token?: string } | null)?.page_token
  if (!token) return null
  if (!force && slot.fb_live_video_id) {
    try {
      const v = await graph(`${slot.fb_live_video_id}?fields=status&access_token=${encodeURIComponent(token)}`, {}, 'GET')
      if (!CLOSED_STATUSES.includes(v.status)) return null
    } catch (e) {
      // Deleted on Facebook (the seller removed the video, or Facebook took it down): make a fresh one.
      // Any other hiccup: keep the key; if Facebook refuses it, the retry below makes a new one.
      if (!/does not exist/i.test((e as Error).message)) return null
    }
  }
  const { data: st } = await admin.from('stages').select('name,fb_page_id').eq('id', slot.stage_id).maybeSingle()
  const stage = st as { name?: string; fb_page_id?: string } | null
  if (!stage?.fb_page_id) return null
  const atStart = Date.now() >= Date.parse(slot.starts_at)
  const rulesToken = await overlayToken(admin, slot.user_id).catch(() => null)
  const live = await graph(`${stage.fb_page_id}/live_videos`, {
    status: atStart ? 'LIVE_NOW' : 'UNPUBLISHED',
    title: `${slot.title} with ${slot.seller_name}`.slice(0, 250),
    description: `${slot.title} · ${slot.seller_name} is live on ${stage.name ?? 'the Page'}!${rulesToken ? `\n\n📝 Room rules (tap to read): ${SITE_URL}/#/rules/${rulesToken}\nNew here? Comment REGISTER. Comment RULES and we'll message you the rules.` : ''}`,
    access_token: token,
  })
  let streamUrl: string = live.secure_stream_url || live.stream_url
  if (!streamUrl) streamUrl = (await graph(`${live.id}?fields=secure_stream_url,stream_url&access_token=${encodeURIComponent(token)}`, {}, 'GET')).secure_stream_url
  await admin.from('live_slot_keys').upsert({ slot_id: slot.id, stage_id: slot.stage_id, user_id: slot.user_id, stream_url: streamUrl })
  await admin.from('live_slots').update({ fb_live_video_id: live.id, went_live_at: null, last_error: null }).eq('id', slot.id)
  return streamUrl
}

const roomFor = (slotId: string) => `slot-${slotId}`
const httpHost = (u: string) => u.replace(/^wss:/, 'https:').replace(/^ws:/, 'http:')

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  try {
    const url = Deno.env.get('SUPABASE_URL')!
    const asUser = createClient(url, ANON_KEY, { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } })
    const admin = createClient(url, SERVICE_KEY)
    const { data: u } = await asUser.auth.getUser()
    if (!u.user) return reply({ error: 'Please sign in first' }, 401)

    const { live_slot_id, action, shape } = await req.json().catch(() => ({}))
    if (!READY) return reply({ ready: false, sending: false, error: 'not_set_up' }, action === 'status' ? 200 : 503)

    const { data: slot } = await admin.from('live_slots').select('id,user_id,stage_id,title,seller_name,status,starts_at,ends_at,fb_live_video_id').eq('id', live_slot_id).maybeSingle()
    if (!slot) return reply({ error: 'Slot not found' }, 404)
    if (slot.user_id !== u.user.id) return reply({ error: 'Only the seller who booked this live can go live in it' }, 403)

    const room = roomFor(slot.id)
    const egress = new EgressClient(httpHost(LK_URL), LK_KEY, LK_SECRET)
    const active = async () => (await egress.listEgress({ roomName: room, active: true }).catch(() => [])) ?? []
    const over = Date.parse(slot.ends_at) <= Date.now() || ['ended', 'missed', 'cancelled', 'ending'].includes(slot.status)

    if (action === 'status') {
      // null = couldn't ask LiveKit right now (never report "stopped" on a hiccup).
      try { return reply({ ready: true, sending: ((await egress.listEgress({ roomName: room, active: true })) ?? []).length > 0 }) }
      catch { return reply({ ready: true, sending: null }) }
    }

    if (action === 'stop') {
      for (const e of await active()) await egress.stopEgress(e.egressId).catch(() => null)
      return reply({ sending: false })
    }

    if (over) return reply({ error: 'This live is over.' }, 409)
    const { data: key } = await admin.from('live_slot_keys').select('stream_url').eq('slot_id', slot.id).maybeSingle()
    if (!key?.stream_url) return reply({ error: 'Your Go Live key isn’t ready yet. It opens at your start time.' }, 409)

    if (action === 'join') {
      const ttl = Math.max(600, Math.round((Date.parse(slot.ends_at) - Date.now()) / 1000) + 900)
      const at = new AccessToken(LK_KEY, LK_SECRET, { identity: `seller-${u.user.id}`, ttl })
      at.addGrant({ room, roomJoin: true, canPublish: true, canSubscribe: false, canPublishData: false })
      return reply({ url: LK_URL, token: await at.toJwt() })
    }

    if (action === 'start') {
      if ((await active()).length) return reply({ sending: true })
      // Official and on time: a booked live goes out at its start time, not before (test lives stay on the phone).
      if (Date.now() < Date.parse(slot.starts_at) - 15000) return reply({ error: 'Go live unlocks at your start time. Until then, use Test live to see how it looks.' }, 409)
      const tall = shape === 'tall'
      // Facebook wants H.264 + AAC with a key frame every 2 seconds.
      const enc = new EncodingOptions({
        width: tall ? 720 : 1280, height: tall ? 1280 : 720, framerate: 30,
        videoCodec: VideoCodec.H264_MAIN, videoBitrate: 3000, keyFrameInterval: 2,
        audioCodec: AudioCodec.AAC, audioBitrate: 128, audioFrequency: 44100,
      })
      const overlay = await overlayToken(admin, u.user.id)

      // Start sending to Facebook, then watch the first seconds: if Facebook refuses, say so (never "you're live").
      const send = async (streamUrl: string) => {
        const stream = new StreamOutput({ protocol: StreamProtocol.RTMP, urls: [streamUrl] })
        let info
        // The seller's camera with their product banner, room rules and giveaways drawn on top:
        // LiveKit's recorder opens our studio page (camera + overlay) and sends that to Facebook.
        if (overlay) {
          try { info = await egress.startRoomCompositeEgress(room, { stream }, { customBaseUrl: `${SITE_URL}/?studio=${overlay}`, encodingOptions: enc }) }
          catch (e) { console.error('composite egress failed, sending the plain camera', e) }
        }
        if (!info) info = await egress.startParticipantEgress(room, `seller-${u.user.id}`, { stream }, { encodingOptions: enc })
        for (let i = 0; i < 12; i++) {
          await new Promise(r => setTimeout(r, 1000))
          const [e] = await egress.listEgress({ egressId: info.egressId }).catch(() => [])
          if (!e) continue
          // EgressStatus: 0 starting, 1 active, 2 ending, 3 complete, 4 failed, 5 aborted, 6 limit reached
          if (e.status === 1) return { ok: true, banners: !!overlay }
          if (e.status >= 2) return { ok: false, error: e.error || 'Facebook refused the video' }
        }
        return { ok: true, banners: !!overlay }
      }

      // Facebook closes a live video for good once its stream stops; make a fresh one if needed.
      let streamUrl = key.stream_url
      try { streamUrl = (await freshKeyIfClosed(admin, slot)) ?? streamUrl } catch (e) { console.error('fresh key check failed', e) }
      let r = await send(streamUrl)
      if (!r.ok) {
        console.error('first send failed, trying a fresh Facebook live', r.error)
        try {
          const fresh = await freshKeyIfClosed(admin, slot, true)
          if (fresh) r = await send(fresh)
          else r = { ok: false, error: 'the Page isn’t connected, so a new live couldn’t be made' }
        } catch (e) {
          console.error('fresh key failed', e)
          r = { ok: false, error: `Facebook wouldn’t make a new live: ${(e as Error).message}` }
        }
      }
      if (!r.ok) {
        await admin.from('live_slots').update({ last_error: `Go live failed: ${r.error}` }).eq('id', slot.id)
        return reply({ error: `Facebook didn't take your video (${r.error}). Tap Go live on Facebook to try again.` }, 502)
      }
      return reply({ sending: true, banners: r.banners })
    }

    return reply({ error: 'Unknown action' }, 400)
  } catch (e) {
    return reply({ error: (e as Error).message }, 500)
  }
})
