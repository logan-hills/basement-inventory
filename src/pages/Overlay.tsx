import { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import GiveawayStage from '../components/GiveawayStage'
import { BannerCard, RulesCard, RulesNote } from '../components/StreamBanner'
import { clockShift, type PublicShow } from '../lib/giveaway'
import { DEFAULT_PAUSE_TEXT, noteOpen, type Featured, type RoomRules } from '../lib/streamBanner'

type SlotState = { featured: Featured | null } | null
type ShopState = { featured: Featured | null; rules: RoomRules | null } | null

/**
 * What shoppers see on the live: the product banner (bottom), the room rules (top), and giveaway popups.
 * /overlay/<token> shows everything; /overlay/<token>/giveaway shows only the giveaway (for a full-screen Prism widget).
 * Added once to Prism (Web widget), OBS or Streamlabs (Browser source). Transparent everywhere except the banners.
 */
export default function Overlay() {
  const { token = '', part } = useParams()
  // /overlay/<token>/preview: the Test live window inside On Air (same spacing as the real in-app live).
  const preview = part === 'preview'
  useEffect(() => {
    const prev = document.body.style.background
    document.documentElement.classList.add('overlay-mode')
    if (preview) document.documentElement.classList.add('studio-pad')
    document.body.style.background = 'transparent'
    return () => { document.body.style.background = prev; document.documentElement.classList.remove('overlay-mode', 'studio-pad') }
  }, [preview])
  return <OverlayLayers token={token} onlyGiveaway={part === 'giveaway'} />
}

/** The banner, room rules and giveaway layers for one seller's overlay token. Also drawn on in-app lives (StudioLayout). */
export function OverlayLayers({ token, onlyGiveaway = false }: { token: string; onlyGiveaway?: boolean }) {
  const [slot, setSlot] = useState<SlotState>(null)
  const [shop, setShop] = useState<ShopState>(null)
  const [gift, setGift] = useState<{ show: PublicShow; shift: number } | null>(null)

  useEffect(() => {
    let alive = true
    const none = Promise.resolve({ data: null })
    async function tick() {
      const [s, c, g] = await Promise.all([
        onlyGiveaway ? none : supabase.rpc('overlay_state', { p_token: token }).then(r => r, () => ({ data: null })),
        onlyGiveaway ? none : supabase.rpc('stream_state', { p_token: token }).then(r => r, () => ({ data: null })),
        supabase.rpc('giveaway_state', { p_token: token }),
      ])
      if (!alive) return
      setSlot((s.data as SlotState) ?? null)
      setShop((c.data as ShopState) ?? null)
      const show = (g.data as PublicShow | null) ?? null
      // Keep the clock difference steady once known, so a spin never jumps mid-turn.
      setGift(prev => show ? { show, shift: prev && Math.abs(prev.shift - clockShift(show, Date.now())) < 1500 ? prev.shift : clockShift(show, Date.now()) } : null)
    }
    tick()
    const t = setInterval(tick, 1000)
    return () => { alive = false; clearInterval(t) }
  }, [token, onlyGiveaway])

  // The newest banner wins: one picked on the comment bot screen, or on a booked slot's On Air screen.
  const a = slot?.featured, b = shop?.featured
  const f = onlyGiveaway ? null : !a ? b : !b ? a : Date.parse(a.at ?? '') > Date.parse(b.at ?? '') ? a : b
  const rules = !onlyGiveaway && shop?.rules?.on && shop.rules.lines?.length ? shop.rules : null
  // Rules show as a 📝 note in a corner unless the seller picked the full banner.
  const asNote = rules ? (rules.style ?? 'note') === 'note' : false
  const g = gift?.show?.visible ? gift : null
  // Intermission: the seller's poster or logo covers everything until they come back on camera.
  const pause = !onlyGiveaway && shop?.rules?.pause?.on ? shop.rules.pause : null
  if (pause) return (
    <div className="overlay-pause">
      {pause.image ? <img src={pause.image} alt="" /> : <span className="overlay-pause-icon" aria-hidden>☕</span>}
      <b>{pause.text || DEFAULT_PAUSE_TEXT}</b>
    </div>
  )
  return (
    <>
      {g && (
        <div className={`overlay-gift spot-${g.show.spot === 'corner' ? 'corner' : 'middle'}`}>
          <GiveawayStage show={g.show} shift={g.shift} variant="overlay" />
        </div>
      )}
      {rules && asNote && <RulesNote r={rules} open={noteOpen(rules)} />}
      <div className="overlay-root">
        {rules && !asNote ? <RulesCard r={rules} onStream /> : <span />}
        <span className="overlay-spacer" />
        {f?.live_number ? <BannerCard f={f} onStream /> : <span />}
      </div>
    </>
  )
}
