import { useEffect, useRef, useState } from 'react'
import {
  cameraOn, canUseCamera, endLive, flipCamera, goLive, onStudio, setShape, studioState, toggleMic, type StudioState,
} from '../lib/studio'
import { fmtTime } from '../lib/stage'

/** Live state of the in-app camera (shared by every screen). */
export function useStudio(): StudioState {
  const [s, setS] = useState(studioState())
  useEffect(() => onStudio(setS), [])
  return s
}

/** Shows the seller's own camera. Mirrored for the front camera, like a mirror (viewers see it the right way round). */
export function StudioPreview({ s, small }: { s: StudioState; small?: boolean }) {
  const ref = useRef<HTMLVideoElement>(null)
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
      {s.step === 'sending' && <span className="studio-live-dot">● LIVE</span>}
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

  if (!canUseCamera()) {
    return <p className="muted">This browser can’t use a camera. Open NovaScan in the iPhone or Android app, or in Chrome or Safari, to go live from here.</p>
  }
  if (!mine) return <p className="muted">Your camera is busy with another live. End that one first.</p>

  const sending = s.step === 'sending'
  const busy = s.step === 'connecting'
  return (
    <div className="studio stack">
      <StudioPreview s={s} />

      {s.step === 'error' && <p className="onair-error" role="alert">{s.error}</p>}

      {sending && (
        <p className="studio-status" aria-live="polite">
          {streaming ? <><b>You’re live on the Page.</b> Smile, you’re on!</>
            : beforeStart ? <><b>Private test.</b> Your video is reaching Facebook. Nobody sees you until {fmtTime(publicAt)}.</>
            : <><b>Sending your video to Facebook…</b> You show up on the Page in a few seconds.</>}
        </p>
      )}

      {/* The one big button. */}
      {s.step === 'off' || (s.step === 'error' && !s.video) ? (
        <button className="btn gold big" onClick={() => cameraOn(slotId)}>Turn on my camera</button>
      ) : !sending ? (
        <button className="btn gold big studio-go" disabled={!open || busy} onClick={() => goLive(slotId, endsAt)}>
          {busy ? 'Connecting…' : open ? 'Go live on Facebook' : 'Go live opens at your start time'}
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
          {!sending && !busy && <button className="btn ghost" onClick={() => endLive()}>Turn camera off</button>}
        </div>
      )}

      {!sending && (
        <p className="muted small">
          {open
            ? beforeStart
              ? `Tap Go live now for a private test. Facebook keeps it hidden until ${fmtTime(publicAt)}, then you’re public on the Page by yourself.`
              : 'Tap Go live and you’re on the Page in a few seconds. No links, no other apps.'
            : 'Turn on your camera now to check your lighting and your spot. The Go live button opens at your start time.'}
          {' '}Keep NovaScan open while you’re live. You can open the comment bot and other screens; your camera keeps going.
        </p>
      )}
    </div>
  )
}
