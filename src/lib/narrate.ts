/* Nova reads lessons out loud with the device's own voice (Web Speech API): free, works offline, no account.
   Speaks a queue of chunks so a how-to can reveal each step as Nova reads it. */
import { useEffect, useState } from 'react'

/** Nova's read-aloud voice is switched OFF for launch (Logan, 2026-12-11). Flip to true to bring it back:
    the buttons, the "Voice and speed" panel and narration all return, and the lessons that mention it
    (tour "Let Nova read to you", privacy-ai) need their voice lines put back too. */
export const NOVA_VOICE = false

const KEY = 'nova-voice'
const synth = () => (NOVA_VOICE && typeof window !== 'undefined' && 'speechSynthesis' in window ? window.speechSynthesis : null)
export const canNarrate = () => !!synth()

// Apple's joke voices (and a few very robotic ones) never read a lesson.
const NOVELTY = /Albert|Bad News|Bahh|Bells|Boing|Bubbles|Cellos|Wobble|Zarvox|Trinoids|Whisper|Jester|Organ|Superstar|Good News|Junior|Ralph|Fred|Kathy|Grandma|Grandpa|Rocko|Shelley|Sandy|Flo|Eddy|Reed/i
// Warm women's voices that suit Nova, best first.
const WARM = [/Ava/i, /Samantha/i, /Allison/i, /Zoe/i, /Nicky/i, /Susan/i, /Aria/i, /Jenny/i, /Michelle/i, /Google US English/i, /Victoria/i, /Karen/i, /Zira/i]
const quality = (v: SpeechSynthesisVoice) => {
  let q = 0
  if (/premium/i.test(v.name)) q += 6
  if (/enhanced|natural|neural|online/i.test(v.name)) q += 4
  const w = WARM.findIndex(re => re.test(v.name)); if (w >= 0) q += 3 - w / 10
  if (/en-US/i.test(v.lang)) q += 1
  if (v.localService === false) q += 1
  return q
}
/** English voices on this device, the most natural first (novelty voices left out). */
export function listVoices(): SpeechSynthesisVoice[] {
  return (synth()?.getVoices() ?? []).filter(v => /^en(-|_)/i.test(v.lang) && !NOVELTY.test(v.name)).sort((a, b) => quality(b) - quality(a))
}
const NAME_KEY = 'nova-voice-name'
export const savedVoiceName = () => { try { return localStorage.getItem(NAME_KEY) ?? '' } catch { return '' } }
export const saveVoiceName = (n: string) => { try { localStorage.setItem(NAME_KEY, n) } catch { /* ignore */ } }
function pickVoice(): SpeechSynthesisVoice | undefined {
  const all = listVoices()
  return all.find(v => v.name === savedVoiceName()) ?? all[0]
}
/** True when the best voice here is a basic one, so we can suggest a free upgrade. */
export const voiceIsBasic = () => { const v = pickVoice(); return !v || !/premium|enhanced|natural|neural|online/i.test(v.name) }
/** Where this device keeps its free, better voices. */
export function voiceUpgradeTip(): string {
  const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent
  if (/iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && 'ontouchend' in document)) return 'On iPhone or iPad: open Settings, then Accessibility, then Spoken Content, then Voices, then English. Pick a voice like Ava and tap the one marked Enhanced or Premium to download it (it\'s free). Then come back and choose it here.'
  if (/Macintosh/i.test(ua)) return 'On a Mac: open System Settings, then Accessibility, then Spoken Content. Click the System voice menu, choose Manage Voices, and download a voice marked Enhanced or Premium, like Ava (it\'s free). Then choose it here.'
  if (/Android/i.test(ua)) return 'On Android: open Settings, search for "Text-to-speech output," open Google\'s speech engine settings, and install the English voice data. Then choose it here.'
  if (/Windows/i.test(ua)) return 'On Windows: the Edge browser has the most natural voices built in, like "Microsoft Aria Online (Natural)." Open this lesson in Edge for the best Nova voice.'
  return 'Your device may offer more natural voices in its speech or accessibility settings. They are free to download.'
}
/** Say one short line (for "hear a sample"). */
export function sample(text = "Hi love, I'm Nova! I'll read every lesson to you, one step at a time.") { narrate([{ text }]) }

let run = 0
/** Stop whatever Nova is saying. */
export function stopNarration() { run++; synth()?.cancel(); emit(false) }

export type Chunk = { text: string; onStart?: () => void }
/** Read the chunks in order. Calls onDone when the last one finishes (not when stopped). */
export function narrate(chunks: Chunk[], onDone?: () => void) {
  const s = synth(); if (!s) return
  stopNarration()
  const mine = ++run
  const list = chunks.filter(c => c.text.trim())
  const next = (n: number) => {
    if (mine !== run) return
    if (n >= list.length) { emit(false); onDone?.(); return }
    const c = list[n]
    const u = new SpeechSynthesisUtterance(clean(c.text))
    const v = pickVoice(); if (v) { u.voice = v; u.lang = v.lang }
    u.rate = rate(); u.pitch = 1.08
    u.onstart = () => { if (mine === run) { emit(true); c.onStart?.() } }
    u.onend = () => next(n + 1)
    u.onerror = () => next(n + 1)
    s.speak(u)
  }
  next(0)
}

/** Strip symbols that sound odd read aloud. */
const clean = (t: string) => t.replace(/[✓✕•→›‹★✦]/g, ' ').replace(/−\$/g, 'minus $').replace(/\s+/g, ' ').trim()

const RATE_KEY = 'nova-voice-rate'
export const rate = () => { try { return Number(localStorage.getItem(RATE_KEY)) || 0.95 } catch { return 0.95 } }
export const setRate = (r: number) => { try { localStorage.setItem(RATE_KEY, String(r)) } catch { /* ignore */ } }

// Speaking state for Nova's mouth.
const subs = new Set<(on: boolean) => void>()
function emit(on: boolean) { subs.forEach(f => f(on)) }
export function useSpeaking() {
  const [on, setOn] = useState(false)
  useEffect(() => { subs.add(setOn); return () => { subs.delete(setOn) } }, [])
  return on
}

/** Whether the seller wants Nova to read every slide to her (saved on this device). */
export function useVoiceSetting(): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(() => { if (!NOVA_VOICE) return false; try { return localStorage.getItem(KEY) === 'on' } catch { return false } })
  useEffect(() => {
    // Some browsers load voices late; asking once wakes the list up.
    synth()?.getVoices()
    return () => stopNarration()
  }, [])
  return [on, (v: boolean) => { setOn(v); try { localStorage.setItem(KEY, v ? 'on' : 'off') } catch { /* ignore */ } if (!v) stopNarration() }]
}

/** The voice list, refreshed when the device finishes loading its voices. */
export function useVoices() {
  const [vs, setVs] = useState<SpeechSynthesisVoice[]>(() => listVoices())
  useEffect(() => {
    const s = synth(); if (!s) return
    const up = () => setVs(listVoices())
    s.addEventListener?.('voiceschanged', up); up()
    return () => s.removeEventListener?.('voiceschanged', up)
  }, [])
  return vs
}
