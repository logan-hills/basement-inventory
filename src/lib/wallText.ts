// The words on a wall drop's posts. The app shows them as a preview and the wall-drops function posts the very same ones,
// so what a seller sees is what goes on the Page. No imports here: scripts/wall-sync.mjs copies this file into the function.

export type WallPiece = { liveNumber: string; name: string; label: string; price: number; qty: number }
export type WallMode = 'each' | 'together'

/** The seller's own message at the top of the post. */
export const WALL_INTRO_MAX = 2000

/** How many pieces one drop can hold. One post with every piece stops at 10, so shoppers can still read it. */
export const WALL_MAX: Record<WallMode, number> = { each: 20, together: 10 }

const usd = (n: number) => `$${n.toFixed(2)}`
export const wallName = (p: WallPiece) => `${p.name}${p.label && p.label !== 'One size' && p.label !== 'Default' ? ` - ${p.label}` : ''}`

/** "Friday, Jan 2 at 9:00 PM EST", in the seller's own time zone. */
export function wallCloses(endsAt: string, timeZone: string) {
  const d = new Date(endsAt)
  const f = (o: Intl.DateTimeFormatOptions) => {
    try { return d.toLocaleString('en-US', { ...o, timeZone }) } catch { return d.toLocaleString('en-US', { ...o, timeZone: 'America/New_York' }) }
  }
  return `${f({ weekday: 'long', month: 'short', day: 'numeric' })} at ${f({ hour: 'numeric', minute: '2-digit', timeZoneName: 'short' })}`
}

export function wallMessages(o: { mode: WallMode; title: string; intro: string; shop: string; closes: string; pieces: WallPiece[] }): { liveNumbers: string[]; message: string }[] {
  const head = [`✨ ${o.title.trim()} ✨`, o.intro.trim()].filter(Boolean).join('\n\n')
  const foot = `Claims close ${o.closes}.\nSold by ${o.shop}`
  if (o.mode === 'each') return o.pieces.map(p => ({
    liveNumbers: [p.liveNumber],
    message: `${head}\n\n${wallName(p)}\n🏷️ Live # ${p.liveNumber}\n💰 ${usd(p.price)}${p.qty > 1 ? ` each · ${p.qty} available` : ' · only 1'}\n\nWant it? Comment SOLD ${p.liveNumber} or CLAIMED ${p.liveNumber}. First comment gets it.\nChanged your mind? Comment PASS ${p.liveNumber}.\n${foot}`,
  }))
  const first = o.pieces[0]?.liveNumber ?? '4821'
  return [{
    liveNumbers: o.pieces.map(p => p.liveNumber),
    message: `${head}\n\n${o.pieces.map(p => `🏷️ ${p.liveNumber} · ${wallName(p)} · ${usd(p.price)}${p.qty > 1 ? ` each (${p.qty} available)` : ''}`).join('\n')}\n\nWant one? Its number is on its photo. Comment SOLD or CLAIMED and the number, like SOLD ${first}. First comment gets it.\nChanged your mind? Comment PASS and the number.\n${foot}`,
  }]
}

/** The line under one photo when every piece is in the same post. */
export const wallCaption = (p: WallPiece) => `${wallName(p)}\nLive # ${p.liveNumber} · ${usd(p.price)}\nComment SOLD ${p.liveNumber} or CLAIMED ${p.liveNumber}`
