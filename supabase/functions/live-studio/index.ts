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

    const { data: slot } = await admin.from('live_slots').select('id,user_id,status,starts_at,ends_at').eq('id', live_slot_id).maybeSingle()
    if (!slot) return reply({ error: 'Slot not found' }, 404)
    if (slot.user_id !== u.user.id) return reply({ error: 'Only the seller who booked this live can go live in it' }, 403)

    const room = roomFor(slot.id)
    const egress = new EgressClient(httpHost(LK_URL), LK_KEY, LK_SECRET)
    const active = async () => (await egress.listEgress({ roomName: room, active: true }).catch(() => [])) ?? []
    const over = Date.parse(slot.ends_at) <= Date.now() || ['ended', 'missed', 'cancelled', 'ending'].includes(slot.status)

    if (action === 'status') return reply({ ready: true, sending: (await active()).length > 0 })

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
      const stream = new StreamOutput({ protocol: StreamProtocol.RTMP, urls: [key.stream_url] })
      // The seller's camera with their product banner, room rules and giveaways drawn on top:
      // LiveKit's recorder opens our studio page (camera + overlay) and sends that to Facebook.
      const overlay = await overlayToken(admin, u.user.id)
      if (overlay) {
        try {
          await egress.startRoomCompositeEgress(room, { stream }, {
            customBaseUrl: `${SITE_URL}/?studio=${overlay}`, encodingOptions: enc,
          })
          return reply({ sending: true, banners: true })
        } catch (e) { console.error('composite egress failed, sending the plain camera', e) }
      }
      await egress.startParticipantEgress(room, `seller-${u.user.id}`, { stream }, { encodingOptions: enc })
      return reply({ sending: true, banners: false })
    }

    return reply({ error: 'Unknown action' }, 400)
  } catch (e) {
    return reply({ error: (e as Error).message }, 500)
  }
})
