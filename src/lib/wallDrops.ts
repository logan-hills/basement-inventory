// Wall drops: sell from regular posts on the connected Facebook Page (supabase/057_wall_drops.sql). The wall-drops
// Edge Function does the posting and reads the comments, so everything here keeps working with the app closed.
import { useEffect, useState } from 'react'
import { supabase } from './supabase'
import { useSession } from './session'
import { can, isFounder } from './plan'
import { showLive } from './liveNumbers'
import { money } from './data'

export type DropStatus = 'scheduled' | 'posting' | 'open' | 'closed' | 'cancelled' | 'failed'
export type WallPost = {
  id: string; live_number: string | null; sort: number; message: string; photos: { path: string; live_number: string }[]
  status: 'waiting' | 'posting' | 'posted' | 'failed' | 'removed'; permalink: string | null; error: string | null; sold_out_at: string | null
}
export type WallDrop = {
  id: string; live_id: string; title: string; style: 'each' | 'album'; status: DropStatus; post_at: string; close_at: string
  last_read_at: string | null; last_error: string | null; reply_error: string | null; created_at: string
  stage: { name: string; fb_page_name: string | null } | null
  posts: WallPost[]
}
export type DropPage = { id: string; name: string; allowed: boolean; can_reply: boolean }
export type DropItem = { variant_id: string; qty: number; price: number; message?: string; /** Its photo with the banner on it (src/lib/wallBanner.ts). */ banner?: string }
export type NewDrop = { title: string; style: 'each' | 'album'; stage_id: string; post_at?: string; days: number; items: DropItem[]; message?: string }

export const DROP_MAX = 30
export const DROP_DAYS = [1, 2, 3, 7]
export const STATUS_WORDS: Record<DropStatus, string> = { scheduled: 'Scheduled', posting: 'Posting now', open: 'Taking claims', closed: 'Closed', cancelled: 'Cancelled', failed: 'Didn’t post' }
export const STATUS_PILL: Record<DropStatus, string> = { scheduled: 'open', posting: 'picking', open: 'packed', closed: '', cancelled: 'cancelled', failed: 'cancelled' }

const SELECT = 'id,live_id,title,style,status,post_at,close_at,last_read_at,last_error,reply_error,created_at, stage:stages(name,fb_page_name), posts:wall_posts(id,live_number,sort,message,photos,status,permalink,error,sold_out_at)'
const inOrder = (d: any): WallDrop => ({ ...d, posts: [...(d.posts ?? [])].sort((a: WallPost, b: WallPost) => a.sort - b.sort) })

/** The newest 60 wall drops, newest first. */
export async function loadDrops(): Promise<WallDrop[]> {
  const { data, error } = await supabase.from('wall_drops').select(SELECT).order('post_at', { ascending: false }).limit(60)
  if (error) throw new Error(error.message)
  return (data ?? []).map(inOrder)
}
export async function loadDrop(id: string): Promise<WallDrop | null> {
  const { data, error } = await supabase.from('wall_drops').select(SELECT).eq('id', id).maybeSingle()
  if (error) throw new Error(error.message)
  return data ? inOrder(data) : null
}
export async function loadDropPages(shopId: string): Promise<DropPage[]> {
  const { data, error } = await supabase.rpc('wall_drop_pages', { p_shop: shopId })
  if (error) throw new Error(error.message)
  return (data ?? []) as DropPage[]
}

/** Saves the drop, then nudges the server so a "post now" goes up right away (the every-minute run is the backup). */
export async function createDrop(shopId: string, d: NewDrop): Promise<string> {
  const { data, error } = await supabase.rpc('create_wall_drop', { p_shop: shopId, p: d })
  if (error) throw new Error(error.message)
  if (!d.post_at) void runDrop(data as string).catch(() => null)
  return data as string
}
/** Posts it, or reads its comments, this second instead of on the next minute. */
export async function runDrop(id: string): Promise<{ ran: number; claims: number; failed: number }> {
  const { data, error } = await supabase.functions.invoke('wall-drops', { body: { drop_id: id } })
  if (error || data?.error) throw new Error(data?.error ?? 'We couldn’t check just now. It also checks by itself, so nothing is lost.')
  return data
}
export async function dropAction(id: string, action: 'cancel' | 'close' | 'reopen' | 'retry') {
  const { error } = await supabase.rpc('wall_drop_action', { p_drop: id, p_action: action })
  if (error) throw new Error(error.message)
}

/** Does this shop have wall drops? null while we're finding out. Founder shops always do. */
export function useWallDrops(): boolean | null {
  const { shop } = useSession()
  const free = !!shop && isFounder(shop.plan), possible = !!shop && can(shop.plan, 'inventory')
  const [on, setOn] = useState<boolean | null>(null)
  useEffect(() => {
    if (!shop || free || !possible) return
    let live = true
    supabase.rpc('my_addon', { p_shop: shop.id, p_addon: 'wall_drops' }).then(({ data }) => { if (live) setOn(data === true) }, () => { if (live) setOn(false) })
    return () => { live = false }
  }, [shop?.id, free, possible]) // eslint-disable-line react-hooks/exhaustive-deps
  return free ? true : !possible ? false : on
}

// ---------- The words on the posts ----------
type Piece = { live_number: string; name: string; label: string; price: number; qty: number }
const size = (l: string) => (l && l !== 'One size' && l !== 'Default' ? l : '')

/** One piece's own post. */
export function pieceMessage(p: Piece, word: string): string {
  const n = showLive(p.live_number)
  return [
    `✨ ${p.name}${size(p.label) ? ` (${size(p.label)})` : ''}`,
    `💛 #${n} · ${money(p.price)}${p.qty > 1 ? ` · ${p.qty} available` : ''}`,
    `To claim it, comment "${word} ${n}". First comment gets it! Changed your mind? Comment "Pass ${n}".`,
  ].join('\n\n')
}
/** One post with every piece. */
export function albumMessage(title: string, list: Piece[], word: string): string {
  return [
    `✨ ${title.trim() || 'Wall drop'} ✨`,
    list.map(p => `#${showLive(p.live_number)} · ${p.name}${size(p.label) ? ` (${size(p.label)})` : ''} · ${money(p.price)}${p.qty > 1 ? ` · ${p.qty} available` : ''}`).join('\n'),
    `To claim one, comment "${word}" and its number, like "${word} ${showLive(list[0]?.live_number ?? '4821')}". First comment gets it! Changed your mind? Comment "Pass" and the number.`,
  ].join('\n\n')
}

/** "Tue, Jan 5 at 7:00 PM" on the seller's own clock. */
export const dropTime = (iso: string) => new Date(iso).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
