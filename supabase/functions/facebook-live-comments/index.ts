// Live comments for ONE slot, for the seller who owns it (or a host). The Page token stays here.
// Body: { live_slot_id, since?: ISO time }
//   -> { comments: [{ id, message, created_time, from: { id, name } }], status, fb_live_video_id, ended }
// Works from when the slot's stream key is made until 30 days after it ends, because shoppers keep
// claiming in the comments of the replay video after the live is over.
// Without `since` it reads every comment (oldest first, page by page), so a seller can catch up on the replay.
import { createClient } from 'npm:@supabase/supabase-js@2'

// Works with both the older keys (anon / service_role) and the newer ones (publishable / secret).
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

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  try {
    const url = Deno.env.get('SUPABASE_URL')!
    const asUser = createClient(url, ANON_KEY, { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } })
    const admin = createClient(url, SERVICE_KEY)
    const { data: u } = await asUser.auth.getUser()
    if (!u.user) return reply({ error: 'Please sign in first' }, 401)

    const { live_slot_id, since } = await req.json().catch(() => ({}))
    const { data: slot } = await admin.from('live_slots').select('id,stage_id,user_id,status,ends_at,fb_live_video_id').eq('id', live_slot_id).maybeSingle()
    if (!slot) return reply({ error: 'Slot not found' }, 404)
    if (slot.user_id !== u.user.id) {
      const { data: isHost } = await asUser.rpc('is_stage_host', { p_stage: slot.stage_id })
      if (!isHost) return reply({ error: 'Only the seller of this slot can read its comments' }, 403)
    }
    const ended = Date.parse(slot.ends_at) < Date.now()
    const fresh = Date.parse(slot.ends_at) > Date.now() - 30 * 24 * 3600000
    if (!slot.fb_live_video_id || !fresh) return reply({ comments: [], status: slot.status, fb_live_video_id: slot.fb_live_video_id, ended })

    const { data: tok } = await admin.from('stage_page_tokens').select('page_token').eq('stage_id', slot.stage_id).maybeSingle()
    if (!tok) return reply({ error: 'The Facebook Page is not connected yet' }, 404)

    const params = new URLSearchParams({
      fields: 'id,message,created_time,from{id,name}',
      order: 'chronological', live_filter: 'no_filter', filter: 'stream', limit: '100',
      access_token: tok.page_token,
    })
    if (since) params.set('since', String(Math.floor(Date.parse(since) / 1000)))

    // Reads every page of comments (oldest first). Stops at 5,000 comments to stay quick.
    const readAll = async (objectId: string) => {
      const out: any[] = []
      let next: string | null = `${GRAPH}/${objectId}/comments?${params}`
      for (let page = 0; next && page < 50; page++) {
        const res = await fetch(next)
        const json = await res.json().catch(() => ({}))
        if (!res.ok || json.error) throw new Error(json.error?.message || `Facebook error ${res.status}`)
        out.push(...(json.data ?? []))
        next = json.paging?.next ?? null
      }
      return out
    }

    let comments: any[]
    try { comments = await readAll(slot.fb_live_video_id) } catch (e) { return reply({ error: (e as Error).message }, 502) }
    // Once the live is over, Facebook keeps it as a replay video. Comments on the replay can live on that
    // video's own post, so read those too and merge (a comment is never listed twice).
    if (ended) {
      try {
        const r = await fetch(`${GRAPH}/${slot.fb_live_video_id}?fields=video{id}&access_token=${encodeURIComponent(tok.page_token)}`)
        const j = await r.json().catch(() => ({}))
        const vid = j?.video?.id
        if (vid && vid !== slot.fb_live_video_id) {
          const seen = new Set(comments.map(c => c.id))
          for (const c of await readAll(vid)) if (!seen.has(c.id)) { seen.add(c.id); comments.push(c) }
        }
      } catch { /* the live's own comments are enough */ }
    }
    return reply({ comments, status: slot.status, fb_live_video_id: slot.fb_live_video_id, ended })
  } catch (e) {
    return reply({ error: (e as Error).message }, 500)
  }
})
