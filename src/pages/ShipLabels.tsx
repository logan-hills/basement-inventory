import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import DirectPrint from '../components/DirectPrint'
import PrintNudge from '../components/PrintNudge'
import SaveForPrinterApp from '../components/SaveForPrinterApp'
import { LabelPreview, LabelSheet, LabelSizePicker, pageCss, printedPage, sizeText, type LabelFormat } from '../components/LabelKit'
import { supabase } from '../lib/supabase'
import { useSession } from '../lib/session'
import { labelImage, serviceName, type ShipLabel } from '../lib/shipping'

/* Print shipping labels bought in the app. Every label is a 4 × 6 in picture from the carrier.
   Logan (2026-12-11): sellers without a shipping printer must be able to use a regular home printer too,
   so there are letter-paper choices with cut lines, next to the 4 × 6 thermal label. */
const FORMATS = {
  thermal4x6: { name: '4 × 6 in shipping label', sub: 'Thermal label printer, no ink', group: 'thermal', page: { w: 4, h: 6 }, cols: 1, rows: 1, label: { w: 4, h: 6 }, margin: { top: 0, left: 0 }, gap: { x: 0, y: 0 } },
  letter1: { name: 'Regular paper, 1 per page', sub: 'Any home printer. Cut on the line and tape it on', group: 'paper', page: { w: 8.5, h: 11 }, cols: 1, rows: 1, label: { w: 4, h: 6 }, margin: { top: 0.5, left: 2.25 }, gap: { x: 0, y: 0 } },
  letter2: { name: 'Regular paper, 2 per page', sub: 'Saves paper. Cut down the middle', group: 'paper', page: { w: 8.5, h: 11 }, cols: 2, rows: 1, label: { w: 4, h: 6 }, margin: { top: 0.5, left: 0.25 }, gap: { x: 0, y: 0 } },
  halfsheet: { name: 'Half-sheet sticker labels, 2 per page', sub: 'Avery 8126 or 5126 size', group: 'paper', page: { w: 8.5, h: 11 }, cols: 1, rows: 2, label: { w: 8.5, h: 5.5 }, margin: { top: 0, left: 0 }, gap: { x: 0, y: 0 } },
} satisfies Record<string, LabelFormat>
type FormatKey = keyof typeof FORMATS

const PAPER_TIP: Record<FormatKey, string> = {
  thermal4x6: 'Load your 4×6 shipping labels and set paper size to 4 x 6 in.',
  letter1: 'Letter paper (8.5 x 11 in) in any home printer. Cut along the dashed line and tape the label flat with clear packing tape. Don\'t tape over the barcode with wrinkled tape.',
  letter2: 'Letter paper (8.5 x 11 in). Cut along the dashed lines. Have just one label? Print it now, and save the other half for the next one.',
  halfsheet: 'Letter-size sheet with two big sticker halves. The label is turned to fit each half. Peel and stick.',
}

type Loaded = ShipLabel & { img?: string; err?: string; order_code?: string }

function LabelPic({ l, f }: { l: Loaded; f: LabelFormat }) {
  const paper = f.group === 'paper'
  const turn = f.label.w > f.label.h // the half-sheet is wide, the label is tall: turn the picture to fill it
  return (
    <div className={`shiplabel ${paper ? 'cut' : ''} ${turn ? 'turned' : ''}`}>
      {l.img ? <img src={l.img} alt={`Shipping label ${l.tracking ?? ''}`} /> : <span className="muted small">{l.err ?? 'Loading label…'}</span>}
      {l.test && <span className="shiplabel-test">PRACTICE LABEL · NOT FOR MAILING</span>}
    </div>
  )
}

export default function ShipLabels() {
  const [params] = useSearchParams()
  const ids = params.get('labels')?.split(',').filter(Boolean) ?? []
  const { shop } = useSession()
  const [labels, setLabels] = useState<Loaded[] | null>(null)
  const [format, setFormat] = useState<FormatKey>(() => { try { const f = localStorage.getItem('shipLabelSize') as FormatKey; return f && f in FORMATS ? f : 'thermal4x6' } catch { return 'thermal4x6' } })
  useEffect(() => { try { localStorage.setItem('shipLabelSize', format) } catch { /* ignore */ } }, [format])

  useEffect(() => {
    let live = true
    ;(async () => {
      const { data } = ids.length ? await supabase.from('shipping_labels').select('*, order:orders(code)').in('id', ids) : { data: [] }
      const list: Loaded[] = ((data ?? []) as any[]).filter(l => l.status === 'bought').map(l => ({ ...l, order_code: l.order?.code }))
        .sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id))
      if (!live) return
      setLabels(list)
      for (const l of list) {
        try { const { data_url } = await labelImage(shop?.id, l.id); if (live) setLabels(x => (x ?? []).map(y => (y.id === l.id ? { ...y, img: data_url } : y))) }
        catch (e: any) { if (live) setLabels(x => (x ?? []).map(y => (y.id === l.id ? { ...y, err: e.message } : y))) }
      }
    })()
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params, shop?.id])

  const f: LabelFormat = FORMATS[format]
  const printed = printedPage(f, false)
  const per = f.cols * f.rows
  const list = labels ?? []
  const pages: Loaded[][] = []
  for (let i = 0; i < list.length; i += per) pages.push(list.slice(i, i + per))
  const allLoaded = list.length > 0 && list.every(l => l.img)

  return (
    <div className="labels-page stack">
      <style>{pageCss(f, false)}</style>
      <Link to="/shipping" className="back-link no-print">‹ Shipping</Link>
      <div className="page-head no-print"><div><span className="eyebrow">Shipping</span><h1>Print shipping labels</h1></div></div>

      <div className="label-print-layout">
        <div className="stack no-print">
          <section className="card stack">
            <h2 className="preview-title">1. What are you printing on?</h2>
            <LabelSizePicker formats={FORMATS} value={format} onChange={setFormat} />
            <p className="muted small">No shipping printer? That's fine. Regular paper works: cut the label out and tape it on with clear packing tape.</p>
            {list.length > 0 && (
              <ul className="ship-label-list small">
                {list.map(l => <li key={l.id}><span className="mono">{l.order_code ?? ''}</span> · {serviceName(l.carrier, l.service)}{l.kind === 'return' ? ' · Return' : ''} · <span className="mono">{l.tracking}</span></li>)}
              </ul>
            )}
          </section>
        </div>

        {list.length ? (
          <LabelPreview f={f} turned={false} pages={pages.length} labels={list.length}>
            {pages.map((p, pi) => (
              <LabelSheet key={pi} f={f} turned={false}>
                {p.map(l => <div key={l.id} className="slot">{<LabelPic l={l} f={f} />}</div>)}
              </LabelSheet>
            ))}
          </LabelPreview>
        ) : (
          <section className="card empty no-print"><b>{labels === null ? 'Loading…' : 'No labels to print'}</b><span className="muted">Buy a label from a packed order first. Labels you bought are on each order page under Shipping.</span></section>
        )}

        <section className="card stack no-print">
          <h2 className="preview-title">2. Looks good? Print</h2>
          {f.group === 'thermal' && allLoaded && <DirectPrint w={printed.w} h={printed.h} turn={false} count={pages.length} sizeName={sizeText(printed.w, printed.h)} />}
          {f.group === 'thermal' && <p className="small muted print-window-head">Or use your computer's print window:</p>}
          <p className="muted small">{PAPER_TIP[format]} Print at <b>100%</b> (Actual size){f.group === 'thermal' ? <> with margins set to <b>None</b></> : null}, so the barcode scans.</p>
          <button className="btn primary big" disabled={!allLoaded} onClick={() => window.print()}>{allLoaded ? `Print ${list.length} label${list.length === 1 ? '' : 's'}` : list.length ? 'Loading labels…' : 'Print'}</button>
          {f.group === 'thermal' && <SaveForPrinterApp name="shipping-labels" disabled={!allLoaded} turn={false} />}
          {f.group === 'thermal' && <PrintNudge w={printed.w} h={printed.h} />}
          <p className="muted small">Need a printer or labels? See <Link to="/gear">Recommended gear</Link>.</p>
        </section>
      </div>
    </div>
  )
}
