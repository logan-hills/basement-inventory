import { useEffect, useState, type KeyboardEvent, type RefObject } from 'react'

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
   the phone's own keyboard up over the screen, so scan boxes start with it held down (inputmode="none":
   the scanner, a USB keyboard and the camera all still type). Tap the box and the phone's own keyboard
   comes up, for when you want to type a tag or Live # by hand. Once you leave the box it goes quiet again.
   Spread the result on the scan box: <input ref={inputRef} {...useQuietKeyboard(inputRef)} … /> */
export function useQuietKeyboard(ref: RefObject<HTMLInputElement | null>) {
  const [typing, setTyping] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const quiet = () => setTyping(false)
    el.addEventListener('blur', quiet)
    return () => el.removeEventListener('blur', quiet)
  }, [ref])
  function onClick() {
    const el = ref.current
    if (!el || typing) return
    // The phone only raises its keyboard on a fresh focus from a tap, so drop focus and take it again.
    el.blur()
    el.setAttribute('inputmode', 'text')
    el.focus({ preventScroll: true })
    setTyping(true)
  }
  return { inputMode: (typing ? 'text' : 'none') as 'text' | 'none', onClick }
}
