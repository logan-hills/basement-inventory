import { useEffect, useState } from 'react'
import Sheet from './Sheet'
import { binLabel, deleteBins, loadBins, loadBinUnits, type Bin } from '../lib/locations'
import { useSession } from '../lib/session'
import { useToast } from '../lib/toast'

/** Delete one bin or many. The pieces inside are never deleted: the seller moves them to another bin,
    or leaves them without one, and Stock lists them under "need a bin". */
export default function DeleteBinsSheet({ bins, onClose, onDone }: { bins: Bin[] | null; onClose: () => void; onDone: () => void }) {
  const { shop } = useSession()
  const toast = useToast()
  const [pieces, setPieces] = useState<number | null>(null)
  const [others, setOthers] = useState<Bin[]>([])
  const [where, setWhere] = useState<'none' | 'move'>('none')
  const [toBin, setToBin] = useState('')
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState('')
  const [failed, setFailed] = useState('')

  const open = !!bins?.length
  useEffect(() => {
    if (!bins?.length || !shop) return
    setPieces(null); setWhere('none'); setToBin(''); setProgress(''); setFailed('')
    const gone = new Set(bins.map(b => b.id))
    let live = true
    Promise.all([loadBinUnits(shop.id, [...gone]), loadBins()]).then(([u, all]) => {
      if (!live) return
      setPieces(u.length); setOthers(all.filter(b => !gone.has(b.id)))
    }, e => { if (live) setFailed(e?.message ?? 'Could not check these bins. Close this and try again.') })
    return () => { live = false }
  }, [bins, shop])

  const n = bins?.length ?? 0
  const what = n === 1 ? bins![0].code : `${n} bins`

  async function go() {
    if (!shop || !bins || busy) return
    setBusy(true); setFailed('')
    try {
      const target = where === 'move' ? toBin : null
      const res = await deleteBins(shop.id, bins, target, (done, total) => { if (total) setProgress(`Moving ${done.toLocaleString()} of ${total.toLocaleString()}…`) })
      const to = others.find(b => b.id === target)
      const moved = `${res.pieces.toLocaleString()} piece${res.pieces === 1 ? '' : 's'}`
      toast(`Deleted ${what}${res.pieces ? (to ? `. ${moved} moved to ${to.code}` : `. ${moved} still in Stock, waiting for a bin`) : ''}`, { kind: 'ok' })
      setBusy(false)
      onDone()
      return
    } catch (e: any) {
      setFailed(`${e?.message ?? 'The connection dropped.'} No pieces were lost. Tap Delete again to finish.`)
    }
    setBusy(false); setProgress('')
  }

  return (
    <Sheet open={open} onClose={() => { if (!busy) onClose() }} title={`Delete ${what}?`}>
      {open && <div className="stack">
        {n > 1 && <div className="chip-list">{bins!.slice(0, 12).map(b => <span key={b.id} className="chip-mini">{b.code}</span>)}{n > 12 && <span className="muted small">and {n - 12} more</span>}</div>}
        {n === 1 && bins![0].name !== bins![0].code && <b>{bins![0].name}</b>}
        {pieces === null && !failed && <p className="muted">Checking what's inside…</p>}
        {pieces === 0 && <p className="muted">{n === 1 ? 'This bin is empty' : 'These bins are empty'}, so nothing needs to move.</p>}
        {!!pieces && (
          <div className="stack tight-gap" role="radiogroup" aria-label="What happens to the pieces inside">
            <p><b className="gold">{pieces.toLocaleString()} piece{pieces === 1 ? ' is' : 's are'}</b> inside. {pieces === 1 ? 'It stays' : 'They stay'} in your stock. Where should {pieces === 1 ? 'it' : 'they'} go?</p>
            <label className="check-row"><input type="radio" name="del-where" checked={where === 'none'} onChange={() => setWhere('none')} /> No bin for now. I'll put {pieces === 1 ? 'it' : 'them'} away later.</label>
            {others.length > 0 && <label className="check-row"><input type="radio" name="del-where" checked={where === 'move'} onChange={() => setWhere('move')} /> Move {pieces === 1 ? 'it' : 'them'} to another bin</label>}
            {where === 'move' && (
              <select value={toBin} onChange={e => setToBin(e.target.value)} aria-label="Bin to move them to">
                <option value="">Choose a bin</option>
                {others.map(b => <option key={b.id} value={b.id}>{binLabel(b)}</option>)}
              </select>
            )}
          </div>
        )}
        <p className="muted small">Take the old label{n === 1 ? '' : 's'} off too. Scanning an old bin label adds that bin right back.</p>
        {failed && <p className="warn-box">{failed}</p>}
        <button className="btn danger big" disabled={busy || pieces === null || (!!pieces && where === 'move' && !toBin)} onClick={go}>{busy ? progress || 'Deleting…' : `Delete ${what}`}</button>
        <button className="btn ghost big" disabled={busy} onClick={onClose}>Keep {n === 1 ? 'it' : 'them'}</button>
      </div>}
    </Sheet>
  )
}
