import { useEffect, useRef, useState } from 'react'
import {
  cameraOn, canUseCamera, endLive, flipCamera, goLive, onStudio, setShape, studioState, toggleMic, type StudioState,
} from '../lib/studio'
import { fmtTime } from '../lib/stage'
import { supabase } from '../lib/supabase'

/** The overlay page (banner, room rules, giveaways) for the seller's own token, as a see-through layer. */
function overlaySrc(token: string) {
  return `${window.location.origin}${window.location.pathname}#/overlay/${token}/preview`
}

/** The seller's private overlay token, for drawing their banner over the camera preview. */
export function useOverlayToken(): string | null {
  const [t, setT] = useState<string | null>(null)
  useEffect(() => { supabase.rpc('my_overlay_token').then(({ data }) => setT((data as string) ?? null), () => null) }, [])
  return t
}

/** Live state of the in-app camera (shared by every screen). */
export function useStudio(): StudioState {
  const [s, setS] = useState(studioState())
  useEffect(() => onStudio(setS), [])
  return s
}

/** Shows the seller's own camera. Mirrored for the front camera, like a mirror (viewers see it the right way round). */
export function StudioPreview({ s, small, overlay, test }: { s: StudioState; small?: boolean; overlay?: string | null; test?: boolean }) {
  const ref = useRef<HTMLVideoElement>(null)
  const [frameReady, setFrameReady] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!el || !s.video) return
    s.video.attach(el)
    return () => { s.video?.detach(el) }
  }, [s.video])
  return (
    <div className={`studio-preview ${s.shape} ${small ? 'small' : ''}`}>
      {s.video
        ? <video ref={ref} autoPlay playsInline muted className={s.facing === 'user' ? 'mirror' : ''} />
        : <div className="studio-blank"><span aria-hidden>🎥</span><span>Your camera shows here</span></div>}
      {/* What shoppers see on top of the camera: the active item's banner, room rules and giveaways. */}
      {/* color-scheme must match the overlay page (normal), or the browser paints the frame solid and hides the camera. */}
      {overlay && s.video && <iframe className={`studio-overlay ${frameReady ? 'ready' : ''}`} src={overlaySrc(overlay)} title="Your banners as shoppers see them" tabIndex={-1}
        onLoad={() => setTimeout(() => setFrameReady(true), 400)} />}
      {s.step === 'sending' && <span className="studio-live-dot">● LIVE</span>}
      {test && s.video && s.step !== 'sending' && <span className="studio-test-dot">TEST LIVE · only you see this</span>}
    </div>
  )
}

/**
 * Go live on Facebook from inside NovaScan: camera preview, one big button, and an End button.
 * `open` = the Go Live key exists (preview or start time). `publicAt` = when viewers can see it.
 */
export default function GoLiveStudio({ slotId, open, publicAt, endsAt, streaming }: { slotId: string; open: boolean; publicAt: string; endsAt: string; streaming: boolean }) {
  const s = useStudio()
  const mine = s.slotId === slotId || s.step === 'off'
  const [confirmEnd, setConfirmEnd] = useState(false)
  const beforeStart = Date.now() < Date.parse(publicAt)
  const overlay = useOverlayToken()
  // Go live is official and on time: it unlocks at the booked start, not before. Until then it's a Test live.
  const canGo = open && !beforeStart

  if (!canUseCamera()) {
    return <p className="muted">This browser can’t use a camera. Open NovaScan in the iPhone or Android app, or in Chrome or Safari, to go live from here.</p>
  }
  if (!mine) return <p className="muted">Your camera is busy with another live. End that one first.</p>

  const sending = s.step === 'sending'
  const busy = s.step === 'connecting'
  return (
    <div className="studio stack">
      <StudioPreview s={s} overlay={overlay} test={beforeStart} />

      {s.step === 'error' && <p className="onair-error" role="alert">{s.error}</p>}

      {sending && (
        <p className="studio-status" aria-live="polite">
          {streaming ? <><b>You’re live on the Page.</b> Smile, you’re on!</>
            : beforeStart ? <><b>Private test.</b> Your video is reaching Facebook. Nobody sees you until {fmtTime(publicAt)}.</>
            : <><b>Starting your broadcast…</b> It can take up to a minute or two to show up on the Page. Keep this screen open and don’t tap End.</>}
        </p>
      )}

      {/* The one big button. */}
      {s.step === 'off' || (s.step === 'error' && !s.video) ? (
        <button className="btn gold big" onClick={() => cameraOn(slotId)}>{beforeStart ? '🎬 Start a test live' : 'Turn on my camera'}</button>
      ) : !sending ? (
        <button className="btn gold big studio-go" disabled={!canGo || busy} onClick={() => goLive(slotId, endsAt)}>
          {busy ? 'Connecting…' : canGo ? 'Go live on Facebook' : beforeStart ? `Go live unlocks at ${fmtTime(publicAt)}` : 'Your Go Live key is on its way…'}
        </button>
      ) : confirmEnd ? (
        <div className="row-gap">
          <button className="btn danger big" onClick={() => { setConfirmEnd(false); endLive() }}>Yes, end my live</button>
          <button className="btn ghost big" onClick={() => setConfirmEnd(false)}>Keep going</button>
        </div>
      ) : (
        <button className="btn outline-gold big" onClick={() => setConfirmEnd(true)}>End my live</button>
      )}

      {s.video && (
        <div className="studio-tools row-gap">
          <button className="btn ghost" onClick={() => flipCamera()}>🔄 Flip camera</button>
          <button className={`btn ghost ${s.micOn ? '' : 'studio-muted'}`} onClick={() => toggleMic()}>{s.micOn ? '🎙️ Mic on' : '🔇 Mic off'}</button>
          {!sending && !busy && (
            <span className="row-gap">
              <button className={`chip ${s.shape === 'tall' ? 'on' : ''}`} onClick={() => setShape('tall')}>Tall (phone)</button>
              <button className={`chip ${s.shape === 'wide' ? 'on' : ''}`} onClick={() => setShape('wide')}>Wide (computer)</button>
            </span>
          )}
          {!sending && !busy && <button className="btn ghost" onClick={() => endLive()}>{beforeStart ? 'End test' : 'Turn camera off'}</button>}
        </div>
      )}

      {!sending && (
        <p className="muted small">
          {beforeStart
            ? `Test live: see yourself the way shoppers will, with your banner on top. Make an item active below (or in the bot) to see its banner, and practice with the bot. Nothing goes to Facebook. Go live unlocks at exactly ${fmtTime(publicAt)}.`
            : 'Tap Go live and you’re on the Page in a few seconds. No links, no other apps.'}
          {' '}Keep NovaScan open while you’re live. Your bot, comments and claims are on this page too, and your camera keeps going if you open another screen.
        </p>
      )}
    </div>
  )
}
