import { useState, type FormEvent } from 'react'
import { supabase } from '../lib/supabase'
import { useSession } from '../lib/session'
import { joinTeam } from '../lib/team'
import { HelpPicker, PlatformPicker } from '../components/ToolPicker'
import { startOff, type HelpKey, type PlatformKey } from '../lib/tools'
import type { Settings } from '../lib/settings'
import { cursorReady } from '../lib/keyboard'

/** A new seller names their shop and answers two quick questions, or a new team member joins with an invite code. */
export default function CreateShop() {
  const { refreshShop, profile } = useSession()
  const [mode, setMode] = useState<'shop' | 'team'>('shop')
  const [step, setStep] = useState<1 | 2 | 3>(1)
  const [name, setName] = useState('')
  const [platforms, setPlatforms] = useState<PlatformKey[]>([])
  const [help, setHelp] = useState<HelpKey[]>([])
  const [code, setCode] = useState('')
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)

  async function run(work: () => Promise<void>) {
    setBusy(true); setMsg('')
    try { await work(); await refreshShop() } catch (err: any) { setMsg(err.message) }
    setBusy(false)
  }

  /** The shop is only made at the end, so closing the app halfway never leaves a half-set-up shop. */
  const create = (p: PlatformKey[], h: HelpKey[]) => run(async () => {
    const settings: Partial<Settings> = { platforms: p, toolsOff: startOff(p, h) }
    if (profile?.display_name) settings.hosts = [profile.display_name]
    const { error } = await supabase.from('shops').insert({ name: name.trim(), settings })
    if (error) throw error
  })

  function submit(e: FormEvent) {
    e.preventDefault()
    if (mode === 'team') { run(() => joinTeam(code)); return }
    if (step === 1) { if (name.trim()) setStep(2); return }
    if (step === 2) { setStep(3); return }
    create(platforms, help)
  }

  if (mode === 'team') return (
    <div className="center-page">
      <form className="card auth" onSubmit={submit}>
        <h1>Join your team</h1>
        <p className="muted">Type the code the shop owner sent you. It looks like ABCD-EFGH.</p>
        <label>Invite code<input required autoFocus={cursorReady()} autoCapitalize="characters" autoComplete="off" value={code} onChange={e => setCode(e.target.value.toUpperCase())} placeholder="ABCD-EFGH" className="mono" /></label>
        <button className="btn primary big" disabled={busy}>Join the team</button>
        <button type="button" className="link-btn" onClick={() => { setMode('shop'); setMsg('') }}>I'm starting my own shop instead</button>
        {msg && <p className="note" role="alert">{msg}</p>}
      </form>
    </div>
  )

  return (
    <div className="center-page">
      <form className={`card auth${step > 1 ? ' wide' : ''}`} onSubmit={submit} key={step}>
        <span className="eyebrow">Step {step} of 3</span>
        {step === 1 && <>
          <h1>Name your shop</h1>
          <p className="muted">You can change it later in Settings.</p>
          <label>Shop name<input required value={name} onChange={e => setName(e.target.value)} placeholder="Your shop's name" /></label>
          <button className="btn primary big">Next</button>
          <button type="button" className="link-btn" onClick={() => { setMode('team'); setMsg('') }}>I'm joining a team (I have an invite code)</button>
        </>}
        {step === 2 && <>
          <h1>Where do you sell?</h1>
          <p className="muted">Tap all that fit. We'll only show you tools for the places you sell.</p>
          <PlatformPicker value={platforms} onChange={setPlatforms} />
        </>}
        {step === 3 && <>
          <h1>What do you want help with?</h1>
          <p className="muted">Tap all that fit. Everything else waits in Settings, under Add more tools.</p>
          <HelpPicker value={help} onChange={setHelp} />
        </>}
        {step > 1 && <>
          <button className="btn primary big" disabled={busy || (step === 2 ? !platforms.length : !help.length)}>{step === 2 ? 'Next' : busy ? 'One moment…' : 'Open my shop'}</button>
          <div className="row-between">
            <button type="button" className="link-btn" disabled={busy} onClick={() => setStep(step === 3 ? 2 : 1)}>‹ Back</button>
            <button type="button" className="link-btn" disabled={busy} onClick={() => step === 2 ? (setPlatforms([]), setStep(3)) : create(platforms, [])}>Skip this question</button>
          </div>
        </>}
        {msg && <p className="note" role="alert">{msg}</p>}
      </form>
    </div>
  )
}
