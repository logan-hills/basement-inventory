import { useCallback, useEffect, useState, type FormEvent } from 'react'
import EnterpriseRequest from './EnterpriseRequest'
import Sheet from './Sheet'
import { supabase } from '../lib/supabase'
import { useSession } from '../lib/session'
import { useToast } from '../lib/toast'
import { prettyCode } from '../lib/team'
import {
  cancelLiveCode, createLiveCode, friendlySlotError, joinWithCode, liveCodeInvite, loadLiveCodes, loadPageSeats, maySharePages, tidyCode,
  type LiveCode, type PageSeats, type Stage, type StageMember,
} from '../lib/stage'

/* Facebook Live Codes. A Page owner with an Enterprise account makes a one-time code for each seller; the seller
   types it here and can book time and go live on that Page. The database makes every rule stick (supabase/054). */

/** Seller side: type the code from the Page owner. */
export function JoinCode({ start, onJoined, onBack }: { start: string; onJoined: (stageId: string) => void; onBack: () => void }) {
  const toast = useToast()
  const [code, setCode] = useState(() => prettyCode(tidyCode(start).slice(0, 8)))
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  async function join(e: FormEvent) {
    e.preventDefault(); setBusy(true); setErr('')
    try { const id = await joinWithCode(code); toast('You\'re in! Pick your time on the calendar.', { kind: 'ok' }); onJoined(id) }
    catch (x: any) { setErr(friendlySlotError(x.message)); setBusy(false) }
  }
  return (
    <div className="stack wide-gap live-code-page">
      <div className="page-head"><div><h1>Enter your Facebook Live Code</h1></div></div>
      <form className="card stack" onSubmit={join}>
        <p className="muted">The owner of the Facebook Page gives you this code. It lets you book time and go live on their Page. They see your name, show titles and times, never your stock, customers or sales.</p>
        <label>Facebook Live Code
          <input value={code} onChange={e => { setErr(''); setCode(prettyCode(tidyCode(e.target.value).slice(0, 8))) }} placeholder="ABCD-2345" className="code-input" autoComplete="off" autoCapitalize="characters" spellCheck={false} required />
        </label>
        {err && <p className="danger-text" role="alert">{err}</p>}
        <button className="btn primary big" disabled={busy || tidyCode(code).length < 8}>{busy ? 'Joining…' : 'Join this Page'}</button>
        <button type="button" className="link-btn" onClick={onBack}>Back to the calendar</button>
      </form>
    </div>
  )
}

/** Page owner side, inside Host tools: make, copy and cancel codes. */
export function LiveCodes({ stage, sellers }: { stage: Stage; sellers: number }) {
  const toast = useToast()
  const [codes, setCodes] = useState<LiveCode[]>([])
  const [seats, setSeats] = useState<PageSeats | null>(null)
  const [sales, setSales] = useState(false)
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const load = useCallback(async () => {
    loadPageSeats(stage.id).then(setSeats, () => setSeats(null))
    try { setCodes(await loadLiveCodes(stage.id)); setNote('') } catch (e: any) { setNote(e.message) }
  }, [stage.id])
  // Again when a seller joins or is removed, so the spots stay right.
  useEffect(() => { load() }, [load, sellers])

  async function make() {
    setBusy(true)
    try { await createLiveCode(stage.id, name); setName(''); await load() } catch (e: any) { toast(e.message, { kind: 'bad' }) }
    setBusy(false)
  }
  async function copy(code: string) {
    try { await navigator.clipboard.writeText(liveCodeInvite(stage.fb_page_name || stage.name, code)); toast('Invite copied. Paste it in a text or message.', { kind: 'ok' }) }
    catch { toast(`The code is ${prettyCode(code)}`) }
  }
  async function cancel(code: string) {
    if (!confirm(`Cancel code ${prettyCode(code)}? It stops working right away.`)) return
    try { await cancelLiveCode(code); await load() } catch (e: any) { toast(e.message, { kind: 'bad' }) }
  }

  const limit = seats?.seat_limit ?? null
  const full = seats && limit !== null && seats.used + seats.waiting >= limit
  return (
    <div className="stack tight-gap">
      <h3>Facebook Live Codes</h3>
      <p className="muted small">Make one code for each seller you want on your Page. It works once and expires in 14 days. She sees this calendar, never your shop.</p>
      {seats && limit !== null && <p className="live-seats" role="status"><b>{seats.used} of {limit} seller spots used</b>{seats.waiting > 0 && ` · ${seats.waiting} ${seats.waiting === 1 ? 'code' : 'codes'} waiting`}</p>}
      {full && <div className="stack tight-gap"><p className="small">Every spot is taken or has a code waiting. Cancel a code, remove a seller, or move up to a bigger size.</p>
        <button type="button" className="btn outline-gold small self-start" onClick={() => setSales(true)}>Contact sales for more spots</button></div>}
      {sales && <EnterpriseRequest start={{ page: stage.fb_page_name || stage.name, more: `I have room for ${limit} sellers now and I'd like more.` }} onClose={() => setSales(false)} />}
      <form className="live-code-make" onSubmit={e => { e.preventDefault(); make() }}>
        <label>Who is it for? (optional)<input value={name} onChange={e => setName(e.target.value)} maxLength={80} /></label>
        <button className="btn gold" disabled={busy || !!full}>{busy ? 'Making…' : 'Make a code'}</button>
      </form>
      {note && <p className="danger-text small">{note}</p>}
      {codes.map(c => (
        <div key={c.code} className="row-between team-row">
          <span><b className="code-big live-code">{prettyCode(c.code)}</b><br /><span className="muted small">{c.name ? `For ${c.name} · ` : ''}works until {new Date(c.expires_at).toLocaleDateString()}</span></span>
          <span className="row-gap">
            <button type="button" className="btn outline-gold small" onClick={() => copy(c.code)}>Copy invite</button>
            <button type="button" className="btn ghost small" onClick={() => cancel(c.code)}>Cancel</button>
          </span>
        </div>
      ))}
    </div>
  )
}

/** Bottom of the shared calendar: enter a code, share your own Page, or leave one you joined with a code. */
export function PageSharing({ stage, me, onEnterCode, onCreated, onLeft }: {
  stage: Stage | null; me: StageMember | null; onEnterCode: () => void; onCreated: (stageId: string) => void; onLeft: () => void
}) {
  const toast = useToast()
  const { session, shop } = useSession()
  const [may, setMay] = useState(false)
  const [sales, setSales] = useState(false)
  const [setup, setSetup] = useState(false)
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => { maySharePages().then(setMay, () => setMay(false)) }, [shop?.plan])

  async function create(e: FormEvent) {
    e.preventDefault()
    if (!session) return
    setBusy(true)
    const { error } = await supabase.from('stages').insert({ name: name.trim() })
    // Read it back separately: the host seat is added right after the Page is saved.
    const { data } = error ? { data: null } : await supabase.from('stages').select('id').eq('created_by', session.user.id).order('created_at', { ascending: false }).limit(1).maybeSingle()
    setBusy(false)
    if (error || !data) return toast(error ? friendlySlotError(error.message) : 'Saved. Reopen Shared Page to see it.', { kind: error ? 'bad' : 'ok' })
    setSetup(false); setName('')
    toast('Your Page is set up. Next, connect Facebook.', { kind: 'ok' })
    onCreated(data.id)
  }
  async function leave() {
    if (!stage || !me || !confirm(`Leave ${stage.name}? Your booked times there are cancelled, and you need a new code to come back.`)) return
    const { error } = await supabase.rpc('set_stage_member', { p_stage: stage.id, p_user: me.user_id, p_role: null, p_name: null, p_remove: true })
    if (error) toast(error.message, { kind: 'bad' }); else { toast(`You left ${stage.name}`, { kind: 'ok' }); onLeft() }
  }
  const guest = stage && me && !stage.open_to_all && stage.created_by !== me.user_id

  return (
    <section className="stage-welcome" aria-label="More Pages">
      <div className="card stack tight-gap">
        <h2>Got a Facebook Live Code?</h2>
        <p className="muted">Another Page owner can share their Page with you. Enter their code to book time on it.</p>
        <button type="button" className="btn outline-gold self-start" onClick={onEnterCode}>Enter a code</button>
        {guest && <button type="button" className="link-btn danger-text self-start" onClick={leave}>Leave {stage.name}</button>}
      </div>
      <div className="card stack tight-gap">
        <h2>Share your own Page</h2>
        <p className="muted">{may ? 'Set up your Facebook Page here, then give each seller a Facebook Live Code.' : 'Let other sellers go live on your Facebook Page, with no password to share. This comes with an Enterprise account.'}</p>
        {may
          ? <button type="button" className="btn gold self-start" onClick={() => setSetup(true)}>Set up my Page</button>
          : <button type="button" className="btn gold self-start" onClick={() => setSales(true)}>Contact sales</button>}
      </div>
      {sales && <EnterpriseRequest onClose={() => setSales(false)} />}
      <Sheet open={setup} onClose={() => setSetup(false)} title="Set up your Page">
        <form className="stack" onSubmit={create}>
          <p className="muted">This makes a new live calendar just for your Page. Next you'll connect Facebook once, then make your codes.</p>
          <label>Your Page's name<input value={name} onChange={e => setName(e.target.value)} maxLength={80} required /></label>
          <button className="btn primary big" disabled={busy || !name.trim()}>{busy ? 'Setting up…' : 'Set it up'}</button>
        </form>
      </Sheet>
    </section>
  )
}
