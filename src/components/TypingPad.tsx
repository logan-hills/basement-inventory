import { useEffect, useRef, useState, type MouseEvent as RMouseEvent, type PointerEvent as RPointerEvent, type ReactNode } from 'react'
import { backspace, clearBox, focusNext, nextBox, isTouchDevice, isTypingBox, onPadMode, padMode, pressEnter, typeText, wantsNumbers } from '../lib/typingPad'

/* The Dazzle keyboard. A paired Bluetooth scanner counts as a keyboard, so the phone hides its own
   on-screen keyboard. When you tap a box and the phone's keyboard doesn't come up, this big
   keyboard pops up instead. Hide it any time; a "Keyboard" button brings it back. */

type Box = HTMLInputElement | HTMLTextAreaElement
const SOFT_KEYBOARD_PX = 150 // a real on-screen keyboard takes far more room than this
const WAIT_MS = 650 // give the phone's own keyboard time to slide up first

const LETTERS = ['qwertyuiop', 'asdfghjkl', 'zxcvbnm']
const DIGITS = '1234567890'
const SYMBOLS = ['-', '.', ',', '@', '/', '$', '#', '&', "'", '(', ')', '!', '?', ':', '+', '"']

const vvHeight = () => window.visualViewport?.height ?? window.innerHeight

export default function TypingPad() {
  const [box, setBox] = useState<Box | null>(null) // the box being typed in
  const [open, setOpen] = useState(false)
  const [numbers, setNumbers] = useState(false)
  const [shift, setShift] = useState(false)
  const [caps, setCaps] = useState(false)
  const [mode, setMode] = useState(padMode())
  const [phoneKb, setPhoneKb] = useState(false) // the phone's own keyboard is on screen
  const full = useRef(0) // screen height with no keyboard on it
  const hardware = useRef(false) // learned: a scanner or keyboard is paired, the phone's keyboard stays hidden
  const timer = useRef<number | undefined>(undefined)
  const padRef = useRef<HTMLDivElement>(null)
  const repeat = useRef<number | undefined>(undefined)
  const touch = isTouchDevice()

  useEffect(() => onPadMode(() => setMode(padMode())), [])

  // Mirror what's in the box, so you always see what you typed, even if the box is behind the keyboard.
  const [shown, setShown] = useState('')
  useEffect(() => {
    if (!box) return
    const sync = () => setShown(box.value)
    sync()
    box.addEventListener('input', sync)
    box.addEventListener('change', sync)
    const t = window.setInterval(sync, 400) // the scanner, or the app, can fill it in too
    return () => { box.removeEventListener('input', sync); box.removeEventListener('change', sync); window.clearInterval(t) }
  }, [box])

  // Watch which box has focus, and whether the phone's own keyboard came up for it.
  useEffect(() => {
    if (!touch) return
    full.current = vvHeight()
    const phoneKeyboardShowing = () => vvHeight() < full.current - SOFT_KEYBOARD_PX

    function onFocusIn(e: FocusEvent) {
      const el = e.target as Element
      if (padRef.current?.contains(el)) return
      if (!isTypingBox(el)) { setBox(null); setOpen(false); return }
      setBox(el)
      setNumbers(wantsNumbers(el))
      const upper = el.getAttribute('autocapitalize') === 'characters'
      setCaps(upper); setShift(false)
      window.clearTimeout(timer.current)
      const m = padMode()
      setPhoneKb(!hardware.current) // assume the phone's keyboard is coming until we've checked
      if (m === 'off') { setOpen(false); return }
      if (m === 'always' || hardware.current) { setOpen(true); return }
      timer.current = window.setTimeout(() => {
        if (document.activeElement !== el) return
        const showing = phoneKeyboardShowing()
        setPhoneKb(showing)
        if (!showing) { hardware.current = true; setOpen(true) }
      }, WAIT_MS)
    }
    function onFocusOut() {
      window.clearTimeout(timer.current)
      // Wait a beat: tapping from one box to the next blurs then focuses.
      window.setTimeout(() => {
        if (!isTypingBox(document.activeElement)) { setBox(null); setOpen(false) }
      }, 60)
    }
    function onResize() {
      const h = vvHeight()
      if (!isTypingBox(document.activeElement)) { full.current = h; setPhoneKb(false); return }
      if (h > full.current) full.current = h
      setPhoneKb(phoneKeyboardShowing())
      // The phone's own keyboard came back (scanner off, or double-pressed): step aside.
      if (phoneKeyboardShowing() && padMode() !== 'always') { hardware.current = false; setOpen(false) }
    }
    function onOrientation() { window.setTimeout(() => { if (!isTypingBox(document.activeElement)) full.current = vvHeight() }, 400) }
    document.addEventListener('focusin', onFocusIn)
    document.addEventListener('focusout', onFocusOut)
    window.visualViewport?.addEventListener('resize', onResize)
    window.addEventListener('orientationchange', onOrientation)
    return () => {
      document.removeEventListener('focusin', onFocusIn)
      document.removeEventListener('focusout', onFocusOut)
      window.visualViewport?.removeEventListener('resize', onResize)
      window.removeEventListener('orientationchange', onOrientation)
      window.clearTimeout(timer.current)
    }
  }, [touch])

  // Make room so the box you're typing in never hides behind the keyboard.
  useEffect(() => {
    const pad = padRef.current
    if (!open || !pad) { document.body.style.removeProperty('padding-bottom'); return }
    document.body.style.paddingBottom = `${pad.offsetHeight + 12}px`
    const t = window.setTimeout(() => box?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 30)
    return () => { window.clearTimeout(t); document.body.style.removeProperty('padding-bottom') }
  }, [open, box, numbers])

  if (!touch || !box || mode === 'off') return null

  // Keys act on finger-down and keep the box focused (so the scanner can still type into it too).
  // Buttons that change the layout act on the finished tap, so the tap can't land on the page underneath.
  const press = (fn: () => void) => ({
    onPointerDown: (e: RPointerEvent) => e.preventDefault(),
    onMouseDown: (e: RMouseEvent) => e.preventDefault(),
    onClick: () => { fn(); keepFocus(box) },
  })
  const upper = caps || shift
  const type = (ch: string) => {
    typeText(box, upper ? ch.toUpperCase() : ch)
    if (shift) setShift(false)
  }
  const del = {
    onPointerDown: (e: RPointerEvent) => {
      e.preventDefault(); backspace(box)
      window.clearTimeout(repeat.current)
      repeat.current = window.setTimeout(function again() { backspace(box); repeat.current = window.setTimeout(again, 70) }, 450)
    },
    onPointerUp: () => window.clearTimeout(repeat.current),
    onPointerLeave: () => window.clearTimeout(repeat.current),
    onPointerCancel: () => window.clearTimeout(repeat.current),
  }
  const isTextarea = box instanceof HTMLTextAreaElement
  // In a form with more boxes to fill, the green key hops to the next box; on the last box (or a scan box) it's Go.
  const next = !isTextarea && box.form ? nextBox(box) : undefined
  const hop = !!next && box.form?.contains(next)
  const enterLabel = isTextarea ? 'New line' : hop ? 'Next ›' : box.form || box.getAttribute('enterkeyhint') === 'go' ? 'Go' : 'Enter'

  if (!open) return phoneKb ? null : (
    <button type="button" className="tp-show no-print" {...press(() => { setOpen(true) })} aria-label="Show the Dazzle keyboard">
      <KeyboardIcon /> Keyboard
    </button>
  )

  return (
    <div ref={padRef} className="typing-pad no-print" role="group" aria-label="Dazzle keyboard" onPointerDown={e => e.preventDefault()} onMouseDown={e => e.preventDefault()}>
      <div className="tp-preview" aria-live="polite">
        <small>{boxName(box)}</small>
        <b>{box.type === 'password' ? '•'.repeat(shown.length) : shown}<span className="tp-caret" /></b>
      </div>
      <div className="tp-top">
        <button type="button" className="tp-tool" {...press(() => setNumbers(n => !n))}>{numbers ? 'ABC' : '123'}</button>
        <button type="button" className="tp-tool" {...press(() => clearBox(box))}>Clear</button>
        <span className="tp-gap" />
        <button type="button" className="tp-tool tp-hide" {...press(() => setOpen(false))} aria-label="Hide the keyboard">Hide ⌄</button>
      </div>

      {numbers ? (
        <div className="tp-numwrap">
          <div className="tp-num">
            {'123456789'.split('').map(d => <Key key={d} act={() => type(d)}>{d}</Key>)}
            <Key act={() => type('.')}>.</Key>
            <Key act={() => type('0')}>0</Key>
            <button type="button" className="tp-key tp-del" aria-label="Delete" {...del}>⌫</button>
          </div>
          <div className="tp-sym">
            {SYMBOLS.map(s => <Key key={s} act={() => type(s)}>{s}</Key>)}
          </div>
        </div>
      ) : (
        <div className="tp-letters">
          <div className="tp-row">{DIGITS.split('').map(d => <Key key={d} cls="tp-digit" act={() => type(d)}>{d}</Key>)}</div>
          <div className="tp-row">{LETTERS[0].split('').map(c => <Key key={c} act={() => type(c)}>{upper ? c.toUpperCase() : c}</Key>)}</div>
          <div className="tp-row tp-indent">{LETTERS[1].split('').map(c => <Key key={c} act={() => type(c)}>{upper ? c.toUpperCase() : c}</Key>)}</div>
          <div className="tp-row">
            <Key cls={`tp-wide ${upper ? 'on' : ''}`} label={caps ? 'Caps lock on' : 'Shift'} act={() => { if (caps) { setCaps(false); setShift(false) } else if (shift) { setCaps(true); setShift(false) } else setShift(true) }}>{caps ? '⇪' : '⇧'}</Key>
            {LETTERS[2].split('').map(c => <Key key={c} act={() => type(c)}>{upper ? c.toUpperCase() : c}</Key>)}
            <button type="button" className="tp-key tp-wide tp-del" aria-label="Delete" {...del}>⌫</button>
          </div>
        </div>
      )}

      <div className="tp-row tp-bottom">
        {!numbers && <Key act={() => type('-')}>-</Key>}
        <Key cls="tp-space" label="Space" act={() => typeText(box, ' ')}>space</Key>
        {!numbers && <Key act={() => type('.')}>.</Key>}
        <Key cls="tp-enter" late act={() => { if (hop) focusNext(box); else pressEnter(box) }}>{enterLabel}</Key>
      </div>
    </div>
  )
}

/** What the box is for, from its label, aria-label or placeholder. */
function boxName(el: Box) {
  const own = el.getAttribute('aria-label') || el.labels?.[0]?.firstChild?.textContent?.trim()
  return (own || el.placeholder || 'Typing').slice(0, 40)
}

/** Typing keys act the moment your finger lands, for speed. `late` keys wait for the finished tap. */
function Key({ children, cls = '', act, label, late }: { children: ReactNode; cls?: string; act: () => void; label?: string; late?: boolean }) {
  const buzz = () => { try { navigator.vibrate?.(8) } catch { /* not on iPhone */ } }
  return <button type="button" className={`tp-key ${cls}`} aria-label={label}
    onPointerDown={e => { e.preventDefault(); if (!late) { act(); buzz() } }}
    onClick={() => { if (late) { act(); buzz() } }}>{children}</button>
}

/** If a tap stole the focus, hand it back to the box (no jumping around). */
function keepFocus(el: Box) {
  if (el.isConnected && document.activeElement !== el && document.activeElement?.tagName !== 'INPUT' && document.activeElement?.tagName !== 'TEXTAREA' && document.activeElement?.tagName !== 'SELECT') el.focus({ preventScroll: true })
}

function KeyboardIcon() {
  return (
    <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
      <rect x="2.5" y="6" width="19" height="12" rx="2.5" /><path d="M6 10h.01M9.5 10h.01M13 10h.01M16.5 10h.01M6.5 14h11" />
    </svg>
  )
}
