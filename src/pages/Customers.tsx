import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import Sheet from '../components/Sheet'
import { supabase } from '../lib/supabase'
import { selectAll } from '../lib/selectAll'
import { money } from '../lib/data'
import { addressLines, STATUS_LABEL, type Customer } from '../lib/orders'
import { downloadFile, toCsv } from '../lib/csv'
import { customerMissing, nameParts } from '../lib/customers'
import CustomerEditor from '../components/CustomerEditor'
import { localDay } from '../lib/dates'
import { useSession } from '../lib/session'
import { useToast } from '../lib/toast'
import { SITE_URL } from '../lib/site'

type Row = Customer & { orders: { id: string; code: string; status: string; total: number | null; live_date: string | null; created_at: string }[] }

export default function Customers() {
  const [rows, setRows] = useState<Row[] | null>(null)
  const { shop } = useSession()
  const toast = useToast()
  // The shop's own buyer sign-up link (supabase/052). Shoppers fill it in and land here, in this shop only.
  const [linkOpen, setLinkOpen] = useState(false)
  const [regCode, setRegCode] = useState<string | null | undefined>(undefined)
  useEffect(() => {
    if (!linkOpen || regCode !== undefined || !shop?.id) return
    supabase.from('shops').select('register_code').eq('id', shop.id).maybeSingle().then(({ data, error }) => setRegCode(error ? null : (data as any)?.register_code ?? null))
  }, [linkOpen, regCode, shop?.id])
  const regLink = regCode ? `${SITE_URL}#/join/${regCode}` : ''
  async function copyRegLink() {
    try { await navigator.clipboard.writeText(regLink); toast('Sign-up link copied', { kind: 'ok' }) } catch { window.prompt('Copy your sign-up link', regLink) }
  }
  const [q, setQ] = useState('')
  const [sort, setSort] = useState<'spent' | 'recent' | 'name' | 'orders'>('spent')
  const [open, setOpen] = useState<Row | null>(null)
  const [params, setParams] = useSearchParams()
  const needsOnly = params.get('needs') === '1'
  // The details pop-up: editing the open customer, or adding a brand-new one.
  const [editing, setEditing] = useState<'edit' | 'new' | null>(null)

  const load = () => selectAll<any>((from, to) => supabase.from('customers').select('*, orders(id,code,status,total,live_date,created_at)').order('id').range(from, to)).then(list => setRows(list as any), () => setRows(r => r ?? []))
  useEffect(() => { load() }, [])
  // Opened from the comment bot's Buyers list: /customers?id=…
  const openId = params.get('id')
  useEffect(() => {
    if (!openId || !rows) return
    const c = rows.find(x => x.id === openId)
    if (c) setOpen(c)
    setParams(p => { p.delete('id'); return p }, { replace: true })
  }, [openId, rows]) // eslint-disable-line react-hooks/exhaustive-deps

  async function unlinkFacebook() {
    if (!open || !window.confirm(`Untie ${open.name} from their Facebook account? The comment bot will stop finding them by it until you tie them again.`)) return
    const { error } = await supabase.from('customers').update({ facebook_id: null }).eq('id', open.id)
    if (error) return
    const next = { ...open, facebook_id: null } as Row
    setOpen(next)
    setRows(list => (list ?? []).map(x => (x.id === open.id ? next : x)))
  }
  const needCount = (rows ?? []).filter(c => customerMissing(c).length).length

  function saved(c: Record<string, any>) {
    if (editing === 'new') {
      const row = { ...c, orders: [] } as unknown as Row
      setRows(list => [row, ...(list ?? [])]); setOpen(row)
    } else if (open) {
      const next = { ...open, ...c } as Row
      setOpen(next)
      setRows(list => (list ?? []).map(x => (x.id === open.id ? next : x)))
    }
    setEditing(null)
  }

  const spent = (c: Row) => c.orders.filter(o => o.status !== 'cancelled').reduce((s, o) => s + Number(o.total ?? 0), 0)
  const last = (c: Row) => c.orders.reduce((m, o) => (o.created_at > m ? o.created_at : m), '')

  const shown = useMemo(() => {
    const s = q.trim().toLowerCase()
    const list = (rows ?? []).filter(c => (!needsOnly || customerMissing(c).length) && (!s || [c.name, c.handle, c.email, c.phone, c.city, c.label_code].some(v => (v ?? '').toLowerCase().includes(s))))
    const by = { spent: (a: Row, b: Row) => spent(b) - spent(a), recent: (a: Row, b: Row) => last(b).localeCompare(last(a)), name: (a: Row, b: Row) => a.name.localeCompare(b.name), orders: (a: Row, b: Row) => b.orders.length - a.orders.length }
    return list.sort(by[sort])
  }, [rows, q, sort, needsOnly])

  function exportCsv() {
    downloadFile('customers.csv', toCsv([['First name', 'Last name', 'Name', 'Handle', 'Email', 'Phone', 'Address 1', 'Address 2', 'City', 'State', 'Zip', 'Country', 'Orders', 'Total spent', 'Last order'],
      ...shown.map(c => [nameParts(c).first, nameParts(c).last, c.name, c.handle, c.email, c.phone, c.address1, c.address2, c.city, c.state, c.zip, c.country, c.orders.length, spent(c).toFixed(2), last(c) ? localDay(last(c)) : ''])]) + '\r\n')
  }

  return (
    <div className="stack wide-gap">
      <div className="page-head">
        <div><h1>Customers</h1></div>
        <div className="row-gap"><button className="btn gold" onClick={() => { setOpen(null); setEditing('new') }}>+ Add customer</button><button className="btn outline-gold" onClick={() => setLinkOpen(true)}>Buyer sign-up link</button><Link className="btn outline-gold" to="/customers/import">Upload customers</Link><button className="btn ghost" disabled={!shown.length} onClick={exportCsv}>Download CSV</button></div>
      </div>
      <div className="filter-bar">
        <input type="search" className="search grow" placeholder="Search name, Facebook name, email or phone" value={q} onChange={e => setQ(e.target.value)} />
        <button className={`chip ${needsOnly ? 'on' : ''}`} onClick={() => setParams(needsOnly ? {} : { needs: '1' })}>Needs details{needCount ? ` (${needCount})` : ''}</button>
        <select value={sort} onChange={e => setSort(e.target.value as any)} aria-label="Sort">
          <option value="spent">Top spenders</option><option value="recent">Most recent</option><option value="orders">Most orders</option><option value="name">Name A–Z</option>
        </select>
      </div>
      {!rows ? <div className="skeleton-list"><div /><div /><div /></div> : shown.length === 0 ? (
        <div className="empty card"><b>{rows.length ? 'No customers match' : 'No customers yet'}</b><span className="muted">Customers are added automatically when you upload a live's sales. You can also add one by hand.</span><div className="row-gap"><Link to="/orders/upload" className="btn primary">Upload live sales</Link><button className="btn gold" onClick={() => setEditing('new')}>+ Add customer</button><Link className="btn outline-gold" to="/customers/import">Upload customers</Link></div></div>
      ) : (
        <div className="table-box">
          <table className="data-table clickable">
            <thead><tr><th>Customer</th><th className="hide-sm">Location</th><th>Orders</th><th>Spent</th><th className="hide-sm">Last order</th></tr></thead>
            <tbody>
              {shown.map(c => (
                <tr key={c.id} onClick={() => setOpen(c)}>
                  <td><b>{c.name}</b>{c.handle && c.handle !== c.name ? <span className="muted"> · {c.handle}</span> : null}{c.orders.length >= 3 && <span className="chip-mini vip">Repeat</span>}{(c as any).registered_at && <span className="chip-mini">Registered</span>}{customerMissing(c).length > 0 && <span className="chip-mini warn">Needs {customerMissing(c).join(', ')}</span>}</td>
                  <td className="hide-sm muted">{[c.city, c.state].filter(Boolean).join(', ')}</td>
                  <td>{c.orders.length}</td>
                  <td className="gold">{money(spent(c))}</td>
                  <td className="hide-sm muted">{last(c) ? new Date(last(c)).toLocaleDateString() : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Sheet open={!!open && !editing} onClose={() => setOpen(null)} title={open?.name ?? ''}>
        {open && (
          <div className="stack">
            {customerMissing(open).length > 0 && <p className="warn-box">Missing {customerMissing(open).join(', ')}. You can print their label now and add the rest before you ship.</p>}
            <div className="row-gap">
              <Link className="btn gold big" to={`/box-labels?customer=${open.id}`}>Print customer label</Link>
              <button className="btn outline-gold big" onClick={() => setEditing('edit')}>Edit name, address, email, phone</button>
            </div>
            {open.label_code && <span>Label ID for life: <b className="mono">{open.label_code}</b> <span className="muted small">(every live, every box)</span></span>}
            {open.handle && <span className="muted">Facebook name: {open.handle}</span>}
            {(open as any).facebook_id
              ? <span className="small">✅ Tied to their Facebook account: the comment bot knows their claims. <button className="link-btn" onClick={unlinkFacebook}>Unlink Facebook</button></span>
              : <span className="muted small">Not tied to a Facebook account yet. It ties itself the first time they claim on a live, or tap “Tie to a customer” on the bot’s Buyers list.</span>}
            {addressLines(open).map((a, i) => <span key={i}>{a}</span>)}
            {open.email && <a href={`mailto:${open.email}`}>{open.email}</a>}
            {open.phone && <a href={`tel:${open.phone}`}>{open.phone}</a>}
            <div className="row-between total-row"><span>{open.orders.length} order{open.orders.length === 1 ? '' : 's'}</span><b className="gold">{money(spent(open))}</b></div>
            {[...open.orders].sort((a, b) => b.created_at.localeCompare(a.created_at)).map(o => (
              <Link key={o.id} to={`/order/${o.code}`} className="box-row">
                <span className="mono gold">{o.code}</span>
                <span className="grow muted small">{o.live_date ? new Date(o.live_date + 'T12:00').toLocaleDateString() : new Date(o.created_at).toLocaleDateString()}</span>
                <span>{money(o.total)}</span>
                <span className={`status-pill ${o.status}`}>{STATUS_LABEL[o.status] ?? o.status}</span>
              </Link>
            ))}
          </div>
        )}
      </Sheet>
      <Sheet open={linkOpen} onClose={() => setLinkOpen(false)} title="Your buyer sign-up link">
        <div className="stack">
          <p>Shoppers tap this link, type their name, email, phone and shipping address, and they show up here in your Customers. Only you see them: other sellers never do.</p>
          {regCode === undefined ? <p className="muted">Loading…</p>
            : !regCode ? <p className="warn-box">Your link is almost ready. It switches on after this week’s app update.</p>
            : <>
                <input readOnly value={regLink} onFocus={e => e.target.select()} aria-label="Your sign-up link" />
                <button className="btn gold big self-start" onClick={copyRegLink}>Copy link</button>
              </>}
          <p className="muted small">Share it in your Facebook group, your bio, a text or an email. On your lives you don’t need it: when someone comments REGISTER, the bot privately sends them their own link, already tied to their Facebook name.</p>
        </div>
      </Sheet>
      <CustomerEditor open={!!editing} customer={editing === 'edit' ? open : null} onClose={() => setEditing(null)} onSaved={saved} />
    </div>
  )
}
