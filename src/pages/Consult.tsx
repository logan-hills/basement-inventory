import { useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useSession } from '../lib/session'
import Icon from '../components/Icon'
import { QUEEN_SESSION as Q, consultPrice, consultDeposit } from '../lessons/classes'
import { ago, useMyRequests, useSendRequest } from '../lib/requests'
import { JOIN_EARLY_MIN, downloadText, joinState, queenIcs, serviceName, sessionLink, startsIn, useIsHost, useNow, useQueenSessions, whenLabel } from '../lib/meetings'
import { localDay } from '../lib/dates'
import { jumpTo } from '../lib/keyboard'

/* Schedule time with the Queen: a paid 1:1 business consult. Sellers learn how pricing works,
   prepare, and send a request that arrives as an email with everything the Queen needs. */

const TOPIC_CARDS: { t: string; line: string; icon: string }[] = [
  { t: 'Strategy and planning', line: 'Goals, a plan for the year, and what to do first', icon: 'trend' },
  { t: 'Money and pricing', line: 'Price for profit, cash flow and your numbers', icon: 'dollar' },
  { t: 'Sourcing and vendors', line: 'Better vendors and smarter buying', icon: 'box' },
  { t: 'Marketing and social media', line: 'Fill your lives and grow your following', icon: 'sparkle' },
  { t: 'Lives and sales', line: 'Sell more on every live', icon: 'live' },
  { t: 'Operations and packing', line: 'Get organized and pack faster', icon: 'pack' },
  { t: 'Making it official and taxes', line: 'LLC, EIN and sales tax, done right', icon: 'reports' },
  { t: 'Something else', line: 'Bring any business question', icon: 'lessons' },
]
const LENGTHS = [0.5, 1, 1.5, 2, 3]
const PLAN = ['Yes, I\'ll bring it', 'It\'s in progress', 'Not yet']
const fmt = (n: number) => `$${n % 1 ? n.toFixed(2) : n}`
const len = (h: number) => (h < 1 ? `${h * 60} minutes` : `${h} hour${h === 1 ? '' : 's'}`)

export default function Consult() {
  const { shop, profile, session } = useSession()
  const send = useSendRequest()
  const mine = useMyRequests('queen')
  const [sending, setSending] = useState(false)
  const [sendErr, setSendErr] = useState('')
  const [sent, setSent] = useState(false)
  const [topics, setTopics] = useState<string[]>([])
  const [goal, setGoal] = useState('')
  const [now, setNow] = useState('')
  const [plan, setPlan] = useState(PLAN[0])
  const [when, setWhen] = useState<'Daytime' | 'Evening'>('Daytime')
  const [hours, setHours] = useState(1)
  const price = consultPrice(hours)
  const deposit = consultDeposit(hours)
  const addIdea = (idea: string) => setGoal(g => (g.includes(idea) ? g : `${g.trim() ? `${g.trim()}\n` : ''}• ${idea}`))
  const toggle = (t: string) => setTopics(x => (x.includes(t) ? x.filter(y => y !== t) : [...x, t]))
  const ready = topics.length > 0 && goal.trim().length > 0
  const topicsRef = useRef<HTMLFieldSetElement>(null)
  const goalRef = useRef<HTMLTextAreaElement>(null)
  const [nudge, setNudge] = useState<'topics' | 'goal' | null>(null)
  /** The send button never dead-ends: it takes you to whatever is still missing. */
  function guide() {
    const step = topics.length ? 'goal' : 'topics'
    setNudge(step)
    const el = step === 'topics' ? topicsRef.current : goalRef.current
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    if (step === 'goal') setTimeout(() => jumpTo(goalRef.current, { preventScroll: true }), 450)
    setTimeout(() => setNudge(null), 2400)
  }
  const steps = [
    { label: 'Pick your topics', done: topics.length > 0 },
    { label: 'Say what you want to work on', done: goal.trim().length > 0 },
    { label: 'Choose a time and length', done: true },
  ]

  const body = [
    `Shop: ${shop?.name ?? ''}`,
    `Length: ${len(hours)} (estimate ${fmt(price)})`,
    `Deposit to book (50%): ${fmt(deposit)}, balance ${fmt(price - deposit)} after the session`,
    `Best time: ${when}`,
    `Topics: ${topics.join(', ')}`,
    `Business plan: ${plan}`,
    '',
    'What I want to work on:',
    goal.trim(),
    '',
    'What I\'m doing now:',
    now.trim() || '(not filled in)',
  ].join('\n')
  /** Send the request straight to the Queen's Host desk. No email app opens. */
  async function sendRequest() {
    setSending(true); setSendErr('')
    const e = await send({ kind: 'queen', name: profile?.display_name || shop?.name || 'A seller', email: profile?.email || session?.user.email || null, phone: profile?.phone || null,
      best_time: when, hours, topics: topics.join(', '), details: body })
    setSending(false)
    if (e) { setSendErr(e); return }
    setSent(true); mine.reload()
  }

  return (
    <div className="uni stack wide-gap consult">
      <header className="uni-queen consult-hero">
        <div className="uni-queen-copy">
          <span className="uni-class-day">{Q.tagline}</span>
          <h1 className="consult-title">{Q.title}<span className="tm">™</span></h1>
          <p>{Q.what}</p>
          <span className="uni-queen-cred">♛ {Q.credential}</span>
        </div>
        <div className="uni-queen-price">
          <span className="uni-queen-first"><small>Your first full hour</small><b>{fmt(Q.rate * (1 - Q.firstHourOff))}</b><em>{Math.round(Q.firstHourOff * 100)}% off</em></span>
          <span className="uni-queen-then">Then {fmt(Q.rate)} an hour, prorated</span>
        </div>
      </header>

      <MySessions />

      <section className="stack">
        <div className="uni-section-head"><span className="uni-eyebrow">How pricing works</span><h2 className="uni-h2">Use the full hour. It's worth it!</h2></div>
        <div className="consult-rates">
          <div><b>{fmt(Q.rate * (1 - Q.firstHourOff))}</b><span>Your first full hour, {Math.round(Q.firstHourOff * 100)}% off</span></div>
          <div><b>{fmt(Q.rate)}/hr</b><span>Each additional hour, prorated by the minute. 30 more minutes is {fmt(Q.rate / 2)}.</span></div>
          <div><b>No discount</b><span>On a session shorter than an hour. It's prorated at {fmt(Q.rate)} an hour, so 30 minutes is {fmt(consultPrice(0.5))}, the same as a full first hour.</span></div>
          <div><b>{Math.round(Q.deposit * 100)}% to book</b><span>Pay half up front to hold your time, the rest after your session. A full first hour is {fmt(consultPrice(1))}, so the deposit is {fmt(consultDeposit(1))}.</span></div>
          <div><b>About {fmt(Q.researchRate)}/hr</b><span>Follow-up research and written solutions, when your question needs digging. You'll get the estimate before any research starts.</span></div>
        </div>
      </section>

      <section className="stack">
        <div className="uni-section-head"><span className="uni-eyebrow">Come prepared</span><h2 className="uni-h2">Bring these to your session</h2></div>
        <ul className="consult-prep">
          <li><b>Your questions</b> and what you want to walk away with</li>
          <li><b>Your current business plan</b>, even if it's one page or still in progress</li>
          <li><b>What you're doing now</b>: how you buy, sell, price, ship and market</li>
          <li><b>Your numbers</b>: sales, orders and average order from Reports</li>
          <li><b>Your biggest challenge</b> right now, in one sentence</li>
        </ul>
        <p className="uni-sub">New to planning? Take <Link to="/lessons/strategy1">Strategic planning, part 1</Link> and the <Link to="/lessons/consult">Get the most from time with the Queen</Link> lesson first.</p>
      </section>

      <section className="stack consult-form">
        <div className="uni-section-head"><span className="uni-eyebrow">Request a session</span><h2 className="uni-h2">Tell the Queen what you need</h2></div>

        <ol className="consult-steps" aria-label="Before you send">
          {steps.map((x, i) => <li key={x.label} className={x.done ? 'done' : ''}><span>{x.done ? '✓' : i + 1}</span>{x.label}</li>)}
        </ol>

        <fieldset ref={topicsRef} className={`consult-step${nudge === 'topics' ? ' nudge' : ''}`}>
          <legend><span className="consult-step-no">1</span> What would you like to talk about? <small>Pick one or more</small></legend>
          <div className="consult-topics">
            {TOPIC_CARDS.map(({ t, line, icon }) => {
              const on = topics.includes(t)
              return (
                <button key={t} type="button" aria-pressed={on} className={`consult-topic${on ? ' on' : ''}`} onClick={() => { toggle(t); setNudge(null) }}>
                  <span className="consult-topic-ico"><Icon name={icon} size={22} /></span>
                  <span className="consult-topic-txt"><b>{t}</b><small>{line}</small></span>
                  <span className="consult-topic-check" aria-hidden="true">{on ? '✓' : ''}</span>
                </button>
              )
            })}
          </div>
        </fieldset>

        <div className={`consult-step${nudge === 'goal' ? ' nudge' : ''}`}>
          <div className="consult-step-head"><span className="consult-step-no">2</span> What do you want to work on?</div>
          <div className="consult-ideas">
            <span>♛ Need ideas? Tap any to add it to your request.</span>
            <div className="consult-chips">{Q.ideas.map(i => <button key={i} type="button" className={`consult-chip idea${goal.includes(i) ? ' on' : ''}`} onClick={() => { addIdea(i); setNudge(null) }}>{goal.includes(i) ? '✓ ' : '+ '}{i}</button>)}</div>
          </div>
        <label>Your questions and goals
          <textarea ref={goalRef} rows={4} value={goal} onChange={e => setGoal(e.target.value)} placeholder="My questions, and what I want to leave the session with…" />
        </label>
        </div>
        <label>What are you doing now? <small className="consult-optional">Optional</small>
          <textarea rows={3} value={now} onChange={e => setNow(e.target.value)} placeholder="How I buy, sell, price and ship today…" />
        </label>

        <fieldset><legend>Do you have a business plan?</legend>
          <div className="consult-chips">{PLAN.map(p => <button key={p} type="button" aria-pressed={plan === p} className={`consult-chip${plan === p ? ' on' : ''}`} onClick={() => setPlan(p)}>{p}</button>)}</div>
        </fieldset>

        <div className="consult-step-head"><span className="consult-step-no">3</span> Time and length</div>
        <fieldset><legend>Best time for you</legend>
          <div className="consult-chips">{(['Daytime', 'Evening'] as const).map(w => <button key={w} type="button" aria-pressed={when === w} className={`consult-chip${when === w ? ' on' : ''}`} onClick={() => setWhen(w)}>{w}</button>)}</div>
        </fieldset>

        <fieldset><legend>How long?</legend>
          <div className="consult-chips">{LENGTHS.map(h => <button key={h} type="button" aria-pressed={hours === h} className={`consult-chip${hours === h ? ' on' : ''}`} onClick={() => setHours(h)}>{len(h)}<small>{fmt(consultPrice(h))} · {fmt(consultDeposit(h))} to book</small></button>)}</div>
        </fieldset>

        <div className="consult-total">
          <span>Estimated session cost</span>
          <b>{fmt(price)}</b>
          <span className="consult-deposit">Deposit to book today: <b>{fmt(deposit)}</b> · Balance after your session: {fmt(price - deposit)}</span>
          {hours < 1 && <small>Tip: a full hour is the same price with the first-hour discount. Use the full hour, it's worth it!</small>}
          {hours >= 1 && <small>Includes {Math.round(Q.firstHourOff * 100)}% off your first hour. Follow-up research, if you want it, is about {fmt(Q.researchRate)} an hour and quoted first.</small>}
        </div>

        {sent ? (
          <div className="consult-sent" role="status"><b>♛ Request sent to the Queen!</b><span>It's on her Host desk now. She'll reply with a time and how to pay your {fmt(deposit)} deposit. Once it's paid, your session shows at the top of this page with a Join button.</span></div>
        ) : ready
          ? <button type="button" className="btn uni-cta consult-send" disabled={sending} onClick={sendRequest}>♛ {sending ? 'Sending…' : 'Send my request'}</button>
          : <button type="button" className="btn uni-cta consult-send consult-guide" onClick={guide}>♛ {topics.length ? 'Next: tell the Queen what you want to work on' : 'Start by picking your topics'} ›</button>}
        {sendErr && <p className="consult-err">{sendErr}</p>}
        {!sent && mine.list[0] && <p className="consult-small">✓ You sent a request {ago(mine.list[0].created_at).toLowerCase()}{mine.list[0].status === 'handled' ? ' and the Queen has picked it up' : ''}.</p>}
        <p className="consult-small">Your request goes straight to the Queen in the app. She'll reply to confirm a time and send how to pay your {fmt(deposit)} deposit. Your time is booked once the deposit is paid, and your session then shows at the top of this page with a Join button. Sessions are business consulting, not legal or tax advice.</p>
      </section>
    </div>
  )
}

/** Booked sessions under my email, with a Join button from 15 minutes before. The Queen sees a link to her Host desk. */
function MySessions() {
  const now = useNow()
  const host = useIsHost()
  const { mine } = useQueenSessions()
  const upcoming = mine.filter(s => s.status === 'booked' && joinState(new Date(s.starts_at), s.minutes, now) !== 'over')
  if (!upcoming.length && !host) return null
  return (
    <section className="stack">
      <div className="uni-section-head"><span className="uni-eyebrow">{host ? 'For the Queen' : 'You\'re booked'}</span><h2 className="uni-h2">{host && !upcoming.length ? 'Your bookings live on your Host desk' : 'Your time with the Queen'}</h2></div>
      {host && <p className="uni-sub">Book a client's session, email her the link, and start the call from your <Link to="/host">Host desk ›</Link></p>}
      <div className="consult-sessions">
        {upcoming.map(s => {
          const start = new Date(s.starts_at)
          const link = sessionLink(s)
          const open = joinState(start, s.minutes, now) === 'open'
          return (
            <div key={s.id} className="consult-session">
              <div><b>{whenLabel(start)}</b><span>{s.minutes} minutes{s.topic ? ` · ${s.topic}` : ''} · {startsIn(start, s.minutes, now)}</span></div>
              <div className="row-gap">
                {open && link
                  ? <a className="uni-join" href={link} target="_blank" rel="noopener noreferrer"><Icon name="live" size={18} />Join now in {serviceName(link)}</a>
                  : <span className="uni-join-wait">{link ? `Your Join button shows here ${JOIN_EARLY_MIN} minutes before.` : 'The Queen will send your join link.'}</span>}
                <button type="button" className="btn uni-ghost-dark" onClick={() => downloadText(`time-with-the-queen-${localDay(s.starts_at)}.ics`, queenIcs(s))}>Add to calendar</button>
              </div>
            </div>
          )
        })}
      </div>
    </section>
  )
}
