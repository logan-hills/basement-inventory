import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { selectAll } from '../lib/selectAll'
import { useSession } from '../lib/session'
import { downloadFile, toCsv } from '../lib/csv'
import { readSheetFile, SHEET_ACCEPT, fixZip, headerRowIndex } from '../lib/sheetFile'
import { splitAddress } from '../lib/address'
import { blankish, customerMissing, joinName, nameParts, saveCustomerRow } from '../lib/customers'
import { feedbackOk } from '../lib/feedback'

/* Bring in a customer list: the Loyal Shops customer or sales export, our simple template, or any sheet.
   Columns are matched automatically; one customer per person, matched to who you already have by email,
   Facebook name or name, so uploading twice never makes doubles. */

const FIELDS = [
  { key: 'first', label: 'First name', hints: ['firstname', 'first', 'givenname', 'customerfirstname', 'billingfirstname', 'shippingfirstname'] },
  { key: 'last', label: 'Last name', hints: ['lastname', 'last', 'surname', 'familyname', 'customerlastname', 'billinglastname', 'shippinglastname'] },
  { key: 'name', label: 'Full name', hints: ['customername', 'name', 'fullname', 'buyer', 'buyername', 'customer', 'customerfullname', 'shopper', 'shiptoname', 'recipient'] },
  { key: 'handle', label: 'Facebook name', hints: ['facebookname', 'facebook', 'fbname', 'username', 'handle', 'profile', 'facebookuser', 'commenter'] },
  { key: 'email', label: 'Email', hints: ['email', 'emailaddress', 'buyeremail', 'customeremail'] },
  { key: 'phone', label: 'Phone', hints: ['phone', 'phonenumber', 'mobile', 'cell', 'telephone'] },
  { key: 'address1', label: 'Address 1', hints: ['address1', 'address', 'addressline1', 'street', 'streetaddress', 'shippingaddress', 'shippingaddress1'] },
  { key: 'address2', label: 'Address 2', hints: ['address2', 'addressline2', 'apt', 'suite', 'unit', 'shippingaddress2'] },
  { key: 'city', label: 'City', hints: ['city', 'town', 'shippingcity'] },
  { key: 'state', label: 'State', hints: ['state', 'province', 'region', 'shippingstate'] },
  { key: 'zip', label: 'ZIP', hints: ['zip', 'zipcode', 'postal', 'postalcode', 'postcode', 'shippingzip'] },
  { key: 'country', label: 'Country', hints: ['country', 'shippingcountry'] },
  { key: 'archived', label: 'Archived (skipped unless you include them)', hints: ['archived', 'archive', 'isarchived', 'deleted'] },
] as const
const ALL_HINTS = FIELDS.flatMap(f => f.hints as readonly string[]).concat(['recentactiv', 'recentactivity', 'emloptin', 'txtoptin'])
const yes = (v: string) => /^(true|yes|y|1|x|archived)$/i.test(v.trim())
type FieldKey = typeof FIELDS[number]['key']
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '')

function guessMap(headers: string[]): Record<FieldKey, number> {
  const map = {} as Record<FieldKey, number>
  const used = new Set<number>()
  // Exact matches first for every field, then "contains" matches, so "Address 2" never steals "Address".
  for (const pass of [0, 1]) for (const f of FIELDS) {
    if (map[f.key] >= 0) continue
    const idx = headers.findIndex((h, i) => !used.has(i) && (pass === 0
      ? (f.hints as readonly string[]).includes(norm(h))
      : (f.hints as readonly string[]).some(x => x.length > 3 && norm(h).includes(x))))
    map[f.key] = idx
    if (idx >= 0) used.add(idx)
  }
  return map
}

export const CUSTOMER_TEMPLATE_HEAD = ['First Name', 'Last Name', 'Facebook Name', 'Email', 'Phone', 'Address 1', 'Address 2', 'City', 'State', 'Zip', 'Country']

type Person = Record<FieldKey, string> & { key: string }
type Existing = Record<string, any> & { id: string }

function findExisting(list: Existing[], p: Person) {
  const full = (p.name || joinName(p.first, p.last)).toLowerCase()
  return list.find(x =>
    (p.email && x.email?.toLowerCase() === p.email.toLowerCase()) ||
    (p.handle && x.handle?.toLowerCase() === p.handle.toLowerCase()) ||
    (!p.email && full && (x.name?.toLowerCase() === full || x.handle?.toLowerCase() === full)))
}

export default function CustomersImport() {
  const { shop } = useSession()
  const [headers, setHeaders] = useState<string[]>([])
  const [rows, setRows] = useState<string[][]>([])
  const [map, setMap] = useState<Record<FieldKey, number> | null>(null)
  const [existing, setExisting] = useState<Existing[]>([])
  const [fileName, setFileName] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState<{ added: number; updated: number; needs: number } | null>(null)
  const [withArchived, setWithArchived] = useState(false)

  async function onFile(f?: File) {
    if (!f) return
    setErr(''); setDone(null); setFileName(f.name)
    let grid: string[][]
    try { grid = await readSheetFile(f) } catch (e: any) { setErr(e.message ?? 'That file could not be read.'); return }
    // Loyal Shops puts a title line ("LoyalShops - Live Sales | Texting | …") above the real column names.
    const h = headerRowIndex(grid, ALL_HINTS)
    if (grid.length < h + 2) { setErr('That file has no customers under the header row.'); return }
    setHeaders(grid[h]); setRows(grid.slice(h + 1)); setMap(guessMap(grid[h]))
    // Everyone already saved, past the 1,000-row limit. If that list can't be read, stop: guessing would make doubles.
    try { setExisting(await selectAll<Existing>((from, to) => supabase.from('customers').select('*').order('id').range(from, to))) }
    catch { setRows([]); setMap(null); setErr('Your customer list didn’t load, so nothing was matched. Check your internet and choose the file again.') }
  }

  /** One person per email (or Facebook name, or name). A Loyal Shops sales export lists a buyer once per sale. */
  const people = useMemo<Person[]>(() => {
    if (!map) return []
    const get = (r: string[], k: FieldKey) => (map[k] >= 0 ? blankish(r[map[k]] ?? '') : '')
    const out = new Map<string, Person>()
    // One-column address (Loyal Shops): split it into street, apt, city, state and ZIP.
    const oneLine = map.address1 >= 0 && map.city < 0 && map.zip < 0
    for (const r of rows) {
      const p = Object.fromEntries(FIELDS.map(f => [f.key, get(r, f.key)])) as Person
      if (yes(p.archived) && !withArchived) continue
      if (oneLine && p.address1) {
        const a = splitAddress(p.address1)
        p.address1 = a.address1; p.address2 = p.address2 || a.address2; p.city = a.city; p.state = a.state; p.zip = a.zip; p.country = p.country || a.country
      }
      p.zip = fixZip(p.zip)
      if (p.state.length <= 3) p.state = p.state.toUpperCase()
      const who = p.email.toLowerCase() || p.handle.toLowerCase() || (p.name || joinName(p.first, p.last)).toLowerCase()
      if (!who) continue
      const prev = out.get(who)
      if (!prev) { out.set(who, { ...p, key: who }); continue }
      for (const f of FIELDS) if (!prev[f.key] && p[f.key]) prev[f.key] = p[f.key]
    }
    return [...out.values()]
  }, [map, rows, withArchived])
  const archivedCount = useMemo(() => (map && map.archived >= 0 ? rows.filter(r => yes(r[map.archived] ?? '')).length : 0), [map, rows])

  const plan = useMemo(() => people.map(p => {
    const found = findExisting(existing, p)
    const parts = p.first || p.last ? { first: p.first, last: p.last } : nameParts({ name: p.name })
    const name = joinName(parts.first, parts.last) || p.handle || p.email
    const row: Record<string, string | null> = {
      name, first_name: parts.first || null, last_name: parts.last || null, handle: p.handle || null, email: p.email || null, phone: p.phone || null,
      address1: p.address1 || null, address2: p.address2 || null, city: p.city || null, state: p.state || null, zip: p.zip || null, country: p.country || null,
    }
    const merged = { ...(found ?? {}), ...Object.fromEntries(Object.entries(row).filter(([, v]) => v)) }
    return { p, found, row, missing: customerMissing(merged) }
  }), [people, existing])
  const newCount = plan.filter(x => !x.found).length
  const needCount = plan.filter(x => x.missing.length).length
  const noWho = map && map.name < 0 && map.first < 0 && map.email < 0 && map.handle < 0

  async function save() {
    if (!shop) return
    setBusy(true); setErr('')
    let added = 0, updated = 0
    try {
      for (const { found, row } of plan) {
        if (found) {
          // Fill in and update contact and address details. Names you already have stay as you saved them.
          const patch: Record<string, string> = {}
          for (const [k, v] of Object.entries(row)) {
            if (!v) continue
            if (['name', 'first_name', 'last_name'].includes(k) && found[k]) continue
            if (found[k] !== v) patch[k] = v
          }
          if (Object.keys(patch).length) { await saveCustomerRow(supabase, shop.id, found.id, patch); updated++ }
        } else { await saveCustomerRow(supabase, shop.id, null, row); added++ }
      }
      feedbackOk()
      setDone({ added, updated, needs: needCount })
      setRows([]); setMap(null)
    } catch (e: any) { setErr(`Stopped after ${added + updated} customer(s): ${e.message ?? e}`) }
    setBusy(false)
  }

  function template(example: boolean) {
    const out = [CUSTOMER_TEMPLATE_HEAD]
    if (example) out.push(
      ['Keisha', 'Johnson', 'Keisha J', 'keisha@example.com', '555-201-3344', '12 Magnolia Ln', '', 'Atlanta', 'GA', '30310', 'US'],
      ['Monique', 'Reed', 'Mo Reed', 'mo@example.com', '', '88 Pine St', 'Apt 4', 'Detroit', 'MI', '48201', 'US'],
    )
    downloadFile(example ? 'customers-example.csv' : 'customers-template.csv', toCsv(out) + '\r\n')
  }

  return (
    <div className="stack wide-gap">
      <Link to="/customers" className="back-link">‹ Customers</Link>
      <div className="page-head"><div><span className="eyebrow">Customers</span><h1>Upload customers</h1></div></div>

      {done && (
        <div className="card success-card stack">
          <b className="big-text">{done.added} new customer{done.added === 1 ? '' : 's'} added, {done.updated} updated</b>
          <span className="muted">Their names, addresses, emails and phones are saved for box labels and shipping. Anyone already in your list was matched, not copied.</span>
          {done.needs > 0 && <p className="warn-box">{done.needs} still {done.needs === 1 ? 'needs' : 'need'} an address or email. <Link to="/customers?needs=1">Fill them in</Link> before you ship.</p>}
          <Link className="btn gold self-start" to="/customers">See my customers</Link>
        </div>
      )}

      <div className="card stack">
        <b>Choose your customer file (Excel or CSV)</b>
        <span className="muted">The Loyal Shops export works as it is, and so does the template below or any list with names and addresses. I match the columns for you and you can fix any match. Upload the same list again any time: people you already have are updated, never doubled.</span>
        <label className="drop">
          <input type="file" accept={SHEET_ACCEPT} hidden onChange={e => { onFile(e.target.files?.[0]); e.target.value = '' }} />
          <span>{fileName ? `Choose a different file (${fileName})` : 'Choose the customer file'}</span>
        </label>
      </div>

      {!map && (
        <>
          <div className="card stack loyal-card">
            <b>Using Loyal Shops?</b>
            <ol className="big-steps">
              <li>In Loyal Shops, export your customers, or open <b>Sales History</b> and tap <b>Export Sales</b>.</li>
              <li>Come back here and tap <b>Choose the customer file</b>.</li>
            </ol>
            <span className="muted small">A sales export lists a buyer once per sale. That's fine: each buyer is saved once.</span>
          </div>
          <div className="card template-card">
            <div className="stack tight-gap">
              <b>No Loyal Shops? Start with the template</b>
              <span className="muted">Open it in Excel or Google Sheets, put one customer on each row, and upload it here. Keep it as Excel or save it as CSV. Every part of the address has its own column.</span>
              <div className="template-cols">{CUSTOMER_TEMPLATE_HEAD.map(h => <span key={h} className="chip-mini">{h}</span>)}</div>
            </div>
            <div className="stack tight-gap">
              <button className="btn gold" onClick={() => template(false)}>Download the customer template</button>
              <button className="link-btn" onClick={() => template(true)}>See a filled-in example</button>
            </div>
          </div>
        </>
      )}

      {err && <p className="danger-text">{err}</p>}

      {map && (
        <>
          <details className="card stack">
            <summary><b>Column matches</b> <span className="muted small">(tap to check or fix)</span></summary>
            <div className="map-grid">
              {FIELDS.map(f => (
                <label key={f.key}>{f.label}
                  <select value={map[f.key]} onChange={e => setMap({ ...map, [f.key]: Number(e.target.value) })}>
                    <option value={-1}>(not in file)</option>
                    {headers.map((h, i) => <option key={i} value={i}>{h || `Column ${i + 1}`}</option>)}
                  </select>
                </label>
              ))}
            </div>
          </details>
          {archivedCount > 0 && <label className="check-row"><input type="checkbox" checked={withArchived} onChange={e => setWithArchived(e.target.checked)} /> Also bring in the {archivedCount} archived customer{archivedCount === 1 ? '' : 's'}. Leave this off to skip them.</label>}
          {map.address1 >= 0 && map.city < 0 && map.zip < 0 && <p className="muted small">Your file keeps the whole address in one column, so I split it into street, apt, city, state and ZIP. Check the cards below. If one can't be split, the full address stays on the street line for you to fix.</p>}
          {noWho && <p className="danger-text">Match at least a name, Facebook name or email so I know who each row is.</p>}

          <div className="import-tally" role="status">
            <div className="stat"><span>Customers in file</span><b className="gold">{plan.length}</b></div>
            <div className="stat"><span>New</span><b>{newCount}</b></div>
            <div className="stat"><span>Already yours (will update)</span><b>{plan.length - newCount}</b></div>
          </div>
          <div className="row-gap">
            <button className="btn primary big" disabled={busy || !plan.length || !!noWho} onClick={save}>{busy ? 'Saving…' : `Save ${plan.length} customer${plan.length === 1 ? '' : 's'}`}</button>
            {needCount > 0 && <span className="small warn-text">{needCount} will still need an address or email after this.</span>}
          </div>

          <div className="order-preview">
            {plan.slice(0, 120).map(({ p, found, row, missing }) => (
              <div key={p.key} className="card stack tight">
                <div className="row-between"><b>{row.name}</b><span className="chip-mini">{found ? 'Update' : 'New'}</span></div>
                <span className="muted small">{[row.address1, row.address2, row.city, [row.state, row.zip].filter(Boolean).join(' ')].filter(Boolean).join(', ') || 'No address in file'}</span>
                <span className="muted small">{[row.email, row.phone].filter(Boolean).join(' · ') || 'No email or phone'}</span>
                {missing.length > 0 && <span className="chip-mini warn self-start">Missing {missing.join(', ')}</span>}
              </div>
            ))}
            {plan.length > 120 && <p className="muted">…and {plan.length - 120} more.</p>}
          </div>
        </>
      )}
    </div>
  )
}
