import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import Icon from '../components/Icon'
import Sheet from '../components/Sheet'
import LiveForm from '../components/LiveForm'
import OwnPoster from '../components/OwnPoster'
import { NovaSays, burst } from '../components/Nova'
import { supabase } from '../lib/supabase'
import { useSession } from '../lib/session'
import { useToast } from '../lib/toast'
import { money } from '../lib/data'
import { feedbackOk, tap } from '../lib/feedback'
import { livePrice, liveWhen, loadLive, type Live, type LiveItem } from '../lib/lives'
import { shelfPrice } from '../lib/stock'
import { useIdentity, withName } from '../lib/identity'
import { isFree, showLive } from '../lib/liveNumbers'
import { downloadBotCsv, downloadLoyalShops } from '../lib/liveExport'
import { ideasForDate, liveDayLabel, savePlan, stepKey, swatch, themeLooks, type Idea, type Plan } from '../lib/planner'
import { READY_STEPS, readyState, type ReadyKey } from '../lib/ready'

const FEE = 0.03
/** What one piece pays the seller at tonight's price, after its cost and about 3% in fees. */
const pays = (li: LiveItem) => {
  const price = livePrice(li)
  return li.variant.cost == null ? null : price - price * FEE - Number(li.variant.cost)
}

const BOTS = [
  { kind: 'loyal' as const, title: 'I use Loyal Shops', hint: 'Downloads the file Loyal Shops imports. Upload it in Loyal Shops before you go live.', icon: 'download' },
  { kind: 'dazzle' as const, title: 'I use the Dazzle Comment bot', hint: 'Nothing to download. It already knows tonight\'s list.', icon: 'live' },
  { kind: 'csv' as const, title: 'I use another bot', hint: 'Downloads a spreadsheet with the columns you chose in Settings.', icon: 'download' },
]

/** Get ready for one live, one simple step at a time. Every step is one big button; finished steps get a tick. */
export default function LiveReady() {
  const { id } = useParams()
  const navigate = useNavigate()
  const { settings, shop } = useSession()
  const identity = useIdentity()
  const toast = useToast()
  const [live, setLive] = useState<Live | null | undefined>(undefined)
  const [items, setItems] = useState<LiveItem[]>([])
  const [plan, setPlan] = useState<Plan>({})
  const [open, setOpen] = useState<ReadyKey | null>(null)
  const [editing, setEditing] = useState(false)
  const [allThemes, setAllThemes] = useState(false)
  const [ownTheme, setOwnTheme] = useState('')

  const load = useCallback(async () => {
    const [r, p] = await Promise.all([
      loadLive(id!).catch(() => null),
      supabase.from('lives').select('plan').eq('id', id!).maybeSingle(),
    ])
    setLive(r?.live ?? null); setItems(r?.items ?? []); setPlan(((p.data as any)?.plan ?? {}) as Plan)
  }, [id])
  useEffect(() => { load() }, [load])

  const save = useCallback((next: Plan) => {
    setPlan(next)
    savePlan(id!, next).catch(e => toast(e.message.includes('plan') ? 'The planner needs a quick database update first.' : e.message, { kind: 'bad' }))
  }, [id, toast])
  const mark = (key: 'theme' | 'prices' | 'poster' | 'bot', on = true, extra: Partial<Plan> = {}) => save({ ...plan, ...extra, ready: { ...(plan.ready ?? {}), [key]: on } })

  if (live === undefined) return <div className="skeleton-list"><div /><div /><div /></div>
  if (live === null) return <div className="empty card"><b>That live wasn't found</b><Link className="btn ghost" to="/live">Back to Get ready</Link></div>

  const start = new Date(live.starts_at)
  const units = items.reduce((s, i) => s + i.qty, 0)
  const total = items.reduce((s, i) => s + i.qty * livePrice(i), 0)
  const st = readyState(plan, units, settings.checklist)
  const allDone = st.count === st.total
  const thin = items.filter(li => !isFree(li.variant.live_number) && (pays(li) ?? 99) < 1)

  /** The line under each step: what's done so far, in plain words. */
  const status: Record<ReadyKey, string> = {
    theme: st.done.theme ? `${live.theme ?? live.title}${plan.vibe ? `: ${plan.vibe}` : ''}` : `Ideas that fit ${liveDayLabel(start)}, each with a poster look`,
    items: units ? `${units} piece${units === 1 ? '' : 's'} picked · ${money(total)} if everything sells` : 'Nothing picked yet',
    prices: st.done.prices ? `Checked${thin.length ? `, ${thin.length} pay under $1 each` : ''}` : units ? `${items.length} price${items.length === 1 ? '' : 's'} to look over` : 'Pick items first',
    poster: plan.ownPoster ? 'Your own poster is uploaded' : st.done.poster ? 'Done. You can change it any time.' : 'Make one here, or upload your own',
    bot: st.done.bot ? (plan.botKind === 'loyal' ? 'Loyal Shops file downloaded' : plan.botKind === 'csv' ? 'Bot file downloaded' : 'Comment bot is ready') : 'Loyal Shops, the Dazzle Comment bot or another bot',
    pull: st.done.pull ? 'Every number has its sample in your shown box' : units ? 'One sample per Live # · the rest stay on the shelf' : 'Pick items first',
    check: `${st.beforeDone} of ${st.before.length} before-the-live steps done`,
  }
  const button: Record<ReadyKey, string> = {
    theme: st.done.theme ? 'Change theme' : 'Pick a theme',
    items: units ? 'Add more items' : 'Pick items',
    prices: 'Check prices',
    poster: st.done.poster ? 'Open my poster' : 'My poster',
    bot: st.done.bot ? 'Load it again' : 'Load my bot',
    pull: st.done.pull ? 'Check my samples' : 'Pull one of each',
    check: 'Open checklist',
  }

  function go(key: ReadyKey) {
    tap()
    if (key === 'items') return navigate(`/live?for=${live!.id}`)
    if (key === 'pull') return navigate(`/lives/${live!.id}/pull`)
    setOpen(key)
  }

  async function pickTheme(i: Idea | null, own?: string) {
    const name = i?.title ?? own?.trim()
    if (!name) return
    const { error } = await supabase.from('lives').update({ theme: name }).eq('id', live!.id)
    if (error) { toast(error.message, { kind: 'bad' }); return }
    setLive({ ...live!, theme: name })
    // A new theme brings its vibe, comment ideas and a matching poster look, unless the poster is already made.
    const look = themeLooks(name, start)[0]
    save({
      ...plan,
      ...(i ? { vibe: i.vibe, ideas: plan.ideas?.trim() ? plan.ideas : i.hooks.map(h => `• ${h}`).join('\n') } : {}),
      ...(plan.ready?.poster ? {} : { poster: { ...(plan.poster ?? {}), ...look } }),
      ready: { ...(plan.ready ?? {}), theme: true },
    })
    setOpen(null); setOwnTheme(''); feedbackOk()
    toast(`Theme set: ${name}`, { kind: 'ok' })
  }

  async function setPrice(li: LiveItem, v: string) {
    const n = v.trim() === '' ? null : Number(v)
    if (n !== null && Number.isNaN(n)) return
    setItems(list => list.map(x => (x.id === li.id ? { ...x, sale_price: n } : x)))
    const { error } = await supabase.from('live_items').update({ sale_price: n }).eq('id', li.id)
    if (error) toast(error.message, { kind: 'bad' })
  }

  function loadBot(kind: 'loyal' | 'csv' | 'dazzle') {
    if (kind !== 'dazzle' && !items.length) { toast('Pick items first, then your file has something in it.', { kind: 'bad' }); return }
    if (kind === 'loyal') downloadLoyalShops(live!, items)
    if (kind === 'csv') downloadBotCsv(live!, items, settings.botColumns)
    localStorage.setItem('dazzle.botKind', kind)
    mark('bot', true, { botKind: kind })
    setOpen(null)
    if (kind === 'dazzle') navigate(`/lives/${live!.id}/bot`)
    else toast(kind === 'loyal' ? 'Downloaded. Now upload it in Loyal Shops.' : 'Downloaded. Now upload it to your bot.', { kind: 'ok' })
  }

  function toggleCheck(text: string, e: { clientX: number; clientY: number }) {
    const k = stepKey('before', text)
    const on = !plan.checked?.[k]
    save({ ...plan, checked: { ...(plan.checked ?? {}), [k]: on } })
    if (on) { tap(); burst(e.clientX, e.clientY) }
  }

  const fits = ideasForDate(start)
  const usual = (plan.botKind ?? localStorage.getItem('dazzle.botKind') ?? '') as string
  const bots = [...BOTS].sort((a, b) => Number(b.kind === usual) - Number(a.kind === usual))

  return (
    <div className="stack wide-gap ready-page">
      <Link to="/live" className="back-link">‹ All my lives</Link>
      <div className="ready-hero">
        <div className="grow stack tight-gap">
          <span className="eyebrow">Get ready for live</span>
          <h1>{live.title}</h1>
          <span>{liveWhen(live)}</span>
          <div className="ready-meter" aria-label={`${st.count} of ${st.total} steps done`}><span style={{ width: `${(st.count / st.total) * 100}%` }} /></div>
          <b>{st.count} of {st.total} steps done</b>
        </div>
      </div>

      <NovaSays mood={allDone ? 'cheer' : st.count ? 'happy' : 'wink'} key={st.next ?? 'done'}>
        {allDone ? `Every step is done. ${withName("You're ready to shine", identity)}`
          : st.next ? `Next up: ${READY_STEPS.find(s => s.key === st.next)!.title.toLowerCase()}. One step at a time, and you can do them in any order.` : ''}
      </NovaSays>

      <ol className="ready-steps">
        {READY_STEPS.map((s, i) => {
          const done = st.done[s.key], next = st.next === s.key
          return (
            <li key={s.key} className={`ready-step ${done ? 'done' : ''} ${next ? 'next' : ''}`}>
              <span className="ready-num" aria-hidden>{done ? '✓' : i + 1}</span>
              <div className="ready-text">
                <b>{s.title}{next && <span className="ready-tag">Next up</span>}</b>
                <span className="ready-status">{status[s.key]}</span>
                {next && <span className="muted small">{s.why}</span>}
              </div>
              <button className={`btn big ${next ? 'gold' : 'ghost'}`} onClick={() => go(s.key)} disabled={(s.key === 'prices' || s.key === 'pull') && !units}>
                <Icon name={s.icon} size={20} />{button[s.key]}
              </button>
            </li>
          )
        })}
      </ol>

      {allDone && (
        <section className="ready-finale">
          <span className="script">You did it</span>
          <h2>Ready to go live</h2>
          <p>Open your comment bot when you press Go Live, and keep the run of show close by.</p>
          <div className="row-gap">
            <Link className="btn gold big" to={`/lives/${live.id}/bot`}><Icon name="live" size={20} />Open the comment bot</Link>
            <Link className="btn glass big" to={`/lives/${live.id}/plan`}>Run of show</Link>
          </div>
        </section>
      )}

      <section className="card stack">
        <h2>Extras, when you want them</h2>
        <div className="ready-extras">
          <Link to={`/lives/${live.id}/plan`} className="hub-row"><span className="action-ico"><Icon name="sparkle" size={22} /></span><span className="action-text"><b>Plan the show</b><small>Vibe, outfit, music, run of show and your mood board</small></span><Icon name="chevron" size={20} className="action-chev" /></Link>
          <Link to={`/lives/${live.id}`} className="hub-row"><span className="action-ico"><Icon name="pack" size={22} /></span><span className="action-text"><b>Item list</b><small>Every piece on this live, with quantities and bins</small></span><Icon name="chevron" size={20} className="action-chev" /></Link>
          <button onClick={() => setEditing(true)} className="hub-row"><span className="action-ico"><Icon name="calendar" size={22} /></span><span className="action-text"><b>Change the day or time</b><small>Title, date, time, host and notes</small></span><Icon name="chevron" size={20} className="action-chev" /></button>
        </div>
      </section>

      <Sheet open={open === 'theme'} onClose={() => setOpen(null)} title={`Themes for ${liveDayLabel(start)}`}>
        <div className="stack">
          <p className="muted">Each one fits your live's day and says why. Tap one and it brings a vibe, comment ideas and a poster look.</p>
          <div className="ready-themes">
            {(allThemes ? fits : fits.slice(0, 8)).map(({ idea: t, why }) => (
              <button key={t.title} className={`ready-theme ${live.theme === t.title ? 'on' : ''}`} onClick={() => pickTheme(t)}>
                <span className="ready-swatch" style={swatch(t.palette)} />
                <span className="grow"><b>{t.title}</b><small>✓ {why}</small><small className="muted">{t.vibe}</small></span>
              </button>
            ))}
          </div>
          {!allThemes && fits.length > 8 && <button className="btn ghost big" onClick={() => setAllThemes(true)}>Show all {fits.length} themes that fit</button>}
          <form className="input-suffix" onSubmit={e => { e.preventDefault(); pickTheme(null, ownTheme) }}>
            <input value={ownTheme} onChange={e => setOwnTheme(e.target.value)} placeholder="Or type your own theme" aria-label="Your own theme" />
            <button className="btn gold" disabled={!ownTheme.trim()}>Use it</button>
          </form>
        </div>
      </Sheet>

      <Sheet open={open === 'prices'} onClose={() => setOpen(null)} title="Check your prices">
        <div className="stack">
          <p className="muted">Type a live price only for pieces on sale tonight. Leave it empty to use the regular price (or the sale price, for a piece that’s already on sale). Each line shows what it pays you after cost and about 3% in fees.</p>
          {items.map(li => {
            const p = pays(li), free = isFree(li.variant.live_number)
            return (
              <div key={li.id} className="ready-price">
                <span className="live-num small-live">#{showLive(li.variant.live_number)}</span>
                <div className="grow hit-text">
                  <b>{li.variant.item.name}{li.variant.label !== 'One size' ? ` · ${li.variant.label}` : ''}</b>
                  <span className="small">{free ? <b className="ok-text">Free item</b> : <>Regular {money(li.variant.price)}{shelfPrice(li.variant) !== Number(li.variant.price ?? 0) ? ` · on sale ${money(shelfPrice(li.variant))}` : ''} · {li.qty} to sell · {p == null ? <span className="muted">add a cost to see profit</span> : <b className={p < 1 ? 'danger-text' : 'ok-text'}>pays you {money(p)} each</b>}</>}</span>
                </div>
                {!free && <label className="mini-field">Live price<input inputMode="decimal" defaultValue={li.sale_price ?? ''} placeholder={li.variant.price != null ? shelfPrice(li.variant).toFixed(2) : ''} onBlur={e => setPrice(li, e.target.value)} /></label>}
              </div>
            )
          })}
          {thin.length > 0 && <p className="warn-box">{thin.length} piece{thin.length === 1 ? ' pays' : 's pay'} you less than $1. Raise the price, or bundle {thin.length === 1 ? 'it' : 'them'} ("any 3 for $12").</p>}
          <button className="btn gold big" onClick={() => { mark('prices'); setOpen(null); feedbackOk() }}>✓ Prices look good</button>
        </div>
      </Sheet>

      <Sheet open={open === 'poster'} onClose={() => setOpen(null)} title="Your poster">
        <div className="stack">
          <p className="muted">Make one in the poster studio, or upload a poster you already made. Either way, tap Mark this step done when it's ready.</p>
          <button className="ready-bot" onClick={() => { tap(); navigate(`/lives/${live.id}/plan#tab=poster`) }}>
            <span className="action-ico"><Icon name="sparkle" size={22} /></span>
            <span className="grow"><b>Make one in the poster studio</b><small>Looks made for your theme, ready to download or share.</small></span>
            <Icon name="chevron" size={20} />
          </button>
          <OwnPoster shopId={shop?.id} liveId={live.id} own={plan.ownPoster} done={st.done.poster}
            onUploaded={url => mark('poster', true, { ownPoster: url })}
            onRemoved={() => save({ ...plan, ownPoster: undefined })}
            onMark={on => { mark('poster', on); if (on) setOpen(null) }} />
        </div>
      </Sheet>

      <Sheet open={open === 'bot'} onClose={() => setOpen(null)} title="Which bot do you use?">
        <div className="stack">
          {bots.map(b => (
            <button key={b.kind} className="ready-bot" onClick={() => loadBot(b.kind)}>
              <span className="action-ico"><Icon name={b.icon} size={22} /></span>
              <span className="grow"><b>{b.title}{b.kind === usual && <span className="ready-tag">Your usual</span>}</b><small>{b.hint}</small></span>
              <Icon name="chevron" size={20} />
            </button>
          ))}
          <p className="muted small">Change the columns of the spreadsheet in <Link className="link-text" to="/settings/bot">Settings, Bot CSV columns</Link>.</p>
        </div>
      </Sheet>

      <Sheet open={open === 'check'} onClose={() => setOpen(null)} title="Before the live">
        <div className="stack">
          {st.before.map(s => {
            const on = !!plan.checked?.[stepKey('before', s.text)]
            return <button key={s.text} className={`check-item ${on ? 'on' : ''}`} onClick={e => toggleCheck(s.text, e)}><span className="check-box">{on ? '✓' : ''}</span><span className="grow">{s.text}</span></button>
          })}
          <Link className="link-btn self-start" to={`/lives/${live.id}/plan#tab=check`}>See the during and after steps</Link>
          <button className="btn gold big" onClick={() => setOpen(null)}>Done</button>
        </div>
      </Sheet>

      <LiveForm open={editing} live={live} onClose={() => setEditing(false)} onSaved={() => load()} />
    </div>
  )
}
