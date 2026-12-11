import { useEffect, useState } from 'react'
import { getOrientationCode, setOrientationCode, useIsPlatformOwner, type OrientationCode } from '../lib/orientation'
import { useToast } from '../lib/toast'

/** Logan's private free-orientation code. Renders nothing for anyone who isn't the platform owner. */
export default function OrientationCodeCard() {
  const owner = useIsPlatformOwner()
  const toast = useToast()
  const [c, setC] = useState<OrientationCode | null>(null)
  const [draft, setDraft] = useState('')
  const [show, setShow] = useState(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => { if (owner) getOrientationCode().then(setC) }, [owner])
  if (!owner) return null

  async function save(code: string | null, active: boolean) {
    setBusy(true)
    const err = await setOrientationCode(code, active)
    setBusy(false)
    if (err) { toast(err, { kind: 'bad' }); return }
    setDraft(''); setC(await getOrientationCode())
    toast(code ? 'New code saved' : active ? 'Code turned on' : 'Code turned off', { kind: 'ok' })
  }

  return (
    <section className="card stack">
      <span className="eyebrow">Only you can see this</span>
      <h2>Free orientation code</h2>
      <p className="muted">Give this code to Dynamic Dazzle sellers. When they sign up for orientation with it, the $99 is waived. Nobody else in the app can see, change or turn off this code.</p>
      {c?.code ? (
        <div className="row-between wrap">
          <div className="stack tight-gap">
            <b className="big-text">{show ? c.code : '•'.repeat(c.code.length)}</b>
            <small className="muted">{c.active ? 'On' : 'Off'} · used {c.uses} time{c.uses === 1 ? '' : 's'}</small>
          </div>
          <div className="row-gap">
            <button type="button" className="btn ghost small" onClick={() => setShow(s => !s)}>{show ? 'Hide' : 'Show'}</button>
            <button type="button" className={`btn small ${c.active ? 'ghost' : 'gold'}`} disabled={busy} onClick={() => save(null, !c.active)}>{c.active ? 'Turn off' : 'Turn on'}</button>
          </div>
        </div>
      ) : <p className="small muted">No code yet. Make one below.</p>}
      <div className="row-gap wrap">
        <label className="grow">{c?.code ? 'Change the code' : 'New code'} <small className="muted">6+ letters or numbers</small>
          <input value={draft} onChange={e => setDraft(e.target.value.toUpperCase().replace(/\s/g, ''))} autoComplete="off" spellCheck={false} placeholder="DAZZLE2027" /></label>
        <button type="button" className="btn gold self-end" disabled={busy || draft.length < 6} onClick={() => save(draft, true)}>Save and turn on</button>
      </div>
      <p className="small muted">A new code replaces the old one right away, so the old one stops working. Sellers who type a wrong code 5 times are stopped until the next day.</p>
    </section>
  )
}
