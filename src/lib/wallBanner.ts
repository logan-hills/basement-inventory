// The banner on a wall drop's photo: Live #, what to comment and the price, right on the picture (Logan, 2026-12-30).
// Drawn on a copy, so the piece's own photo in Stock never changes. supabase/058_wall_drop_banner.sql posts the copy.
import { supabase } from './supabase'
import { photoUrls } from './data'
import { showLive } from './liveNumbers'

const W = 1080, BAR = 238, EDGE = 11
const DARK = '#1E1612', GOLD = '#FFD36E', CREAM = '#FBEFDC'
const FONT = 'Inter, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif'

export type BannerText = { live_number: string; price: number; word: string }

/** "$15", or "$15.50" when there are cents. */
const short = (n: number) => `$${n.toLocaleString('en-US', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`

/**
 * The photo with its banner, as a JPEG. The banner sits under the photo, never over the piece. `square` is for one post
 * with everything, where Facebook crops the pictures into a grid and would cut a tall one's banner off.
 */
export async function drawBanner(photo: Blob, t: BannerText, square: boolean): Promise<Blob> {
  const img = await createImageBitmap(photo)
  // The app's font may not be on this screen yet. Without it the letters still draw, just plainer.
  await Promise.race([Promise.all([400, 700, 800].map(w => document.fonts.load(`${w} 60px Inter`, '$0'))), new Promise(r => setTimeout(r, 1500))]).catch(() => null)
  const top = square ? W - BAR : Math.round(Math.min(W * 1.25, Math.max(W * 0.7, (W * img.height) / img.width)))
  const c = document.createElement('canvas')
  c.width = W; c.height = top + BAR
  const x = c.getContext('2d')!
  x.imageSmoothingQuality = 'high'
  x.fillStyle = DARK; x.fillRect(0, 0, c.width, c.height)

  const put = (scale: number) => { const w = img.width * scale, h = img.height * scale; x.drawImage(img, (W - w) / 2, (top - h) / 2, w, h) }
  const cover = Math.max(W / img.width, top / img.height), fit = Math.min(W / img.width, top / img.height)
  x.save(); x.beginPath(); x.rect(0, 0, W, top); x.clip()
  if (fit / cover > 0.88) put(cover)
  else {
    // Filling the space would cut a good part of the piece off: show all of it, on a soft copy of itself.
    let soft: CanvasImageSource = img
    for (const size of [64, 12, 36, 108, 324]) { // shrink it to a few dots, then grow it in steps, so it blurs smoothly
      const s = document.createElement('canvas'); s.width = s.height = size
      const sx = s.getContext('2d')!
      sx.imageSmoothingQuality = 'high'; sx.drawImage(soft, 0, 0, size, size)
      soft = s
    }
    x.drawImage(soft, 0, 0, W, top)
    x.fillStyle = 'rgba(30, 22, 18, .45)'; x.fillRect(0, 0, W, top)
    put(fit)
  }
  x.restore()
  img.close()

  const pill = (left: number, y: number, w: number, h: number, r: number, color: string) => { x.fillStyle = color; x.beginPath(); x.roundRect(left, y, w, h, r); x.fill() }
  const write = (s: string, size: number, weight: number, color: string, at: number, y: number, align: CanvasTextAlign = 'left', most = 9999) => {
    x.textAlign = align; x.textBaseline = 'alphabetic'; x.fillStyle = color
    x.font = `${weight} ${size}px ${FONT}`
    const w = x.measureText(s).width
    if (w > most) x.font = `${weight} ${Math.floor((size * most) / w)}px ${FONT}`
    x.fillText(s, at, y)
    return Math.min(w, most)
  }

  x.font = `700 38px ${FONT}`
  pill(38, 38, x.measureText('WALL DROP').width + 64, 78, 39, 'rgba(30, 22, 18, .93)')
  write('WALL DROP', 38, 700, GOLD, 70, 91)

  x.fillStyle = GOLD; x.fillRect(0, top, W, EDGE)
  const n = showLive(t.live_number), price = short(t.price)
  write('LIVE #', 34, 700, GOLD, 46, top + 68)
  const numW = write(n, 130, 800, CREAM, 42, top + 188)
  x.font = `800 92px ${FONT}`
  const priceW = Math.min(300, x.measureText(price).width), box = priceW + 72
  pill(W - 42 - box, top + 56, box, 138, 32, GOLD)
  write(price, 92, 800, DARK, W - 42 - box / 2, top + 158, 'center', 300)
  const from = 42 + numW + 24, to = W - 42 - box - 24, mid = (from + to) / 2
  write('Comment', 45, 400, CREAM, mid, top + 104, 'center', to - from)
  write(`${t.word} ${n}`, 58, 700, '#FFE29A', mid, top + 170, 'center', to - from)

  return await new Promise<Blob>((ok, bad) => c.toBlob(b => (b ? ok(b) : bad(new Error('We couldn’t draw the banner.'))), 'image/jpeg', 0.88))
}

/** The banner for a photo already in Stock. */
export async function bannerFor(path: string, t: BannerText, square: boolean): Promise<Blob> {
  const url = (await photoUrls([path]))[path]
  if (!url) throw new Error('That photo didn’t load.')
  const res = await fetch(url)
  if (!res.ok) throw new Error('That photo didn’t load.')
  return drawBanner(await res.blob(), t, square)
}

/** Draws and saves every banner, a few at a time. Gives back each piece's saved copy; a photo that won't draw is left out and posts plain. */
export async function saveBanners(shopId: string, list: (BannerText & { id: string; path: string })[], square: boolean): Promise<Map<string, string>> {
  const out = new Map<string, string>(), todo = [...list]
  await Promise.all([1, 2, 3].map(async () => {
    for (let p = todo.shift(); p; p = todo.shift()) {
      try {
        const blob = await bannerFor(p.path, p, square), path = `${shopId}/wall/${crypto.randomUUID()}.jpg`
        const up = await supabase.storage.from('item-photos').upload(path, blob, { contentType: 'image/jpeg' })
        if (!up.error) out.set(p.id, path)
      } catch { /* the plain photo goes up instead */ }
    }
  }))
  return out
}
export async function dropBanners(paths: string[]) {
  if (paths.length) await supabase.storage.from('item-photos').remove(paths).catch(() => null)
}
