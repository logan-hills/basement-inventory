// The picture that goes on a wall drop's post: the piece's photo with a banner under it that says its number.
// Stock photos are only the piece, and shoppers swipe through several at once, so every picture has to carry its own number.
// Square, because Facebook crops anything else when a post has several photos.
import { supabase } from './supabase'
import { wallName, type WallPiece } from './wallText'

const SIZE = 1080, PHOTO = 800, BAND = 78

async function load(url: string): Promise<ImageBitmap> {
  const r = await fetch(url)
  if (!r.ok) throw new Error('One of the photos couldn’t be opened. Check your internet and try again.')
  return createImageBitmap(await r.blob())
}
/** Breaks text into at most `max` lines that fit, with … when there's more. */
function lines(ctx: CanvasRenderingContext2D, text: string, width: number, max: number): string[] {
  const out: string[] = []
  let line = ''
  for (const w of text.split(/\s+/)) {
    const next = line ? `${line} ${w}` : w
    if (!line || ctx.measureText(next).width <= width) line = next
    else { out.push(line); line = w }
  }
  if (line) out.push(line)
  const cut = out.slice(0, max)
  if (out.length > max) cut[max - 1] += '…'
  return cut.map((l, i) => {
    if (ctx.measureText(l).width <= width) return l
    let s = l.replace(/…$/, '')
    while (s && ctx.measureText(`${s}…`).width > width) s = s.slice(0, -1)
    return i === cut.length - 1 || s ? `${s}…` : l
  })
}

export async function drawBanner(p: WallPiece, photo: string | null): Promise<Blob> {
  const c = document.createElement('canvas')
  c.width = c.height = SIZE
  const ctx = c.getContext('2d')!
  // The app's own fonts, if they're ready; a plain one otherwise.
  await Promise.all([document.fonts.load('800 150px Inter'), document.fonts.load('700 50px Fraunces')]).catch(() => null)
  ctx.fillStyle = '#140E0B'; ctx.fillRect(0, 0, SIZE, SIZE)
  if (photo) {
    const img = await load(photo)
    // The whole piece shows, never cropped. A soft, blown-up copy fills the sides.
    const cover = Math.max(SIZE / img.width, PHOTO / img.height), fit = Math.min(SIZE / img.width, PHOTO / img.height)
    const put = (k: number) => ctx.drawImage(img, (SIZE - img.width * k) / 2, (PHOTO - img.height * k) / 2, img.width * k, img.height * k)
    ctx.save()
    ctx.beginPath(); ctx.rect(0, 0, SIZE, PHOTO); ctx.clip()
    ctx.filter = 'blur(30px)'; put(cover * 1.1); ctx.filter = 'none'
    ctx.fillStyle = 'rgba(20,14,11,.45)'; ctx.fillRect(0, 0, SIZE, PHOTO)
    put(fit)
    ctx.restore()
    img.close()
  } else {
    ctx.fillStyle = '#FBEFDC'; ctx.font = '700 84px Fraunces, Georgia, serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
    const l = lines(ctx, wallName(p), SIZE - 160, 4)
    l.forEach((t, i) => ctx.fillText(t, SIZE / 2, PHOTO / 2 + (i - (l.length - 1) / 2) * 100))
  }

  ctx.fillStyle = '#1E1612'; ctx.fillRect(0, PHOTO, SIZE, SIZE - PHOTO)
  ctx.fillStyle = '#FFD36E'; ctx.fillRect(0, PHOTO, SIZE, 8)
  const mid = PHOTO + 8 + (SIZE - PHOTO - 8 - BAND) / 2
  ctx.textAlign = 'left'; ctx.textBaseline = 'middle'
  ctx.font = '800 150px Inter, system-ui, sans-serif'
  const num = `#${p.liveNumber}`, w = ctx.measureText(num).width
  ctx.fillText(num, 40, mid + 6)
  const x = 40 + w + 40, room = SIZE - x - 40
  ctx.fillStyle = '#FBEFDC'; ctx.font = '700 46px Fraunces, Georgia, serif'
  const name = lines(ctx, wallName(p), room, 2), top = mid - (name.length * 52 + 62) / 2 + 26
  name.forEach((t, i) => ctx.fillText(t, x, top + i * 52))
  ctx.fillStyle = '#FFE29A'; ctx.font = '800 54px Inter, system-ui, sans-serif'
  ctx.fillText(`$${p.price.toFixed(2)}`, x, top + name.length * 52 + 8)

  ctx.fillStyle = '#FFD36E'; ctx.fillRect(0, SIZE - BAND, SIZE, BAND)
  ctx.fillStyle = '#140E0B'; ctx.font = '800 40px Inter, system-ui, sans-serif'; ctx.textAlign = 'center'
  ctx.fillText(`Comment SOLD ${p.liveNumber} or CLAIMED ${p.liveNumber}`, SIZE / 2, SIZE - BAND / 2 + 2)
  return new Promise((ok, no) => c.toBlob(b => (b ? ok(b) : no(new Error('The picture couldn’t be made. Try again.'))), 'image/jpeg', 0.9))
}

/** Saves a finished picture where the wall-drops function can read it. Returns its path. */
export async function saveBanner(shopId: string, blob: Blob): Promise<string> {
  const path = `${shopId}/wall/${crypto.randomUUID()}.jpg`
  const { error } = await supabase.storage.from('item-photos').upload(path, blob, { contentType: 'image/jpeg' })
  if (error) throw new Error(`A picture didn’t upload: ${error.message}`)
  return path
}
