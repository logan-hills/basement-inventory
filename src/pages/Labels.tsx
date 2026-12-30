import { useEffect, useMemo, useState } from 'react'
import { flushSync } from 'react-dom'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { selectAll } from '../lib/selectAll'
import { money } from '../lib/data'
import CrispQr from '../components/CrispQr'
import PrintNudge from '../components/PrintNudge'
import DirectPrint from '../components/DirectPrint'
import { printPage } from '../lib/airPrint'
import { canDirectPrint } from '../lib/directPrint'
import { isSafari } from '../lib/device'
import { LabelPreview, LabelSheet, LabelSizePicker, pageCss, printedPage, sizeText, type LabelFormat } from '../components/LabelKit'
import { isFree, showLive } from '../lib/liveNumbers'

type Tag = { tag_code: string; live_number: string; name: string; variant: string; price: number | null; sale: number | null }
type Style = 'regular' | 'sale'
type SaleMode = 'item' | 'pct' | 'fixed'

// Label layouts. Sizes in inches, as you read the label.
const FORMATS = {
  roll2x1: {
    name: '2 × 1 in roll, one tag per label', sub: 'Recommended. White roll for tags, yellow for sale tags', group: 'thermal',
    page: { w: 2, h: 1 }, cols: 1, rows: 1,
    label: { w: 2, h: 1 }, margin: { top: 0, left: 0 }, gap: { x: 0, y: 0 },
  },
  roll: {
    name: '2¼ × 1¼ in roll, one tag per label', sub: 'Small thermal roll', group: 'thermal',
    page: { w: 2.25, h: 1.25 }, cols: 1, rows: 1,
    label: { w: 2.25, h: 1.25 }, margin: { top: 0, left: 0 }, gap: { x: 0, y: 0 },
  },
  thermal4x6: {
    name: '4 × 6 in shipping label, 12 tags', sub: 'Cut them apart. Uses the labels you already have', group: 'thermal',
    page: { w: 4, h: 6 }, cols: 2, rows: 6,
    label: { w: 2, h: 1 }, margin: { top: 0, left: 0 }, gap: { x: 0, y: 0 },
  },
  dymoThermal: {
    name: 'DYMO 1 × 2⅛ in (30336) in a 4 in thermal printer', sub: 'DYMO labels in the Core Innovations, Nelko and similar', group: 'thermal',
    page: { w: 2.125, h: 1 }, cols: 1, rows: 1,
    label: { w: 2.125, h: 1 }, margin: { top: 0, left: 0 }, gap: { x: 0, y: 0 }, turn: true,
  },
  dymo30336: {
    name: 'DYMO 1 × 2⅛ in (30336)', sub: 'For a DYMO LabelWriter printer. Labels from Staples', group: 'dymo',
    page: { w: 2.125, h: 1 }, cols: 1, rows: 1,
    label: { w: 2.125, h: 1 }, margin: { top: 0, left: 0 }, gap: { x: 0, y: 0 }, turn: true,
  },
  dymo30252: {
    name: 'DYMO 1⅛ × 3½ in (30252)', sub: 'Address labels. One roomy tag per label', group: 'dymo',
    page: { w: 3.5, h: 1.125 }, cols: 1, rows: 1,
    label: { w: 3.5, h: 1.125 }, margin: { top: 0, left: 0 }, gap: { x: 0, y: 0 }, turn: true,
  },
  sheet30: {
    name: 'Letter sheet, 30 per page', sub: 'Avery 5160 / 8160 size, any home printer', group: 'paper',
    page: { w: 8.5, h: 11 }, cols: 3, rows: 10,
    label: { w: 2.625, h: 1 }, margin: { top: 0.5, left: 0.1875 }, gap: { x: 0.125, y: 0 },
  },
} satisfies Record<string, LabelFormat>
type FormatKey = keyof typeof FORMATS

/** One tag: a QR code on the left, and a big live number, price and name on the right. Pure black, so it prints
    sharp on white or yellow rolls. Every format uses this same layout. `qrIn` is the most room the QR code may take;
    DYMO LabelWriters print at 300 dots per inch, thermal shipping printers at 203. */
function RollTag({ t, sale, widthIn = 2, qrIn = 0.62, dpi = 203, roomy = false, safe = false }: { t: Tag; sale: number | null; widthIn?: number; qrIn?: number; dpi?: number; roomy?: boolean; safe?: boolean }) {
  const name = `${t.name}${t.variant && t.variant !== 'One size' ? ` · ${t.variant}` : ''}`
  return (
    <div className={`tagqr ${sale != null ? 'is-sale' : ''} ${widthIn >= 3 ? 'wide' : ''} ${roomy ? 'roomy' : ''} ${safe ? 'safe' : ''}`}>
      <div className="tagqr-code">
        <CrispQr value={t.tag_code} maxIn={qrIn} dpi={dpi} />
        <span>{t.tag_code}</span>
      </div>
      <div className="tagqr-info">
        <span className="tagqr-live">#{showLive(t.live_number)}</span>
        <span className="tagqr-price">
          {isFree(t.live_number) ? 'FREE' : <>
            {sale != null && <span className="tag21-sale">SALE</span>}
            {money(sale ?? t.price)}
          </>}
        </span>
        <span className="tagqr-name">{sale != null && t.price != null && <><s>{money(t.price)}</s> </>}{name}</span>
      </div>
    </div>
  )
}

export default function Labels() {
  const [params] = useSearchParams()
  const itemId = params.get('item')
  const variantId = params.get('variant')
  const itemsParam = params.get('items')
  const tagsParam = params.get('tags')
  const variantsParam = params.get('variants')
  const [tags, setTags] = useState<Tag[]>([])
  const [title, setTitle] = useState('')
  const [loading, setLoading] = useState(true)
  const [format, setFormat] = useState<FormatKey>(() => { try { const f = localStorage.getItem('labelFormat') as FormatKey; return f && f in FORMATS ? f : 'roll2x1' } catch { return 'roll2x1' } })
  const [skip, setSkip] = useState(0)
  const [style, setStyle] = useState<Style>(params.get('style') === 'sale' ? 'sale' : 'regular')
  const [saleMode, setSaleMode] = useState<SaleMode>('item')
  const [saleVal, setSaleVal] = useState('')

  useEffect(() => { try { localStorage.setItem('labelFormat', format) } catch { /* ignore */ } }, [format])
  // Some DYMO setups turn the label themselves. Then the seller switches our turn off, once, on this device.
  const [noTurn, setNoTurn] = useState(() => { try { return localStorage.getItem('dymoNoTurn') === '1' } catch { return false } })
  useEffect(() => { try { localStorage.setItem('dymoNoTurn', noTurn ? '1' : '0') } catch { /* ignore */ } }, [noTurn])

  useEffect(() => {
    (async () => {
      // Built fresh for each page of 1,000 tags, so a big receive prints every tag, not just the first 1,000.
      const page = (from: number, to: number) => {
      let q = supabase
        .from('units')
        .select('tag_code, status, variant:variants!inner(*, item:items!inner(name))')
        .order('tag_code')
      // Reprinting specific tags works for any status; everything else prints in-stock tags only.
      if (tagsParam) q = q.in('tag_code', tagsParam.split(','))
      else q = q.eq('status', 'in_stock')
      if (tagsParam) { /* already filtered */ }
      else if (variantsParam) q = q.in('variant_id', variantsParam.split(','))
      else if (variantId) q = q.eq('variant_id', variantId)
      else if (itemId) q = q.eq('variant.item_id', itemId)
      else if (itemsParam) q = q.in('variant.item_id', itemsParam.split(','))
      return q.range(from, to)
      }
      const data = await selectAll<any>(page).catch(() => [])
      const list: Tag[] = (data ?? []).map((u: any) => ({
        tag_code: u.tag_code,
        live_number: u.variant.live_number,
        name: u.variant.item.name,
        variant: u.variant.label,
        price: u.variant.price,
        sale: u.variant.sale_price ?? null,
      }))
      setTags(list)
      setTitle(itemsParam || variantsParam || (list.length && new Set(list.map(t => t.name)).size > 1) ? `${new Set(list.map(t => t.name)).size} items` : (list[0]?.name ?? ''))
      setLoading(false)
    })()
  }, [itemId, variantId, itemsParam, tagsParam, variantsParam])

  // Some 4 in printers start printing a little way into each DYMO label, so the end of the tag spills onto the next
  // label and that label gets skipped. "Starts late by" shortens the tag by that much so it ends right at the label's end.
  const [late, setLate] = useState(() => { try { return Math.max(0, Math.min(20, Number(localStorage.getItem('dymoLateMm')) || 0)) } catch { return 0 } })
  useEffect(() => { try { localStorage.setItem('dymoLateMm', String(late)) } catch { /* ignore */ } }, [late])
  const f: LabelFormat = useMemo(() => {
    const base: LabelFormat = FORMATS[format]
    if (format !== 'dymoThermal' || !late) return base
    const w = +(2.125 - late / 25.4).toFixed(3)
    return { ...base, page: { w, h: 1 }, label: { w, h: 1 } }
  }, [format, late])
  const dymo = f.group === 'dymo'
  const turned = !!f.turn && !(dymo && noTurn)
  // DYMO rolls are 1 in wide. In a 4 in printer that sits the roll in the middle, a 1 in page prints on the left edge of the
  // print head, off the roll (a blank label). "Middle" mode prints a 4 in wide page with the tag in the middle, under the roll.
  const [rollMiddle] = useState(() => { try { return localStorage.getItem('dymoRollMiddle') === '1' } catch { return false } })
  useEffect(() => { try { localStorage.setItem('dymoRollMiddle', rollMiddle ? '1' : '0') } catch { /* ignore */ } }, [rollMiddle])
  const head4 = format === 'dymoThermal' && rollMiddle
  const printed = head4 ? { w: 4, h: f.page.w } : printedPage(f, turned)
  const perPage = f.cols * f.rows
  const single = perPage === 1
  const n = Number(saleVal.replace(/[$,%\s]/g, ''))
  const saleFor = (t: Tag): number | null => {
    if (style !== 'sale') return null
    if (saleMode === 'item') return t.sale ?? t.price
    if (!saleVal || Number.isNaN(n)) return t.sale ?? t.price
    if (saleMode === 'fixed') return n
    return t.price == null ? null : Math.round(t.price * (100 - Math.min(100, n))) / 100
  }
  const noSale = style === 'sale' && saleMode === 'item' ? tags.filter(t => t.sale == null).length : 0
  const slots: (Tag | null)[] = [...Array(single ? 0 : Math.min(skip, perPage - 1)).fill(null), ...tags]
  const pages: (Tag | null)[][] = []
  for (let i = 0; i < slots.length; i += perPage) pages.push(slots.slice(i, i + perPage))
  // "Print 1 test tag": prints only the first tag, so a new printer setting costs one label, not a whole batch.
  const [testOne, setTestOne] = useState(false)
  // Safari says "done printing" while its print window is still open, and reads the page again when a setting changes there.
  // Going back to the whole batch at that moment would print every tag, so in Safari it stays on one tag until the next print.
  const holdTest = isSafari()
  useEffect(() => {
    if (holdTest) return
    const off = () => setTestOne(false); window.addEventListener('afterprint', off); return () => window.removeEventListener('afterprint', off)
  }, [holdTest])
  const printTest = async () => { flushSync(() => setTestOne(true)); await printPage(); if (!holdTest) setTimeout(() => setTestOne(false), 1500) }
  const printAll = () => { flushSync(() => setTestOne(false)); window.print() }
  // Thermal rolls use Direct print where the browser has it (Chrome, Edge, the Mac app), and the print window where it doesn't (Safari).
  const direct = f.group === 'thermal' && canDirectPrint()
  const shownPages = testOne ? pages.slice(0, 1) : pages


  // Room for the QR code: the label's height less its white border. DYMO-in-thermal keeps a wider band top and bottom.
  const safe = f.group !== 'dymo' && format !== 'dymoThermal'
  const qrIn = format === 'dymoThermal' ? 0.5 : safe ? Math.min(f.label.h - 0.38, f.label.w * 0.28) : f.label.h - 0.3
  const tagFor = (t: Tag) => <RollTag t={t} sale={saleFor(t)} widthIn={f.label.w} qrIn={qrIn} dpi={dymo ? 300 : 203} roomy={format === 'dymoThermal'} safe={safe} />

  // Back returns to the screen you came from (item page, Stock…); Done always goes to Stock.
  const navigate = useNavigate()
  const goBack = () => { if (window.history.length > 1 && (window.history.state?.idx ?? 0) > 0) navigate(-1); else navigate('/inventory') }

  return (
    <div className="labels-page stack">
      <style>{head4 ? `@page { size: 4in ${f.page.w}in; margin: 0; }` : pageCss(f, turned)}</style>
      <div className="no-print print-nav">
        <button type="button" className="btn ghost" onClick={goBack}>‹ Back</button>
        <Link to="/inventory" className="btn gold">Done</Link>
      </div>
      <h1 className="no-print">{style === 'sale' ? 'Sale tags' : tagsParam ? 'Reprint tags' : 'Print tags'}{title ? `: ${title}` : ''}</h1>
      {loading ? <p className="muted">Loading…</p> : tags.length === 0 ? (
        <p className="muted">No tags to print. <Link to="/inventory" className="link-text">Back to inventory</Link></p>
      ) : (
        <div className="label-print-layout">
          <div className="no-print stack">
            <section className="card stack">
              <h2 className="preview-title">1. Pick your label</h2>
              <LabelSizePicker formats={FORMATS} value={format} onChange={setFormat} />
              <div className="stack tight-gap">
                <span className="label-text">Tag style</span>
                <div className="seg" role="group" aria-label="Tag style">
                  <button className={style === 'regular' ? 'on' : ''} aria-pressed={style === 'regular'} onClick={() => setStyle('regular')}>{dymo || format === 'dymoThermal' ? 'Regular tag' : 'Regular (white roll)'}</button>
                  <button className={style === 'sale' ? 'on sale-on' : ''} aria-pressed={style === 'sale'} onClick={() => setStyle('sale')}>{dymo || format === 'dymoThermal' ? 'Sale tag' : 'Sale (yellow roll)'}</button>
                </div>
              </div>
              {style === 'sale' && (
                <div className="sale-box stack">
                  <div className="row2">
                    <label>Sale price
                      <select value={saleMode} onChange={e => setSaleMode(e.target.value as SaleMode)}>
                        <option value="item">Each item's own sale price</option>
                        <option value="pct">Percent off the regular price</option>
                        <option value="fixed">One price for all</option>
                      </select>
                    </label>
                    {saleMode !== 'item' && (
                      <label>{saleMode === 'pct' ? 'Percent off' : 'Sale price'}
                        <span className="input-suffix"><input inputMode="decimal" value={saleVal} onChange={e => setSaleVal(e.target.value.replace(/[^0-9.]/g, ''))} placeholder={saleMode === 'pct' ? '30' : '10.00'} /><span>{saleMode === 'pct' ? '% off' : '$'}</span></span>
                      </label>
                    )}
                  </div>
                  {noSale > 0 && <p className="small warn-text">{noSale} tag{noSale === 1 ? ' has' : 's have'} no sale price yet, so {noSale === 1 ? 'it shows' : 'they show'} the regular price. Set one on the item page, use Edit in Inventory, or pick Percent off.</p>}
                  <p className="muted small">{dymo || format === 'dymoThermal'
                    ? <>DYMO rolls are white, so the tag says <b>SALE</b> in a bold black box with the old price crossed out. Want color? DYMO sells colored labels too.</>
                    : <>Load the <b>yellow</b> roll before you print. The tag says SALE with the old price crossed out.</>}</p>
                </div>
              )}
              {!single && (
                <label>Skip used labels at the start of the sheet
                  <input inputMode="numeric" value={skip} onChange={e => setSkip(Math.max(0, parseInt(e.target.value.replace(/\D/g, '') || '0', 10)))} />
                </label>
              )}
            </section>
          </div>

          <LabelPreview f={f} turned={turned} pages={pages.length} labels={tags.length} areaClass={head4 ? 'head4' : ''}>
            {shownPages.map((p, pi) => (
              <LabelSheet key={pi} f={f} turned={turned}>
                {p.map((t, i) => <div key={i} className="slot">{t && tagFor(t)}</div>)}
              </LabelSheet>
            ))}
          </LabelPreview>

          <section className="card stack no-print">
            <h2 className="preview-title">2. Looks good? Print</h2>
            {dymo && (
              <div className="direct-print stack">
                <b>Is this DYMO roll in a Core Innovations or other shipping label printer?</b>
                <span className="small muted">This choice is for DYMO's own LabelWriter printer. For a shipping label printer, switch to the thermal printer setting to get Direct print, with no printer settings needed.</span>
                <button className="btn gold big" onClick={() => setFormat('dymoThermal')}>Yes, switch to my thermal printer</button>
              </div>
            )}
            {f.group === 'thermal' && (() => {
              const bf: LabelFormat = FORMATS[format]
              const base = printedPage(bf, !!bf.turn)
              return <DirectPrint w={base.w} h={base.h} turn={!!bf.turn} count={pages.length} sizeName={sizeText(bf.label.w, bf.label.h)}
                prepare={() => { if (late) setLate(0) }} defaultShiftMm={format === 'dymoThermal' ? -6 : 0} />
            })()}
            {!direct && (
              <>
                {single && tags.length > 1 && <button className="btn ghost big" onClick={printTest}>Print 1 test tag</button>}
                {testOne && holdTest && <p className="small muted" role="status">Test tag came out right? Click Print {tags.length} tags for the whole batch.</p>}
                <button className={`btn big ${style === 'sale' ? 'sale-btn' : 'primary'}`} onClick={printAll}>Print {tags.length} tag{tags.length === 1 ? '' : 's'}</button>
            {dymo && (
              <div className="printer-tip small">
                <b>DYMO LabelWriter setup (one time)</b>
                <ol>
                  <li>Install DYMO Connect from dymo.com and plug the LabelWriter into your computer with its USB cable.</li>
                  <li>Load the roll so the labels feed in the long way (that's how DYMO rolls go in). Your printer is fine as is. The app turns each tag to match.</li>
                  <li>In the print window, choose your DYMO and set paper size to <b>{format === 'dymo30336' ? '30336 (1 in x 2-1/8 in)' : '30252 (1-1/8 in x 3-1/2 in)'}</b>, layout <b>Portrait</b>.</li>
                  <li>Scale <b>100%</b> (or Actual size), margins <b>None</b>, headers and footers off.</li>
                </ol>
                <label className="check-line"><input type="checkbox" checked={noTurn} onChange={e => setNoTurn(e.target.checked)} />Tag came out sideways or cut off? Tick this to let the printer turn it instead, then print again.</label>
                <span className="muted">DYMO labels loaded in a Core Innovations, Nelko or other shipping label printer? <button className="link-btn" onClick={() => setFormat('dymoThermal')}>Use the thermal printer setting</button> instead.</span>
              </div>
            )}
            {!single && f.group !== 'thermal' && <p className="muted small">In the print window, set scale to 100% (or "Actual size") and margins to None.</p>}
              <PrintNudge w={printed.w} h={printed.h} label={dymo ? `DYMO ${format === 'dymo30336' ? '30336' : '30252'} labels` : format === 'dymoThermal' ? 'DYMO labels in your thermal printer' : undefined} />
              </>
            )}
            <Link to="/inventory" className="btn ghost big done-btn">✓ Done, back to Stock</Link>
            <p className="muted small">Need a printer or labels? See <Link to="/gear">Recommended gear</Link>.</p>
          </section>
        </div>
      )}
    </div>
  )
}
