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

/**
 * The Sunday that starts this week on the shared calendar. The calendar runs on Eastern time, so everyone's view turns
 * to the new week at the same moment: Sunday at 12:00 AM Eastern. Returned as midnight of that date on this device.
 */
export function sharedWeekStart(now: Date | number = Date.now()): Date {
  const [m, d, y] = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: 'numeric', day: 'numeric' }).format(now).split('/').map(Number)
  return new Date(y, m - 1, d - new Date(y, m - 1, d).getDay())
}

/** "7pm" or "7-30pm": the clock time on this device, safe for a file name. */
export function localTimeTag(d: Date | string | number = new Date()): string {
  const x = d instanceof Date ? d : new Date(d)
  const h = x.getHours(), m = x.getMinutes()
  return `${h % 12 || 12}${m ? `-${pad(m)}` : ''}${h < 12 ? 'am' : 'pm'}`
}
