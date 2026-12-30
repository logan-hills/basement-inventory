/* Rule for the whole app (Logan, Dec 2026): never open the phone's keyboard by ourselves. On a phone or tablet
   the person taps a box and their own keyboard comes up, the way it does in any app. On a computer there's no
   keyboard to cover the screen, so the cursor can still jump to the box for them.
   Use autoFocus={cursorReady()} instead of a bare autoFocus, and jumpTo(box) instead of box.focus(). */

/** True when typing would slide a keyboard over the screen: phones, tablets and scanner phones. */
export const touchKeyboard = () => typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: coarse)').matches

/** For autoFocus: only put the cursor in a box by itself on a computer. */
export const cursorReady = () => !touchKeyboard()

/** Puts the cursor in a box, on a computer only. */
export function jumpTo(el: HTMLElement | null | undefined, options?: FocusOptions) {
  if (!touchKeyboard()) el?.focus(options)
}
