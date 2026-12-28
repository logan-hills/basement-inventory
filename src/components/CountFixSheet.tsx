import { useEffect, useState } from 'react'
import Sheet from './Sheet'
import { supabase } from '../lib/supabase'
import { useSession } from '../lib/session'
import { useToast } from '../lib/toast'
import { tap } from '../lib/feedback'
import { addUnits } from '../lib/data'
import { cleanLiveNumber } from '../lib/liveNumbers'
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
  const usable = lines ?? []

  useEffect(() => { if (lines) setRight(Object.fromEntries(lines.map(l => [l.variantId, l.inStock]))) }, [lines])

  const setN = (id: string, n: number, now: number) => setRight(r => ({ ...r, [id]: Math.max(0, Math.min(now + 500, Number.isFinite(n) ? n : now)) }))
  const dropOf = (l: DamageLine) => Math.max(0, l.inStock - (right[l.variantId] ?? l.inStock))
  const addOf = (l: DamageLine) => Math.max(0, (right[l.variantId] ?? l.inStock) - l.inStock)
  const adding = byTag ? 0 : usable.reduce((s, l) => s + addOf(l), 0)
  const total = byTag ? tags!.length : usable.reduce((s, l) => s + dropOf(l), 0)

  function done(r: CountFixResult, added: string[]) {
    tap()
    if (added.length && !r.removed) {
      toast(`Fixed. Added ${added.length} tag${added.length === 1 ? '' : 's'} (${shortList(added)}). Print ${added.length === 1 ? 'it' : 'them'} and stick ${added.length === 1 ? 'it' : 'them'} on.`, { kind: 'ok' })
      onChanged(); onClose()
      return
    }
    if (!r.removed) { toast('Nothing to take off. Those tags are sold, on an order, or already gone.', { kind: 'bad' }); return }
    const asked = total
    toast(`Fixed. Took off ${r.removed} extra tag${r.removed === 1 ? '' : 's'} (${shortList(r.codes)}). No damage recorded.${r.removed < asked ? ` ${asked - r.removed} skipped: on an order.` : ''}${added.length ? ` Added ${added.length} new tag${added.length === 1 ? '' : 's'} to print.` : ''}`, {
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
    if (!shop || !(total + adding)) return
    setBusy(true)
    try {
      if (byTag) {
        const { data, error } = await supabase.from('units').select('*').in('id', tags!.map(t => t.id))
        if (error) throw error
        done(await removeExtraTags(shop.id, (data ?? []) as any), [])
      } else {
        const r = total ? await removeExtraByCount(shop.id, Object.fromEntries(usable.map(l => [l.variantId, dropOf(l)]))) : { removed: 0, codes: [], saved: [] }
        const added: string[] = []
        for (const l of usable) if (addOf(l)) added.push(...await addUnits(shop.id, { id: l.variantId, live_number: cleanLiveNumber(l.live) || l.live }, addOf(l)))
        done(r, added)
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
              <p className="muted small">Type how many you really have on the shelf. Too many in the app? It takes off the newest tag numbers. Too few? It makes the missing tags for you to print.</p>
              <div className="dmg-lines">
                {lines!.map(l => {
                  const n = right[l.variantId] ?? l.inStock
                  const drop = dropOf(l)
                  return (
                    <div key={l.variantId} className={`dmg-line ${drop || addOf(l) ? 'on fix' : ''}`}>
                      <div className="dmg-line-text">
                        <b>{l.name}</b>
                        <span className="muted small"><span className="gold">#{l.live}</span> · {l.label} · app says {l.inStock}{drop ? <> · <b className="danger-text">take off {drop}</b></> : addOf(l) ? <> · <b className="ok-text">add {addOf(l)}</b></> : null}</span>
                      </div>
                      {(
                        <label className="fix-right">Really have
                          <div className="stepper mini">
                            <button type="button" onClick={() => setN(l.variantId, n - 1, l.inStock)} disabled={n <= 0} aria-label={`One less ${l.name}`}>−</button>
                            <input inputMode="numeric" value={n} aria-label={`How many ${l.name} you really have`} onChange={e => setN(l.variantId, parseInt(e.target.value.replace(/\D/g, '') || '0', 10), l.inStock)} />
                            <button type="button" onClick={() => setN(l.variantId, n + 1, l.inStock)} aria-label={`One more ${l.name}`}>+</button>
                          </div>
                        </label>
                      )}
                    </div>
                  )
                })}
              </div>
            </>
          )}
          <p className="muted small">If you already stuck tags on, peel off the ones the app names when it's done. Changed your mind? Tap Undo right after.</p>
          <button className="btn primary big" disabled={busy || !(total + adding)} onClick={confirm}>{busy ? 'Fixing…' : total + adding === 0 ? 'Type the right number' : [total ? `Take off ${total} extra tag${total === 1 ? '' : 's'}` : '', adding ? `${total ? 'add' : 'Add'} ${adding} missing tag${adding === 1 ? '' : 's'}` : ''].filter(Boolean).join(', ')}</button>
        </div>
      )}
    </Sheet>
  )
}
