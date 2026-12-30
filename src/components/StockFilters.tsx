import { useState } from 'react'
import Sheet from './Sheet'
import Icon from './Icon'
import { activeKeys, ageViews, clearKey, FILTER_LABEL, isList, LISTS, NO_FILTERS, optionsFor, PRICE_STEPS, STOCK_VIEWS, summary, type FilterKey, type Filters, type ListKey } from '../lib/stockFilters'
import type { StockRow } from '../lib/stock'

type Props = { rows: StockRow[]; f: Filters; onChange: (f: Filters) => void; oldDays: number }

/** The filters that sit right on the page. Everything else is one tap away in All filters. */
const ON_PAGE: FilterKey[] = ['stock', 'category', 'price', 'variation', 'bin', 'brand', 'color', 'condition', 'tag']
const ON_PHONE = new Set<FilterKey>(['stock', 'category', 'price', 'variation', 'bin'])
const ALL: FilterKey[] = ['stock', 'category', 'price', 'variation', 'bin', 'brand', 'color', 'condition', 'tag', 'selling', 'age', 'missing', 'department', 'season', 'supplier', 'material']

/** A row of wide filter buttons. Each says what it filters and what it is set to right now. */
export default function StockFilters({ rows, f, onChange, oldDays, showing, slim }: Props & { showing: number; /** Just the All filters button, for screens that only ever show what's in stock. */ slim?: boolean }) {
  const [open, setOpen] = useState<FilterKey | 'all' | null>(null)
  const active = activeKeys(f)
  const button = (k: FilterKey) => {
    const on = active.includes(k)
    return (
      <button key={k} type="button" className={`filter-btn${on ? ' on' : ''}${ON_PHONE.has(k) ? '' : ' wide-only'}`} aria-haspopup="dialog" onClick={() => setOpen(k)}>
        <span className="filter-btn-text"><small>{FILTER_LABEL[k]}</small><b>{summary(rows, f, k, oldDays)}</b></span>
        <Icon name="chevron" size={18} className="filter-btn-chev" />
      </button>
    )
  }
  const keys = open === 'all' ? ALL.filter(k => !slim || k !== 'stock') : open ? [open] : []
  const clearOpen = () => onChange(open === 'all' || !open ? NO_FILTERS : clearKey(f, open))
  return (
    <>
      <div className={slim ? 'filter-slim' : 'filter-bar'} role="group" aria-label="Filters">
        {!slim && ON_PAGE.map(button)}
        <button type="button" className={`filter-btn all${active.length ? ' on' : ''}`} aria-haspopup="dialog" onClick={() => setOpen('all')}>
          <span className="filter-btn-text"><small>{active.length ? `${active.length} on` : slim ? 'Size, color, bin…' : 'See every choice'}</small><b>{slim ? 'Filters' : 'All filters'}</b></span>
          <Icon name="filter" size={20} />
        </button>
      </div>
      <Sheet open={!!open} onClose={() => setOpen(null)} title={open === 'all' || !open ? 'All filters' : FILTER_LABEL[open]} wide>
        <div className="stack">
          {keys.map(k => (
            <section key={k} className="sheet-section" aria-label={FILTER_LABEL[k]}>
              {open === 'all' && <span className="sheet-label">{FILTER_LABEL[k]}</span>}
              <Choices k={k} rows={rows} f={f} onChange={onChange} oldDays={oldDays} alone={open !== 'all'} />
            </section>
          ))}
          <div className="filter-foot">
            <button type="button" className="btn ghost" onClick={clearOpen}>{open === 'all' ? 'Clear all' : 'Clear'}</button>
            <button type="button" className="btn primary" onClick={() => setOpen(null)}>Show {showing}</button>
          </div>
        </div>
      </Sheet>
    </>
  )
}

function Choices({ k, alone, ...p }: Props & { k: FilterKey; alone: boolean }) {
  const { f, onChange, oldDays } = p
  if (k === 'stock') return <Pills list={STOCK_VIEWS} value={f.stock} onPick={stock => onChange({ ...f, stock })} />
  if (k === 'age') return <Pills list={ageViews(oldDays)} value={f.age} onPick={age => onChange({ ...f, age })} />
  if (k === 'price') return (
    <>
      <div className="filter-options">
        {PRICE_STEPS.map(s => {
          const on = f.min === s.min && f.max === s.max
          return <button key={s.label} type="button" className={`filter-option${on ? ' on' : ''}`} aria-pressed={on} onClick={() => onChange({ ...f, min: on ? '' : s.min, max: on ? '' : s.max })}><span className="filter-tick">{on ? '✓' : ''}</span><b>{s.label}</b></button>
        })}
      </div>
      <div className="row2 filter-range">
        <label>From $<input inputMode="decimal" value={f.min} placeholder="0" onChange={e => onChange({ ...f, min: e.target.value.replace(/[^0-9.]/g, '') })} /></label>
        <label>Up to $<input inputMode="decimal" value={f.max} placeholder="Any" onChange={e => onChange({ ...f, max: e.target.value.replace(/[^0-9.]/g, '') })} /></label>
      </div>
    </>
  )
  return isList(k) ? <ListChoices k={k} alone={alone} {...p} /> : null
}

function Pills<T extends string>({ list, value, onPick }: { list: { key: T; label: string }[]; value: T; onPick: (v: T) => void }) {
  return (
    <div className="filter-options">
      {list.map(o => <button key={o.key} type="button" className={`filter-option${value === o.key ? ' on' : ''}`} aria-pressed={value === o.key} onClick={() => onPick(o.key)}><span className="filter-tick">{value === o.key ? '✓' : ''}</span><b>{o.label}</b></button>)}
    </div>
  )
}

const SHORT = 8
function ListChoices({ k, alone, rows, f, onChange, oldDays }: Props & { k: ListKey; alone: boolean }) {
  const [find, setFind] = useState('')
  const [more, setMore] = useState(false)
  const all = optionsFor(rows, f, k, oldDays)
  const picked = f[k]
  if (!all.length) return <p className="muted small">Nothing filled in yet. Add a {LISTS.find(l => l.key === k)!.label.toLowerCase()} on an item page and it shows up here.</p>
  const s = find.trim().toLowerCase()
  const found = s ? all.filter(o => o.label.toLowerCase().includes(s)) : all
  // On the All filters screen, long lists start short. Anything already ticked always shows.
  const list = alone || more || s ? found : found.filter((o, i) => i < SHORT || picked.includes(o.value))
  const flip = (v: string) => onChange({ ...f, [k]: picked.includes(v) ? picked.filter(x => x !== v) : [...picked, v] })
  return (
    <>
      {alone && <p className="muted small">Tap as many as you want.</p>}
      {alone && all.length > 12 && <input type="search" className="search" value={find} placeholder={`Find a ${FILTER_LABEL[k].toLowerCase()}`} aria-label={`Find a ${FILTER_LABEL[k].toLowerCase()}`} onChange={e => setFind(e.target.value)} />}
      <div className="filter-options">
        {list.map(o => {
          const on = picked.includes(o.value)
          return (
            <button key={o.value} type="button" className={`filter-option${on ? ' on' : ''}${o.count || on ? '' : ' zero'}`} aria-pressed={on} onClick={() => flip(o.value)}>
              <span className="filter-tick">{on ? '✓' : ''}</span><b>{o.label}</b><span className="filter-count">{o.count}</span>
            </button>
          )
        })}
        {!list.length && <p className="muted small">Nothing by that name.</p>}
      </div>
      {list.length < found.length && <button type="button" className="link-btn self-start" onClick={() => setMore(true)}>Show all {found.length}</button>}
    </>
  )
}
