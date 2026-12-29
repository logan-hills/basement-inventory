import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'
import { selectAll } from '../lib/selectAll'
import { useToast } from '../lib/toast'
import { isFree } from '../lib/liveNumbers'
import { setChannelMany } from '../lib/onlineStore'

type Row = { id: string; label: string; live_number: string; price: number | null; sell_online: boolean; sell_vip: boolean; units: { status: string }[]; item: { name: string } | null }

/** Settings → Online shop: put pieces on the website in one place. Search by name or Live #, tap the box. */
export default function OnlinePicker({ shopId }: { shopId: string }) {
  const toast = useToast()
  const [rows, setRows] = useState<Row[] | null>(null)
  const [q, setQ] = useState('')
  const [busy, setBusy] = useState<string | null>(null)

  useEffect(() => {
    selectAll<Row>((from, to) => supabase.from('variants').select('id,label,live_number,price,sell_online,sell_vip,units(status),item:items(name)').eq('shop_id', shopId).order('id').range(from, to))
      .then(list => setRows(list.filter(r => !isFree(r.live_number))), e => { toast(e.message, { kind: 'bad' }); setRows([]) })
  }, [shopId, toast])

  const onSite = useMemo(() => (rows ?? []).filter(r => r.sell_online || r.sell_vip), [rows])
  const found = useMemo(() => {
    const s = q.trim().toLowerCase()
    if (!s) return []
    const num = s.replace(/^#/, '')
    return (rows ?? []).filter(r => !(r.sell_online || r.sell_vip) && (r.live_number.trim() === num || `${r.item?.name ?? ''} ${r.label}`.toLowerCase().includes(s))).slice(0, 30)
  }, [rows, q])

  async function flip(r: Row, on: boolean, ch: 'web' | 'vip' = 'web') {
    if (on && !(r.price && r.price > 0)) { toast('Give it a price first, then switch it on', { kind: 'bad' }); return }
    setBusy(r.id)
    try {
      await setChannelMany([r.id], ch, on)
      setRows(rs => (rs ?? []).map(x => x.id === r.id ? { ...x, [ch === 'web' ? 'sell_online' : 'sell_vip']: on } : x))
      toast(ch === 'web' ? (on ? 'Going on your website' : 'Coming off your website') : (on ? 'In the VIP store now' : 'Out of the VIP store'), { kind: 'ok' })
    } catch (e: any) { toast(e.message, { kind: 'bad' }) }
    setBusy(null)
  }

  const line = (r: Row) => {
    const shelf = r.units.filter(u => u.status === 'in_stock').length
    return (
      <div key={r.id} className="online-switch">
        <span className="hit-text" style={{ flex: 1 }}><b>#{r.live_number.trim()} {r.item?.name ?? ''}{r.label && r.label !== 'Default' ? ` (${r.label})` : ''}</b>
          <span className="muted small">{r.price ? `$${Number(r.price).toFixed(2)}` : 'No price yet'} · {shelf} on the shelf</span>
          <span className="row-gap">
            <label className="row-gap"><input type="checkbox" checked={r.sell_online} disabled={busy === r.id} onChange={e => flip(r, e.target.checked, 'web')} /> Website</label>
            <label className="row-gap"><input type="checkbox" checked={r.sell_vip} disabled={busy === r.id} onChange={e => flip(r, e.target.checked, 'vip')} /> VIP store</label>
          </span></span>
      </div>
    )
  }

  if (!rows) return <p className="muted">Loading your stock…</p>
  return (
    <section className="card stack">
      <h2>Put pieces on your website or VIP store</h2>
      <p className="muted">Type a name or a Live #, then tick Website, VIP store or both. Website pieces show on dynamicdazzle.com; VIP pieces show only to VIP Blacq members behind their login.</p>
      <input className="big" type="search" placeholder="Search your stock (name or Live #)" value={q} onChange={e => setQ(e.target.value)} />
      {q.trim() && (found.length ? <div className="stack">{found.map(line)}</div> : <p className="muted small">Nothing found that isn't selling online already.</p>)}
      <h3>Selling online now ({onSite.length})</h3>
      {onSite.length ? <div className="stack">{onSite.map(line)}</div> : <p className="muted small">Nothing yet. Search above to add your first piece.</p>}
    </section>
  )
}
