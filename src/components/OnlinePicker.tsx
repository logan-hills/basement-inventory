import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useToast } from '../lib/toast'
import { isFree } from '../lib/liveNumbers'
import { setSellOnline } from '../lib/onlineStore'

type Row = { id: string; label: string; live_number: string; price: number | null; sell_online: boolean; units: { status: string }[]; item: { name: string } | null }

/** Settings → Online shop: put pieces on the website in one place. Search by name or Live #, tap the box. */
export default function OnlinePicker({ shopId }: { shopId: string }) {
  const toast = useToast()
  const [rows, setRows] = useState<Row[] | null>(null)
  const [q, setQ] = useState('')
  const [busy, setBusy] = useState<string | null>(null)

  useEffect(() => {
    supabase.from('variants').select('id,label,live_number,price,sell_online,units(status),item:items(name)').eq('shop_id', shopId)
      .then(({ data, error }) => {
        if (error) toast(error.message, { kind: 'bad' })
        setRows(((data ?? []) as any as Row[]).filter(r => !isFree(r.live_number)))
      })
  }, [shopId, toast])

  const onSite = useMemo(() => (rows ?? []).filter(r => r.sell_online), [rows])
  const found = useMemo(() => {
    const s = q.trim().toLowerCase()
    if (!s) return []
    const num = s.replace(/^#/, '')
    return (rows ?? []).filter(r => !r.sell_online && (r.live_number.trim() === num || `${r.item?.name ?? ''} ${r.label}`.toLowerCase().includes(s))).slice(0, 30)
  }, [rows, q])

  async function flip(r: Row, on: boolean) {
    if (on && !(r.price && r.price > 0)) { toast('Give it a price first, then switch it on', { kind: 'bad' }); return }
    setBusy(r.id)
    try {
      await setSellOnline(r.id, on)
      setRows(rs => (rs ?? []).map(x => x.id === r.id ? { ...x, sell_online: on } : x))
      toast(on ? 'Going on your website' : 'Coming off your website', { kind: 'ok' })
    } catch (e: any) { toast(e.message, { kind: 'bad' }) }
    setBusy(null)
  }

  const line = (r: Row) => {
    const shelf = r.units.filter(u => u.status === 'in_stock').length
    return (
      <label key={r.id} className="online-switch">
        <input type="checkbox" checked={r.sell_online} disabled={busy === r.id} onChange={e => flip(r, e.target.checked)} />
        <span className="hit-text"><b>#{r.live_number.trim()} {r.item?.name ?? ''}{r.label && r.label !== 'Default' ? ` (${r.label})` : ''}</b>
          <span className="muted small">{r.price ? `$${Number(r.price).toFixed(2)}` : 'No price yet'} · {shelf} on the shelf</span></span>
      </label>
    )
  }

  if (!rows) return <p className="muted">Loading your stock…</p>
  return (
    <section className="card stack">
      <h2>Put pieces on your website</h2>
      <p className="muted">Type a name or a Live #, then tap the box. That's it: the piece shows on dynamicdazzle.com with the stock you have free.</p>
      <input className="big" type="search" placeholder="Search your stock (name or Live #)" value={q} onChange={e => setQ(e.target.value)} />
      {q.trim() && (found.length ? <div className="stack">{found.map(line)}</div> : <p className="muted small">Nothing found that isn't on your website already.</p>)}
      <h3>On your website now ({onSite.length})</h3>
      {onSite.length ? <div className="stack">{onSite.map(line)}</div> : <p className="muted small">Nothing yet. Search above to add your first piece.</p>}
    </section>
  )
}
