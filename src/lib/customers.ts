// Shared rules for customer details and imported sales sheets.

/** Loyal Shops and other bots write "-" for a blank. */
export const blankish = (v: string) => /^(-+|—|n\/?a|none|null|undefined)$/i.test(v.trim()) ? '' : v.trim()
/** Loyal Shops marks the winner "1st"; "2nd" and "3rd+" are backup claims waiting in line. */
export const isBackup = (status: string) => /^(2nd|3rd|[2-9]\d*(st|nd|rd|th)|backup|runner)/i.test(status.trim())
/** Customer details needed to ship and invoice. Phone is nice to have, so it isn't flagged (Loyal Shops never sends it). */
export const CUSTOMER_NEEDS: { key: string; label: string }[] = [
  { key: 'address1', label: 'address' }, { key: 'city', label: 'city' }, { key: 'state', label: 'state' }, { key: 'zip', label: 'ZIP' },
  { key: 'email', label: 'email' },
]
export const customerMissing = (c: Record<string, any>) => [
  ...(nameParts(c).last ? [] : ['last name']),
  ...CUSTOMER_NEEDS.filter(n => !blankish(String(c[n.key] ?? ''))).map(n => n.label),
]


// ---------- First and last names ----------
/** First and last name. Uses the saved ones (Supabase 026) and falls back to splitting the full name. */
export function nameParts(c: { name?: string | null; first_name?: string | null; last_name?: string | null } | null | undefined) {
  if (!c) return { first: '', last: '' }
  if (c.first_name || c.last_name) return { first: (c.first_name ?? '').trim(), last: (c.last_name ?? '').trim() }
  const full = (c.name ?? '').trim()
  const i = full.indexOf(' ')
  return i < 0 ? { first: full, last: '' } : { first: full.slice(0, i), last: full.slice(i + 1).trim() }
}
export const joinName = (first: string, last: string) => [first.trim(), last.trim()].filter(Boolean).join(' ')

export const CUSTOMER_FIELDS = ['first_name', 'last_name', 'handle', 'email', 'phone', 'address1', 'address2', 'city', 'state', 'zip', 'country'] as const
export type CustomerForm = Record<typeof CUSTOMER_FIELDS[number], string>

export function emptyCustomerForm(): CustomerForm {
  return Object.fromEntries(CUSTOMER_FIELDS.map(k => [k, ''])) as CustomerForm
}
export function customerToForm(c: Record<string, any> | null | undefined): CustomerForm {
  const f = emptyCustomerForm()
  if (!c) return f
  for (const k of CUSTOMER_FIELDS) f[k] = String(c[k] ?? '')
  const { first, last } = nameParts(c)
  f.first_name = first; f.last_name = last
  return f
}

/** The row to save: blanks become empty, and the full name is first + last (or the Facebook name). */
export function formToRow(f: CustomerForm) {
  const row: Record<string, string | null> = Object.fromEntries(CUSTOMER_FIELDS.map(k => [k, f[k].trim() || null]))
  row.name = joinName(f.first_name, f.last_name) || f.handle.trim() || null
  if (row.state) row.state = row.state.toUpperCase()
  return row
}

/** True when Supabase says a column isn't there yet (026 not run). */
const missingColumn = (msg?: string) => !!msg && /first_name|last_name/.test(msg) && /column|schema cache/i.test(msg)
const withoutParts = (row: Record<string, unknown>) => { const r = { ...row }; delete r.first_name; delete r.last_name; return r }

/** Save a customer (new when id is null). Works before and after Supabase 026 is run. */
export async function saveCustomerRow(supabase: any, shopId: string, id: string | null, row: Record<string, unknown>): Promise<{ id: string } & Record<string, any>> {
  const run = (r: Record<string, unknown>) => id
    ? supabase.from('customers').update(r).eq('id', id).select('*').single()
    : supabase.from('customers').insert({ shop_id: shopId, ...r }).select('*').single()
  let { data, error } = await run(row)
  if (error && missingColumn(error.message)) ({ data, error } = await run(withoutParts(row)))
  if (error) throw new Error(error.message)
  return data
}

/** "Jane Doe\n12 Oak St\nApt 2\nPhilly, PA 19103" for pasting into a shipping site. */
export function addressBlock(c: Record<string, any> | null, lines: string[]) {
  return [c?.name, ...lines].filter(Boolean).join('\n')
}
