// The on-stream banners: the product the seller is showing right now, and the room rules.
// The seller picks them in the app; the private overlay link (in Prism, OBS or Streamlabs) shows them on the video.
import { supabase } from './supabase'
import { bestPhoto, photoSel } from './data'
import { FREE_LIVE, isFree, showLive } from './liveNumbers'
import { livePrice } from './lives'

export type Featured = {
  live_number: string
  name?: string
  label?: string
  price?: number | null
  photo?: string | null
  /** What shoppers type to claim it, like "SOLD 4821". */
  claim?: string
  free?: boolean
  at?: string
}

/**
 * The room rules on the live. `style` note = a small 📝 note in a top corner that opens up to show the rules
 * (when the seller taps Pop open, and on its own every few minutes if `auto`); banner = the full rules across the top.
 */
export type RoomRules = {
  on: boolean; title: string; lines: string[]; at?: string
  style?: 'note' | 'banner'; corner?: 'left' | 'right'; auto?: boolean; openAt?: string | null
  /** Intermission: the seller's poster or logo covers the whole live (camera off) until they come back. */
  pause?: Pause | null
}
export type Pause = { on: boolean; image?: string | null; text?: string; at?: string }
export const DEFAULT_PAUSE_TEXT = 'We’ll be right back! 💛'

/** How long the note stays open, and how often it opens by itself. */
export const NOTE_OPEN_MS = 20000
export const NOTE_EVERY_MS = 4 * 60000

/** Is the rules note open right now? */
export function noteOpen(r: RoomRules, now = Date.now()) {
  if (r.openAt && now - Date.parse(r.openAt) < NOTE_OPEN_MS && now >= Date.parse(r.openAt) - 5000) return true
  return r.auto !== false && now % NOTE_EVERY_MS < NOTE_OPEN_MS
}

export const DEFAULT_ROOM_RULES: RoomRules = {
  on: false,
  style: 'note', corner: 'right', auto: true,
  title: 'Welcome! How to shop with us 👑',
  lines: [
    'New here? Comment REGISTER and we will message you privately to set up your account.',
    'To buy, comment SOLD and the Live #, like SOLD 4821.',
    'First comment gets it. Everyone after waits in line.',
    'Changed your mind? Comment PASS and the Live #, like PASS 4821, and the next person in line gets it.',
    'Free items are Live # 100.',
    'Your invoice comes after the live. Thank you for shopping small! 💛',
  ],
}

/** How a Live # reads on the banner: "0100" is "100" (free items). */
export const showNum = (n: string) => showLive(n)

/** What the seller typed ("100", "#4821", "42") as a stored Live Number ("0100", "4821", "0042"). Null if not a number. */
export function toLiveNumber(raw: string): string | null {
  const d = raw.replace(/\D/g, '')
  if (!d || d.length > 4) return null
  return d.padStart(4, '0')
}

/** The claim words shoppers see on the banner: the bot's first claim word, in capitals. */
export const claimText = (claimWord: string | undefined, liveNumber: string) =>
  `${(claimWord || 'sold').toUpperCase()} ${showNum(liveNumber)}`

/**
 * Looks up a Live Number in the shop: name, variation, price and a photo link the overlay can show (good for 12 hours).
 * The price is the one the buyer pays on this live: tonight's live price, else the sale price, else the regular one.
 */
export async function lookupFeatured(shopId: string, liveNumber: string, claimWord?: string, liveId?: string | null): Promise<Featured | null> {
  const claim = claimText(claimWord, liveNumber)
  // Free items all share #100 (the seller picks which piece each buyer gets from the replay), so the banner just says Free item.
  if (isFree(liveNumber)) return { live_number: FREE_LIVE, name: 'Free item', price: 0, free: true, claim }
  const { data } = await supabase.from('variants')
    .select(`id,live_number,label,price,sale_price, item:items(id,name, photos:item_photos(${await photoSel('path,sort')}))`)
    .eq('shop_id', shopId).eq('live_number', liveNumber).limit(1)
  const v: any = data?.[0]
  if (!v) return null
  const path = bestPhoto(v.item?.photos, v.id)
  let photo: string | null = null
  if (path) photo = (await supabase.storage.from('item-photos').createSignedUrl(path, 60 * 60 * 12)).data?.signedUrl ?? null
  const { data: li } = liveId ? await supabase.from('live_items').select('sale_price').eq('live_id', liveId).eq('variant_id', v.id).maybeSingle() : { data: null }
  const price = v.price == null && li?.sale_price == null ? null : livePrice({ sale_price: li?.sale_price ?? null, variant: v })
  return { live_number: v.live_number, name: v.item?.name, label: v.label, price, photo, claim, free: price === 0 }
}

/** Puts a product on the stream (or takes it off, with null). */
export async function setStreamCard(shopId: string, f: Featured | null) {
  const { error } = await supabase.rpc('set_stream_card', { p_shop: shopId, p_featured: f })
  if (error) throw new Error(/set_stream_card|schema cache|function/i.test(error.message) ? 'The stream banner needs a quick database update first (supabase/024).' : error.message)
}

export async function setRoomRules(shopId: string, r: RoomRules) {
  const { error } = await supabase.rpc('set_room_rules', { p_shop: shopId, p_rules: { on: r.on, title: r.title, lines: r.lines, style: r.style ?? 'note', corner: r.corner ?? 'right', auto: r.auto !== false, openAt: r.openAt ?? null, pause: r.pause ?? null } })
  if (error) throw new Error(/set_room_rules|schema cache|function/i.test(error.message) ? 'The room rules banner needs a quick database update first (supabase/024).' : error.message)
}

export async function loadStreamCard(shopId: string): Promise<{ featured: Featured | null; rules: RoomRules | null }> {
  const { data } = await supabase.from('stream_cards').select('featured,rules').eq('shop_id', shopId).maybeSingle()
  return { featured: (data as any)?.featured ?? null, rules: (data as any)?.rules ?? null }
}

/** Price as shoppers see it: "$12", "$12.50" or "FREE". */
export const priceText = (f: Pick<Featured, 'price' | 'free'>) =>
  f.free ? 'FREE' : f.price == null ? '' : `$${Number(f.price).toFixed(Number(f.price) % 1 ? 2 : 0)}`
