import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { selectAll } from '../lib/selectAll'
import { useSession } from '../lib/session'
import { toCsv, downloadFile } from '../lib/csv'
import { readSheetFile, SHEET_ACCEPT, fixZip, headerRowIndex } from '../lib/sheetFile'
import { money } from '../lib/data'
import { feedbackOk } from '../lib/feedback'
import { blankish, customerMissing, isBackup, joinName, nameParts, saveCustomerRow } from '../lib/customers'
import { rowFingerprint, splitNew, type PriorLine } from '../lib/salesDedupe'
import { FREE_LINE, FREE_LIVE, showLive } from '../lib/liveNumbers'
import { recomputeOrderTotal } from '../lib/orders'

const FIELDS = [
  { key: 'order', label: 'Order / invoice #', hints: ['orderid', 'ordernumber', 'order', 'invoice', 'invoicenumber', 'orderno'] },
  // First and last name come before the full name, so a "First Name" column is never mistaken for the full name.
  { key: 'first', label: 'First name', hints: ['firstname', 'first', 'givenname', 'customerfirstname', 'billingfirstname', 'shippingfirstname'] },
  { key: 'last', label: 'Last name', hints: ['lastname', 'last', 'surname', 'familyname', 'customerlastname', 'billinglastname', 'shippinglastname'] },
  { key: 'name', label: 'Customer name', hints: ['customername', 'name', 'buyer', 'buyername', 'fullname', 'customer', 'customerfullname', 'shopper'] },
  { key: 'handle', label: 'Facebook name / username', hints: ['username', 'handle', 'facebook', 'fbname', 'facebookname', 'profile', 'user', 'facebookuser', 'commenter', 'commentername'] },
  { key: 'email', label: 'Email', hints: ['email', 'emailaddress', 'buyeremail'] },
  { key: 'phone', label: 'Phone', hints: ['phone', 'phonenumber', 'mobile', 'cell'] },
  { key: 'address1', label: 'Address line 1', hints: ['address', 'address1', 'addressline1', 'street', 'shippingaddress', 'streetaddress'] },
  { key: 'address2', label: 'Address line 2', hints: ['address2', 'addressline2', 'apt', 'suite', 'unit'] },
  { key: 'city', label: 'City', hints: ['city', 'town'] },
  { key: 'state', label: 'State', hints: ['state', 'province', 'region'] },
  { key: 'zip', label: 'ZIP', hints: ['zip', 'zipcode', 'postal', 'postalcode', 'postcode', 'ziparea'] },
  { key: 'country', label: 'Country', hints: ['country'] },
  { key: 'live', label: 'Live #', hints: ['claimnumber', 'livenumber', 'live', 'liveno', 'itemnumber', 'claim', 'claimno', 'item', 'number', 'code', 'sku', 'barcode', 'upc'] },
  { key: 'desc', label: 'Item description', hints: ['producttitle', 'description', 'itemname', 'product', 'productname', 'title', 'itemdescription'] },
  { key: 'qty', label: 'Quantity', hints: ['qty', 'quantity', 'count', 'quantitysold', 'qtysold'] },
  { key: 'price', label: 'Price', hints: ['price', 'saleprice', 'itemprice', 'amount', 'soldprice', 'total'] },
  { key: 'free', label: 'Free item (TRUE = no charge)', hints: ['freeitem', 'free', 'isfree', 'giveaway'] },
  { key: 'status', label: 'Claim status (1st = winner; 2nd and 3rd+ are backups)', hints: ['status', 'claimstatus', 'winner', 'waitlist', 'waitlisted', 'claimtype'] },
  { key: 'created', label: 'Sold at (date and time)', hints: ['createdat', 'created', 'claimedat', 'soldat', 'orderdate', 'date', 'datetime', 'timestamp'] },
] as const
type FieldKey = typeof FIELDS[number]['key']

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '')

function guessMap(headers: string[]): Record<FieldKey, number> {
  const map = {} as Record<FieldKey, number>
  const used = new Set<number>()
  for (const f of FIELDS) {
    let idx = headers.findIndex((h, i) => !used.has(i) && (f.hints as readonly string[]).includes(norm(h)))
    if (idx < 0) idx = headers.findIndex((h, i) => !used.has(i) && (f.hints as readonly string[]).some(x => x.length > 3 && norm(h).includes(x)))
    map[f.key] = idx
    if (idx >= 0) used.add(idx)
  }
  return map
}

type ExistingCustomer = { id: string; name: string; handle: string | null; email: string | null; [k: string]: any }
function findCustomer(list: ExistingCustomer[], c: Record<string, string>) {
  return list.find(x =>
    (c.email && x.email?.toLowerCase() === c.email.toLowerCase()) ||
    (c.handle && x.handle?.toLowerCase() === c.handle.toLowerCase()) ||
    (!c.email && !c.handle && c.name && (x.name?.toLowerCase() === c.name.toLowerCase() || x.handle?.toLowerCase() === c.name.toLowerCase())))
}

type Draft = {
  key: string
  ref: string
  customer: Record<string, string>
  /** key: the sheet row's fingerprint (buyer + Live # + claim time), so a re-upload recognises it. */
  lines: { live: string; desc: string; qty: number; price: number | null; variantId: string | null; itemName: string | null; key: string | null }[]
}

const allCustomers = () => selectAll<ExistingCustomer>((from, to) => supabase.from('customers').select('*').order('id').range(from, to))

export default function OrdersUpload() {
  const { shop } = useSession()
  const [headers, setHeaders] = useState<string[]>([])
  const [data, setData] = useState<string[][]>([])
  const [map, setMap] = useState<Record<FieldKey, number> | null>(null)
  const [variants, setVariants] = useState<Map<string, { id: string; name: string }>>(new Map())
  const [liveDate, setLiveDate] = useState(() => new Date().toLocaleDateString('en-CA'))
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState<{ ids: string[]; lines: number; needs?: number; isNew?: number; skipped?: number; added?: number } | null>(null)
  /** Orders already made for lives on this date (from an earlier upload of this sheet, or the comment bot). */
  const [prior, setPrior] = useState<{ id: string; status: string; customer_id: string; total: number | null; lines: PriorLine[] }[]>([])
  const [priorTick, setPriorTick] = useState(0)
  const [err, setErr] = useState('')
  const [fileName, setFileName] = useState('')
  const [includeBackups, setIncludeBackups] = useState(false)
  const [existing, setExisting] = useState<ExistingCustomer[]>([])

  async function onFile(f?: File) {
    if (!f) return
    setErr(''); setDone(null); setFileName(f.name)
    let grid: string[][]
    try { grid = await readSheetFile(f) } catch (e: any) { setErr(e.message ?? 'That file could not be read.'); return }
    // Skip a title line above the real column names (Loyal Shops puts one on some exports).
    grid = grid.slice(headerRowIndex(grid, FIELDS.flatMap(x => x.hints as readonly string[])))
    if (grid.length < 2) { setErr('That file has no sale rows under the header.'); return }
    const guessed = guessMap(grid[0])
    setHeaders(grid[0]); setData(grid.slice(1)); setMap(guessed)
    // The live's date: the earliest sale in the file (replay sales come later, so they don't move it).
    if (guessed.created >= 0) {
      const times = grid.slice(1).map(r => Date.parse(blankish(r[guessed.created] ?? ''))).filter(t => !Number.isNaN(t))
      if (times.length) setLiveDate(new Date(Math.min(...times)).toLocaleDateString('en-CA'))
    }
    // Every variation and customer, past the 1,000-row limit. If they can't be read, stop: a guess would skip real sales.
    const allVariants = (cols: string) => selectAll<any>((from, to) => supabase.from('variants').select(cols).order('id').range(from, to))
    let vs: any[], cs: ExistingCustomer[]
    try {
      vs = await allVariants('id,live_number,label,upc, item:items(name)').catch(() => allVariants('id,live_number,label, item:items(name)'))
      cs = await allCustomers()
    } catch { setData([]); setMap(null); setErr('Your inventory didn’t load, so the file wasn’t read. Check your internet and choose the file again.'); return }
    const m = new Map<string, { id: string; name: string }>()
    for (const v of vs) {
      // Free items share #100: a "sold 100" never means one exact product. The seller picks it from the replay.
      if (v.live_number === FREE_LIVE) continue
      const name = v.item?.name ?? ''
      const rec = { id: v.id, name: v.label && v.label !== 'One size' ? `${name} - ${v.label}` : name }
      m.set(v.live_number, rec); m.set(String(Number(v.live_number)), rec)
      if (v.upc) m.set(`upc:${v.upc}`, rec)
      m.set(`title:${rec.name.toLowerCase()}`, rec)
    }
    setVariants(m)
    setExisting(cs)
  }

  // Claims for a number that isn't in your inventory aren't real sales: they're left out, and listed so nothing vanishes.
  const parsed = useMemo<{ drafts: Draft[]; notOnFile: { who: string; live: string; desc: string }[] }>(() => {
    if (!map) return { drafts: [], notOnFile: [] }
    const skippedLines: { who: string; live: string; desc: string }[] = []
    const get = (row: string[], k: FieldKey) => (map[k] >= 0 ? blankish(row[map[k]] ?? '') : '')
    const out = new Map<string, Draft>()
    const repeats = new Map<string, number>()
    // Same buyer, same item, same second: still two sales. Number them so each row keeps its own fingerprint.
    const fingerprint = (who: string, item: string, at: string) => {
      const k = rowFingerprint(who, item, at)
      if (!k) return null
      const n = (repeats.get(k) ?? 0) + 1
      repeats.set(k, n)
      return n === 1 ? k : `${k}#${n}`
    }
    for (const row of data) {
      const ref = get(row, 'order')
      const name = get(row, 'name') || joinName(get(row, 'first'), get(row, 'last')), email = get(row, 'email'), handle = get(row, 'handle')
      if (!(email || handle || name) && !ref) continue
      if (isBackup(get(row, 'status')) && !includeBackups) continue
      const key = ref ? `ref:${ref}` : email ? `email:${email.toLowerCase()}` : `who:${(handle || name).toLowerCase()}`
      let d = out.get(key)
      if (!d) {
        d = { key, ref, customer: {}, lines: [] }
        out.set(key, d)
      }
      if (name && !d.customer.name) d.customer.name = name
      for (const f of ['first', 'last', 'handle', 'email', 'phone', 'address1', 'address2', 'city', 'state', 'zip', 'country'] as FieldKey[]) {
        const v = f === 'zip' ? fixZip(get(row, f)) : get(row, f); if (v && !d.customer[f]) d.customer[f] = v
      }
      // Loyal Shops keeps waitlisted / runner-up / passed claims in some exports. Only winners get packed.
      if (/wait|runner|pass|cancel|delet|remov|declin|lost/i.test(get(row, 'status'))) continue
      // Claims can arrive as "123", "#123", "Sold 123 Blue M" or "Claim 88 Q2".
      let liveRaw = get(row, 'live').replace(/^#/, '')
      const claim = !/^\d+$/.test(liveRaw) && liveRaw.match(/^(?:sold|wanted|want|claim(?:ed)?|mine)?\s*#?\s*(\d{1,5})\b/i)
      if (claim) liveRaw = claim[1]
      const live = /^\d{1,4}$/.test(liveRaw) ? liveRaw.padStart(4, '0') : liveRaw
      const qtyText = get(row, 'qty') || (get(row, 'live').match(/\bq(?:ty|uantity)?\s*(\d+)/i)?.[1] ?? '')
      const qty = parseInt(qtyText.match(/\d+/)?.[0] ?? '1', 10) || 1
      const priceIn = get(row, 'price')
      const priceRaw = /^free$/i.test(priceIn) || /^(true|yes|y|1)$/i.test(get(row, 'free')) ? '0' : priceIn.replace(/[$,\s]/g, '')
      const fp = fingerprint(name || handle || email, live || get(row, 'desc'), get(row, 'created'))
      if (live === FREE_LIVE) { d.lines.push({ live, desc: FREE_LINE, qty, price: 0, variantId: null, itemName: FREE_LINE, key: fp }); continue }
      const v = variants.get(live) ?? variants.get(String(Number(liveRaw))) ?? variants.get(`upc:${liveRaw}`) ?? variants.get(`title:${get(row, 'desc').toLowerCase()}`)
      if (!v) { if (live || get(row, 'desc')) skippedLines.push({ who: name || handle || email, live, desc: get(row, 'desc') }); continue }
      if (live || get(row, 'desc')) d.lines.push({ live, desc: get(row, 'desc'), qty, price: priceRaw ? Number(priceRaw) : null, variantId: v?.id ?? null, itemName: v?.name ?? null, key: fp })
    }
    // The same buyer can have an email on some rows and "-" on others: keep them in one order.
    const byName = new Map<string, Draft>()
    for (const d of out.values()) if (d.key.startsWith('email:') && (d.customer.name || d.customer.handle)) byName.set((d.customer.name || d.customer.handle).toLowerCase(), d)
    for (const d of [...out.values()]) {
      if (!d.key.startsWith('who:')) continue
      const into = byName.get(d.key.slice(4))
      if (!into) continue
      into.lines.push(...d.lines)
      for (const [k, v] of Object.entries(d.customer)) if (v && !into.customer[k]) into.customer[k] = v
      out.delete(d.key)
    }
    return { drafts: [...out.values()].filter(d => d.lines.length), notOnFile: skippedLines }
  }, [map, data, variants, includeBackups])
  const { drafts, notOnFile } = parsed

  // What's already on orders: every line for this live date, plus any line (any date) whose sheet-row fingerprint
  // is in this file. Works before Supabase 030 is run too (then it counts by buyer, Live # and quantity).
  const [hasKeys, setHasKeys] = useState(true)
  const fileKeys = useMemo(() => [...new Set(drafts.flatMap(d => d.lines.map(l => l.key).filter(Boolean) as string[]))], [drafts])
  useEffect(() => {
    if (!liveDate) return
    let gone = false
    ;(async () => {
      const cols = 'id,status,customer_id,total'
      let keyed = true
      const onDate = (line: string) => selectAll<any>((from, to) => supabase.from('orders').select(`${cols}, lines:order_lines(${line})`).eq('live_date', liveDate).order('id').range(from, to))
      let list: any[] = []
      try { list = await onDate('live_number,description,qty,sale_key') }
      catch (e: any) {
        if (/sale_key/.test(e.message)) { keyed = false; list = await onDate('live_number,description,qty').catch(() => []) }
      }
      if (keyed && fileKeys.length) {
        const have = new Set(list.map(o => o.id))
        for (let i = 0; i < fileKeys.length; i += 150) {
          const { data: hits } = await supabase.from('order_lines').select('order_id, sale_key').in('sale_key', fileKeys.slice(i, i + 150))
          const ids = [...new Set(((hits ?? []) as any[]).map(h => h.order_id))].filter(id => !have.has(id))
          if (!ids.length) continue
          const { data: more } = await supabase.from('orders').select(`${cols}, lines:order_lines(live_number,description,qty,sale_key)`).in('id', ids)
          for (const o of (more ?? []) as any[]) { have.add(o.id); list.push(o) }
        }
      }
      if (!gone) { setPrior(list); setHasKeys(keyed) }
    })()
    return () => { gone = true }
  }, [liveDate, priorTick, fileKeys])

  /** Everyone saved who could be this buyer: same email, Facebook name, or name (first + last too). */
  const sameBuyer = (c: Record<string, string>) => {
    const low = (v?: string | null) => (v ?? '').trim().toLowerCase()
    const names = new Set([c.name, c.handle, joinName(c.first ?? '', c.last ?? '')].map(low).filter(Boolean))
    return existing.filter(x =>
      (c.email && low(x.email) === low(c.email)) ||
      (c.handle && low(x.handle) === low(c.handle)) ||
      names.has(low(x.name)) || names.has(low(x.handle)) ||
      names.has(low(joinName(x.first_name ?? '', x.last_name ?? ''))))
  }

  /** For each buyer on the sheet: which lines are new, and how many pieces were already counted before
      (picked, packed, shipped or just waiting: all of them count). */
  const split = useMemo(() => new Map(drafts.map(d => {
    const ids = new Set(sameBuyer(d.customer).map(x => x.id))
    const keys = new Set(d.lines.map(l => l.key).filter(Boolean))
    const theirs = prior.filter(o => ids.has(o.customer_id) || (o.lines ?? []).some(l => l.sale_key && keys.has(l.sale_key)))
    const parts = splitNew(d.lines, theirs.flatMap(o => o.lines ?? []))
    // New sales join their order from this live if it isn't picked yet (one box), otherwise a new order.
    const cust = findCustomer(existing, d.customer)
    const openOrder = theirs.find(o => o.status === 'open' && (!cust || o.customer_id === cust.id)) ?? null
    return [d.key, { ...parts, openOrder }]
  })), [drafts, existing, prior]) // eslint-disable-line react-hooks/exhaustive-deps
  const skipped = [...split.values()].reduce((s, f) => s + f.counted, 0)
  const newPieces = [...split.values()].reduce((s, f) => s + f.fresh.reduce((a, l) => a + l.qty, 0), 0)
  const toAdd = drafts.filter(d => split.get(d.key)?.fresh.length)

  const backupRows = useMemo(() => (map && map.status >= 0 ? data.filter(r => isBackup(r[map.status] ?? '')).length : 0), [map, data])

  /** For each order: is the buyer new, and what's still missing once the file and their saved profile are combined. */
  const who = useMemo(() => new Map(drafts.map(d => {
    const found = findCustomer(existing, d.customer)
    const merged: Record<string, any> = { ...(found ?? {}) }
    for (const [k, v] of Object.entries(d.customer)) if (v) merged[k] = v
    return [d.key, { isNew: !found, missing: customerMissing(merged) }]
  })), [drafts, existing])
  const newCount = toAdd.filter(d => who.get(d.key)?.isNew).length
  const needCount = toAdd.filter(d => who.get(d.key)?.missing.length).length

  const lineCount = newPieces
  const noName = map && map.name < 0 && map.first < 0 && map.handle < 0 && map.email < 0

  async function importAll() {
    if (!shop) return
    setBusy(true); setErr('')
    const ids: string[] = []
    let added = 0
    try {
      const custs: any[] = await allCustomers()
      const uploadId = crypto.randomUUID()
      // Tie these orders to the live they came from, so the comment bot and the live see the same sales.
      // Two lives on one day? Then we can't tell which, and the date alone is used, like before.
      const from = new Date(`${liveDate}T00:00`), to = new Date(from); to.setDate(to.getDate() + 1)
      const { data: thatDay } = liveDate ? await supabase.from('lives').select('id').eq('kind', 'live').gte('starts_at', from.toISOString()).lt('starts_at', to.toISOString()).neq('status', 'cancelled').limit(2) : { data: null }
      const liveId = thatDay?.length === 1 ? thatDay[0].id as string : null
      for (const d of toAdd) {
        const f = split.get(d.key)!
        const lines = f.fresh
        const c = d.customer
        // The same buyer you already have (even if you fixed her name or email by hand) keeps her one profile.
        let cust = findCustomer(custs, c) ?? sameBuyer(c)[0]
        const parts = c.first || c.last ? { first: c.first ?? '', last: c.last ?? '' } : nameParts({ name: c.name })
        const fields = { name: c.name || c.handle || c.email || 'Customer', first_name: parts.first || null, last_name: parts.last || null, handle: c.handle || null, email: c.email || null, phone: c.phone || null, address1: c.address1 || null, address2: c.address2 || null, city: c.city || null, state: c.state || null, zip: c.zip || null, country: c.country || null }
        if (cust) {
          // Fill in what the sheet has, but never rename someone you already know (you may have fixed her name by hand).
          const patch = Object.fromEntries(Object.entries(fields).filter(([k, v]) => v && !['name', 'first_name', 'last_name'].includes(k)))
          if (Object.keys(patch).length) await supabase.from('customers').update(patch).eq('id', cust.id)
        } else {
          const nc = (await saveCustomerRow(supabase, shop.id, null, fields)) as ExistingCustomer
          cust = nc; custs.push(nc)
        }
        const total = lines.reduce((s, l) => s + (l.price ?? 0) * l.qty, 0)
        let order: { id: string }
        if (f.openOrder && f.openOrder.customer_id === cust.id) {
          // They already have an order from this live that isn't picked yet: the new sales go in the same box.
          order = f.openOrder
        } else {
          const { data: made, error: oErr } = await supabase.from('orders')
            .insert({ shop_id: shop.id, customer_id: cust.id, external_ref: d.ref || null, live_date: liveDate || null, live_id: liveId, total, upload_id: uploadId })
            .select('id').single()
          if (oErr) throw oErr
          order = made
        }
        if (!ids.includes(order.id)) ids.push(order.id)
        added += lines.reduce((a, l) => a + l.qty, 0)
        const { error: lErr } = await supabase.from('order_lines').insert(lines.map(l => ({
          shop_id: shop.id, order_id: order.id, variant_id: l.variantId, live_number: l.live || null, description: l.desc || l.itemName || null, qty: l.qty, price: l.price,
          ...(hasKeys ? { sale_key: l.key } : {}),
        })))
        if (lErr) throw lErr
        // The order's total (and so the live's sales in Reports) is worked out from all its lines, old and new.
        await recomputeOrderTotal(order.id)
      }
      feedbackOk()
      setDone({ ids, lines: lineCount, needs: needCount, isNew: newCount, skipped, added })
      setData([]); setMap(null)
      setPriorTick(t => t + 1)
      setExisting(await allCustomers())
    } catch (e: any) {
      setErr(`Stopped after ${ids.length} order(s): ${e.message ?? e}`)
      if (ids.length) setDone({ ids, lines: 0, added })
      setPriorTick(t => t + 1)
    } finally { setBusy(false) }
  }

  const TEMPLATE_HEAD = ['Order #', 'First name', 'Last name', 'Facebook name', 'Email', 'Phone', 'Address 1', 'Address 2', 'City', 'State', 'ZIP', 'Country', 'Live #', 'Description', 'Qty', 'Price']
  function template(example: boolean) {
    const rows = [TEMPLATE_HEAD]
    if (example) rows.push(
      ['', 'Keisha', 'Johnson', 'Keisha J', 'keisha@example.com', '555-201-3344', '12 Magnolia Ln', '', 'Atlanta', 'GA', '30310', 'US', '4821', 'Gold hoop set', '1', '12'],
      ['', 'Keisha', 'Johnson', 'Keisha J', 'keisha@example.com', '555-201-3344', '12 Magnolia Ln', '', 'Atlanta', 'GA', '30310', 'US', '3310', 'Rose tote', '1', '18'],
      ['', 'Monique', 'Reed', 'Mo Reed', '', '', '88 Pine St', 'Apt 4', 'Detroit', 'MI', '48201', 'US', '2207', 'Pearl bracelet', '2', '8'],
    )
    downloadFile(example ? 'live-sales-example.csv' : 'live-sales-template.csv', toCsv(rows) + '\r\n')
  }

  return (
    <div className="stack wide-gap">
      <div className="page-head">
        <div><span className="eyebrow">Sell · Orders</span><h1>Upload live sales</h1></div>
        <Link to="/orders" className="btn ghost">All orders</Link>
      </div>

      {done && (
        <div className="card success-card stack">
          <b className="big-text">Added {done.added ?? done.lines} new sale{(done.added ?? done.lines) === 1 ? '' : 's'} to {done.ids.length} order{done.ids.length === 1 ? '' : 's'}</b>
          {!!done.skipped && <span className="muted">Skipped {done.skipped} sale{done.skipped === 1 ? '' : 's'} you already had, so nobody was counted twice.</span>}
          <span className="muted">Each live gets its own order, so every live's totals stay right. But each buyer has ONE label for life and ONE box: if she shopped more than one live (or is on more than one sales sheet), it's all picked together, once, into her box. Uploading another sheet? Upload it now, then print labels and pick.</span>
          {!!done.needs && <p className="warn-box">{done.isNew ? `${done.isNew} new customer${done.isNew === 1 ? '' : 's'} added. ` : ''}{done.needs} customer{done.needs === 1 ? ' is' : 's are'} missing an address or email. <Link to="/customers?needs=1">Fill them in</Link> before you ship.</p>}
          <div className="row-gap">
            <Link className="btn gold" to="/box-labels">Print customer labels</Link>
            <Link className="btn outline-gold" to="/pick">Start picking</Link>
          </div>
        </div>
      )}

      <div className="card stack">
        <b>Upload the sales file from your live-sale bot or the template (CSV or Excel)</b>
        <span className="muted">Any layout works. I match the columns automatically, and you can fix any match below. One order is made per customer (or per order number, if your file has one). Items are matched to inventory by Live #.</span>
        <div className="row-gap">
          <label className="drop grow">
            <input type="file" accept={SHEET_ACCEPT} hidden onChange={e => { onFile(e.target.files?.[0]); e.target.value = '' }} />
            <span>{fileName ? `Choose a different file (${fileName})` : 'Choose the sales file'}</span>
          </label>
        </div>
      </div>

      <div className="card stack loyal-card">
        <b>Using Loyal Shops?</b>
        <ol className="big-steps">
          <li>In Loyal Shops, open <b>Sales History</b> for the live.</li>
          <li>Tap <b>Export Sales</b>. A file downloads.</li>
          <li>Come back here and tap <b>Choose the sales file</b> above.</li>
        </ol>
        <span className="muted small">Items are matched by claim number (your Live #), UPC, or product title.</span>
        <span className="muted small"><b>Buyers kept shopping the replay?</b> Export again and upload the whole file. No need to clean it up: sales you already have (even ones already packed or shipped) are skipped, and only the new ones are added.</span>
      </div>

      <div className="card template-card">
        <div className="stack tight-gap">
          <b>Using a different bot, or writing sales down?</b>
          <span className="muted">Download the sales template, fill in one row per piece sold, keep it as Excel or save it as CSV, and upload it above. Rows for the same customer become one order and one box. Leave Order # blank unless your bot gives you one.</span>
          <div className="template-cols">{TEMPLATE_HEAD.map(h => <span key={h} className="chip-mini">{h}</span>)}</div>
        </div>
        <div className="stack tight-gap">
          <button className="btn gold" onClick={() => template(false)}>Download the sales template</button>
          <button className="link-btn" onClick={() => template(true)}>See a filled-in example</button>
          <Link className="link-btn" to="/lessons/upload">Show me how (University lesson)</Link>
        </div>
      </div>

      {err && <p className="danger-text">{err}</p>}

      {map && (
        <>
          <div className="card stack">
            <b>Column matches</b>
            <div className="map-grid">
              {FIELDS.map(f => (
                <label key={f.key}>{f.label}
                  <select value={map[f.key]} onChange={e => setMap({ ...map, [f.key]: Number(e.target.value) })}>
                    <option value={-1}>(not in file)</option>
                    {headers.map((h, i) => <option key={i} value={i}>{h || `Column ${i + 1}`}</option>)}
                  </select>
                </label>
              ))}
              <label>Live date<input type="date" value={liveDate} onChange={e => setLiveDate(e.target.value)} /></label>
            </div>
            {backupRows > 0 && (
              <label className="check-row"><input type="checkbox" checked={includeBackups} onChange={e => setIncludeBackups(e.target.checked)} /> Also pack the {backupRows} backup claim{backupRows === 1 ? '' : 's'} (marked 2nd or 3rd+). Leave this off to pack only the winners (1st).</label>
            )}
            {noName && <p className="danger-text">Match at least one of Customer name, Facebook name or Email so orders can be grouped by customer.</p>}
          </div>

          <div className="import-tally" role="status">
            <div className="stat"><span>New sales to add</span><b className="gold">{newPieces}</b></div>
            <div className="stat"><span>Already counted (will be skipped)</span><b>{skipped}</b></div>
            <div className="stat"><span>Buyers with something new</span><b>{toAdd.length}</b></div>
          </div>
          {skipped > 0 && (
            <p className="muted">
              You’ve uploaded sales for {new Date(`${liveDate}T12:00`).toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })} before (or the comment bot made orders for it).
              Only the new sales get added, so buyers from the replay are counted and nobody is charged twice.
            </p>
          )}
          <div className="page-head">
            <div className="stack tight-gap">
              <h2>{toAdd.length ? `${toAdd.length} order${toAdd.length === 1 ? '' : 's'} · ${lineCount} new item${lineCount === 1 ? '' : 's'}` : 'Nothing new to add'}</h2>
              {!toAdd.length && drafts.length > 0 && <span className="muted small">Every sale in this file is already counted. Upload it again later if buyers keep shopping the replay.</span>}
              {(newCount > 0 || needCount > 0) && <span className="muted small">{newCount} new customer{newCount === 1 ? '' : 's'} · {needCount} missing details (flagged below)</span>}
              {notOnFile.length > 0 && (
                <details className="warn-box">
                  <summary>{notOnFile.length} claim{notOnFile.length === 1 ? '' : 's'} skipped: number not on file (tap to see)</summary>
                  <span className="small">These Live #s aren't in your inventory, so they're left off the orders and nobody gets a customer record for them alone. If one is real, add it to your stock and upload the file again: only the new sales get added.</span>
                  <ul className="small">{notOnFile.map((x, i) => <li key={i}>#{x.live ? showLive(x.live) : '—'}{x.desc ? ` ${x.desc}` : ''} · {x.who || 'no name'}</li>)}</ul>
                </details>
              )}
            </div>
            <button className="btn primary" disabled={busy || !toAdd.length || !!noName} onClick={importAll}>{busy ? 'Adding sales…' : skipped ? `Add ${newPieces} new sale${newPieces === 1 ? '' : 's'}` : `Create ${toAdd.length} order${toAdd.length === 1 ? '' : 's'}`}</button>
          </div>

          <div className="order-preview">
            {[...toAdd, ...drafts.filter(d => !toAdd.includes(d))].map(d => {
              const sp = split.get(d.key)
              const nothingNew = !sp?.fresh.length
              return (
              <div key={d.key} className={`card stack tight${nothingNew ? ' muted-card' : ''}`}>
                <div className="row-between"><b>{d.customer.name || d.customer.handle || d.customer.email}</b>{d.ref && <span className="muted small">#{d.ref}</span>}</div>
                <span className="muted small">{[d.customer.address1, d.customer.city, d.customer.state].filter(Boolean).join(', ') || 'No address in file'}</span>
                {nothingNew && <span className="chip-mini counted">Already counted, nothing new</span>}
                {!nothingNew && sp?.openOrder && <span className="chip-mini">Adds to their open order</span>}
                {!nothingNew && (who.get(d.key)?.isNew || !!who.get(d.key)?.missing.length) && (
                  <div className="row-gap">
                    {who.get(d.key)?.isNew && <span className="chip-mini">New customer</span>}
                    {!!who.get(d.key)?.missing.length && <span className="chip-mini warn">Missing {who.get(d.key)!.missing.join(', ')}</span>}
                  </div>
                )}
                {d.lines.map((l, i) => {
                  const n = sp?.newQty[i] ?? l.qty
                  return (
                    <div key={i} className={`line-row${n ? '' : ' counted-line'}`}>
                      <span className={l.variantId || l.live === FREE_LIVE ? 'gold strong' : 'danger-text strong'}>#{l.live === FREE_LIVE ? '100' : l.live || '—'}</span>
                      <span className="grow">{l.live === FREE_LIVE ? '🎁 Free item (you pick it from the replay)' : l.itemName || l.desc || 'Unknown item'}{l.qty > 1 ? ` × ${l.qty}` : ''}</span>
                      <span className={`chip-mini${n ? '' : ' counted'}`}>{n === l.qty ? 'New' : n ? `${n} new` : 'Counted'}</span>
                      <span>{money(l.price)}</span>
                    </div>
                  )
                })}
              </div>
              )
            })}
          </div>
        </>
      )}
    </div>
  )
}
