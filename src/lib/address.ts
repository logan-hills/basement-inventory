// Splits a one-line address ("12 Oak St Apt 2, Philadelphia, PA 19103") into its parts.
// Loyal Shops' customer list keeps the whole address in one column; shipping needs each part on its own.

const STATES: Record<string, string> = {
  alabama: 'AL', alaska: 'AK', arizona: 'AZ', arkansas: 'AR', california: 'CA', colorado: 'CO', connecticut: 'CT', delaware: 'DE',
  'district of columbia': 'DC', florida: 'FL', georgia: 'GA', hawaii: 'HI', idaho: 'ID', illinois: 'IL', indiana: 'IN', iowa: 'IA',
  kansas: 'KS', kentucky: 'KY', louisiana: 'LA', maine: 'ME', maryland: 'MD', massachusetts: 'MA', michigan: 'MI', minnesota: 'MN',
  mississippi: 'MS', missouri: 'MO', montana: 'MT', nebraska: 'NE', nevada: 'NV', 'new hampshire': 'NH', 'new jersey': 'NJ',
  'new mexico': 'NM', 'new york': 'NY', 'north carolina': 'NC', 'north dakota': 'ND', ohio: 'OH', oklahoma: 'OK', oregon: 'OR',
  pennsylvania: 'PA', 'rhode island': 'RI', 'south carolina': 'SC', 'south dakota': 'SD', tennessee: 'TN', texas: 'TX', utah: 'UT',
  vermont: 'VT', virginia: 'VA', washington: 'WA', 'west virginia': 'WV', wisconsin: 'WI', wyoming: 'WY', 'puerto rico': 'PR',
}
const CODES = new Set(Object.values(STATES))
const UNIT = /(?:^|[\s,]+)((?:apt|apartment|unit|suite|ste|lot|bldg|building|fl|floor|rm|room|trlr|#)\.?\s*#?\s*[\w-]+)\s*$/i
const SUFFIX = /\b(st|street|ave|avenue|rd|road|dr|drive|ln|lane|blvd|boulevard|ct|court|way|pl|place|ter|terrace|cir|circle|hwy|highway|pkwy|parkway|trl|trail|sq|square|loop|row|pike|run|path|walk|xing|crossing)\.?\b/gi

export type AddressParts = { address1: string; address2: string; city: string; state: string; zip: string; country: string }

/** Best-effort split. If the city can't be found, the street line keeps the full text so nothing is lost. */
export function splitAddress(raw: string): AddressParts {
  const out: AddressParts = { address1: '', address2: '', city: '', state: '', zip: '', country: '' }
  let s = raw.replace(/\s+/g, ' ').trim().replace(/[,\s]+$/, '')
  if (!s) return out
  const ctry = s.match(/[,\s]+(usa|u\.s\.a\.?|us|united states(?: of america)?)$/i)
  if (ctry) { s = s.slice(0, ctry.index).trim(); out.country = 'US' }
  // Excel sometimes drops a ZIP's leading zero (08102 → 8102): a 4-digit ZIP right after a state gets it back.
  const zip = s.match(/[,\s]*(\d{5}(?:-\d{4})?)$/) ?? s.match(/[,\s]+[A-Za-z]{2}\.?[,\s]+(\d{4}(?:-\d{4})?)$/)
  if (zip) { out.zip = /^\d{4}(-|$)/.test(zip[1]) ? '0' + zip[1] : zip[1]; s = s.slice(0, (zip.index ?? 0) + zip[0].lastIndexOf(zip[1])).trim().replace(/,$/, '').trim() }
  const code = s.match(/[,\s]+([A-Za-z]{2})\.?$/)
  if (code && CODES.has(code[1].toUpperCase())) { out.state = code[1].toUpperCase(); s = s.slice(0, code.index).trim() }
  else {
    const lower = s.toLowerCase()
    const name = Object.keys(STATES).sort((a, b) => b.length - a.length).find(n => lower.endsWith(' ' + n) || lower.endsWith(',' + n))
    if (name) { out.state = STATES[name]; s = s.slice(0, s.length - name.length).trim() }
  }
  s = s.replace(/,$/, '').trim()
  let street = s
  const parts = s.split(',').map(p => p.trim()).filter(Boolean)
  if (parts.length >= 2) {
    out.city = parts.pop()!
    street = parts.shift()!
    if (parts.length) out.address2 = parts.join(', ')
  } else if (out.state || out.zip) {
    // No commas: the city starts after the last street word (St, Ave…) or the apartment number.
    const unit = s.match(/\b((?:apt|apartment|unit|suite|ste|lot|bldg|building|fl|floor|rm|room|trlr|#)\.?\s*#?\s*[\w-]+)\s+(.+)$/i)
    let cut = -1
    if (unit) cut = (unit.index ?? 0) + unit[1].length
    else { let m: RegExpExecArray | null; SUFFIX.lastIndex = 0; while ((m = SUFFIX.exec(s))) cut = m.index + m[0].length }
    if (cut > 0 && cut < s.length) { street = s.slice(0, cut).trim(); out.city = s.slice(cut).trim() }
  }
  if (!out.address2) { const u = street.match(UNIT); if (u && u.index && u.index > 0) { out.address2 = u[1].trim(); street = street.slice(0, u.index).trim() } }
  out.address1 = street
  if (!out.city) { out.address1 = raw.trim(); out.address2 = '' } // couldn't tell: keep every word for you to fix
  return out
}
