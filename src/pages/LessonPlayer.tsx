import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import Icon from '../components/Icon'
import { Nova, NovaSays, burst, pick, NOVA_CHEERS, NOVA_OOPS, type NovaMood } from '../components/Nova'
import type { NovaMove } from '../components/novaMotion'
import { LESSONS, COURSES, GRADED, INTERACTIVE, lessonById, lessonMinutes, lessonTone, type Lesson, type Screen, type Slide, type Video, type Visual } from '../lessons'
import { useLessonProgress } from '../lib/lessonProgress'
import { useSession } from '../lib/session'
import { fillAddress, personalize, useIdentity, type Identity } from '../lib/identity'
import { can, hasCourses, FEATURE_PLAN, PLAN_NAMES, type Plan } from '../lib/plan'
import { feedbackBad, feedbackOk, tap } from '../lib/feedback'
import AcademyLocked from '../components/AcademyLocked'
import { Certificate, CertificateWindow, Medal } from '../components/Certificate'
import { awardStatus, type AwardStatus } from '../lessons/awards'
import { NOT_ADVICE, NOT_ADVICE_HIRING } from '../lessons/resources'
import { canNarrate, narrate, rate, sample, saveVoiceName, savedVoiceName, setRate, stopNarration, useSpeaking, useVoiceSetting, useVoices, voiceIsBasic, voiceUpgradeTip, type Chunk } from '../lib/narrate'

// Finishing a lesson gets a little dance from Nova.
const FINISH_DANCE: [NovaMove, number] = ['dance', 1]

/** Stable shuffle so practice order doesn't jump around on re-render. */
function shuffle<T>(arr: T[], seed: string): T[] {
  let h = 0; for (const c of seed) h = (h * 31 + c.charCodeAt(0)) | 0
  const a = [...arr]
  for (let i = a.length - 1; i > 0; i--) { h = (h * 1103515245 + 12345) | 0; const j = Math.abs(h) % (i + 1); [a[i], a[j]] = [a[j], a[i]] }
  if (a.every((x, i) => x === arr[i]) && a.length > 1) a.push(a.shift()!)
  return a
}

const INTROS = ['Here\'s the tea.', 'Okay, lean in.', 'This part is good.', 'Stay with me, this one matters.', 'Let me show you.']
const PRACTICE = ['Your turn! I believe in you.', 'Show me what you\'ve got.', 'Let\'s see it{, queen}.']
const QUIZ = ['Quick check. No pressure.', 'Pop quiz! You know this.']
const REFLECT = ['Grab a thought and write it down. It\'s just for you.', 'Workbook time. Be honest, there\'s no wrong answer.']
const SCENARIO = ['This happens to all of us. What would you do?', 'Real life, real shop. Pick your move.', 'Put yourself right there. What\'s the play?']
const NUMBER = ['Grab your calculator, or do it in your head.', 'Money math! You\'ve got this.']
const SCRIPT = ['Steal this. Change the words so it sounds like you.', 'Here are the exact words. Copy it, keep it.']
const HOWTO = ['Here\'s exactly how, one step at a time.', 'Follow along. Take it slow, it\'s worth it.']
const RECAP = ['Let\'s lock it in. Here\'s what to remember.', 'If you remember nothing else, remember these.']
const CHECK = ['Let\'s make it real. Tick what you\'ll do.', 'Your action plan. Small steps, big results.']

function MockScreen({ s, onTap, picked, answer }: { s: Screen; onTap?: (b: string) => void; picked?: string | null; answer?: string }) {
  return (
    <div className="mock-screen" aria-label={`Example screen: ${s.title}`}>
      <div className="mock-bar"><i /><i /><i /><span>{s.title}</span></div>
      {s.rows?.map(r => <div key={r} className="mock-row">{r}</div>)}
      <div className="mock-btns">
        {s.buttons.map(b => {
          const state = picked === b ? (b === answer ? 'right' : 'wrong') : ''
          return onTap
            ? <button key={b} className={`mock-btn ${state}`} onClick={() => onTap(b)}>{b}</button>
            : <span key={b} className={`mock-btn${s.highlight === b ? ' hl' : ''}`}>{b}</span>
        })}
      </div>
    </div>
  )
}

type Solve = (firstTry: boolean, e?: { clientX: number; clientY: number }) => void

/** Workbook answers live on this device, keyed by lesson and slide title so edits to a lesson don't scramble them. */
const workbookKey = (lessonId: string, s: Slide) => `${s.kind === 'checklist' ? 'check' : 'reflect'}:${lessonId}:${'title' in s ? s.title : ''}`
const readLocal = (k: string) => { try { return localStorage.getItem(k) } catch { return null } }
const writeLocal = (k: string, v: string) => { try { localStorage.setItem(k, v) } catch { /* ignore */ } }

function Practice({ slide, seed, store, onSolved, onMiss }: { slide: Slide; seed: string; store: string; onSolved: Solve; onMiss: () => void }) {
  const [missed, setMissed] = useState(false)
  const [solved, setSolved] = useState(false)
  const [picked, setPicked] = useState<string | number | null>(null)
  const [tried, setTried] = useState<number[]>([])
  const [placed, setPlaced] = useState<string[]>([])
  const [shake, setShake] = useState<string | null>(null)
  const [note, setNote] = useState(() => readLocal(store) ?? '')
  const [ticks, setTicks] = useState<number[]>(() => { try { return JSON.parse(readLocal(store) ?? '[]') } catch { return [] } })
  const [num, setNum] = useState('')
  const shuffled = useMemo(() => slide.kind === 'order' ? shuffle(slide.steps, seed) : [], [slide, seed])

  function win(first: boolean, e?: { clientX: number; clientY: number }) { setSolved(true); feedbackOk(); onSolved(first, e) }
  function miss(key: string) { setMissed(true); feedbackBad(); setShake(key); setTimeout(() => setShake(null), 450); onMiss() }

  if (slide.kind === 'tap') return (
    <div className="stack">
      <p className="lesson-prompt">{slide.prompt}</p>
      <MockScreen s={slide.screen} picked={picked as string | null} answer={slide.answer} onTap={b => {
        if (solved) return
        setPicked(b)
        if (b === slide.answer) win(!missed); else miss(b)
      }} />
      {picked && picked !== slide.answer && !solved && <p className="lesson-hint">Hint: {slide.hint}</p>}
      {solved && <p className="lesson-good">{slide.hint}</p>}
    </div>
  )

  if (slide.kind === 'order') return (
    <div className="stack">
      <p className="lesson-prompt">{slide.prompt}</p>
      {placed.length > 0 && <ol className="order-placed">{placed.map(p => <li key={p}>{p}</li>)}</ol>}
      <div className="order-pool">
        {shuffled.filter(x => !placed.includes(x)).map(x => (
          <button key={x} className={`order-chip${shake === x ? ' shake' : ''}`} onClick={e => {
            if (x === slide.steps[placed.length]) {
              tap(); const next = [...placed, x]; setPlaced(next)
              if (next.length === slide.steps.length) win(!missed, e)
            } else miss(x)
          }}>{x}</button>
        ))}
      </div>
    </div>
  )

  if (slide.kind === 'quiz') return (
    <div className="stack">
      <p className="lesson-prompt">{slide.q}</p>
      <div className="quiz-opts">
        {slide.options.map((o, i) => {
          const state = picked == null ? '' : i === slide.answer ? 'right' : picked === i ? 'wrong' : 'dim'
          return <button key={o} className={`quiz-opt ${state}`} disabled={picked != null} onClick={e => {
            setPicked(i)
            if (i === slide.answer) win(true, e); else { miss(o); setSolved(true); onSolved(false) }
          }}><span className="quiz-letter">{'ABCD'[i]}</span>{o}</button>
        })}
      </div>
      {picked != null && <p className={picked === slide.answer ? 'lesson-good' : 'lesson-hint'}>{slide.why}</p>}
    </div>
  )

  if (slide.kind === 'scenario') {
    const last = tried[tried.length - 1]
    return (
      <div className="stack">
        <div className="scenario-box"><span className="eyebrow">The situation</span><p>{slide.situation}</p></div>
        <p className="lesson-prompt">What would you do?</p>
        <div className="quiz-opts">
          {slide.options.map((o, i) => {
            const state = !tried.includes(i) ? (solved ? 'dim' : '') : o.best ? 'right' : 'wrong'
            return <button key={o.text} className={`quiz-opt ${state}${shake === o.text ? ' shake' : ''}`} disabled={solved || tried.includes(i)} onClick={e => {
              setTried(t => [...t, i])
              if (o.best) win(!missed, e); else miss(o.text)
            }}><span className="quiz-letter">{'ABCD'[i]}</span>{o.text}</button>
          })}
        </div>
        {last != null && <p className={slide.options[last].best ? 'lesson-good' : 'lesson-hint'}>{slide.options[last].feedback}{!slide.options[last].best && ' Try another one.'}</p>}
      </div>
    )
  }

  if (slide.kind === 'number') {
    const val = parseFloat(num.replace(/[^0-9.-]/g, ''))
    return (
      <div className="stack">
        <p className="lesson-prompt">{slide.q}</p>
        <form className="number-row" onSubmit={e => {
          e.preventDefault()
          if (solved || Number.isNaN(val)) return
          if (Math.abs(val - slide.answer) <= (slide.tolerance ?? 0.01)) win(!missed); else miss('num')
        }}>
          {slide.prefix && <span className="number-affix">{slide.prefix}</span>}
          <input className={`number-input${shake === 'num' ? ' shake' : ''}`} inputMode="decimal" value={num} disabled={solved} aria-label="Your answer" placeholder="?"
            onChange={e => setNum(e.target.value)} />
          {slide.suffix && <span className="number-affix">{slide.suffix}</span>}
          {!solved && <button className="btn gold" disabled={!num.trim()}>Check</button>}
        </form>
        {missed && !solved && (
          <div className="row-gap"><p className="lesson-hint grow">Not quite. Hint: {slide.hint}</p>
            <button type="button" className="link-btn" onClick={() => { setNum(String(slide.answer)); win(false) }}>Show me</button></div>
        )}
        {solved && <p className="lesson-good">{slide.prefix ?? ''}{slide.answer}{slide.suffix ? ` ${slide.suffix}` : ''}. {slide.why}</p>}
      </div>
    )
  }

  if (slide.kind === 'reflect') return (
    <div className="stack">
      <p className="lesson-prompt">{slide.prompt}</p>
      <textarea className="reflect-box" rows={4} placeholder={slide.placeholder} value={note}
        onChange={e => { setNote(e.target.value); writeLocal(store, e.target.value) }} />
      {slide.example && <p className="reflect-example"><b>Example:</b> {slide.example}</p>}
      {!solved
        ? <button className="btn outline-gold self-start" disabled={note.trim().length < 3} onClick={e => win(true, e)}>Save my answer</button>
        : <p className="lesson-good">Saved to your workbook. Look at you building a business plan!</p>}
    </div>
  )

  if (slide.kind === 'checklist') return (
    <div className="stack">
      <p className="lesson-prompt">{slide.prompt}</p>
      <ul className="action-list">
        {slide.items.map((it, n) => {
          const on = ticks.includes(n)
          return <li key={it}><button className={`action-item${on ? ' on' : ''}`} aria-pressed={on} onClick={() => {
            tap(); const next = on ? ticks.filter(x => x !== n) : [...ticks, n]; setTicks(next); writeLocal(store, JSON.stringify(next))
          }}><span className="action-box">{on ? '✓' : ''}</span>{it}</button></li>
        })}
      </ul>
      {!solved
        ? <button className="btn outline-gold self-start" onClick={e => win(true, e)}>Save my plan</button>
        : <p className="lesson-good">Saved. Tick the rest off as you do them, it'll be right here.</p>}
    </div>
  )
  return null
}

function ScriptCard({ slide }: { slide: Extract<Slide, { kind: 'script' }> }) {
  const [copied, setCopied] = useState(false)
  return (
    <div className="stack">
      <h2>{slide.title}</h2>
      {slide.text && <p>{slide.text}</p>}
      <div className="script-card">
        {slide.lines.map((l, n) => <p key={n}>{l}</p>)}
        <button className="btn outline-gold small-btn no-print" onClick={() => {
          navigator.clipboard?.writeText(slide.lines.join('\n')).then(() => { setCopied(true); tap(); setTimeout(() => setCopied(false), 1800) }).catch(() => {})
        }}>{copied ? 'Copied ✓' : 'Copy this'}</button>
      </div>
      {slide.tip && <p className="lesson-tip"><Icon name="sparkle" size={15} /> {slide.tip}</p>}
    </div>
  )
}

/** A picture drawn from the lesson's own numbers and steps, like the diagrams in a work training. */
function VisualFig({ v }: { v: Visual }) {
  let body: ReactNode = null
  if (v.type === 'flow') body = (
    <ol className="vis-flow">{v.steps.map((x, n) => <li key={n}><b className="vis-num">{n + 1}</b><span><b>{x.label}</b>{x.note && <small>{x.note}</small>}</span></li>)}</ol>
  )
  else if (v.type === 'compare') {
    const st = v.style ?? 'dodont'
    const mark = (side: 'l' | 'r') => st === 'plain' ? '•' : side === 'l' ? (st === 'dodont' ? '✕' : '○') : '✓'
    body = (
      <div className={`vis-compare ${st}`}>
        {(['l', 'r'] as const).map(side => { const c = side === 'l' ? v.left : v.right; return (
          <div key={side} className={`vis-col ${side}`}><b>{c.title}</b><ul>{c.items.map(it => <li key={it}><i aria-hidden="true">{mark(side)}</i>{it}</li>)}</ul></div>
        ) })}
      </div>
    )
  }
  else if (v.type === 'bars') {
    const max = v.max ?? (v.unit === '%' ? 100 : Math.max(...v.bars.map(b => b.value), 1))
    body = (
      <div className="vis-bars">{v.bars.map(b => (
        <div key={b.label} className={`vis-bar${b.hl ? ' hl' : ''}`}>
          <span className="vis-bar-label">{b.label}</span>
          <span className="vis-bar-track"><i style={{ width: `${Math.max(3, (b.value / max) * 100)}%` }} /></span>
          <span className="vis-bar-val">{b.value < 0 ? '−' : ''}{v.prefix ?? ''}{Math.abs(b.value).toLocaleString()}{v.unit ?? ''}{b.note && <small>{b.note}</small>}</span>
        </div>
      ))}</div>
    )
  }
  else if (v.type === 'stats') body = (
    <div className="vis-stats">{v.stats.map(x => <div key={x.label}><b>{x.value}</b><span>{x.label}</span></div>)}</div>
  )
  else if (v.type === 'split') {
    const sum = v.parts.reduce((a, p) => a + p.value, 0) || 1
    body = (
      <div className="vis-split">
        {v.total && <b className="vis-split-total">{v.total}</b>}
        <div className="vis-split-bar">{v.parts.map((p, n) => <i key={p.label} className={`c${n % 6}`} style={{ flexGrow: p.value }} title={p.label} />)}</div>
        <ul>{v.parts.map((p, n) => <li key={p.label}><i className={`c${n % 6}`} /><b>{Math.round((p.value / sum) * 100)}%</b> {p.label}{p.note && <small> · {p.note}</small>}</li>)}</ul>
      </div>
    )
  }
  else if (v.type === 'page') body = <PageFig v={v} />
  return (
    <figure className="vis">
      {body}
      {v.caption && <figcaption>{v.caption}</figcaption>}
    </figure>
  )
}

/** A book page drawn to scale-ish: the bleed past the cut, the trim line, and the safe area inside the margins. */
function PageFig({ v }: { v: Extract<Visual, { type: 'page' }> }) {
  // Page box 200 x 280 inside a 260 x 340 frame; the bleed band is 14 units, the gutter sits on the left (a right-hand page).
  const B = 14, X = 40, Y = 24, W = 200, H = 280, gut = 34, out = 20
  return (
    <div className="vis-page">
      <svg viewBox="0 0 260 330" role="img" aria-label={`A ${v.trim} page with ${v.bleed ?? 'no'} bleed, ${v.gutter} inside margin and ${v.outside} outside margins`}>
        {v.bleed && <rect x={X - B} y={Y - B} width={W + B} height={H + 2 * B} className="pg-bleed" />}
        <rect x={X} y={Y} width={W} height={H} className="pg-trim" />
        <rect x={X + gut} y={Y + out} width={W - gut - out} height={H - 2 * out} className="pg-safe" />
        {[0, 1, 2, 3, 4, 5, 6, 7, 8].map(n => <rect key={n} x={X + gut + 10} y={Y + out + 18 + n * 22} width={W - gut - out - 20 - (n % 3 === 2 ? 40 : 0)} height="8" rx="4" className="pg-text" />)}
        <line x1={X} y1={Y} x2={X} y2={Y + H} className="pg-spine" />
        <text x={X + 4} y={Y + H / 2} className="pg-lbl" transform={`rotate(-90 ${X + 4} ${Y + H / 2})`} textAnchor="middle" dy="12">spine side</text>
      </svg>
      <ul className="vis-page-key">
        {v.bleed && <li><i className="k-bleed" /><span><b>Bleed {v.bleed}</b> Color or photos that touch the edge run out here. It gets cut off.</span></li>}
        <li><i className="k-trim" /><span><b>Trim {v.trim}</b> Where the printer cuts. Your finished page size.</span></li>
        <li><i className="k-safe" /><span><b>Safe area</b> Keep every word in here: {v.gutter} on the spine side (gutter), {v.outside} on the other edges.</span></li>
        {v.note && <li className="k-note">{v.note}</li>}
      </ul>
    </div>
  )
}

function HowtoCard({ slide, shown, onMore }: { slide: Extract<Slide, { kind: 'howto' }>; shown: number; onMore: () => void }) {
  const total = slide.steps.length
  return (
    <div className="stack">
      <span className="eyebrow">Step by step</span>
      <h2>{slide.title}</h2>
      {slide.text && <p>{slide.text}</p>}
      <ol className="howto">
        {slide.steps.slice(0, Math.max(1, shown)).map((x, n) => (
          <li key={n} className="howto-in"><b className="vis-num">{n + 1}</b><div><b>{x.title}</b><p>{x.detail}</p>{x.screen && <div className="howto-shot"><MockScreen s={x.screen} /></div>}{x.example && <p className="howto-ex"><span>For example:</span> {x.example}</p>}</div></li>
        ))}
      </ol>
      {Math.max(1, shown) < total
        ? <button type="button" className="btn outline-gold self-start howto-more" onClick={onMore}>Got it, show step {Math.max(1, shown) + 1} of {total} ›</button>
        : slide.tip && <p className="lesson-tip"><Icon name="sparkle" size={15} /> {slide.tip}</p>}
    </div>
  )
}

function RecapCard({ slide }: { slide: Extract<Slide, { kind: 'recap' }> }) {
  return (
    <div className="stack recap">
      <span className="eyebrow">Key takeaways</span>
      <h2>{slide.title}</h2>
      <ul className="recap-list">{slide.points.map(p => <li key={p}><i aria-hidden="true">✓</i>{p}</li>)}</ul>
    </div>
  )
}

function LearnCard({ slide }: { slide: Extract<Slide, { kind: 'learn' }> }) {
  return (
    <div className={slide.screen ? 'learn-split' : 'stack'}>
      <div className="stack">
        <h2>{slide.title}</h2>
        <p>{slide.text}</p>
        {slide.points && <ul className="lesson-points">{slide.points.map(p => <li key={p}>{p}</li>)}</ul>}
        {slide.table && (
          <div className="lesson-table-wrap">
            <table className="lesson-table">
              <thead><tr>{slide.table.head.map(h => <th key={h}>{h}</th>)}</tr></thead>
              <tbody>{slide.table.rows.map((r, n) => <tr key={n} className={/^(total|profit|floor price|result)/i.test(r[0]) ? 'total' : undefined}>{r.map((c, k) => <td key={k}>{c}</td>)}</tr>)}</tbody>
            </table>
          </div>
        )}
        {slide.visual && <VisualFig v={slide.visual} />}
        {slide.term && <div className="lesson-term"><span className="eyebrow">Word to know</span><p><b>{slide.term.word}:</b> {slide.term.meaning}</p></div>}
        {slide.example && <div className="lesson-example"><span className="eyebrow">Real-life example</span><p>{slide.example}</p></div>}
        {slide.tip && <p className="lesson-tip"><Icon name="sparkle" size={15} /> {slide.tip}</p>}
      </div>
      {slide.screen && <MockScreen s={slide.screen} />}
    </div>
  )
}

/** A small crown for the Queen's notes. */
const Crown = () => (
  <svg className="queen-crown" viewBox="0 0 32 24" width="30" height="22" aria-hidden="true">
    <path d="M3 20 L1 6 L9 12 L16 2 L23 12 L31 6 L29 20 Z" fill="currentColor" />
    <rect x="3" y="20" width="26" height="3" rx="1.5" fill="currentColor" opacity=".75" />
    <circle cx="16" cy="2.5" r="2" fill="#fff" opacity=".9" /><circle cx="1.5" cy="6" r="1.5" fill="#fff" opacity=".8" /><circle cx="30.5" cy="6" r="1.5" fill="#fff" opacity=".8" />
  </svg>
)

/** The Queen's tip on a slide: hand-picked advice from our CEO. */
function QueenTip({ text }: { text: string }) {
  return (
    <aside className="queen-tip" aria-label="The Queen's tip">
      <Crown />
      <div><b>The Queen's tip</b><p>{text}</p></div>
    </aside>
  )
}

/** The Queen's personal note on a lesson cover or finish page, signed like a letter. */
function QueenNote({ text, title }: { text: string; title: string }) {
  return (
    <div className="queen-note">
      <div className="queen-note-head"><Crown /><span>{title}</span></div>
      <p>{text}</p>
      <span className="queen-sign">The Queen <small>CEO · curator of Dazzle University</small></span>
    </div>
  )
}

/** Everything she wrote or planned in this lesson, to print or keep. */
function Workbook({ lessonId, slides }: { lessonId: string; slides: Slide[] }) {
  const entries = slides.flatMap(s => {
    if (s.kind === 'reflect') { const v = readLocal(workbookKey(lessonId, s)); return v?.trim() ? [{ title: s.title, prompt: s.prompt, body: <p className="workbook-answer">{v}</p> }] : [] }
    if (s.kind === 'checklist') {
      let t: number[] = []; try { t = JSON.parse(readLocal(workbookKey(lessonId, s)) ?? '[]') } catch { /* ignore */ }
      return [{ title: s.title, prompt: s.prompt, body: <ul className="workbook-checks">{s.items.map((it, n) => <li key={it} className={t.includes(n) ? 'on' : ''}>{t.includes(n) ? '☑' : '☐'} {it}</li>)}</ul> }]
    }
    return []
  })
  if (!entries.length) return null
  return (
    <section className="workbook card stack">
      <div className="row-between"><div><span className="eyebrow">Keep this</span><h2>Your workbook</h2></div>
        <button className="btn outline-gold no-print" onClick={() => window.print()}>Print my workbook</button></div>
      {entries.map(e => <div key={e.title} className="workbook-entry"><b>{e.title}</b><span className="muted small">{e.prompt}</span>{e.body}</div>)}
    </section>
  )
}

export default function LessonPlayer() {
  const { id } = useParams()
  return <Player key={id} id={id} />
}

/** The reputable sources a lesson is built on, as links that open in a new tab. */
function Sources({ lesson, title }: { lesson: Lesson; title: string }) {
  if (!lesson.sources?.length) return null
  return (
    <div className="lesson-sources no-print">
      <span className="eyebrow">{title}</span>
      <ul>{lesson.sources.map(s => <li key={s.url}><a href={s.url} target="_blank" rel="noreferrer">{s.title}</a><small>{s.org}</small></li>)}</ul>
    </div>
  )
}

const LINES: Record<Slide['kind'], string[]> = { learn: INTROS, howto: HOWTO, recap: RECAP, script: SCRIPT, tap: PRACTICE, order: PRACTICE, quiz: QUIZ, scenario: SCENARIO, number: NUMBER, reflect: REFLECT, checklist: CHECK }
/** What Nova says above a slide: the lesson's own line, or a friendly default. */
function novaLineFor(lesson: Lesson, i: number, id: Identity | null) {
  const slide = lesson.slides[i]
  const arr = LINES[slide.kind]
  return fillAddress(slide.nova ?? (slide.kind === 'learn' && i === 0 ? `Hey love, I'm Nova. ${lesson.why}` : arr[(lesson.id.length + i) % arr.length]), id)
}

/** The words Nova reads out loud for a slide, in order. A how-to gets one chunk per step so each step appears as she reads it. */
function slideChunks(lesson: Lesson, i: number, reveal: (n: number) => void, id: Identity | null): Chunk[] {
  const s = lesson.slides[i]
  const c: Chunk[] = []
  const say = (...t: (string | undefined | false)[]) => { const x = t.filter(Boolean).join(' '); if (x.trim()) c.push({ text: x }) }
  const end = (t: string) => /[.!?:]$/.test(t.trim()) ? t : `${t}.`
  if (i === 0) {
    say(lesson.title + '.', lesson.queen && `First, a note from the Queen. ${lesson.queen.welcome}`)
    if (lesson.outcomes?.length) say('By the end, you will be able to:', lesson.outcomes.map(end).join(' '))
  }
  say(novaLineFor(lesson, i, id))
  if (s.kind === 'learn') {
    say(end(s.title), s.text)
    if (s.points) say(s.points.map(end).join(' '))
    if (s.visual) {
      const v = s.visual
      if (v.type === 'flow') say('Here is the picture, step by step.', v.steps.map((x, n) => `${n + 1}. ${end(x.label)} ${x.note ? end(x.note) : ''}`).join(' '))
      else if (v.type === 'compare') say(`On one side, ${end(v.left.title)} ${v.left.items.map(end).join(' ')} On the other side, ${end(v.right.title)} ${v.right.items.map(end).join(' ')}`)
      else if (v.type === 'stats') say('The numbers to know.', v.stats.map(x => `${x.value}: ${end(x.label)}`).join(' '))
      else if (v.type === 'page') say(`Look at the page picture. The trim size is ${v.trim}.`, v.bleed ? `The red band is the bleed, ${v.bleed} past the cut. It gets trimmed off.` : '', `Keep every word inside the green safe area: ${v.gutter} on the spine side, and ${v.outside} on the other edges.`, v.note)
      else say('Take a look at the picture.', v.caption)
    }
    if (s.table) say('Take a look at the table on your screen.')
    if (s.term) say(`Word to know: ${s.term.word}. ${s.term.meaning}`)
    if (s.example) say('For example.', s.example)
    if (s.tip) say('Tip.', s.tip)
  } else if (s.kind === 'howto') {
    say('Step by step:', end(s.title), s.text)
    s.steps.forEach((x, n) => c.push({ text: `Step ${n + 1}. ${end(x.title)} ${x.detail} ${x.example ? `For example: ${x.example}` : ''}`, onStart: () => reveal(n + 1) }))
    if (s.tip) say('Tip.', s.tip)
  } else if (s.kind === 'recap') say('Key takeaways.', end(s.title), s.points.map(end).join(' '))
  else if (s.kind === 'script') say(end(s.title), s.text, 'Here are the words.', s.lines.join(' '), s.tip && `Tip. ${s.tip}`)
  else if (s.kind === 'quiz') say('Quick check.', s.q, s.options.map((o, n) => `Answer ${n + 1}: ${end(o)}`).join(' '))
  else if (s.kind === 'scenario') say('Real-life scenario.', end(s.title), s.situation, 'What would you do?', s.options.map((o, n) => `Choice ${n + 1}: ${end(o.text)}`).join(' '))
  else if (s.kind === 'number') say('Do the math.', s.q)
  else if (s.kind === 'checklist') say('Your action plan.', s.prompt, s.items.map(end).join(' '))
  else say(s.prompt)
  if (s.queen) say('A tip from the Queen.', s.queen)
  return c
}

/** Pick Nova's voice and speed on this device, hear a sample, and learn where the free, better voices are. */
function VoicePanel({ onClose }: { onClose: () => void }) {
  const voices = useVoices()
  const [name, setName] = useState(savedVoiceName() || voices[0]?.name || '')
  const [speed, setSpeed] = useState(rate())
  const speeds: [string, number][] = [['Slower', 0.85], ['Normal', 0.95], ['Faster', 1.1]]
  return (
    <div className="voice-panel no-print">
      <b>Nova's voice on this device</b>
      {voices.length > 0 ? (
        <label className="stack tight-gap"><span className="muted small">Voice (the most natural are at the top)</span>
          <select value={name} onChange={e => { setName(e.target.value); saveVoiceName(e.target.value); sample() }}>
            {voices.slice(0, 12).map(v => <option key={v.name} value={v.name}>{v.name.replace(/\s*\(.*\)/, '')}{/premium|enhanced|natural|neural|online/i.test(v.name) ? ' ★' : ''}</option>)}
          </select>
        </label>
      ) : <p className="muted small">This device is still loading its voices. Try again in a moment.</p>}
      <div className="voice-speeds" role="group" aria-label="Reading speed">
        {speeds.map(([label, r]) => <button key={label} type="button" className={`voice-btn${Math.abs(speed - r) < .01 ? ' on' : ''}`} onClick={() => { setSpeed(r); setRate(r); sample('This is how fast I will read.') }}>{label}</button>)}
      </div>
      <div className="row-gap">
        <button type="button" className="voice-btn" onClick={() => sample()}>▶ Hear Nova</button>
        <button type="button" className="voice-btn" onClick={onClose}>Done</button>
      </div>
      {voiceIsBasic() && <p className="voice-tip"><b>Make Nova sound more natural, free:</b> {voiceUpgradeTip()}</p>}
    </div>
  )
}

/** Videos for further support. They open in a new tab (YouTube or the official help library). */
function Videos({ lesson, title }: { lesson: Lesson; title: string }) {
  if (!lesson.videos?.length) return null
  return (
    <div className="lesson-videos no-print">
      <span className="eyebrow">{title}</span>
      <ul>{lesson.videos.map(v => <li key={v.url}><WatchLink v={v} /></li>)}</ul>
    </div>
  )
}

function WatchLink({ v }: { v: Video }) {
  return (
    <a className="watch-link" href={v.url} target="_blank" rel="noreferrer">
      <span className="watch-play" aria-hidden="true">▶</span>
      <span><b>{v.title}</b><small>{v.by}{v.minutes ? ` · about ${v.minutes} min` : ''} · opens in a new tab</small></span>
    </a>
  )
}

function Player({ id }: { id?: string }) {
  const nav = useNavigate()
  const { shop } = useSession()
  const identity = useIdentity()
  // Lesson text can carry {, sis} / {, Queen}; fill them the way this person asked to be greeted.
  const lesson = useMemo(() => { const l = lessonById(id); return l ? personalize(l, identity) : l }, [id, identity])
  const { progress, save } = useLessonProgress()
  const saved = lesson ? progress[lesson.id] : undefined
  const [i, setI] = useState(() => saved && !saved.completed_at ? Math.min(saved.step, (lesson?.slides.length ?? 1) - 1) : 0)
  const [results, setResults] = useState<Record<number, boolean>>({})
  const [finished, setFinished] = useState(false)
  const [cert, setCert] = useState<AwardStatus | null>(null)
  const [react, setReact] = useState<{ mood: NovaMood; line: string } | null>(null)
  const [shown, setShown] = useState(0)
  const [voiceOn, setVoiceOn] = useVoiceSetting()
  const [voicePanel, setVoicePanel] = useState(false)
  const speaking = useSpeaking()
  // Nova reads each slide when the seller turned her voice on. A how-to's steps appear one by one as she reads them.
  useEffect(() => {
    if (!lesson || !voiceOn || finished) return
    narrate(slideChunks(lesson, i, n => setShown(x => Math.max(x, n)), identity))
    return () => stopNarration()
  }, [lesson, i, voiceOn, finished, identity])
  useEffect(() => {
    if (!lesson || !voiceOn || !finished) return
    narrate([{ text: `You did it! ${lesson.title}, complete.` }, { text: lesson.queen ? `Before you go, from the Queen. ${lesson.queen.signoff}` : '' }])
    return () => stopNarration()
  }, [lesson, voiceOn, finished])

  if (lesson?.kind === 'course' && !hasCourses(shop?.plan)) return <AcademyLocked />
  if (!lesson) return <div className="stack"><h1>Lesson not found</h1><Link to="/lessons" className="btn ghost self-start">All lessons</Link></div>

  const isCourse = lesson.kind === 'course'
  const list = isCourse ? COURSES : LESSONS
  const slide = lesson.slides[i]
  const interactive = INTERACTIVE.includes(slide.kind)
  const stepsLeft = slide.kind === 'howto' ? Math.max(0, slide.steps.length - Math.max(1, shown)) : 0
  const ready = (!interactive || i in results) && stepsLeft === 0
  const graded = lesson.slides.filter(s => GRADED.includes(s.kind))
  const gradedIdx = new Set(lesson.slides.map((s, n) => GRADED.includes(s.kind) ? n : -1).filter(n => n >= 0))
  const minutes = lessonMinutes(lesson)
  const right = Object.entries(results).filter(([n, ok]) => gradedIdx.has(+n) && ok).length
  const total = graded.length
  const idx = list.indexOf(lesson)
  const nextLesson = list.slice(idx + 1).find(l => !progress[l.id]?.completed_at) ?? list[idx + 1]
  const chapter = [...lesson.slides.slice(0, i + 1)].reverse().find(s => s.chapter)?.chapter
  const chapters = lesson.slides.filter(s => s.chapter).map(s => s.chapter!)

  const novaLine = fillAddress(react?.line ?? novaLineFor(lesson, i, identity), identity)
  const novaMood: NovaMood = react?.mood ?? (['quiz', 'reflect', 'scenario', 'number'].includes(slide.kind) ? 'think' : slide.kind === 'learn' ? (i === 0 ? 'wink' : 'happy') : 'wow')

  function go(n: number) {
    setReact(null); stopNarration()
    // Steps already seen stay open when she comes back to a slide.
    setShown(saved?.completed_at || n < (saved?.step ?? 0) ? 999 : 0)
    if (n >= lesson!.slides.length) {
      const score = total ? Math.round((right / total) * 100) : 100
      save(lesson!.id, { step: lesson!.slides.length, score, completed_at: saved?.completed_at ?? new Date().toISOString() })
      feedbackOk(); setFinished(true); setTimeout(() => { burst(); setTimeout(() => burst(window.innerWidth * .3, window.innerHeight * .4), 180); setTimeout(() => burst(window.innerWidth * .7, window.innerHeight * .4), 320) }, 120); return
    }
    setI(n); tap(); window.scrollTo({ top: 0, behavior: 'smooth' })
    if (!saved?.completed_at) save(lesson!.id, { step: Math.max(n, saved?.step ?? 0) })
  }

  if (finished) {
    const score = total ? Math.round((right / total) * 100) : 100
    const all = awardStatus(progress)
    const courseCert = all.find(a => a.id === `course-${lesson.id}` && a.earned)
    // Milestones, modules and schools this lesson just completed (they include it, and are earned).
    const newAwards = all.filter(a => a.earned && a.kind !== 'course' && a.lessons.includes(lesson.id) && a.date === progress[lesson.id]?.completed_at)
    return (
      <div className="lesson-player stack wide-gap">
        {cert && <CertificateWindow a={cert} shopName={shop?.name ?? ''} shopId={shop?.id} onClose={() => setCert(null)} />}
        <div className="lesson-finish card">
          {isCourse && courseCert ? (
            <>
              <span className="script">You earned a certificate!</span>
              <div className="lesson-cert"><Certificate a={courseCert} shopName={shop?.name ?? ''} shopId={shop?.id} /></div>
            </>
          ) : (
            <>
              <Nova mood="cheer" size={120} act={FINISH_DANCE} />
              <span className="script">{score >= 80 ? 'You did that!' : 'Lesson complete'}</span>
              <h1>{lesson.title}</h1>
            </>
          )}
          {newAwards.length > 0 && (
            <div className="uni-earned-now no-print">
              <b>{newAwards.length === 1 ? 'And a new milestone!' : `And ${newAwards.length} new milestones!`}</b>
              <div className="row-gap">
                {newAwards.map(a => (
                  <button key={a.id} type="button" className="uni-medal" onClick={() => setCert(a)}>
                    <Medal a={a} size={70} /><b>{a.title}</b><small>Tap to open</small>
                  </button>
                ))}
              </div>
            </div>
          )}
          {lesson.queen && <QueenNote title="Before you go, from the Queen" text={lesson.queen.signoff} />}
          <LegalNote lesson={lesson} />
          <PlanNote lesson={lesson} plan={shop?.plan} />
          <p className="big-text">{total ? <>You got <b className="gold">{right} of {total}</b> right on the first try.</> : 'All done.'}</p>
          {score < 80 && <p className="muted">Take it again any time. Practice makes it second nature.</p>}
          <div className="row-gap center-row no-print">
            {lesson.route && <Link className="btn gold" to={lesson.route.to}>Try it for real: {lesson.route.label}</Link>}
            {isCourse && courseCert && <button className="btn outline-gold" onClick={() => setCert(courseCert)}>Print or share certificate</button>}
            {nextLesson && nextLesson !== lesson && <Link className="btn ghost" to={`/lessons/${nextLesson.id}`}>Next: {nextLesson.title} →</Link>}
          </div>
          <div className="row-gap center-row no-print">
            <button className="link-btn" onClick={() => { setI(0); setShown(0); setResults({}); setFinished(false) }}>Retake</button>
            <Link className="link-btn" to="/lessons">All lessons</Link>
          </div>
          <Videos lesson={lesson} title="Keep learning: videos Nova picked for you" />
          <Sources lesson={lesson} title="Go deeper: the sources behind this lesson" />
        </div>
        <Workbook lessonId={lesson.id} slides={lesson.slides} />
      </div>
    )
  }

  return (
    <div className={`lesson-player stack wide-gap${isCourse ? ' is-course' : ''}`}>
      <div className="row-between">
        <button className="link-btn" onClick={() => nav('/lessons')}>← Dazzle University</button>
        <span className="muted small">{isCourse ? 'Business course' : lesson.track} · about {minutes} min · {chapters.length > 1 && chapter ? `module ${chapters.indexOf(chapter) + 1} of ${chapters.length} · ` : ''}step {i + 1} of {lesson.slides.length}</span>
      </div>
      {i === 0 && (
        <div className={`uni-cover tone-${lessonTone(lesson)}`}>
          <span className="cert-kicker">{isCourse ? 'A course' : 'A lesson'} curated by the Queen · taught by Nova · about {minutes} minutes</span>
          <h1>{lesson.title}</h1>
          {lesson.queen && <QueenNote title="A note from the Queen" text={lesson.queen.welcome} />}
          <LegalNote lesson={lesson} />
          <PlanNote lesson={lesson} plan={shop?.plan} />
          {lesson.outcomes && <div className="stack tight-gap"><span className="eyebrow">By the end you'll be able to</span><ul className="lesson-points">{lesson.outcomes.map(o => <li key={o}>{o}</li>)}</ul></div>}
          {chapters.length > 0 && <div className="chapter-list">{chapters.map((c, n) => <span key={c}><b>{String(n + 1).padStart(2, '0')}</b>{c}</span>)}</div>}
          <Videos lesson={lesson} title="Watch along: videos Nova picked for you" />
          <Sources lesson={lesson} title="Built on trusted sources" />
        </div>
      )}
      <div className="lesson-steps" aria-label={`Step ${i + 1} of ${lesson.slides.length}`}>
        {lesson.slides.map((s, n) => <i key={n} className={`${n < i ? 'past' : n === i ? 'now' : ''}${s.chapter && n > 0 ? ' gap' : ''}`} data-kind={s.kind} />)}
      </div>

      <NovaSays mood={novaMood} key={`${i}-${react?.line ?? ''}`} speaking={speaking} size={96}
        extra={canNarrate() ? (
          <div className="voice-row no-print">
            <button type="button" className={`voice-btn${voiceOn ? ' on' : ''}`} aria-pressed={voiceOn} onClick={() => { tap(); setVoiceOn(!voiceOn) }}>
              {voiceOn ? (speaking ? '■ Nova is reading · tap to stop' : '🔊 Nova reads to me: on') : '🔈 Have Nova read this to me'}
            </button>
            {voiceOn && !speaking && <button type="button" className="voice-btn" onClick={() => { tap(); narrate(slideChunks(lesson, i, n => setShown(x => Math.max(x, n)), identity)) }}>↻ Read it again</button>}
            <button type="button" className="voice-btn" aria-expanded={voicePanel} onClick={() => { tap(); setVoicePanel(!voicePanel) }}>Voice and speed</button>
            {voicePanel && <VoicePanel onClose={() => setVoicePanel(false)} />}
          </div>
        ) : undefined}>{novaLine}</NovaSays>

      <div className="lesson-slide card" key={`${lesson.id}-${i}`}>
        {chapter && <span className="chapter-tag">{chapters.length > 1 ? `Module ${chapters.indexOf(chapter) + 1} · ` : ''}{chapter}</span>}
        {slide.kind === 'learn' ? <LearnCard slide={slide} /> : slide.kind === 'script' ? <ScriptCard slide={slide} /> : slide.kind === 'howto' ? <HowtoCard slide={slide} shown={shown} onMore={() => { tap(); setShown(x => Math.max(1, x) + 1) }} /> : slide.kind === 'recap' ? <RecapCard slide={slide} /> : (
          <div className="stack">
            <span className="eyebrow">{{ quiz: 'Quick check', reflect: 'Workbook', checklist: 'Action plan', scenario: 'Real-life scenario', number: 'Do the math' }[slide.kind as string] ?? 'Practice'}</span>
            {'title' in slide && <h2>{slide.title.replace(/^Practice:?\s*/, '') || 'Your turn'}</h2>}
            <Practice key={`${lesson.id}-${i}`} slide={slide} seed={`${lesson.id}${i}`} store={workbookKey(lesson.id, slide)}
              onMiss={() => setReact({ mood: 'oops', line: pick(NOVA_OOPS) })}
              onSolved={(first, e) => {
                setResults(r => i in r ? r : { ...r, [i]: first })
                if (slide.kind === 'checklist') setReact({ mood: 'cheer', line: 'That\'s a plan! Come back and tick them off as you go.' })
                else if (first && slide.kind !== 'reflect') { setReact({ mood: 'cheer', line: pick(NOVA_CHEERS) }); if (e) burst(e.clientX, e.clientY) }
                else if (slide.kind === 'reflect') setReact({ mood: 'cheer', line: 'Love that. Keep it somewhere you\'ll see it.' })
                else if (slide.kind === 'quiz' || slide.kind === 'number') setReact({ mood: 'think', line: 'Now you know! That\'s how it sticks.' })
                else setReact({ mood: 'happy', line: 'There you go! You got it in the end.' })
              }} />
          </div>
        )}
        {slide.watch && <div className="slide-watch no-print"><span className="eyebrow">See it done</span><WatchLink v={slide.watch} /></div>}
        {slide.queen && <QueenTip text={slide.queen} />}
      </div>

      <div className="row-between lesson-nav">
        <button className="btn ghost" disabled={i === 0} onClick={() => go(i - 1)}>Back</button>
        <button className="btn gold" disabled={!ready} onClick={() => go(i + 1)}>{stepsLeft > 0 ? `${stepsLeft} more step${stepsLeft === 1 ? '' : 's'} to see` : i === lesson.slides.length - 1 ? 'Finish' : interactive && !ready ? (slide.kind === 'reflect' ? 'Save to continue' : 'Answer to continue') : 'Next'}</button>
      </div>
    </div>
  )
}

/** The not-advice note for courses that touch law, taxes or hiring. Shown on the cover and the finish page. */
/** App lessons are open on every plan. When the lesson's tool isn't on the shop's plan yet, say which plan opens it. */
function PlanNote({ lesson, plan }: { lesson: Lesson; plan: Plan | null | undefined }) {
  if (!lesson.needs || can(plan, lesson.needs)) return null
  const name = PLAN_NAMES[FEATURE_PLAN[lesson.needs]]
  return (
    <p className="uni-note"><Icon name="sparkle" size={18} /> Learn it now, use it when you're ready: this tool comes with the {name} plan and every plan above it. <Link to="/plans">See plans</Link></p>
  )
}

function LegalNote({ lesson }: { lesson: Lesson }) {
  if (!lesson.legal) return null
  return <p className="uni-note"><Icon name="lessons" size={18} /> {lesson.legal === 'hiring' ? NOT_ADVICE_HIRING : NOT_ADVICE}</p>
}
