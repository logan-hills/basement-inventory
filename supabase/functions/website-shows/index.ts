// Website shows feed: the public "Current shows" list on dynamicdazzle.com (see docs/website/live-shows.html).
//
// Answers GET with who is LIVE right now on the shared Dynamic Dazzle Facebook Page and who is up next on the
// community calendar (the shared Page everyone books on) plus the lives sellers planned on their own app calendar
// (the lives table), for the next 21 days.
//
// "Live right now" is checked two ways, so it is right even when a seller went live straight from Facebook:
//   1. Facebook itself: GET /{page-id}/live_videos?broadcast_status=["LIVE"] with the Page token saved in Supabase.
//   2. Our own slot timer: a slot that is 'live' and has a went_live_at time.
//
// PRIVACY: returns only what the public would see on the Facebook Page anyway: the seller's calendar display
// name, the show title, start and end times, the poster they made for Facebook, and the Facebook link. Never user ids, shop ids, stream keys,
// photos, emails, phones, or anything from a seller's shop.
//
// Deploy with "Verify JWT" OFF (the website calls it with no sign-in). No secrets beyond the built-in ones.
// Answers are cached for 20 seconds so a busy website never hammers Facebook or the database.
import { createClient } from 'npm:@supabase/supabase-js@2'

function envKey(legacy: string, modern: string) {
  const v = Deno.env.get(legacy)
  if (v) return v
  try { const o = JSON.parse(Deno.env.get(modern) ?? '{}'); return (o.default ?? Object.values(o)[0]) as string } catch { return '' }
}
const SERVICE_KEY = envKey('SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_SECRET_KEYS')
const GRAPH = 'https://graph.facebook.com/v21.0'
const DAYS_AHEAD = 21
const CACHE_MS = 20_000

const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Content-Type': 'application/json',
  'Cache-Control': 'public, max-age=20',
}

type Show = {
  seller: string
  title: string
  starts_at: string | null
  ends_at: string | null
  state: 'live' | 'starting' | 'upcoming'
  url: string
  /** The poster the seller made in the app (public picture), or null. */
  poster: string | null
}
type FbLive = { id: string; title?: string; permalink_url?: string; video?: { id: string } }

let cached: { at: number; body: string } | null = null

/** Only pictures from our own public show-posters bucket ever go out. */
const posterOk = (u?: string | null) =>
  u && u.startsWith(`${Deno.env.get('SUPABASE_URL')}/storage/v1/object/public/show-posters/`) ? u : null

const fbUrl = (permalink?: string) =>
  !permalink ? '' : permalink.startsWith('http') ? permalink : `https://www.facebook.com${permalink.startsWith('/') ? '' : '/'}${permalink}`

async function build() {
  const db = createClient(Deno.env.get('SUPABASE_URL')!, SERVICE_KEY)
  const now = Date.now()

  // The community calendar only. Enterprise Pages belong to other sellers and never show on Dynamic Dazzle's website.
  const { data: stages } = await db.from('stages').select('id,name,fb_page_id,fb_page_name,open_to_all').order('created_at')
  const list = (stages ?? []) as { id: string; name: string; fb_page_id: string | null; fb_page_name: string | null; open_to_all: boolean }[]
  const stage = list.find(s => s.open_to_all)
  if (!stage) return { page: null, live: [], upcoming: [], updated_at: new Date(now).toISOString() }

  const pageUrl = stage.fb_page_id ? `https://www.facebook.com/${stage.fb_page_id}` : 'https://www.facebook.com/'
  const pageName = stage.fb_page_name || stage.name

  const { data: slotRows } = await db.from('live_slots')
    .select('seller_name,title,starts_at,ends_at,status,fb_live_video_id,went_live_at,live_id')
    .eq('stage_id', stage.id)
    .in('status', ['booked', 'preparing', 'ready', 'live'])
    .gt('ends_at', new Date(now).toISOString())
    .lt('starts_at', new Date(now + DAYS_AHEAD * 86400000).toISOString())
    .order('starts_at')
    .limit(60)
  const slots = (slotRows ?? []) as { seller_name: string; title: string; starts_at: string; ends_at: string; status: string; fb_live_video_id: string | null; went_live_at: string | null; live_id?: string | null; poster?: string | null }[]

  // Lives sellers planned on their own calendar in the app (Lives > Calendar / Planner). A planned live
  // is a public show on the Dynamic Dazzle Page unless it's booked on another seller's Page (Enterprise). Skip ones
  // already booked as a slot above, and shops with their own Enterprise Page.
  const slotLiveIds = new Set<string>()
  const elsewhere = new Set<string>()
  {
    const { data: linked } = await db.from('live_slots').select('live_id,stage_id').not('live_id', 'is', null)
      .gt('ends_at', new Date(now - 86400000).toISOString())
    for (const r of (linked ?? []) as { live_id: string; stage_id: string }[]) (r.stage_id === stage.id ? slotLiveIds : elsewhere).add(r.live_id)
  }
  const { data: liveRows, error: livesErr } = await db.from('lives')
    .select('id,title,starts_at,duration_min,status,poster_url, shop:shops(name,plan)')
    .eq('status', 'planned')
    .gt('starts_at', new Date(now - 8 * 3600000).toISOString())
    .lt('starts_at', new Date(now + DAYS_AHEAD * 86400000).toISOString())
    .order('starts_at')
    .limit(80)
  if (livesErr) console.error('lives', livesErr.message)
  const lives = (liveRows ?? []) as unknown as { id: string; title: string; starts_at: string; duration_min: number; poster_url: string | null; shop: { name: string; plan: string | null } | null }[]
  for (const l of lives) {
    if (slotLiveIds.has(l.id)) { const s = slots.find(x => x.live_id === l.id); if (s) s.poster = l.poster_url; continue }
    if (elsewhere.has(l.id) || l.shop?.plan === 'enterprise') continue
    const ends = new Date(Date.parse(l.starts_at) + (l.duration_min || 90) * 60000).toISOString()
    if (Date.parse(ends) <= now) continue
    const sellerName = l.shop?.name || 'A Dynamic Dazzle seller'
    // Same seller already holds a shared-Page slot at that time: don't list it twice.
    if (slots.some(s => s.seller_name === sellerName && Math.abs(Date.parse(s.starts_at) - Date.parse(l.starts_at)) < 3600000)) continue
    slots.push({ seller_name: sellerName, title: l.title, starts_at: l.starts_at, ends_at: ends, status: 'planned', fb_live_video_id: null, went_live_at: null, poster: l.poster_url })
  }
  slots.sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at))

  // What Facebook says is live on the Page right now.
  let fbLives: FbLive[] | null = null
  if (stage.fb_page_id) {
    const { data: tok } = await db.from('stage_page_tokens').select('page_token').eq('stage_id', stage.id).maybeSingle()
    if (tok?.page_token) {
      try {
        const q = new URLSearchParams({
          broadcast_status: '["LIVE"]',
          fields: 'id,title,permalink_url,video{id}',
          limit: '5',
          access_token: tok.page_token,
        })
        const res = await fetch(`${GRAPH}/${stage.fb_page_id}/live_videos?${q}`)
        const json = await res.json().catch(() => ({}))
        if (res.ok && !json.error) fbLives = (json.data ?? []) as FbLive[]
      } catch { /* Facebook unreachable: fall back to our own slot times */ }
    }
  }

  const live: Show[] = []
  const upcoming: Show[] = []
  const usedFb = new Set<string>()

  for (const s of slots) {
    const start = Date.parse(s.starts_at), end = Date.parse(s.ends_at)
    const inWindow = start <= now && end > now
    const fb = fbLives?.find(v => v.id === s.fb_live_video_id)
    const show: Show = { seller: s.seller_name || 'A Dynamic Dazzle seller', title: s.title || 'Live sale', starts_at: s.starts_at, ends_at: s.ends_at, state: 'upcoming', url: pageUrl, poster: posterOk(s.poster) }
    if (fb) {
      usedFb.add(fb.id)
      live.push({ ...show, state: 'live', url: fbUrl(fb.permalink_url) || pageUrl })
    } else if (inWindow && s.status === 'live' && s.went_live_at && fbLives === null) {
      live.push({ ...show, state: 'live' }) // could not ask Facebook; trust our timer
    } else if (inWindow) {
      // Their time has come but Facebook isn't showing the video yet (or they may go live straight from the Page).
      upcoming.push({ ...show, state: 'starting' })
    } else if (start > now) {
      upcoming.push(show)
    }
  }

  // Lives on the Page that were not booked through the calendar (e.g. the Queen going live from Facebook).
  for (const v of fbLives ?? []) {
    if (usedFb.has(v.id)) continue
    const starting = upcoming.findIndex(u => u.state === 'starting')
    if (starting >= 0) { // the booked seller probably went live straight from Facebook
      const s = upcoming.splice(starting, 1)[0]
      live.push({ ...s, state: 'live', url: fbUrl(v.permalink_url) || pageUrl })
    } else {
      live.push({ seller: pageName, title: v.title || 'Live now', starts_at: null, ends_at: null, state: 'live', url: fbUrl(v.permalink_url) || pageUrl, poster: null })
    }
  }

  return {
    lives_read: !livesErr,
    page: { name: pageName, url: pageUrl },
    live,
    upcoming: upcoming.slice(0, 30),
    facebook_checked: fbLives !== null,
    updated_at: new Date(now).toISOString(),
  }
}

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers })
  try {
    if (!cached || Date.now() - cached.at > CACHE_MS) cached = { at: Date.now(), body: JSON.stringify(await build()) }
    return new Response(cached.body, { headers })
  } catch (e) {
    return new Response(JSON.stringify({ error: 'Shows are unavailable right now', detail: (e as Error).message }), { status: 500, headers })
  }
})
