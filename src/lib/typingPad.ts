/* The Dazzle keyboard: our own big on-screen keyboard for phones and iPads.
   Why: when a Bluetooth scanner is paired, it counts as a keyboard, so iPhone, iPad and most
   Android phones hide their own on-screen keyboard. The Dazzle keyboard pops up in its place
   whenever you tap a box and your phone's keyboard doesn't show.
   RULE: when you change how this works, update the gear and receive lessons (src/lessons/gear.ts, receive.ts). */

export type PadMode = 'auto' | 'always' | 'off'

const KEY = 'typingPad'
const listeners = new Set<() => void>()

let mode: PadMode = 'auto'
try { const m = localStorage.getItem(KEY); if (m === 'always' || m === 'off') mode = m } catch { /* private window */ }

export const padMode = () => mode
export function setPadMode(m: PadMode) {
  mode = m
  try { localStorage.setItem(KEY, m) } catch { /* private window: lasts this visit */ }
  listeners.forEach(f => f())
}
export function onPadMode(f: () => void) { listeners.add(f); return () => { listeners.delete(f) } }

export const PAD_MODES: { k: PadMode; label: string; hint: string }[] = [
  { k: 'auto', label: 'Automatic', hint: 'Pops up when your phone\'s keyboard doesn\'t, like when a scanner is paired.' },
  { k: 'always', label: 'Always', hint: 'Use the big Dazzle keyboard every time you tap a box.' },
  { k: 'off', label: 'Off', hint: 'Never show it. Double-press your scanner\'s button to bring your phone\'s keyboard back.' },
]

/** Phones and iPads only: a computer has a real keyboard. */
export function isTouchDevice() {
  if (typeof window === 'undefined') return false
  if (window.matchMedia?.('(hover: none) and (pointer: coarse)').matches) return true
  return navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent) // iPadOS asks for the desktop site
}

const TEXT_TYPES = new Set(['', 'text', 'search', 'number', 'tel', 'email', 'url', 'password'])

/** A box you type into (not a checkbox, date picker or read-only box). */
export function isTypingBox(el: Element | null): el is HTMLInputElement | HTMLTextAreaElement {
  if (el instanceof HTMLTextAreaElement) return !el.readOnly && !el.disabled
  if (el instanceof HTMLInputElement) return TEXT_TYPES.has(el.type) && !el.readOnly && !el.disabled
  return false
}

/** Numbers-first boxes: prices, quantities, phone numbers. */
export function wantsNumbers(el: HTMLInputElement | HTMLTextAreaElement) {
  const im = el.getAttribute('inputmode')
  return el.type === 'number' || el.type === 'tel' || im === 'numeric' || im === 'decimal' || im === 'tel'
}

/** Set a box's value the way React notices (as if you typed it). */
function setValue(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(el, value)
  el.dispatchEvent(new Event('input', { bubbles: true }))
}

function caret(el: HTMLInputElement | HTMLTextAreaElement): [number, number] | null {
  try { return el.selectionStart == null ? null : [el.selectionStart, el.selectionEnd ?? el.selectionStart] } catch { return null }
}

export function typeText(el: HTMLInputElement | HTMLTextAreaElement, text: string) {
  const max = el.maxLength > 0 ? el.maxLength : Infinity
  const c = caret(el)
  if (!c) { if (el.value.length < max) setValue(el, el.value + text); return }
  const [s, e] = c
  const next = el.value.slice(0, s) + text + el.value.slice(e)
  if (next.length > max) return
  setValue(el, next)
  try { el.setSelectionRange(s + text.length, s + text.length) } catch { /* number boxes */ }
}

export function backspace(el: HTMLInputElement | HTMLTextAreaElement) {
  const c = caret(el)
  if (!c) { setValue(el, el.value.slice(0, -1)); return }
  const [s, e] = c
  if (s === e && s === 0) return
  const from = s === e ? s - 1 : s
  setValue(el, el.value.slice(0, from) + el.value.slice(e))
  try { el.setSelectionRange(from, from) } catch { /* number boxes */ }
}

export function clearBox(el: HTMLInputElement | HTMLTextAreaElement) { setValue(el, '') }

/** Enter: runs the box's own Enter action (look up a scan, save a form), like a real keyboard. */
export function pressEnter(el: HTMLInputElement | HTMLTextAreaElement) {
  if (el instanceof HTMLTextAreaElement) { typeText(el, '\n'); return }
  const ev = new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true })
  const ok = el.dispatchEvent(ev)
  el.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', code: 'Enter', bubbles: true }))
  if (ok && el.form) {
    if (typeof el.form.requestSubmit === 'function') el.form.requestSubmit()
    else el.form.submit()
  }
}

/** Next: hop to the next box on the screen, like Tab. Returns false when it's the last one. */
export function nextBox(el: HTMLElement): HTMLElement | undefined {
  const boxes = [...document.querySelectorAll('input, textarea, select')].filter(b =>
    (isTypingBox(b) || b instanceof HTMLSelectElement) && (b as HTMLElement).offsetParent !== null && !(b as HTMLInputElement).disabled) as HTMLElement[]
  const i = boxes.indexOf(el)
  return i >= 0 ? boxes[i + 1] : undefined
}
export function focusNext(el: HTMLElement) {
  const next = nextBox(el)
  if (!next) return false
  next.focus()
  return true
}
