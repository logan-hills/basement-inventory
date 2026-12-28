import { useEffect, useState } from 'react'
import Sheet from './Sheet'
import { checkDelete, deleteStock, type DeleteCheck } from '../lib/editStock'
import { useSession } from '../lib/session'
import { useToast } from '../lib/toast'

export type DeleteTarget = { itemId: string; name: string; /** null = the whole item */ variantId: string | null; variantIds: string[] }

/** Deletes a variation or a whole item that was made by mistake. Says exactly what goes with it first.
    Sold pieces can't be deleted, so sales records always stay whole. */
export default function DeleteStockSheet({ target, onClose, onDeleted }: { target: DeleteTarget | null; onClose: () => void; onDeleted: (t: DeleteTarget) => void }) {
  const { shop } = useSession()
  const toast = useToast()
  const [check, setCheck] = useState<DeleteCheck | null>(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    setCheck(null); setErr(''); setBusy(false)
    if (!target) return
    let on = true
    checkDelete(target.variantIds).then(c => { if (on) setCheck(c) }, e => { if (on) setErr(e?.message ?? 'Could not check it. Try again.') })
    return () => { on = false }
  }, [target])

  async function remove() {
    if (!shop || !target) return
    setBusy(true)
    try {
      await deleteStock(shop.id, target.itemId, target.variantId, target.variantIds)
      toast(`${target.name} deleted`, { kind: 'ok' })
      onDeleted(target)
    } catch (e: any) { setErr(e?.message ?? 'Could not delete it. Try again.') }
    setBusy(false)
  }

  const n = check?.tags ?? 0
  return (
    <Sheet open={!!target} onClose={() => { if (!busy) onClose() }} title={target?.variantId ? 'Delete this variation' : 'Delete this item'}>
      {target && (
        <div className="stack">
          <p><b>{target.name}</b></p>
          {err ? <p className="danger-text" role="alert">{err}</p>
            : !check ? <p className="muted">Checking it first…</p>
            : check.blocked ? <p className="danger-text">{check.blocked}</p>
            : <>
              <p>Use this for something entered by mistake. These go away for good, and there is no Undo:</p>
              <ul className="plain-steps">
                {!target.variantId && <li>The item, its photos and {target.variantIds.length === 1 ? 'its variation' : `all ${target.variantIds.length} variations`}</li>}
                <li>{n ? `${n} tag${n === 1 ? '' : 's'} in stock` : 'No tags in stock'}</li>
                {check.damaged > 0 && <li>{check.damaged} piece{check.damaged === 1 ? '' : 's'} on your Damaged list, and that loss in Money</li>}
                {check.lives > 0 && <li>Its spot in {check.lives} planned or past live{check.lives === 1 ? '' : 's'}</li>}
              </ul>
            </>}
          {check && !check.blocked && !err && <button type="button" className="btn danger big" disabled={busy} onClick={remove}>{busy ? 'Deleting…' : 'Yes, delete it'}</button>}
          <button type="button" className="btn ghost big" disabled={busy} onClick={onClose}>{check?.blocked ? 'OK' : 'Keep it'}</button>
        </div>
      )}
    </Sheet>
  )
}
