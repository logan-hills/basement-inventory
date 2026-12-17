import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useSession } from '../lib/session'
import { useToast } from '../lib/toast'
import { money, restoreUnit } from '../lib/data'
import { selectAll } from '../lib/selectAll'
import { clearDamageTypos, putTagsBack, shortList } from '../lib/countFix'
import Sheet from '../components/Sheet'

export default function Damaged() {
  const { shop } = useSession()
  const toast = useToast()
  const [rows, setRows] = useState<any[] | null>(null)
  const [sel, setSel] = useState<Set<string>>(new Set())
  const [typo, setTypo] = useState(false)
  const [busy, setBusy] = useState(false)
  const toggle = (id: string) => setSel(s => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n })

  async function putBackSelected() {
    if (!shop || !sel.size) return
    const ids = [...sel]
    const { error } = await supabase.from('units').update({ status: 'in_stock', removed_reason: null, removed_note: null, removed_at: null }).in('id', ids)
    if (error) { toast(error.message, { kind: 'bad' }); return }
    await supabase.from('movements').insert(ids.map(id => ({ shop_id: shop.id, unit_id: id, action: 'restore' })))
    toast(`${ids.length} piece${ids.length === 1 ? ' is' : 's are'} back in stock`, { kind: 'ok' })
    setSel(new Set()); load()
  }

  const load = useCallback(async () => {
    // Every damaged tag, past the 1,000-row limit, so the loss total is right for big shops.
    const data = await selectAll<any>((from, to) => supabase
      .from('units')
      .select('id,tag_code,removed_reason,removed_note,removed_at, variant:variants!inner(label,live_number,price,cost, item:items!inner(id,name))')
      .eq('status', 'removed')
      .order('removed_at', { ascending: false }).order('id')
      .range(from, to)).catch(() => [])
    setRows(data)
  }, [])
  useEffect(() => { load() }, [load])

  // Same rule as Reports: what a damaged piece cost you, or its price when no cost was entered.
  const lost = (rows ?? []).reduce((s, r) => s + Number(r.variant.cost ?? r.variant.price ?? 0), 0)
  const retail = (rows ?? []).reduce((s, r) => s + (Number(r.variant.price) || 0), 0)

  async function clearTypos() {
    if (!shop || !sel.size) return
    setBusy(true)
    try {
      const r = await clearDamageTypos(shop.id, [...sel])
      setTypo(false); setSel(new Set()); load()
      toast(`Cleared ${r.removed} tag${r.removed === 1 ? '' : 's'} (${shortList(r.codes)}). They no longer count as damage.`, {
        kind: 'ok',
        undo: async () => { await putTagsBack(shop.id, r.saved); toast('Put back on the Damaged list', { kind: 'ok' }); load() },
      })
    } catch (e: any) {
      toast(e.message ?? 'Could not clear those tags', { kind: 'bad' })
    } finally { setBusy(false) }
  }

  return (
    <div className="stack">
      <div className="page-head">
        <div><h1>Damaged</h1></div>
        {rows && rows.length > 0 && <span className="muted">{rows.length} removed · {money(lost)} lost{retail !== lost ? ` · ${money(retail)} retail` : ''}</span>}
      </div>
      {!rows ? <p className="muted">Loading…</p> : rows.length === 0 ? (
        <div className="empty card"><b>Nothing damaged out</b><span className="muted">When you remove a tag from stock, it shows up here so you can track losses or put it back.</span></div>
      ) : (
        <>
        <p className="muted small">To damage out several items at once with a quantity for each, tick them in <Link to="/inventory">Inventory</Link> and tap Damage out.</p>
        {sel.size > 0 && (
          <div className="action-bar">
            <span><b className="gold">{sel.size}</b> selected</span>
            <div className="row-gap"><button className="btn gold" onClick={putBackSelected}>Put back {sel.size}</button><button className="btn outline-gold" onClick={() => setTypo(true)}>Was a typo</button><button className="link-btn" onClick={() => setSel(new Set())}>Clear</button></div>
          </div>
        )}
        <div className="table-box">
          <table className="data-table">
            <thead><tr><th className="check-col"><input type="checkbox" aria-label="Select all" checked={rows.length > 0 && rows.every(r => sel.has(r.id))} onChange={e => setSel(e.target.checked ? new Set(rows.map(r => r.id)) : new Set())} /></th><th>Tag</th><th>Item</th><th>Reason</th><th>Note</th><th>When</th><th /></tr></thead>
            <tbody>
              {rows.map(r => (
                <tr key={r.id}>
                  <td className="check-col"><input type="checkbox" aria-label={`Select ${r.tag_code}`} checked={sel.has(r.id)} onChange={() => toggle(r.id)} /></td>
                  <td className="mono gold">{r.tag_code}</td>
                  <td><Link to={`/item/${r.variant.item.id}`}>{r.variant.item.name}</Link> <span className="muted">· {r.variant.label}</span></td>
                  <td className="danger-text">{r.removed_reason}</td>
                  <td className="muted">{r.removed_note ?? ''}</td>
                  <td className="muted">{r.removed_at ? new Date(r.removed_at).toLocaleDateString() : ''}</td>
                  <td><button className="link-btn" onClick={async () => { if (shop) { await restoreUnit(shop.id, r.id); toast(`${r.tag_code} is back in stock`, { kind: 'ok' }); load() } }}>Put back</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        </>
      )}
      <Sheet open={typo} onClose={() => setTypo(false)} title="Not damage, a typo">
        <div className="stack">
          <p>Did you damage these out only because you typed too many when receiving? Clear them and they stop counting as damage.</p>
          <p className="muted small">The {sel.size} tag{sel.size === 1 ? '' : 's'} come off the Damaged list and out of your loss totals for good, as if they were never made. They do <b>not</b> go back on the shelf. If the pieces are real and fine, use <b>Put back</b> instead.</p>
          <button className="btn primary big" disabled={busy || !sel.size} onClick={clearTypos}>{busy ? 'Clearing…' : `Clear ${sel.size} typo tag${sel.size === 1 ? '' : 's'}`}</button>
        </div>
      </Sheet>
    </div>
  )
}
