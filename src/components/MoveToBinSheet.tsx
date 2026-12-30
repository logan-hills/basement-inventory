import { useEffect, useMemo, useState } from 'react'
import Sheet from './Sheet'
import Icon from './Icon'
import CameraScanner from './CameraScanner'
import { binLabel, createBinFromCode, createSimpleBins, findBin, isBinCode, isSimpleBin, loadBins, loadInStockUnits, matchBinLoose, moveUnitsTogether, PartialMoveError, type Bin, type Sibling } from '../lib/locations'
import { useSession } from '../lib/session'
import { useToast } from '../lib/toast'
import { showLive } from '../lib/liveNumbers'
import type { StockRow } from '../lib/stock'
import { cursorReady } from '../lib/keyboard'

/** Bulk put-away from Stock: tick many pieces, pick (or scan, or make) one bin, and every in-stock tag of
    each ticked Live # goes into it at once. One Undo puts each tag back where it was. */
export default function MoveToBinSheet({ rows, tags, presetBin, onClose, onDone }: {
  rows?: StockRow[] | null; /** Exact tags to move (from an item or bin page), instead of whole rows. */ tags?: Sibling[] | null; presetBin?: string | null; onClose: () => void; onDone: () => void
}) {
  const { shop } = useSession()
  const toast = useToast()
  const [bins, setBins] = useState<Bin[] | null>(null)
  const [pick, setPick] = useState<string>('')
  const [find, setFind] = useState('')
  const [scan, setScan] = useState(false)
  const [newName, setNewName] = useState('')
  const [making, setMaking] = useState(false)
  const [busy, setBusy] = useState(false)
  const [miss, setMiss] = useState('')
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const [stopped, setStopped] = useState<PartialMoveError | null>(null)

  const byTag = !!tags && tags.length > 0
  const open = !!rows || byTag
  useEffect(() => {
    if (!open) return
    setFind(''); setScan(false); setNewName(''); setMaking(false); setBusy(false); setMiss(''); setProgress(null); setStopped(null)
    setPick(presetBin ?? '')
    loadBins().then(setBins, () => setBins([]))
  }, [open, presetBin])

  const movable = useMemo(() => (rows ?? []).filter(r => r.inStock > 0), [rows])
  const pieces = byTag ? tags!.length : movable.reduce((s, r) => s + r.inStock, 0)
  const soldOut = (rows ?? []).length - movable.length
  const chosen = bins?.find(b => b.id === pick) ?? null
  const list = useMemo(() => {
    const s = find.trim().toLowerCase()
    return (bins ?? []).filter(b => !s || b.code.toLowerCase().includes(s) || (b.name ?? '').toLowerCase().includes(s))
  }, [bins, find])

  async function onScanned(code: string) {
    if (!shop) return
    setScan(false); setMiss('')
    let b: Bin | null
    try {
      b = await findBin(code, shop.id)
      if (!b && isBinCode(code)) b = await createBinFromCode(shop.id, code)
      if (!b) b = await matchBinLoose(shop.id, code)
    } catch { toast('That didn’t go through. Check your internet and scan the bin again.', { kind: 'bad' }); return }
    if (!b) { setMiss(code); return }
    const found = b
    setBins(x => x && !x.some(y => y.id === found.id) ? [...x, found] : x)
    setPick(found.id)
  }

  async function makeBin() {
    if (!shop || !newName.trim()) return
    setBusy(true)
    try {
      const [b] = await createSimpleBins(shop.id, bins ?? [], newName.trim(), 1)
      setBins(x => [...(x ?? []), b]); setPick(b.id); setMaking(false); setNewName('')
      toast(`Made ${binLabel(b)}. Print its label from Warehouse when you're ready.`, { kind: 'ok' })
    } catch (e: any) { toast(e.message ?? 'Could not make that bin. Try again.', { kind: 'bad' }) }
    setBusy(false)
  }

  async function move() {
    if (!shop || !chosen || !pieces || busy) return
    setBusy(true); setStopped(null); setProgress(null)
    try {
      const units = byTag ? tags! : await loadInStockUnits(movable.map(r => r.id))
      const already = units.filter(u => u.location_id === chosen.id).length
      const undo = await moveUnitsTogether(shop.id, units, chosen.id, (done, total) => setProgress({ done, total }))
      const moved = units.length - already
      toast(moved
        ? `Moved ${moved.toLocaleString()} piece${moved === 1 ? '' : 's'} into ${chosen.code}${already ? `. ${already.toLocaleString()} ${already === 1 ? 'was' : 'were'} already there` : ''}`
        : `All of them were already in ${chosen.code}`,
      { kind: 'ok', undo: moved ? async () => {
        try { await undo(); toast('Put back where they were', { kind: 'ok' }) }
        catch { toast('Some could not go back. Check the bin and try again.', { kind: 'bad' }) }
        onDone()
      } : undefined })
      setBusy(false)
      onDone()
      return
    } catch (e: any) {
      if (e instanceof PartialMoveError) setStopped(e)
      else toast(e?.message ?? 'Could not move them. Try again.', { kind: 'bad' })
    }
    setBusy(false)
  }

  /** Exact tags only: off the shelf map, still in stock. */
  async function takeOut() {
    if (!shop || !byTag || busy) return
    setBusy(true)
    try {
      const undo = await moveUnitsTogether(shop.id, tags!, null)
      toast(`${tags!.length} piece${tags!.length === 1 ? '' : 's'} taken out of the bin. Still in stock.`, { kind: 'ok', undo: async () => {
        try { await undo(); toast('Put back where they were', { kind: 'ok' }) } catch { toast('Could not put them back. Try again.', { kind: 'bad' }) }
        onDone()
      } })
      onDone()
    } catch (e: any) { toast(e?.message ?? 'Could not take them out. Try again.', { kind: 'bad' }) }
    setBusy(false)
  }

  async function undoStopped() {
    if (!stopped) return
    setBusy(true)
    try { await stopped.undo(); setStopped(null); toast('Put back where they were', { kind: 'ok' }) }
    catch { toast('Could not put them back yet. Check your connection and tap again.', { kind: 'bad' }) }
    setBusy(false)
  }

  return (
    <Sheet open={open} onClose={() => { if (!busy) onClose() }} title={byTag ? `Move ${pieces} piece${pieces === 1 ? '' : 's'} to a bin` : `Move to a bin · ${movable.length} selected`}>
      {open && <div className="stack">
        {byTag ? <div className="chip-list">{tags!.slice(0, 12).map(t => <span key={t.id} className="chip-mini mono">{t.tag_code}</span>)}{tags!.length > 12 && <span className="muted small">and {tags!.length - 12} more</span>}</div> : <p className="muted">
          Every piece of each ticked Live # goes into the bin you choose: <b>{pieces.toLocaleString()} piece{pieces === 1 ? '' : 's'}</b> in all.
          {soldOut > 0 && <> {soldOut} sold-out {soldOut === 1 ? 'one is' : 'ones are'} skipped.</>}
        </p>}
        {movable.length > 0 && movable.length <= 6 && (
          <div className="chip-list">{movable.map(r => <span key={r.id} className="chip-mini">#{showLive(r.live_number)} · {r.inStock}</span>)}</div>
        )}

        {pieces === 0 ? <p className="warn-text">None of these have pieces in stock, so there's nothing to move.</p> : <>
          <div className="sheet-section">
            <span className="sheet-label">1. Choose the bin</span>
            {scan ? (
              <div className="stack">
                <CameraScanner onCode={onScanned} />
                <button className="btn ghost" onClick={() => setScan(false)}>Cancel scan</button>
              </div>
            ) : (
              <div className="search-scan">
                <input type="search" className="search" placeholder="Find a bin by code or name" value={find} onChange={e => setFind(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter' && find.trim()) onScanned(find.trim()) }} aria-label="Find a bin" />
                <button type="button" className="search-scan-btn" onClick={() => setScan(true)} aria-label="Scan the bin label with the camera"><Icon name="scan" size={22} /></button>
              </div>
            )}
            {miss && <p className="danger-text small">No bin matches “{miss}”. Pick it from the list, or make a new one.</p>}
            {bins === null ? <p className="muted">Loading your bins…</p> : (
              <div className="bin-picklist move-bin-list" role="radiogroup" aria-label="Bins">
                {list.map(b => (
                  <label key={b.id} className={`bin-tile bin-pick${pick === b.id ? ' on' : ''}`}>
                    <input type="radio" name="move-bin" checked={pick === b.id} onChange={() => setPick(b.id)} />
                    <span className="stack tight-gap">
                      <span className="bin-tile-code mono">{b.code}</span>
                      {isSimpleBin(b) && b.name && b.name !== b.code && <span className="small">{b.name}</span>}
                    </span>
                  </label>
                ))}
                {list.length === 0 && <p className="muted small">{bins.length ? 'No bin by that name.' : 'No bins yet. Make your first one below.'}</p>}
              </div>
            )}
            {making ? (
              <div className="qv-stepper-row">
                <input value={newName} maxLength={60} autoFocus={cursorReady()} placeholder="Name it, like: Blue tote by the door" onChange={e => setNewName(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') makeBin() }} aria-label="New bin name" />
                <button className="btn primary" disabled={!newName.trim() || busy} onClick={makeBin}>Make it</button>
              </div>
            ) : (
              <button className="link-btn" onClick={() => setMaking(true)}><Icon name="plus" size={16} /> Make a new bin</button>
            )}
          </div>

          <div className="sheet-section">
            <span className="sheet-label">2. Move them</span>
            <button className="btn primary big" disabled={!chosen || busy} onClick={move}>
              {busy ? (progress && progress.total ? `Moving… ${progress.done.toLocaleString()} of ${progress.total.toLocaleString()}` : 'Getting your pieces ready…') : chosen ? `Move ${pieces.toLocaleString()} piece${pieces === 1 ? '' : 's'} into ${chosen.code}` : 'Choose a bin first'}
            </button>
            {busy && progress && progress.total > 0 && (
              <div className="move-progress" role="progressbar" aria-valuemin={0} aria-valuemax={progress.total} aria-valuenow={progress.done}>
                <span style={{ width: `${Math.round(progress.done / progress.total * 100)}%` }} />
              </div>
            )}
            {busy && <span className="muted small">Big moves go in small batches. Keep this screen open until it says done.</span>}
            {stopped && (
              <div className="card warn-box stack tight-gap">
                <b>{stopped.moved.toLocaleString()} of {stopped.total.toLocaleString()} moved, then the connection dropped.</b>
                <span className="small">Nothing is lost. Tap Move again to finish the rest, or put the {stopped.moved.toLocaleString()} back where they were.</span>
                <button className="btn ghost" disabled={busy} onClick={undoStopped}>Put those {stopped.moved.toLocaleString()} back</button>
              </div>
            )}
            {byTag && tags!.some(t => t.location_id) && <button type="button" className="link-btn self-start" disabled={busy} onClick={takeOut}>Just take {pieces === 1 ? 'it' : 'them'} out of the bin</button>}
            <span className="muted small">Changed your mind? Tap Undo on the note that pops up and each piece goes back to its old bin.</span>
          </div>
        </>}
      </div>}
    </Sheet>
  )
}
