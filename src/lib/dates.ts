/** Dates for file names and day keys, in the seller's own device time zone.
    Never use toISOString().slice(0, 10) for these: that is the UTC date, which in the US
    rolls over to tomorrow every evening (7 PM Eastern, 4 PM Pacific). */

const pad = (n: number) => String(n).padStart(2, '0')

/** "2026-12-10": the calendar day on this device. */
export function localDay(d: Date | string | number = new Date()): string {
  const x = d instanceof Date ? d : new Date(d)
  return `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}`
}

/** "2026-12": the month on this device. */
export const localMonth = (d: Date | string | number = new Date()) => localDay(d).slice(0, 7)

/** "7pm" or "7-30pm": the clock time on this device, safe for a file name. */
export function localTimeTag(d: Date | string | number = new Date()): string {
  const x = d instanceof Date ? d : new Date(d)
  const h = x.getHours(), m = x.getMinutes()
  return `${h % 12 || 12}${m ? `-${pad(m)}` : ''}${h < 12 ? 'am' : 'pm'}`
}
