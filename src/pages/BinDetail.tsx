import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import DeleteBinsSheet from '../components/DeleteBinsSheet'
import { BinOnMap } from '../components/FloorMap'
import { useLayout } from '../lib/useLayout'
import { useSession } from '../lib/session'
import { useToast } from '../lib/toast'
import { allPages, isSimpleBin, moveUnit, renameBin, type Bin } from '../lib/locations'
import Sheet from '../components/Sheet'
import { money } from '../lib/data'
import SwipeRow from '../components/SwipeRow'
import { countedWhen, isDue, loadBinAudits, type LastAudit } from '../lib/audit'

export default function BinDetail() {
  const { id } = useParams()
  const { shop } = useSession()
  const toast = useToast()
  const [bin, setBin] = useState<Bin | null>(null)
  const [units, setUnits] = useState<any[] | null>(null)
  const [audits, setAudits] = useState<LastAudit[]>([])
  const navigate = useNavigate()
  const [renaming, setRenaming] = useState(false)
  const [newName, setNewName] = useState('')
  async function saveName() {
    if (!bin || !newName.trim()) return
    try { await renameBin(bin.id, newName); toast('Name saved', { kind: 'ok' }); setRenaming(false); load() }
    catch (e: any) { toast(e.message, { kind: 'bad' }) }
  }

  const [deleting, setDeleting] = useState<Bin[] | null>(null)
  const layout = useLayout()

  const load = useCallback(async () => {
    const [b, u] = await Promise.all([
      supabase.from('locations').select('id,code,name,aisle,section,level,bin_no').eq('id', id!).single(),
      allPages(() => supabase.from('units').select('id,tag_code, variant:variants!inner(label,live_number,price, item:items!inner(id,name))').eq('location_id', id!).eq('status', 'in_stock').order('tag_code').order('id')),
    ])
    setBin(b.data as any)
    setUnits(u.data ?? [])
    setAudits(await loadBinAudits(id!, 1))
  }, [id])
  useEffect(() => { load() }, [load])

  async function takeOut(u: any) {
    if (!shop) return
    const from = await moveUnit(shop.id, u.id, null)
    toast(`${u.tag_code} taken out of ${bin?.code}`, { undo: async () => { await moveUnit(shop.id, u.id, from); load() } })
    load()
  }

  if (!bin) return <p className="muted">Loading…</p>
  const value = (units ?? []).reduce((s, u) => s + (Number(u.variant.price) || 0), 0)
  const kinds = new Set((units ?? []).map(u => u.variant.live_number)).size

  return (
    <div className="stack wide-gap">
      <Link to="/locations" className="back-link">‹ Warehouse</Link>
      <div className="page-head">
        <div>
          <span className="eyebrow">{bin.name}</span><h1 className="mono">{bin.code}</h1>
          {isSimpleBin(bin) && <button className="link-btn" onClick={() => { setNewName(bin.name); setRenaming(true) }}>Rename this bin</button>}
        </div>
        <div className="row-gap">
          <Link className="btn ghost" to={`/bin-labels?ids=${bin.id}`}>Print bin label</Link>
          <Link className="btn outline-gold" to={`/scan?bin=${bin.code}`}>Put items here</Link>
          <Link className="btn outline-gold" to={`/inventory?fill=${bin.id}&code=${encodeURIComponent(bin.code)}`}>Fill from Stock</Link>
          {(units ?? []).length > 0 && <Link className="btn gold" to={`/audit/${bin.id}`}>Count this bin</Link>}
        </div>
      </div>
      {(units ?? []).length > 0 && (
        <p className={isDue(audits[0]) ? 'gold' : 'muted'}>
          {countedWhen(audits[0])}{audits[0] && (audits[0].result.missing ?? 0) > 0 ? ` · ${audits[0].result.missing} missing that time` : ''}{isDue(audits[0]) ? '. Due for a count.' : ''}
        </p>
      )}
      <div className="stat-grid three">
        <div className="stat"><span>Units</span><b>{units?.length ?? '—'}</b></div>
        <div className="stat"><span>Different items</span><b>{kinds}</b></div>
        <div className="stat"><span>Retail value</span><b className="gold">{money(value).replace('.00', '')}</b></div>
      </div>
      {units && units.length === 0 ? (
        <div className="empty card"><b>This bin is empty</b><span className="muted">Tap "Put items here" and scan tags, or tap "Fill from Stock" to tick many pieces from your list and move them all in at once.</span></div>
      ) : (
        <div className="card unit-list">
          <span className="eyebrow">Tags in this bin · swipe left to take one out</span>
          {(units ?? []).map(u => (
            <SwipeRow key={u.id} leftLabel="Take out" onSwipeLeft={() => takeOut(u)}>
              <div className="unit-row wide">
                <span className="gold strong">#{u.variant.live_number}</span>
                <Link to={`/item/${u.variant.item.id}`}>{u.variant.item.name} <span className="muted">· {u.variant.label}</span></Link>
                <span className="mono muted">{u.tag_code}</span>
              </div>
            </SwipeRow>
          ))}
        </div>
      )}
      {layout && <BinOnMap layout={layout} binId={bin.id} />}
      <button className="link-btn danger-text self-start" onClick={() => setDeleting([bin])}>Delete this bin</button>
      <DeleteBinsSheet bins={deleting} onClose={() => setDeleting(null)} onDone={() => navigate('/locations')} />
      <Sheet open={renaming} onClose={() => setRenaming(false)} title="Rename this bin">
        <div className="stack">
          <label>What do you call it?
            <input value={newName} maxLength={60} autoFocus placeholder="Like: Blue tote by the door" onChange={e => setNewName(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') saveName() }} />
          </label>
          <p className="muted small">The code <b className="mono">{bin.code}</b> stays the same, so the label you printed keeps working.</p>
          <button className="btn primary big" disabled={!newName.trim()} onClick={saveName}>Save name</button>
        </div>
      </Sheet>
    </div>
  )
}
