// Reading comments from a Facebook Live on a business Page.
// Real time comes from Facebook's comment stream; if that drops, it falls back to checking every few seconds.
import { supabase } from './supabase'
import type { BotComment } from './livebot'

/** Facebook's API version. Keep it the same as in supabase/functions/*. v25.0 works until July 29, 2028. */
const GRAPH = 'https://graph.facebook.com/v25.0'

/** Facebook hides who wrote a comment until Meta approves the app (App Review, advanced access to pages_read_user_content). */
export const HIDDEN_NAME = 'Shopper (name hidden by Facebook)'

/** Accepts a live video id, or a Facebook link to the live (…/videos/123…, ?v=123…, /watch/live/?v=…). */
export function parseVideoId(input: string): string | null {
  const s = input.trim()
  if (/^\d{6,}$/.test(s)) return s
  const m = s.match(/(?:videos\/(?:[^/?#]+\/)?|[?&]v=|live_videos\/|\/(\d{6,})_)(\d{6,})/)
  return m ? (m[2] ?? m[1]) : null
}

/**
 * The Page token comes from the app's server, which keeps it safe (it's never saved in the browser).
 * Until the Facebook connection is set up, this returns null and the bot runs in practice mode.
 */
export async function getPageToken(): Promise<string | null> {
  try {
    const { data, error } = await supabase.functions.invoke('facebook-page-token', { body: {} })
    if (error) return null
    return (data as any)?.access_token ?? null
  } catch {
    return null
  }
}

export type PageLive = { videoId: string; title: string; token: string }

/**
 * The lives that are on the connected Page right now (hosts only: the server only hands the Page connection to a
 * host). `stageId` = which shared Page. Empty when nobody is live on it; null when the Page can't be asked.
 */
export async function findPageLives(stageId?: string): Promise<PageLive[] | null> {
  try {
    const { data, error } = await supabase.functions.invoke('facebook-page-token', { body: stageId ? { stage_id: stageId } : {} })
    const token = (data as any)?.access_token as string | undefined
    const pageId = (data as any)?.page_id as string | undefined
    if (error || !token || !pageId) return null
    const url = `${GRAPH}/${pageId}/live_videos?broadcast_status=${encodeURIComponent('["LIVE"]')}&fields=id,title,status&limit=10&access_token=${encodeURIComponent(token)}`
    const j = await (await fetch(url)).json()
    if (!Array.isArray(j?.data)) return null
    return j.data.filter((v: any) => v?.id).map((v: any) => ({ videoId: String(v.id), title: v.title ?? 'Live on the Page', token }))
  } catch {
    return null
  }
}

type RawComment ={ id: string; message?: string; created_time?: string; from?: { id?: string; name?: string } }

const toComment = (c: RawComment): BotComment | null =>
  c?.id && c.message ? { id: c.id, text: c.message, fromId: c.from?.id ?? null, fromName: c.from?.name ?? HIDDEN_NAME, at: c.created_time ? new Date(c.created_time).toISOString() : new Date().toISOString() } : null

export type StreamStatus = 'connecting' | 'live' | 'polling' | 'error'

/**
 * Starts listening to a live video's comments. Calls onComments with each batch of new comments
 * (oldest first, never the same comment twice). Returns a function that stops listening.
 */
export function listenToComments(
  videoId: string,
  token: string,
  onComments: (c: BotComment[]) => void,
  onStatus: (s: StreamStatus, detail?: string) => void,
): () => void {
  const seen = new Set<string>()
  let stopped = false
  let es: EventSource | null = null
  let timer: ReturnType<typeof setTimeout> | null = null
  let failures = 0

  const deliver = (list: BotComment[]) => {
    const fresh = list.filter(c => !seen.has(c.id))
    fresh.forEach(c => seen.add(c.id))
    if (fresh.length) onComments(fresh.sort((a, b) => a.at.localeCompare(b.at)))
  }

  // Comments made before the bot started (or while the connection blipped): read the latest page.
  async function poll() {
    if (stopped) return
    try {
      const url = `${GRAPH}/${videoId}/comments?order=reverse_chronological&live_filter=no_filter&filter=stream&limit=100&fields=id,message,created_time,from{id,name}&access_token=${encodeURIComponent(token)}`
      const r = await fetch(url)
      const j = await r.json()
      if (j.error) throw new Error(j.error.message)
      deliver(((j.data ?? []) as RawComment[]).map(toComment).filter(Boolean) as BotComment[])
      failures = 0
      return true
    } catch (e: any) {
      failures++
      onStatus('error', e?.message ?? String(e))
      return false
    }
  }

  function startPolling() {
    onStatus('polling')
    const loop = async () => {
      if (stopped) return
      await poll()
      timer = setTimeout(loop, failures ? Math.min(30000, 3000 * 2 ** failures) : 3000)
    }
    loop()
  }

  function startStream() {
    onStatus('connecting')
    const url = `https://streaming-graph.facebook.com/${videoId}/live_comments?access_token=${encodeURIComponent(token)}&comment_rate=ten_per_second&live_filter=no_filter&fields=id,message,created_time,from{id,name}`
    try {
      es = new EventSource(url)
    } catch {
      startPolling(); return
    }
    let opened = false
    es.onopen = () => { opened = true; onStatus('live') }
    es.onmessage = ev => {
      try { const c = toComment(JSON.parse(ev.data)); if (c) deliver([c]) } catch { /* keep-alive or bad frame */ }
    }
    es.onerror = () => {
      // The stream ends when the live ends, or can't start (wrong id, expired token). Fall back to checking.
      es?.close(); es = null
      if (stopped) return
      if (!opened) startPolling()
      else { onStatus('connecting'); poll().then(() => !stopped && setTimeout(startStream, 2000)) }
    }
  }

  poll().then(() => !stopped && startStream())
  return () => {
    stopped = true
    es?.close()
    if (timer) clearTimeout(timer)
  }
}

/**
 * Reading comments through the app's server for one booked slot. Works for the seller who owns the slot
 * (and for hosts) without anyone in the browser ever holding the Page token. Checks every 3 seconds.
 */
export function listenToSlot(
  slotId: string,
  onComments: (c: BotComment[], videoId: string | null) => void,
  onStatus: (s: StreamStatus, detail?: string) => void,
  onEnded?: (ended: boolean) => void,
): () => void {
  const seen = new Set<string>()
  let stopped = false
  let timer: ReturnType<typeof setTimeout> | null = null
  let failures = 0
  let since: string | undefined
  let ended = false
  onStatus('connecting')

  async function tick() {
    if (stopped) return
    try {
      const { data, error } = await supabase.functions.invoke('facebook-live-comments', { body: { live_slot_id: slotId, since } })
      if (error) throw new Error((await (error as any).context?.json?.().catch(() => null))?.error ?? error.message)
      const list = ((data?.comments ?? []) as RawComment[]).map(toComment).filter(Boolean) as BotComment[]
      const fresh = list.filter(c => !seen.has(c.id)).sort((a, b) => a.at.localeCompare(b.at))
      fresh.forEach(c => seen.add(c.id))
      ended = !!data?.ended
      onEnded?.(ended)
      // Ask again from a little before the newest comment, so nothing slips between checks.
      if (fresh.length) since = new Date(new Date(fresh[fresh.length - 1].at).getTime() - 10000).toISOString()
      if (fresh.length) onComments(fresh, data?.fb_live_video_id ?? null)
      failures = 0
      onStatus('polling')
    } catch (e: any) {
      failures++
      onStatus('error', e?.message ?? String(e))
    }
    // During the live: every 3 seconds. After it ends, replay shoppers comment slowly, so every 30 seconds.
    if (!stopped) timer = setTimeout(tick, failures ? Math.min(30000, 3000 * 2 ** failures) : ended ? 30000 : 2000)
  }
  tick()
  return () => { stopped = true; if (timer) clearTimeout(timer) }
}

/**
 * Reads EVERY comment on a live, including the ones left on the replay after the live ended, once.
 * Used by "Check replay comments". Oldest first. Comments the bot already counted are skipped later, by the bot.
 */
export async function readAllComments(opts: { slotId?: string | null; videoId?: string | null; token?: string | null }): Promise<BotComment[]> {
  if (opts.slotId) {
    const { data, error } = await supabase.functions.invoke('facebook-live-comments', { body: { live_slot_id: opts.slotId } })
    if (error) throw new Error((await (error as any).context?.json?.().catch(() => null))?.error ?? error.message)
    return (((data?.comments ?? []) as RawComment[]).map(toComment).filter(Boolean) as BotComment[]).sort((a, b) => a.at.localeCompare(b.at))
  }
  if (!opts.videoId || !opts.token) return []
  const fields = 'id,message,created_time,from{id,name}'
  const out = new Map<string, BotComment>()
  const read = async (objectId: string) => {
    let next: string | null = `${GRAPH}/${objectId}/comments?order=chronological&live_filter=no_filter&filter=stream&limit=100&fields=${encodeURIComponent(fields)}&access_token=${encodeURIComponent(opts.token!)}`
    for (let page = 0; next && page < 50; page++) {
      const j = await (await fetch(next)).json()
      if (j.error) throw new Error(j.error.message)
      for (const c of ((j.data ?? []) as RawComment[]).map(toComment)) if (c) out.set(c.id, c)
      next = j.paging?.next ?? null
    }
  }
  await read(opts.videoId)
  // The replay can keep its comments on the video's own post: read those too.
  try {
    const j = await (await fetch(`${GRAPH}/${opts.videoId}?fields=video{id}&access_token=${encodeURIComponent(opts.token)}`)).json()
    if (j?.video?.id && j.video.id !== opts.videoId) await read(j.video.id)
  } catch { /* the live's own comments are enough */ }
  return [...out.values()].sort((a, b) => a.at.localeCompare(b.at))
}
