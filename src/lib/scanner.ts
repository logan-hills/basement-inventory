import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react'
import { touchKeyboard } from './keyboard'

/* Hardware scanners (USB, Bluetooth, the 2.4G dongle kind and Android scanner phones) act like a keyboard:
   they "type" the barcode and then press Enter. Some come set to press Tab instead, which would jump
   out of the scan box. This treats Tab after a code like Enter, so those scanners work without
   re-programming. Use it as onKeyDown on any scan box that sits in a <form>. */
export function scanBoxKeyDown(e: KeyboardEvent<HTMLInputElement>) {
  if (e.key === 'Tab' && !e.shiftKey && e.currentTarget.value.trim()) {
    e.preventDefault()
    e.currentTarget.form?.requestSubmit()
  }
}

/** Keys typed this fast (ms between keys, on average) came from a scanner, not fingers. */
export const SCANNER_SPEED_MS = 35

/* Scan boxes stay focused so a scanner's typing always lands in them. On a phone that focus would pop
   the phone's own keyboard up over the screen, so scan boxes hold it down (inputmode="none": the scanner,
   a USB keyboard and the camera all still type). It only comes up when the person asks: a tap on the box, like
   any other box, or the Show keyboard button (components/KeyboardButton). It goes back down on Hide keyboard,
   after a code is entered, or when you leave the box.
     const kb = useQuietKeyboard(inputRef)
     <input ref={inputRef} {...kb.box} … /> <KeyboardButton kb={kb} />
   The blur handler is a prop on the box, not a listener added on mount: most scan pages show a loading
   screen first, so the box isn't there yet when the page mounts. */
export function useQuietKeyboard(ref: RefObject<HTMLInputElement | null>) {
  const [showing, setShowing] = useState(false)

  const set = useCallback((show: boolean) => {
    const el = ref.current
    if (!el) return
    // Phones only raise or drop the keyboard on a fresh focus, so drop focus and take it again.
    el.blur()
    el.setAttribute('inputmode', show ? 'text' : 'none')
    el.focus({ preventScroll: true })
    setShowing(show)
  }, [ref])

  // A code went in (Enter, Go or the button beside the box): put the keyboard away again.
  useEffect(() => {
    if (!showing) return
    const done = (e: Event) => { if (ref.current && (e.target as Element).contains(ref.current)) set(false) }
    document.addEventListener('submit', done)
    return () => document.removeEventListener('submit', done)
  }, [ref, set, showing])

  return {
    box: { inputMode: (showing ? 'text' : 'none') as 'text' | 'none', onBlur: () => setShowing(false), onClick: () => { if (!showing && touchKeyboard()) set(true) } },
    showing,
    toggle: () => set(!showing),
  }
}

/* Scans are handled one at a time, in the order they came in. On slow internet a tag can still be looking itself
   up when the bin is scanned: the bin waits its turn, so nothing is missed or put in the wrong place. Each scan
   sees the screen as the one before it left it. `onFail` hears about a scan that didn't go through. */
export function useScanQueue(read: (raw: string) => Promise<unknown>, onFail: (code: string) => void) {
  const now = useRef({ read, onFail })
  now.current = { read, onFail }
  const line = useRef<Promise<void>>(Promise.resolve())
  const [drawn, setDrawn] = useState(0)
  const ready = useRef<(() => void) | null>(null)
  useEffect(() => { ready.current?.() }, [drawn])
  return useCallback((raw: string) => {
    if (!raw.trim()) return
    line.current = line.current.then(async () => {
      try { await now.current.read(raw) } catch { now.current.onFail(raw.trim().toUpperCase()) }
      // Wait for the screen to catch up. If this page was closed meanwhile, don't wait on it.
      await new Promise<void>(done => { ready.current = done; setDrawn(n => n + 1); setTimeout(done, 200) })
    })
  }, [])
}
