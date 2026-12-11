import { useSession } from './session'

/**
 * How someone wants the app to greet them. Optional, asked at sign-up and in My profile.
 * Private: stored only on the person's own profile row (own-only access), never in
 * public_profiles, so no other seller ever sees it.
 *
 * woman      -> queen-style words ("Good morning, Queen", "Yes, queen!")
 * man        -> a fitting non-feminine word ("Good morning, King")
 * nonbinary, no_say or not answered -> neutral ("Good morning")
 */
export type Identity = 'woman' | 'man' | 'nonbinary' | 'no_say'

export const IDENTITY_CHOICES: { value: Identity; label: string }[] = [
  { value: 'woman', label: 'Woman' },
  { value: 'man', label: 'Man' },
  { value: 'nonbinary', label: 'Non-binary' },
  { value: 'no_say', label: 'Prefer not to say' },
]

const KEY = 'novascan-identity'

/** Local copy, so greetings still work if the database update (036) hasn't been run yet. */
export function rememberIdentity(id: Identity | null) {
  try { id ? localStorage.setItem(KEY, id) : localStorage.removeItem(KEY) } catch { /* private mode */ }
}
function localIdentity(): Identity | null {
  try { const v = localStorage.getItem(KEY); return IDENTITY_CHOICES.some(c => c.value === v) ? v as Identity : null } catch { return null }
}

/** The person's saved answer, or null when they haven't answered. */
export function useIdentity(): Identity | null {
  const { profile } = useSession()
  return (profile?.identity as Identity | null | undefined) ?? localIdentity()
}

/** "Queen" / "King" / null (neutral). Only for greeting the person; LaVerne's title "the Queen" never goes through this. */
export function honorific(id: Identity | null | undefined): string | null {
  return id === 'woman' ? 'Queen' : id === 'man' ? 'King' : null
}

/** "Good morning" + ", Queen" / ", King" / nothing. */
export function hello(greeting: string, id: Identity | null | undefined) {
  const h = honorific(id)
  return h ? `${greeting}, ${h}` : greeting
}

/** Ends a cheer: "You're ready, Queen!" / "You're ready, King!" / "You're ready!" */
export const withName = (text: string, id: Identity | null | undefined, end = '!') => {
  const h = honorific(id)
  return h ? `${text}, ${h}${end}` : `${text}${end}`
}

/**
 * Fills the friendly-address tokens in lesson and Nova text:
 *   {, Queen} {, queen} -> ", Queen" / ", King" / ""
 *   {, sis}             -> ", sis" for women, "" for everyone else
 * Text without tokens is returned as is.
 */
export function fillAddress(text: string, id: Identity | null | undefined): string {
  if (!text.includes('{,')) return text
  const h = honorific(id)
  return text
    .replace(/\{, Queen\}/g, h ? `, ${h}` : '')
    .replace(/\{, queen\}/g, h ? `, ${h.toLowerCase()}` : '')
    .replace(/\{, sis\}/g, id === 'woman' ? ', sis' : '')
}

/** Walks a lesson (plain objects, arrays, strings) and fills the tokens everywhere. */
export function personalize<T>(value: T, id: Identity | null | undefined): T {
  if (typeof value === 'string') return fillAddress(value, id) as T
  if (Array.isArray(value)) return value.map(v => personalize(v, id)) as T
  if (value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value)) out[k] = personalize(v, id)
    return out as T
  }
  return value
}
