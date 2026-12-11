// The on-stream banners: the product the seller is showing right now, and the room rules.
// The seller picks them in the app; the private overlay link (in Prism, OBS or Streamlabs) shows them on the video.
import { supabase } from './supabase'
import { bestPhoto, photoSel } from './data'

/** Free items always use Live # 100 (shared by many products; matched to buyers from the replay). */
export const FREE_LIVE_NUMBER = '0100'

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

export type RoomRules = { on: boolean; title: string; lines: string[]; at?: string }

export const DEFAULT_ROOM_RULES: RoomRules = {
  on: false,
  title: 'Welcome! How to shop with us 👑',
  lines: [
    'New here? Comment REGISTER and we will message you privately to set up your account.',
    'To buy, comment SOLD and the Live #, like SOLD 4821.',
    'First comment gets it. Everyone after waits in line.',
    'Free items are Live # 100.',
    'Your invoice comes after the live. Thank you for shopping small! 💛',
  ],
}

/** "0100" shows as "100", "0042" as "42", "4821" stays "4821". */
export const showNum = (n: string) => n.replace(/^0+(?=\d)/, '') || n

/** What the seller typed ("100", "#4821", "42") as a stored Live Number ("0100", "4821", "0042"). Null if not a number. */
export function toLiveNumber(raw: string): string | null {
  const d = raw.replace(/\D/g, '')
  if (!d || d.length > 4) return null
  return d.padStart(4, '0')
}

/** The claim words shoppers see on the banner: the bot's first claim word, in capitals. */
export const claimText = (claimWord: string | undefined, liveNumber: string) =>
  `${(claimWord || 'sold').toUpperCase()} ${showNum(liveNumber)}`

/** Looks up a Live Number in the shop: name, variation, price and a photo link the overlay can show (good for 12 hours). */
export async function lookupFeatured(shopId: string, liveNumber: string, claimWord?: string): Promise<Featured | null> {
  const { data } = await supabase.from('variants')
    .select(`id,live_number,label,price, item:items(id,name, photos:item_photos(${await photoSel('path,sort')}))`)
    .eq('shop_id', shopId).eq('live_number', liveNumber).limit(1)
  const v: any = data?.[0]
  const claim = claimText(claimWord, liveNumber)
  if (!v) {
    if (liveNumber === FREE_LIVE_NUMBER) return { live_number: liveNumber, name: 'Free item', price: 0, free: true, claim }
    return null
  }
  const path = bestPhoto(v.item?.photos, v.id)
  let photo: string | null = null
  if (path) photo = (await supabase.storage.from('item-photos').createSignedUrl(path, 60 * 60 * 12)).data?.signedUrl ?? null
  const free = liveNumber === FREE_LIVE_NUMBER || Number(v.price) === 0
  return { live_number: v.live_number, name: v.item?.name, label: v.label, price: free ? 0 : v.price, photo, claim, free }
}

/** Puts a product on the stream (or takes it off, with null). */
export async function setStreamCard(shopId: string, f: Featured | null) {
  const { error } = await supabase.rpc('set_stream_card', { p_shop: shopId, p_featured: f })
  if (error) throw new Error(/set_stream_card|schema cache|function/i.test(error.message) ? 'The stream banner needs a quick database update first (supabase/024).' : error.message)
}

export async function setRoomRules(shopId: string, r: RoomRules) {
  const { error } = await supabase.rpc('set_room_rules', { p_shop: shopId, p_rules: { on: r.on, title: r.title, lines: r.lines } })
  if (error) throw new Error(/set_room_rules|schema cache|function/i.test(error.message) ? 'The room rules banner needs a quick database update first (supabase/024).' : error.message)
}

export async function loadStreamCard(shopId: string): Promise<{ featured: Featured | null; rules: RoomRules | null }> {
  const { data } = await supabase.from('stream_cards').select('featured,rules').eq('shop_id', shopId).maybeSingle()
  return { featured: (data as any)?.featured ?? null, rules: (data as any)?.rules ?? null }
}

/** Price as shoppers see it: "$12", "$12.50" or "FREE". */
export const priceText = (f: Pick<Featured, 'price' | 'free'>) =>
  f.free ? 'FREE' : f.price == null ? '' : `$${Number(f.price).toFixed(Number(f.price) % 1 ? 2 : 0)}`
