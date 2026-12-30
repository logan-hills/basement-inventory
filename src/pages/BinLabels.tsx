import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import SaveForPrinterApp from '../components/SaveForPrinterApp'
import PrintNudge from '../components/PrintNudge'
import DirectPrint from '../components/DirectPrint'
import { canDirectPrint } from '../lib/directPrint'
import { isSimpleBin, loadBins, type Bin } from '../lib/locations'
import { useSession } from '../lib/session'
import CrispQr from '../components/CrispQr'
import { LabelPreview, LabelSheet, LabelSizePicker, pageCss, printedPage, sizeText, type LabelFormat } from '../components/LabelKit'

/**
 * One bin label, for every size. Built to look nothing like an item tag: the bin code sits in white on a solid
 * black band across the top (item tags are plain white), with a big QR code below and the bin's name or aisle
 * address beside it. QR codes scan from any angle, first time, even a little smudged. Sizes are worked out from
 * the label's inches so a 2 × 1 and a 4 × 6 both come out bold and readable.
 */
function BinTag({ b, shop, w, h, dpi, safe }: { b: Bin; shop: string; w: number; h: number; dpi: number; safe: boolean }) {
  const pad = safe ? (h <= 1.25 ? 0.13 : 0.18) : (h <= 1.25 ? 0.05 : 0.14)
  const iw = w - pad * 2, ih = h - pad * 2
  const tall = ih > iw * 1.2
  const tiny = ih < 1.2
  const bandH = tiny ? ih * 0.4 : Math.min(1.25, Math.max(0.42, ih * (tall ? 0.2 : 0.3)))
  const codePt = Math.min(bandH * 72 * 0.72, ((iw - (tiny ? 0.1 : 0.3)) * 72) / (b.code.length * 0.6))
  const bodyH = ih - bandH - (tiny ? 0.04 : 0.1)
  const qrIn = tall ? Math.min(iw * 0.7, bodyH * 0.55) : Math.min(bodyH, iw * (tiny ? 0.34 : 0.45))
  const named = isSimpleBin(b)
  const text = named ? b.name : `Aisle ${b.aisle} · Section ${b.section} · Level ${b.level} · Bin ${b.bin_no}`
  const textW = tall ? iw : iw - qrIn - 0.08
  const textH = tall ? bodyH - qrIn - 0.1 : bodyH
  // Name size: as big as fits about 3 lines in the space beside the QR code.
  const namePt = Math.max(6, Math.min(tiny ? 9 : 30, (textH * 72) / 3.4, (textW * 72 * 3) / Math.max(8, text.length) / 0.55))
  const parts: [string, string | number | null][] = [['Aisle', b.aisle], ['Sec', b.section], ['Lvl', b.level], ['Bin', b.bin_no]]
  return (
    <div className={`bintag ${tall ? 'tall' : ''} ${tiny ? 'tiny' : ''}`} style={{ padding: `${pad}in` }}>
      <div className="bintag-band" style={{ height: `${bandH}in` }}>
        {!tiny && <span className="bintag-kicker" style={{ fontSize: `${Math.max(6, Math.min(11, bandH * 72 * 0.16))}pt` }}>Bin</span>}
        <b className="bintag-code" style={{ fontSize: `${codePt}pt` }}>{b.code}</b>
      </div>
      <div className="bintag-body" style={{ height: `${bodyH}in` }}>
        <CrispQr value={b.code} maxIn={qrIn} dpi={dpi} quiet={tiny ? 1 : 2} maxDots={24} />
        <div className="bintag-text" style={{ width: `${textW}in` }}>
          {named || bodyH < 1.2
            ? <span className="bintag-name" style={{ fontSize: `${namePt}pt` }}>{text}</span>
            : (
              <div className="bintag-parts">
                {parts.map(([k, v]) => <div key={k}><span>{k}</span><b style={{ fontSize: `${Math.min(26, namePt * 1.3)}pt` }}>{v ?? '—'}</b></div>)}
              </div>
            )}
          {h >= 3 && <span className="bintag-foot">{shop ? `${shop} · ` : ''}Scan, then scan items to put them here</span>}
        </div>
      </div>
    </div>
  )
}

const FORMATS = {
  roll4x4: { name: '4 × 4 in roll, one bin per label', sub: 'Recommended. Big and easy to scan from across the room', group: 'thermal', page: { w: 4, h: 4 }, cols: 1, rows: 1, label: { w: 4, h: 4 }, margin: { top: 0, left: 0 }, gap: { x: 0, y: 0 } },
  landscape4x6: { name: '4 × 6 in shipping label, landscape', sub: 'The labels most sellers already have. Printed wide and bold', group: 'thermal', page: { w: 6, h: 4 }, cols: 1, rows: 1, label: { w: 6, h: 4 }, margin: { top: 0, left: 0 }, gap: { x: 0, y: 0 }, turn: true },
  thermal4x6: { name: '4 × 6 in shipping label, standing up', sub: 'One tall bin label', group: 'thermal', page: { w: 4, h: 6 }, cols: 1, rows: 1, label: { w: 4, h: 6 }, margin: { top: 0, left: 0 }, gap: { x: 0, y: 0 } },
  thermal4x6x3: { name: '4 × 6 in shipping label, 3 bins', sub: 'Cut apart. Great for small shelf edges', group: 'thermal', page: { w: 4, h: 6 }, cols: 1, rows: 3, label: { w: 4, h: 2 }, margin: { top: 0, left: 0 }, gap: { x: 0, y: 0 } },
  roll2x1: { name: '2 × 1 in roll, one bin per label', sub: 'Same roll as your item tags', group: 'thermal', page: { w: 2, h: 1 }, cols: 1, rows: 1, label: { w: 2, h: 1 }, margin: { top: 0, left: 0 }, gap: { x: 0, y: 0 } },
  dymo30252: { name: 'DYMO 1⅛ × 3½ in (30252)', sub: 'Address labels. Nice for shelf edges', group: 'dymo', page: { w: 3.5, h: 1.125 }, cols: 1, rows: 1, label: { w: 3.5, h: 1.125 }, margin: { top: 0, left: 0 }, gap: { x: 0, y: 0 }, turn: true },
  dymo30336: { name: 'DYMO 1 × 2⅛ in (30336)', sub: 'Same roll as your DYMO item tags', group: 'dymo', page: { w: 2.125, h: 1 }, cols: 1, rows: 1, label: { w: 2.125, h: 1 }, margin: { top: 0, left: 0 }, gap: { x: 0, y: 0 }, turn: true },
  paper2: { name: 'Plain paper, 2 big labels per page', sub: 'No labels needed. Cut apart and tape them on', group: 'paper', page: { w: 8.5, h: 11 }, cols: 1, rows: 2, label: { w: 6, h: 4 }, margin: { top: 1.25, left: 1.25 }, gap: { x: 0, y: 0.5 } },
  sheet10: { name: 'Letter sheet, 10 per page', sub: '4 × 2 in, Avery 5163 size', group: 'paper', page: { w: 8.5, h: 11 }, cols: 2, rows: 5, label: { w: 4, h: 2 }, margin: { top: 0.5, left: 0.156 }, gap: { x: 0.188, y: 0 } },
} satisfies Record<string, LabelFormat>
type FormatKey = keyof typeof FORMATS
type PickMode = 'all' | 'range' | 'pick'

/** Every bin from one bin to another, both ends included, in shelf order. Picked backwards? It still works. */
function binRange(pool: Bin[], fromId: string, toId: string): Bin[] {
  let a = pool.findIndex(b => b.id === fromId)
  let z = pool.findIndex(b => b.id === toId)
  if (a < 0 || z < 0) return []
  if (a > z) [a, z] = [z, a]
  return pool.slice(a, z + 1)
}

export default function BinLabels() {
  const [params] = useSearchParams()
  const ids = params.get('ids')?.split(',') ?? null
  const { shop } = useSession()
  const [bins, setBins] = useState<Bin[]>([])
  const [aisle, setAisle] = useState<string>('all')
  // Which bins print: all of them, a from–to range, or ones ticked by hand. Saves labels: print only what you need.
  const [mode, setMode] = useState<PickMode>(() => (ids ? 'pick' : 'all'))
  const [fromId, setFromId] = useState('')
  const [toId, setToId] = useState('')
  const [picked, setPicked] = useState<Set<string>>(() => new Set(ids ?? []))
  const [format, setFormat] = useState<FormatKey>(() => {
    try { const f = localStorage.getItem('binLabelFormat') as FormatKey; return f && f in FORMATS ? f : 'roll4x4' } catch { return 'roll4x4' }
  })
  useEffect(() => { try { localStorage.setItem('binLabelFormat', format) } catch { /* ignore */ } }, [format])
  useEffect(() => { loadBins().then(setBins) }, [])

  const aisles = [...new Set(bins.map(b => b.aisle).filter(a => a != null))] as number[]
  const hasSimple = bins.some(isSimpleBin)
  // Bins in the group picked under "Which group" (all, named, or one aisle), in shelf order.
  const pool = useMemo(() => bins.filter(b => aisle === 'all' || (aisle === 'named' ? isSimpleBin(b) : String(b.aisle) === aisle)), [bins, aisle])
  // A range starts on the first bin of the group and runs up to 20 bins, until the seller picks other ends.
  const fromSel = pool.some(b => b.id === fromId) ? fromId : (pool[0]?.id ?? '')
  const toSel = pool.some(b => b.id === toId) ? toId : (pool[Math.min(pool.length, 20) - 1]?.id ?? '')
  const range = useMemo(() => binRange(pool, fromSel, toSel), [pool, fromSel, toSel])
  const list = useMemo(() => {
    if (mode === 'pick') return bins.filter(b => picked.has(b.id))
    if (mode === 'range') return range
    return pool
  }, [mode, bins, picked, range, pool])
  const togglePick = (id: string) => setPicked(p => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n })
  const binText = (b: Bin) => (isSimpleBin(b) && b.name && b.name !== b.code ? `${b.code} · ${b.name}` : b.code)

  const f: LabelFormat = FORMATS[format]
  const dymo = f.group === 'dymo'
  const [noTurn, setNoTurn] = useState(() => { try { return localStorage.getItem('dymoNoTurn') === '1' } catch { return false } })
  useEffect(() => { try { localStorage.setItem('dymoNoTurn', noTurn ? '1' : '0') } catch { /* ignore */ } }, [noTurn])
  const turned = !!f.turn && !(dymo && noTurn)
  const printed = printedPage(f, turned)
  const per = f.cols * f.rows
  const pages: Bin[][] = []
  for (let i = 0; i < list.length; i += per) pages.push(list.slice(i, i + per))
  const shopName = shop?.name ?? ''

  const labelFor = (b: Bin): ReactNode => <BinTag b={b} shop={shopName} w={f.label.w} h={f.label.h} dpi={dymo ? 300 : 203} safe={f.group === 'thermal'} />

  const paperTip: Partial<Record<FormatKey, string>> = {
    roll4x4: 'Load the 4×4 roll and set paper size to 4 x 4 in (101.6 x 101.6 mm) in the print window.',
    landscape4x6: 'Load your 4×6 shipping labels and set paper size to 4 x 6 in. The app turns each label sideways for the printer, so keep the layout on Portrait.',
    thermal4x6: 'Load your 4×6 shipping labels and set paper size to 4 x 6 in.',
    thermal4x6x3: 'Load your 4×6 shipping labels and set paper size to 4 x 6 in. Cut along the lines after.',
    roll2x1: 'Use the same 2×1 roll as your item tags: set paper size to 2 x 1 in (50.8 x 25.4 mm). A bigger label is easier to scan from a distance.',
    dymo30252: 'Choose your DYMO and paper size 30252 (1-1/8 in x 3-1/2 in), layout Portrait. The app turns each label to match how DYMO feeds.',
    dymo30336: 'Choose your DYMO and paper size 30336 (1 in x 2-1/8 in), layout Portrait. The app turns each label to match how DYMO feeds.',
    paper2: 'Any home printer and plain letter paper. Cut along the outline and tape it on, or slip it in a clear sleeve.',
    sheet10: 'Letter paper size, any home printer. Load the label sheet face up.',
  }

  return (
    <div className="labels-page stack">
      <style>{pageCss(f, turned)}</style>
      <div className="page-head no-print"><div><span className="eyebrow">Warehouse</span><h1>Bin labels</h1></div></div>
      <div className="label-print-layout">
        <div className="no-print stack">
          <section className="card stack">
            <h2 className="preview-title">1. Pick your label size</h2>
            <p className="muted small">Use whatever labels you have. Every size here works, and you'll see a preview before anything prints.</p>
            <LabelSizePicker formats={FORMATS} value={format} onChange={setFormat} />
          </section>
          {bins.length > 0 && (
            <section className="card stack bin-choose">
              <h2 className="preview-title">2. Choose which bins</h2>
              <p className="muted small">Print only the labels you need, so no label goes to waste.</p>
              <div className="bin-mode" role="group" aria-label="Which bins to print">
                {([['all', 'All bins', `${pool.length}`], ['range', 'A range', 'From … to …'], ['pick', 'Pick bins', 'Tick each one']] as const).map(([k, t, sub]) => (
                  <button key={k} type="button" className={mode === k ? 'on' : ''} aria-pressed={mode === k} onClick={() => setMode(k)}>
                    <b>{t}</b><span>{k === 'all' ? `${sub} label${pool.length === 1 ? '' : 's'}` : sub}</span>
                  </button>
                ))}
              </div>
              {mode !== 'pick' && aisles.length + (hasSimple ? 1 : 0) > 1 && (
                <label>Which group
                  <select value={aisle} onChange={e => setAisle(e.target.value)}>
                    <option value="all">Every bin</option>
                    {hasSimple && <option value="named">My named bins (BIN-001 and up)</option>}
                    {aisles.map(a => <option key={a} value={a}>Aisle {a}</option>)}
                  </select>
                </label>
              )}
              {mode === 'range' && pool.length > 0 && (
                <div className="bin-range">
                  <label>Start at
                    <select value={fromSel} onChange={e => setFromId(e.target.value)}>
                      {pool.map(b => <option key={b.id} value={b.id}>{binText(b)}</option>)}
                    </select>
                  </label>
                  <label>End at
                    <select value={toSel} onChange={e => setToId(e.target.value)}>
                      {pool.map(b => <option key={b.id} value={b.id}>{binText(b)}</option>)}
                    </select>
                  </label>
                  <p className="bin-range-sum" aria-live="polite">
                    {range.length
                      ? <><b>{range.length} label{range.length === 1 ? '' : 's'}</b> from <b>{range[0].code}</b> to <b>{range[range.length - 1].code}</b></>
                      : 'Pick where to start and end.'}
                  </p>
                </div>
              )}
              {mode === 'pick' && (
                <div className="stack">
                  <div className="row-gap">
                    <span className="bin-range-sum"><b>{picked.size} picked</b></span>
                    <button type="button" className="btn ghost" onClick={() => setPicked(new Set(bins.map(b => b.id)))}>Tick all</button>
                    <button type="button" className="btn ghost" disabled={!picked.size} onClick={() => setPicked(new Set())}>Clear</button>
                  </div>
                  <div className="bin-picklist">
                    {bins.map(b => (
                      <label key={b.id} className={`bin-pick ${picked.has(b.id) ? 'on' : ''}`}>
                        <input type="checkbox" checked={picked.has(b.id)} onChange={() => togglePick(b.id)} />
                        <span><b>{b.code}</b>{isSimpleBin(b) && b.name && b.name !== b.code && <small>{b.name}</small>}</span>
                      </label>
                    ))}
                  </div>
                </div>
              )}
            </section>
          )}
        </div>

        {list.length ? (
          <LabelPreview f={f} turned={turned} pages={pages.length} labels={list.length}>
            {pages.map((p, pi) => (
              <LabelSheet key={pi} f={f} turned={turned}>
                {p.map(b => <div key={b.id} className={`slot ${format === 'paper2' ? 'cut' : ''}`}>{labelFor(b)}</div>)}
              </LabelSheet>
            ))}
          </LabelPreview>
        ) : bins.length ? (
          <section className="card empty no-print"><b>No bins chosen yet</b><span className="muted">Pick at least one bin under 2. Choose which bins, and its label shows up here.</span></section>
        ) : (
          <section className="card empty no-print"><b>No bins yet</b><span className="muted">Make bins in <Link to="/locations">Warehouse</Link>, then print their labels here.</span></section>
        )}

        <section className="card stack no-print">
          <h2 className="preview-title">{bins.length ? '3' : '2'}. Looks good? Print</h2>
          {f.group === 'thermal' && <DirectPrint w={printed.w} h={printed.h} turn={turned} count={pages.length} sizeName={sizeText(printed.w, printed.h)} />}
          {f.group === 'thermal' && canDirectPrint() && <p className="small muted print-window-head">Or use your computer's print window:</p>}
          {(f.group !== 'thermal' || canDirectPrint()) && <p className="muted small">{paperTip[format]} Print at <b>100%</b> (Actual size) with margins set to <b>None</b>.</p>}
          {dymo && <label className="check-line"><input type="checkbox" checked={noTurn} onChange={e => setNoTurn(e.target.checked)} />Label came out sideways or cut off? Tick this to let the printer turn it instead, then print again.</label>}
          <button className="btn primary big" disabled={!list.length} onClick={() => window.print()}>Print {list.length} label{list.length === 1 ? '' : 's'}</button>
          <SaveForPrinterApp name="bin-labels" disabled={!list.length} turn={turned && f.group === 'thermal'} />
          <PrintNudge w={printed.w} h={printed.h} />
          <p className="muted small">Need a printer or labels? See <Link to="/gear">Recommended gear</Link>.</p>
        </section>
      </div>
    </div>
  )
}
