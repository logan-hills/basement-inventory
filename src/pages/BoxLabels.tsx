import { useEffect, useState, type ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import SaveForPrinterApp from '../components/SaveForPrinterApp'
import PrintNudge from '../components/PrintNudge'
import DirectPrint from '../components/DirectPrint'
import { canDirectPrint } from '../lib/directPrint'
import CrispQr from '../components/CrispQr'
import { LabelPreview, LabelSheet, LabelSizePicker, pageCss, printedPage, sizeText, type LabelFormat } from '../components/LabelKit'
import { addressLines, boxCodeOf, boxIsLabeled, loadOpenBoxes, loadOrders, loadOrdersWithBoxmates, markLabelsPrinted, orderUnits, type Customer, type OpenBox, type Order } from '../lib/orders'
import { nameParts } from '../lib/customers'
import { supabase } from '../lib/supabase'
import { useSession } from '../lib/session'

/** What a label is printed for: an order, or just a customer (from their page), who may have no order or address yet. */
type TagFor = Pick<Order, 'id' | 'code' | 'status' | 'live_date' | 'external_ref' | 'customer' | 'lines'>
const tagForCustomer = (c: Customer): TagFor => ({ id: c.id, code: '', status: 'open', live_date: null, external_ref: null, customer: c, lines: [] })

/**
 * One customer label, for every size. The QR code holds her label ID for life (CU-…; older boxes may carry an order
 * ID, DD-…); scanning it during Pick and pack tells the app which box an item went into. On the small 2 × 1 roll it's just the QR, the customer's name (big)
 * and the order ID. Bigger labels add the shop, the live date and the shipping address.
 */
function BoxTag({ o, box, shop, w, h, dpi, safe }: { o: TagFor; box?: OpenBox; shop: string; w: number; h: number; dpi: number; safe: boolean }) {
  const small = h <= 1.25
  const pad = safe ? (small ? 0.12 : 0.2) : (small ? 0.05 : 0.15)
  const iw = w - pad * 2, ih = h - pad * 2
  const { first, last } = nameParts(o.customer)
  // Her box covers every live she bought from until it ships, so the label counts all of it.
  const items = box?.units ?? orderUnits(o)
  const itemsText = items ? `${items} item${items === 1 ? '' : 's'}` : ''
  const day = box?.liveDate ?? o.live_date
  const live = box && box.lives > 1 ? `${box.lives} lives` : day ? new Date(day + 'T12:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : ''
  if (small) {
    const qrIn = Math.min(ih, iw * 0.42)
    const textW = iw - qrIn - 0.06
    const longest = Math.max(first.length, last.length, 4)
    const namePt = Math.max(7, Math.min(15, (textW * 72) / (longest * 0.62), (ih * 72) / 3.6))
    return (
      <div className="boxtag small" style={{ padding: `${pad}in` }}>
        <CrispQr value={o.code} maxIn={qrIn} dpi={dpi} quiet={1} maxDots={6} />
        <div className="boxtag-text" style={{ width: `${textW}in` }}>
          {o.customer ? (
            <>
              <b className="boxtag-first" style={{ fontSize: `${namePt}pt` }}>{first || o.customer.handle || 'Customer'}</b>
              {last && <b className="boxtag-last" style={{ fontSize: `${namePt}pt` }}>{last}</b>}
            </>
          ) : <b className="boxtag-first" style={{ fontSize: `${namePt}pt` }}>No name</b>}
          <span className="boxtag-code" style={{ fontSize: `${Math.max(6.5, Math.min(9, namePt * 0.62))}pt` }}>{o.code}</span>
          <span className="boxtag-meta" style={{ fontSize: `${Math.max(6, Math.min(7.5, namePt * 0.5))}pt` }}>{[itemsText, live].filter(Boolean).join(' · ')}</span>
        </div>
      </div>
    )
  }
  const qrIn = Math.min(iw * 0.55, ih * 0.38, 2.2)
  return (
    <div className="boxtag big" style={{ padding: `${pad}in` }}>
      <div className="boxtag-head"><span>{shop}</span><span>{live ? (box && box.lives > 1 ? live : `Live ${live}`) : ''}</span></div>
      <b className="boxtag-name" style={{ fontSize: `${Math.min(30, (iw * 72) / Math.max(8, (o.customer?.name ?? '').length * 0.6))}pt` }}>{o.customer?.name ?? 'No name'}</b>
      <div className="boxtag-mid">
        <CrispQr value={o.code} maxIn={qrIn} dpi={dpi} quiet={2} maxDots={16} />
        <div className="boxtag-addr">{addressLines(o.customer).map((a, i) => <div key={i}>{a}</div>)}</div>
      </div>
      <span className="boxtag-code big">{o.code}</span>
      <div className="boxtag-foot">{itemsText && <span>{itemsText}</span>}{o.external_ref && <span>Bot #{o.external_ref}</span>}{o.customer?.handle && o.customer.handle !== o.customer.name && <span>{o.customer.handle}</span>}</div>
    </div>
  )
}

const FORMATS = {
  roll2x1: { name: '2 × 1 in roll, one box per label', sub: 'Recommended. Same roll as your item tags', group: 'thermal', page: { w: 2, h: 1 }, cols: 1, rows: 1, label: { w: 2, h: 1 }, margin: { top: 0, left: 0 }, gap: { x: 0, y: 0 } },
  thermal4x6: { name: '4 × 6 in shipping label', sub: 'Big, with the address on it', group: 'thermal', page: { w: 4, h: 6 }, cols: 1, rows: 1, label: { w: 4, h: 6 }, margin: { top: 0, left: 0 }, gap: { x: 0, y: 0 } },
  dymo30336: { name: 'DYMO 1 × 2⅛ in (30336)', sub: 'Same roll as your DYMO item tags', group: 'dymo', page: { w: 2.125, h: 1 }, cols: 1, rows: 1, label: { w: 2.125, h: 1 }, margin: { top: 0, left: 0 }, gap: { x: 0, y: 0 }, turn: true },
  sheet10: { name: 'Letter sheet, 10 per page', sub: '4 × 2 in, Avery 5163 size', group: 'paper', page: { w: 8.5, h: 11 }, cols: 2, rows: 5, label: { w: 4, h: 2 }, margin: { top: 0.5, left: 0.156 }, gap: { x: 0.188, y: 0 } },
} satisfies Record<string, LabelFormat>
type FormatKey = keyof typeof FORMATS

const PAPER_TIP: Record<FormatKey, string> = {
  roll2x1: 'Load your 2×1 roll (white is fine) and set paper size to 2 x 1 in (50.8 x 25.4 mm).',
  thermal4x6: 'Load your 4×6 shipping labels and set paper size to 4 x 6 in.',
  dymo30336: 'Choose your DYMO and paper size 30336 (1 in x 2-1/8 in), layout Portrait. The app turns each label to match how DYMO feeds.',
  sheet10: 'Letter paper size, any home printer. Load the label sheet face up.',
}

export default function BoxLabels() {
  const [params] = useSearchParams()
  const ids = params.get('ids')?.split(',').filter(Boolean) ?? []
  // Opened from a customer's page (?customer=…): their own label, whether or not they have an order or an address yet.
  const customerId = params.get('customer')
  const { shop } = useSession()
  const [orders, setOrders] = useState<TagFor[] | null>(null)
  const [failed, setFailed] = useState(false)
  // New key: the 2 × 1 roll is now the starting size for everyone.
  const [format, setFormat] = useState<FormatKey>(() => { try { const f = localStorage.getItem('boxLabelSize') as FormatKey; return f && f in FORMATS ? f : 'roll2x1' } catch { return 'roll2x1' } })
  useEffect(() => { try { localStorage.setItem('boxLabelSize', format) } catch { /* ignore */ } }, [format])
  const [noTurn, setNoTurn] = useState(() => { try { return localStorage.getItem('dymoNoTurn') === '1' } catch { return false } })
  useEffect(() => { try { localStorage.setItem('dymoNoTurn', noTurn ? '1' : '0') } catch { /* ignore */ } }, [noTurn])
  // Labels print in the same order as your Pick and pack list.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  // No list chosen: everyone waiting to be picked (every sales sheet you uploaded), so each buyer gets ONE label.
  useEffect(() => {
    if (customerId) {
      let on = true
      setOrders(null); setFailed(false)
      ;(async () => {
        const { data, error } = await supabase.from('customers').select('*').eq('id', customerId).maybeSingle()
        const open = data ? await loadOpenBoxes([customerId]) : new Map<string, OpenBox>()
        if (!on) return
        setFailed(!!error)
        setBoxes(open)
        setOrders(data ? [tagForCustomer(data as Customer)] : [])
      })()
      return () => { on = false }
    }
    (ids.length ? loadOrdersWithBoxmates(ids) : loadOrders({ status: ['open', 'picking'] })).then(async list => {
      setBoxes(await loadOpenBoxes(list.map(o => o.customer?.id)))
      const at = (o: TagFor) => { const i = ids.indexOf(o.id); return i < 0 ? 1e6 : i }
      setOrders([...list].filter(o => o.status !== 'cancelled').sort((a, b) => ids.length ? at(a) - at(b) : (a.customer?.name ?? '').localeCompare(b.customer?.name ?? '')))
    })
  }, [params])
  // One label per customer, for life. A buyer whose open box already wears her label is skipped (untick to reprint).
  const [boxes, setBoxes] = useState<Map<string, OpenBox>>(new Map())
  const [pickedOut, setPickedOut] = useState<Record<string, boolean>>({})
  const [marked, setMarked] = useState(false)

  const f: LabelFormat = FORMATS[format]
  const dymo = f.group === 'dymo'
  const turned = !!f.turn && !(dymo && noTurn)
  const printed = printedPage(f, turned)
  const per = f.cols * f.rows
  const all = orders ?? []
  const seen = new Set<string>()
  const labels: { o: TagFor; box?: OpenBox; existing: boolean }[] = []
  for (const o of all) {
    const code = boxCodeOf(o, boxes)
    if (!code || seen.has(code)) continue
    seen.add(code)
    const box = o.customer ? boxes.get(o.customer.id) : undefined
    // Her open box already wears her label (printed for it, or items already packed in it): no new label needed.
    // Asked for from the customer's own page: always print it.
    const existing = !customerId && boxIsLabeled(box)
    labels.push({ o: { ...o, code }, box: box?.code === code ? box : undefined, existing })
  }
  const already = labels.filter(l => l.existing)
  const wanted = (l: (typeof labels)[number]) => pickedOut[l.o.code] ?? !l.existing
  const list = labels.filter(wanted)
  /** Remember who got a label, so next time their open box is skipped. */
  const remember = () => { if (!marked) { setMarked(true); markLabelsPrinted(list.map(l => l.o.customer?.id).filter(Boolean) as string[]) } }
  const pages: (typeof list)[] = []
  for (let i = 0; i < list.length; i += per) pages.push(list.slice(i, i + per))
  const noName = list.filter(l => !l.o.customer).length
  const labelFor = ({ o, box }: (typeof list)[number]): ReactNode => <BoxTag o={o} box={box} shop={shop?.name ?? ''} w={f.label.w} h={f.label.h} dpi={dymo ? 300 : 203} safe={f.group === 'thermal'} />

  return (
    <div className="labels-page stack">
      <style>{pageCss(f, turned)}</style>
      {customerId
        ? <Link to={`/customers?id=${customerId}`} className="back-link no-print">‹ {all[0]?.customer?.name ?? 'Customer'}</Link>
        : <Link to="/orders" className="back-link no-print">‹ Orders</Link>}
      <div className="page-head no-print"><div><span className="eyebrow">{customerId ? 'Customers' : 'Pick and pack'}</span><h1>{customerId ? 'Print customer label' : 'Print customer labels'}</h1></div></div>

      <div className="label-print-layout">
        <div className="stack no-print">
          <section className="card stack">
            <h2 className="preview-title">1. Pick your label</h2>
            <LabelSizePicker formats={FORMATS} value={format} onChange={setFormat} />
            {customerId ? <p className="muted small">This label carries the customer's own ID, which is theirs for life. You can add or change an address, email or phone later and the label still scans.</p> : <p className="muted small">{orders === null ? 'Loading…' : `${list.length} label${list.length === 1 ? '' : 's'}, one per customer${ids.length ? '' : ' waiting to be picked'}.`} Each customer has one label ID for life (like CU-7K3P9Q), and it covers every live and every sales sheet she bought from. Stick it on her box before you pick. When you pick, scan the item, then scan this label: the app checks it's the right customer.</p>}
            {already.length > 0 && (
              <p className="ok-box"><b>{already.length} customer{already.length === 1 ? ' already has' : 's already have'} an open box with her label on it</b>, so {already.length === 1 ? 'she is' : 'they are'} skipped below. Her new items go in that same box. Label lost or torn? Tick her name to print it again.</p>
            )}
            {!customerId && labels.length > 0 && (
              <details className="stack tight-gap" open={labels.length <= 12}>
                <summary><b>Who gets a label</b> <span className="muted small">({list.length} of {labels.length}). Untick anyone whose box already has one</span></summary>
                {labels.map(l => (
                  <label key={l.o.code} className="check-line">
                    <input type="checkbox" checked={wanted(l)} onChange={e => { setMarked(false); setPickedOut(p => ({ ...p, [l.o.code]: e.target.checked })) }} />
                    {l.o.customer?.name ?? 'No name'} <span className="muted small">{l.o.code}{l.existing ? ' · already on her open box' : ''}</span>
                  </label>
                ))}
              </details>
            )}
            {noName > 0 && <p className="warn-box">{noName} order{noName === 1 ? ' has' : 's have'} no customer name yet. Open the order and tap Add customer so the label shows a name.</p>}
          </section>
        </div>

        {list.length ? (
          <LabelPreview f={f} turned={turned} pages={pages.length} labels={list.length}>
            {pages.map((p, pi) => (
              <LabelSheet key={pi} f={f} turned={turned}>
                {p.map(l => <div key={l.o.id} className="slot">{labelFor(l)}</div>)}
              </LabelSheet>
            ))}
          </LabelPreview>
        ) : (
          <section className="card empty no-print"><b>{orders === null ? 'Loading…' : customerId ? (failed ? 'That didn\'t load' : 'No label for this customer yet') : all.length ? 'No new labels needed' : 'Nothing to pick yet'}</b>{customerId ? orders !== null && <span className="muted">{failed ? 'Check your internet, then open this page again.' : <>Go back to <Link to="/customers">Customers</Link> and open their name again.</>}</span> : all.length ? <span className="muted">Everyone here already has her label on an open box. Lost one? Tick her name above.</span> : <span className="muted">Nothing is waiting to be picked. Upload your sales first, or go to <Link to="/orders">Pick and pack</Link>.</span>}</section>
        )}

        <section className="card stack no-print">
          <h2 className="preview-title">2. Looks good? Print</h2>
          {f.group === 'thermal' && <DirectPrint prepare={remember} w={printed.w} h={printed.h} turn={turned} count={pages.length} sizeName={sizeText(printed.w, printed.h)} />}
          {f.group === 'thermal' && canDirectPrint() && <p className="small muted print-window-head">Or use your computer's print window:</p>}
          {(f.group !== 'thermal' || canDirectPrint()) && <p className="muted small">{PAPER_TIP[format]} Print at <b>100%</b> (Actual size) with margins set to <b>None</b>.</p>}
          {dymo && <label className="check-line"><input type="checkbox" checked={noTurn} onChange={e => setNoTurn(e.target.checked)} />Label came out sideways or cut off? Tick this to let the printer turn it instead, then print again.</label>}
          <button className="btn primary big" disabled={!list.length} onClick={() => { remember(); window.print() }}>Print {list.length} label{list.length === 1 ? '' : 's'}</button>
          <SaveForPrinterApp onSaved={remember} name="box-labels" disabled={!list.length} turn={turned && f.group === 'thermal'} />
          <PrintNudge w={printed.w} h={printed.h} />
          <p className="muted small">Need a printer or labels? See <Link to="/gear">Recommended gear</Link>.</p>
        </section>
      </div>
    </div>
  )
}
