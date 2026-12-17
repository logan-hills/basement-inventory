import { useEffect, useState } from 'react'
import Sheet from './Sheet'
import { supabase } from '../lib/supabase'
import { useSession } from '../lib/session'
import { useToast } from '../lib/toast'
import { tap } from '../lib/feedback'
import { putTagsBack, removeExtraByCount, removeExtraTags, shortList, type CountFixResult } from '../lib/countFix'
import type { DamageLine } from './DamageQtySheet'

/**
 * "Fix a typo in the count": sets the right number on the shelf for one or many variations, or takes off
 * exact tags. The extra tags are deleted, never damaged out, so Damage reports and loss totals stay clean.
 */
export default function CountFixSheet({ lines, tags, onClose, onChanged }: {
  lines?: DamageLine[] | null
  /** Exact tags ticked on an item page. */
  tags?: { id: string; tag_code: string }[] | null
  onClose: () => void
  onChanged: () => void
}) {
  const { shop } = useSession()
  const toast = useToast()
  const [right, setRight] = useState<Record<string, number>>({})
  const [busy, setBusy] = useState(false)
  const byTag = !!tags && tags.length > 0
  const open = byTag || (!!lines && lines.length > 0)
  const usable = (lines ?? []).filter(l => l.inStock > 0)

  useEffect(() => { if (lines) setRight(Object.fromEntries(lines.map(l => [l.variantId, l.inStock]))) }, [lines])

  const setN = (id: string, n: number, max: number) => setRight(r => ({ ...r, [id]: Math.max(0, Math.min(max, Number.isFinite(n) ? n : max)) }))
  const dropOf = (l: DamageLine) => Math.max(0, l.inStock - (right[l.variantId] ?? l.inStock))
  const total = byTag ? tags!.length : usable.reduce((s, l) => s + dropOf(l), 0)

  function done(r: CountFixResult) {
    tap()
    if (!r.removed) { toast('Nothing to take off. Those tags are sold, on an order, or already gone.', { kind: 'bad' }); return }
    const asked = total
    toast(`Fixed. Took off ${r.removed} extra tag${r.removed === 1 ? '' : 's'} (${shortList(r.codes)}). No damage recorded.${r.removed < asked ? ` ${asked - r.removed} skipped: on an order.` : ''}`, {
      kind: 'ok',
      undo: async () => {
        try { await putTagsBack(shop!.id, r.saved); toast(`${r.removed} tag${r.removed === 1 ? ' is' : 's are'} back`, { kind: 'ok' }) }
        catch (e: any) { toast(e.message ?? 'Could not put them back', { kind: 'bad' }) }
        onChanged()
      },
    })
    onChanged()
    onClose()
  }

  async function confirm() {
    if (!shop || !total) return
    setBusy(true)
    try {
      if (byTag) {
        const { data, error } = await supabase.from('units').select('*').in('id', tags!.map(t => t.id))
        if (error) throw error
        done(await removeExtraTags(shop.id, (data ?? []) as any))
      } else {
        done(await removeExtraByCount(shop.id, Object.fromEntries(usable.map(l => [l.variantId, dropOf(l)]))))
      }
    } catch (e: any) {
      toast(e.message ?? 'Could not fix the count', { kind: 'bad' })
    } finally {
      setBusy(false)
    }
  }

  const title = byTag ? 'Entered by mistake' : lines && lines.length > 1 ? `Fix the count · ${lines.length} items` : 'Fix the count'
  return (
    <Sheet open={open} onClose={onClose} title={title}>
      {open && (
        <div className="stack">
          <div className="fix-note">
            <b>Typed the wrong number when you received it?</b>
            <span className="small">This takes the extra tags off as if they were never made. It is <b>not</b> damage: nothing goes on the Damaged list, your damage costs stay the same, and your shelf value drops to the real count.</span>
          </div>
          {byTag ? (
            <p>Take off <b>{tags!.length}</b> tag{tags!.length === 1 ? '' : 's'}: <span className="mono">{shortList(tags!.map(t => t.tag_code).sort())}</span></p>
          ) : (
            <>
              <p className="muted small">Type how many you really have on the shelf. The app takes off the newest tag numbers, the ones the typo made.</p>
              <div className="dmg-lines">
                {lines!.map(l => {
                  const n = right[l.variantId] ?? l.inStock
                  const drop = dropOf(l)
                  return (
                    <div key={l.variantId} className={`dmg-line ${drop ? 'on fix' : ''}`}>
                      <div className="dmg-line-text">
                        <b>{l.name}</b>
                        <span className="muted small"><span className="gold">#{l.live}</span> · {l.label} · app says {l.inStock}{drop ? <> · <b className="danger-text">take off {drop}</b></> : null}</span>
                      </div>
                      {l.inStock > 0 ? (
                        <label className="fix-right">Really have
                          <div className="stepper mini">
                            <button type="button" onClick={() => setN(l.variantId, n - 1, l.inStock)} disabled={n <= 0} aria-label={`One less ${l.name}`}>−</button>
                            <input inputMode="numeric" value={n} aria-label={`How many ${l.name} you really have`} onChange={e => setN(l.variantId, parseInt(e.target.value.replace(/\D/g, '') || '0', 10), l.inStock)} />
                            <button type="button" onClick={() => setN(l.variantId, n + 1, l.inStock)} disabled={n >= l.inStock} aria-label={`One more ${l.name}`}>+</button>
                          </div>
                        </label>
                      ) : <span className="muted small">None in stock</span>}
                    </div>
                  )
                })}
              </div>
              <p className="muted small">Got <b>more</b> than the app says? Use <b>Got more of these?</b> on the item page instead.</p>
            </>
          )}
          <p className="muted small">If you already stuck tags on, peel off the ones the app names when it's done. Changed your mind? Tap Undo right after.</p>
          <button className="btn primary big" disabled={busy || !total} onClick={confirm}>{busy ? 'Fixing…' : total === 0 ? 'Type the right number' : `Take off ${total} extra tag${total === 1 ? '' : 's'}`}</button>
        </div>
      )}
    </Sheet>
  )
}
