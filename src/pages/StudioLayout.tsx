import { useEffect, useRef, useState } from 'react'
import { Room, RoomEvent, Track, type RemoteTrack } from 'livekit-client'
import { OverlayLayers } from './Overlay'

/**
 * What goes to Facebook when a seller uses the built-in Go live button: their camera, full screen,
 * with the product banner, room rules and giveaways drawn on top. LiveKit's recorder opens this page
 * (novascanapp.com/?studio=<overlay token>&url=…&token=…) in its own browser and sends what it sees
 * to the slot's Facebook live. Sellers never open it themselves.
 */
export default function StudioLayout({ overlayToken, url, token }: { overlayToken: string; url: string; token: string }) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const audioBox = useRef<HTMLDivElement>(null)
  const [hasVideo, setHasVideo] = useState(false)

  useEffect(() => {
    document.documentElement.classList.add('overlay-mode', 'studio-mode')
    return () => document.documentElement.classList.remove('overlay-mode', 'studio-mode')
  }, [])

  useEffect(() => {
    if (!url || !token) return
    let started = false
    const start = () => { if (!started) { started = true; console.log('START_RECORDING') } }
    const room = new Room({ adaptiveStream: false, dynacast: false })
    const attach = (t: RemoteTrack) => {
      if (t.kind === Track.Kind.Video && videoRef.current) { t.attach(videoRef.current); setHasVideo(true); setTimeout(start, 500) }
      if (t.kind === Track.Kind.Audio && audioBox.current) audioBox.current.appendChild(t.attach())
    }
    room.on(RoomEvent.TrackSubscribed, attach)
    room.on(RoomEvent.Disconnected, () => console.log('END_RECORDING'))
    room.connect(url, token).then(() => {
      room.remoteParticipants.forEach(p => p.trackPublications.forEach(pub => { if (pub.track) attach(pub.track as RemoteTrack) }))
    }).catch(() => null)
    // Never hold the live up: start sending after a few seconds even if the camera is slow to arrive.
    const t = setTimeout(start, 6000)
    return () => { clearTimeout(t); room.disconnect() }
  }, [url, token])

  return (
    <div className="studio-layout">
      <video ref={videoRef} className="studio-cam" autoPlay playsInline muted />
      {!hasVideo && <div className="studio-wait">Starting the camera…</div>}
      <div ref={audioBox} hidden />
      <OverlayLayers token={overlayToken} />
    </div>
  )
}
