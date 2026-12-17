import { Room, RoomEvent, Track, createLocalTracks, type LocalAudioTrack, type LocalVideoTrack } from 'livekit-client'
import { supabase } from './supabase'

/**
 * Go live from inside NovaScan. The seller's camera and mic go to our relay (LiveKit) over WebRTC, which
 * works in any browser and inside the iPhone and Android apps. The server (Edge Function `live-studio`)
 * then sends that video on to the slot's Facebook live. The stream key never comes to the device.
 *
 * This lives outside React on purpose: the seller can open the comment bot or any other screen while
 * live, and the camera keeps going. Only "End my live" (or the stop time) ends it.
 */

export type StudioShape = 'tall' | 'wide'
export type StudioStep = 'off' | 'camera' | 'connecting' | 'sending' | 'error'
export type StudioState = {
  step: StudioStep
  slotId: string | null
  shape: StudioShape
  facing: 'user' | 'environment'
  micOn: boolean
  error: string
  video: LocalVideoTrack | null
}

let room: Room | null = null
let audio: LocalAudioTrack | null = null
let wake: { release: () => Promise<void> } | null = null
let stopTimer: ReturnType<typeof setTimeout> | null = null
let watch: ReturnType<typeof setInterval> | null = null
let state: StudioState = { step: 'off', slotId: null, shape: defaultShape(), facing: 'user', micOn: true, error: '', video: null }
const subs = new Set<(s: StudioState) => void>()

function set(patch: Partial<StudioState>) {
  state = { ...state, ...patch }
  subs.forEach(f => f(state))
}
export const studioState = () => state
export function onStudio(f: (s: StudioState) => void) { subs.add(f); return () => { subs.delete(f) } }

/** Phones go live tall (like a Reel); computers go live wide. The seller can switch. */
export function defaultShape(): StudioShape {
  if (typeof navigator === 'undefined') return 'wide'
  return /iPhone|iPod|Android.*Mobile/i.test(navigator.userAgent) ? 'tall' : 'wide'
}
export const canUseCamera = () => typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia

async function call(slotId: string, action: string, extra: Record<string, unknown> = {}) {
  const { data, error } = await supabase.functions.invoke('live-studio', { body: { live_slot_id: slotId, action, ...extra } })
  if (error) {
    // The function's own message is in the response body.
    let msg = error.message
    try { const body = await (error as any).context?.json?.(); if (body?.error) msg = body.error } catch { /* keep msg */ }
    if (msg === 'not_set_up') msg = 'Going live from the app isn’t switched on yet. Use a streaming app below for now.'
    throw new Error(msg)
  }
  return data as any
}

/** Is the in-app Go live set up on the server? (false = show the streaming-app way instead) */
export async function studioReady(slotId: string): Promise<{ ready: boolean; sending: boolean }> {
  try { return await call(slotId, 'status') } catch { return { ready: false, sending: false } }
}

function sizeFor(shape: StudioShape) {
  return shape === 'tall' ? { width: 720, height: 1280 } : { width: 1280, height: 720 }
}

/** Step 1: turn on the camera and mic and show a preview. Nothing is sent yet. */
export async function cameraOn(slotId: string, opts: Partial<Pick<StudioState, 'shape' | 'facing'>> = {}) {
  if (state.step === 'connecting' || state.step === 'sending') return
  const shape = opts.shape ?? state.shape, facing = opts.facing ?? state.facing
  state.video?.stop(); audio?.stop()
  try {
    const tracks = await createLocalTracks({
      audio: { echoCancellation: true, noiseSuppression: true },
      video: { facingMode: facing, resolution: { ...sizeFor(shape), frameRate: 30 } },
    })
    audio = (tracks.find(t => t.kind === Track.Kind.Audio) as LocalAudioTrack) ?? null
    const video = (tracks.find(t => t.kind === Track.Kind.Video) as LocalVideoTrack) ?? null
    if (!state.micOn) await audio?.mute()
    set({ step: 'camera', slotId, shape, facing, video, error: '' })
  } catch (e: any) {
    const denied = /denied|permission|notallowed/i.test(`${e?.name} ${e?.message}`)
    set({ step: 'error', slotId, error: denied
      ? 'NovaScan isn’t allowed to use your camera or microphone. Allow both in your phone or browser settings, then tap Turn on my camera again.'
      : `Your camera didn’t turn on: ${e?.message ?? e}` })
  }
}

/** Front or back camera (phones). Works before and during the live. */
export async function flipCamera() {
  const facing = state.facing === 'user' ? 'environment' : 'user'
  if (state.video && (state.step === 'sending' || state.step === 'connecting')) {
    await state.video.restartTrack({ facingMode: facing, resolution: { ...sizeFor(state.shape), frameRate: 30 } })
    set({ facing, video: state.video })
  } else if (state.slotId) await cameraOn(state.slotId, { facing })
}

export async function setShape(shape: StudioShape) {
  if (state.step === 'sending' || state.step === 'connecting') return
  if (state.slotId && state.video) await cameraOn(state.slotId, { shape })
  else set({ shape })
}

/** Intermission: stop sending the camera picture (the poster covers the live); back on when it ends. */
export async function setCameraPaused(paused: boolean) {
  const v = state.video
  if (!v) return
  try { if (paused) await v.mute(); else await v.unmute() } catch { /* the poster still covers the live */ }
}

export async function toggleMic() {
  const micOn = !state.micOn
  if (audio) { if (micOn) await audio.unmute(); else await audio.mute() }
  set({ micOn })
}

/** Step 2: send the camera to Facebook. `endsAt` = the slot's stop time (the camera turns off then). */
export async function goLive(slotId: string, endsAt?: string) {
  if (state.step === 'connecting' || state.step === 'sending') return
  if (!state.video || state.slotId !== slotId) await cameraOn(slotId)
  if (!state.video) return
  set({ step: 'connecting', error: '' })
  try {
    const { url, token } = await call(slotId, 'join')
    await room?.disconnect().catch(() => null)
    room = new Room({ adaptiveStream: false, dynacast: false })
    room.on(RoomEvent.Disconnected, () => { if (state.step === 'sending') set({ step: 'error', error: 'Your connection dropped. Tap Go live on Facebook to keep going.' }) })
    await room.connect(url, token)
    await room.localParticipant.publishTrack(state.video, {
      source: Track.Source.Camera, simulcast: false,
      videoEncoding: { maxBitrate: 3_000_000, maxFramerate: 30 },
    })
    if (audio) await room.localParticipant.publishTrack(audio, { source: Track.Source.Microphone })
    await call(slotId, 'start', { shape: state.shape })
    keepAwake()
    if (stopTimer) clearTimeout(stopTimer)
    if (endsAt) setStudioEnd(slotId, endsAt)
    set({ step: 'sending' })
    watchSending(slotId)
  } catch (e: any) {
    await room?.disconnect().catch(() => null); room = null
    set({ step: 'error', error: e?.message ?? String(e) })
  }
}

/** End: stop sending, turn off the camera. */
export async function endLive() {
  const slotId = state.slotId
  if (stopTimer) { clearTimeout(stopTimer); stopTimer = null }
  if (watch) { clearInterval(watch); watch = null }
  if (slotId) await call(slotId, 'stop').catch(() => null)
  await room?.disconnect().catch(() => null); room = null
  state.video?.stop(); audio?.stop(); audio = null
  wake?.release().catch(() => null); wake = null
  set({ step: 'off', video: null, error: '' })
}

/** Keep the phone screen from going to sleep during the live (where the browser allows it). */
async function keepAwake() {
  try { wake = await (navigator as any).wakeLock?.request('screen') } catch { /* not supported */ }
}

/** The slot's stop time moved (Extend 30 minutes): keep sending until the new end. */
export function setStudioEnd(slotId: string, endsAt: string) {
  if (stopTimer) clearTimeout(stopTimer)
  stopTimer = setTimeout(() => { if (state.slotId === slotId) endLive() }, Math.max(0, Date.parse(endsAt) - Date.now()) + 2000)
}

/** While live, check every 15 seconds that the video is really still reaching Facebook. Never show "live" when it isn't. */
function watchSending(slotId: string) {
  if (watch) clearInterval(watch)
  let misses = 0
  watch = setInterval(async () => {
    if (state.step !== 'sending' || state.slotId !== slotId) { if (watch) clearInterval(watch); watch = null; return }
    const r = await call(slotId, 'status').catch(() => null)
    if (!r || r.sending == null) return
    misses = r.sending === false ? misses + 1 : 0
    // Three clear "not sending" answers in a row (45 seconds). Keep the camera connected so Go live can resume at once.
    if (misses >= 3) {
      if (watch) clearInterval(watch); watch = null
      set({ step: 'error', error: 'Your video stopped reaching Facebook. Tap Go live on Facebook to get back on.' })
    }
  }, 15000)
}
