// Wall drops: regular posts on the shared Facebook Page that shoppers claim from in the comments.
// The wall-drops function does the posting and reads the comments around the clock, so nothing has to stay open here.
import { useEffect, useState } from 'react'
import { supabase } from './supabase'
import { useSession } from './session'
import { loadMyStages, type Stage } from './stage'
import type { WallMode, WallPiece } from './wallText'

export type WallDrop = {
  id: string; shop_id: string; live_id: string; stage_id: string; title: string; intro: string; mode: WallMode; how: 'app' | 'self'
  status: 'posting' | 'open' | 'closed' | 'removed'; ends_at: string; closed_at: string | null
  last_checked_at: string | null; last_error: string | null; created_at: string
}
export type WallPost = { id: string; sort: number; live_numbers: string[]; message: string; permalink: string | null; status: 'waiting' | 'sending' | 'posted' | 'failed' | 'removed'; error: string | null; photos: { path: string; live_number: string }[] }
export type WallComment = { comment_id: string; from_name: string | null; text: string; at: string; permalink: string | null; kind: 'none' | 'claim' | 'cancel'; note: string | null; handled: boolean }

const DROP = 'id,shop_id,live_id,stage_id,title,intro,mode,how,status,ends_at,closed_at,last_checked_at,last_error,created_at'

// Wall drops are on for the owner's own sign-in only (Logan, 2026-12-29). The server keeps the list (supabase/058) and
// checks it again on every tap; this only decides who sees the page. Asked once per sign-in.
let asked: { user: string; answer: Promise<boolean> } | null = null
function ask(user: string) {
  if (asked?.user !== user) {
    const answer = Promise.resolve(supabase.rpc('has_wall_drops')).then(({ data, error }) => {
      if (error) throw error
      return data === true
    }).catch(() => { asked = null; return false }) // weak internet, or before 058: hidden, and asked again next time
    asked = { user, answer }
  }
  return asked.answer
}
/** Does this person have wall drops? undefined = still looking. */
export function useWallDrops(): boolean | undefined {
  const user = useSession().session?.user.id
  const [got, setGot] = useState<{ user: string; on: boolean } | null>(null)
  useEffect(() => {
    if (!user) return
    let gone = false
    void ask(user).then(on => { if (!gone) setGot({ user, on }) })
    return () => { gone = true }
  }, [user])
  return !user ? false : got?.user === user ? got.on : undefined
}

/** The connected Pages this person hosts. */
export async function loadWallPages(): Promise<Stage[]> {
  return (await loadMyStages()).filter(({ stage, me }) => me.role === 'host' && stage.fb_page_id).map(({ stage }) => stage)
    .sort((a, b) => Number(!!b.open_to_all) - Number(!!a.open_to_all))
}

export async function loadDrops(): Promise<WallDrop[]> {
  const { data, error } = await supabase.from('wall_drops').select(DROP).order('created_at', { ascending: false }).limit(60)
  if (error) throw new Error(/wall_drops/.test(error.message) ? 'Wall drops need a quick database update first (supabase/058_wall_drops.sql).' : error.message)
  return (data ?? []) as WallDrop[]
}
export async function loadDrop(id: string) {
  const [d, p, c] = await Promise.all([
    supabase.from('wall_drops').select(DROP).eq('id', id).maybeSingle(),
    supabase.from('wall_posts').select('id,sort,live_numbers,message,permalink,status,error,photos').eq('drop_id', id).order('sort'),
    supabase.from('wall_comments').select('comment_id,from_name,text,at,permalink,kind,note,handled').eq('drop_id', id).order('at', { ascending: false }).limit(300),
  ])
  const error = d.error ?? p.error ?? c.error
  if (error) throw new Error(error.message)
  return { drop: d.data as WallDrop | null, posts: (p.data ?? []) as WallPost[], comments: (c.data ?? []) as WallComment[] }
}
/** The drop a claims row belongs to, for links that only know the live. */
export async function dropOfLive(liveId: string): Promise<string | null> {
  const { data } = await supabase.from('wall_drops').select('id').eq('live_id', liveId).maybeSingle()
  return data?.id ?? null
}

async function call<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke('wall-drops', { body })
  if (error) throw new Error((await (error as any).context?.json?.().catch(() => null))?.error ?? 'We couldn’t reach the server. Check your internet and try again.')
  return data as T
}
export type NewDrop = { stage_id: string; title: string; intro: string; mode: WallMode; how: 'app' | 'self'; ends_at: string; pieces: { variant_id: string; qty: number; price: number; image: string }[] }
export const createDrop = (d: NewDrop) => call<{ id: string }>({ action: 'create', ...d, time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone })
export const dropAction = (id: string, action: 'check' | 'close' | 'retry' | 'find' | 'remove') => call<{ ok: boolean }>({ action, drop_id: id })

export const DROP_STATUS: Record<WallDrop['status'], string> = { posting: 'Posting now', open: 'Open', closed: 'Closed', removed: 'Taken down' }
export type PickedPiece = WallPiece & { variantId: string; shelf: number; photo: string | null }
