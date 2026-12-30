import { Capacitor } from '@capacitor/core'

/**
 * Label printing happens on a laptop or computer only (Logan's rule, Dec 2026). Phones and tablets can't reach
 * the label printers reliably: Bluetooth "Direct print" doesn't work on iPhone, and Safari on iPhone and iPad has no
 * Bluetooth or USB printing at all. Phones keep everything else: scanning, adding stock, put-away, picking.
 *
 * Counted as a phone or tablet: the iPhone/iPad app, any iPhone, iPad, iPod or Android browser, and an iPad that
 * asks for the desktop site (it calls itself a Mac but has a touch screen). Windows and Mac laptops, including
 * touch-screen Windows laptops, and Chromebooks can print.
 */
export function canPrintLabels(): boolean {
  if (typeof navigator === 'undefined') return true
  if (Capacitor.isNativePlatform()) return false
  const ua = navigator.userAgent || ''
  if (/iPhone|iPad|iPod|Android|Mobile|Silk|Kindle/i.test(ua)) return false
  if (/Macintosh/.test(ua) && (navigator.maxTouchPoints ?? 0) > 1) return false
  return true
}

/** "phone" or "tablet", for friendly wording. */
export function deviceWord(): 'phone' | 'tablet' {
  const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent || ''
  if (/iPad|Tablet|Silk|Kindle/i.test(ua) || (/Macintosh/.test(ua) && (navigator.maxTouchPoints ?? 0) > 1)) return 'tablet'
  if (/Android/i.test(ua) && !/Mobile/i.test(ua)) return 'tablet'
  return 'phone'
}

/** Safari itself, not Chrome, Edge or Firefox (which all put "Safari" in their name too). */
export function isSafari(): boolean {
  if (typeof navigator === 'undefined') return false
  const ua = navigator.userAgent || ''
  return /Safari\//.test(ua) && /Version\//.test(ua) && !/Chrome|Chromium|CriOS|Edg|FxiOS|Firefox|OPR|Android/.test(ua)
}
