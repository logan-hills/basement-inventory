import { Capacitor } from '@capacitor/core'
import { isMacApp } from '../lib/macApp'
import { SITE_URL } from '../lib/site'
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import GiveawayStage from '../components/GiveawayStage'
import Sheet from '../components/Sheet'
import { supabase } from '../lib/supabase'
import { useToast } from '../lib/toast'
import { chime } from '../lib/stage'
import { useSession } from '../lib/session'
import { can } from '../lib/plan'
import { DEFAULT_BOT_RULES } from '../lib/livebot'
import { lookupFeatured, toLiveNumber } from '../lib/streamBanner'
import { showLive } from '../lib/liveNumbers'
import {
  GAMES, RESET_MS, SETTLE_MS, publicShow, dealBoxes, byComment, cleanWord, entrantsOf, giveawayRules, isOpen, wordProblem,
  parseEntrants, totalSlots, pct, fanfare, WHEEL_COLORS, slices,
} from '../lib/giveaway'
import {
  addByHand, clearWinners, closeEntries, draw, drawAgain, drawing, loadSetup, logWinner, newSetup, openEntries, pickGame, pushSoon, readyToDraw,
  removePerson, removeSetup, resetEntries, saveSetup, setGiveaway as setShow, setGiveawayShop, syncClock, useGiveaway, useSynced, useWinners,
} from '../lib/giveawayStore'

// The overlay link must point at the website, even when copied from inside the iPhone or Mac app.
const OVERLAY_BASE = () => Capacitor.isNativePlatform() || isMacApp()
  ? `${SITE_URL}#/overlay/`
  : `${window.location.origin}${window.location.pathname}#/overlay/`

const when = (t: number) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })

/** Live giveaways: the slot wheel, lucky number, countdown and mystery boxes, shown on stream. */
export default function Giveaways({ embed }: { embed?: boolean }) {
  const toast = useToast()
  const { shop, settings } = useSession()
  const show = useGiveaway(), winners = useWinners(), synced = useSynced()
  const [full, setFull] = useState(false)
  const [sound, setSound] = useState(true)
  const [panel, setPanel] = useState<null | 'announce' | 'stream' | 'winners'>(null)
  const [token, setToken] = useState<string | null>(null)
  const [prizeNum, setPrizeNum] = useState('')
  const [finding, setFinding] = useState(false)
  const [hand, setHand] = useState({ name: '', guess: '' })
  const [name, setName] = useState('')
  const [slots, setSlots] = useState(1)
  const [paste, setPaste] = useState('')
  const [announce, setAnnounce] = useState({ name: '', detail: '' })
  const fullRef = useRef<HTMLDivElement>(null)
  const nameRef = useRef<HTMLInputElement>(null)

  // Bring the stream overlay up to date, and line this device's clock up with the server's.
  useEffect(() => { pushSoon() }, [])
  useEffect(() => { setGiveawayShop(shop?.id ?? null, shop?.name ?? '') }, [shop?.id, shop?.name])
  useEffect(() => {
    let t: ReturnType<typeof setTimeout>
    supabase.rpc('my_overlay_token').then(({ data }) => {
      const tok = (data as string) ?? null
      setToken(tok)
      if (tok) t = setTimeout(() => { void syncClock(tok).catch(() => null) }, 1500) // after the first push
    }, () => null)
    return () => clearTimeout(t)
  }, [])

  // Full screen: use the real thing where the browser allows it, and leave it cleanly with Esc.
  useEffect(() => {
    if (!full) return
    fullRef.current?.requestFullscreen?.().catch(() => null)
    const onChange = () => { if (!document.fullscreenElement) setFull(false) }
    document.addEventListener('fullscreenchange', onChange)
    return () => { document.removeEventListener('fullscreenchange', onChange); if (document.fullscreenElement) document.exitFullscreen().catch(() => null) }
  }, [full])

  // Countdown: chime at the end.
  const cd = show.countdown
  const [, bump] = useState(0)
  useEffect(() => {
    if (!cd.endsAt) return
    const left = cd.endsAt - Date.now()
    if (left <= 0) return
    const t = setTimeout(() => { bump(n => n + 1); if (sound) chime(3) }, left)
    return () => clearTimeout(t)
  }, [cd.endsAt, sound])

  const e = show.entry
  const comments = byComment(show)
  const entrants = entrantsOf(show)
  const total = totalSlots(entrants)
  const colors = useMemo(() => new Map(slices(show.wheel.entrants).map(s => [s.entrant.id, s.color])), [show.wheel.entrants])
  const spin = show.wheel.spin
  const busy = drawing(show) && show.game !== 'first'
  const open = comments && isOpen(e)
  const ready = readyToDraw(show)
  const won = !!show.done && (show.game === 'wheel' || show.game === 'names')
  const hidden = e.people.filter(p => p.hidden).length
  const game = GAMES.find(g => g.id === show.game)!
  const botWords = useMemo(() => { const r = { ...DEFAULT_BOT_RULES, ...(settings.botRules ?? {}) }; return [...r.claimWords, ...r.cancelWords, ...(r.prefixes ?? [])] }, [settings.botRules])
  const badWord = comments && e.kind !== 'number' ? wordProblem(e.word, botWords) : ''

  // Redraw while entries settle, so the draw button wakes up on time.
  useEffect(() => {
    if (!e.closedAt) return
    const t = setTimeout(() => bump(n => n + 1), Math.max(0, e.closedAt + SETTLE_MS - Date.now()) + 50)
    return () => clearTimeout(t)
  }, [e.closedAt])

  // A fanfare the moment a winner lands (not for one that landed before this screen opened).
  const heard = useRef(show.done?.id ?? null)
  useEffect(() => {
    const id = show.done?.id ?? null
    if (id && id !== heard.current && sound) fanfare()
    heard.current = id
  }, [show.done?.id, sound])

  function pick(g: typeof show.game) {
    if (g === show.game) return
    const keeps = (g === 'wheel' || g === 'names') && (show.game === 'wheel' || show.game === 'names')
    if (!keeps && e.people.length > 0 && !show.done && !e.practice && !confirm(`Switch games? This clears the ${e.people.length} ${e.people.length === 1 ? 'entry' : 'entries'} you have.`)) return
    pickGame(g)
  }
  function spinNow() {
    if (!draw()) { toast(comments ? 'Nobody is in yet. Open entries first.' : 'Add at least one name to the wheel first.', { kind: 'bad' }); nameRef.current?.focus() }
  }
  function startEntries(practice: boolean) {
    if (badWord) { toast(badWord, { kind: 'bad' }); return }
    if (!practice && !show.prize.trim()) { toast('Add the prize first, so viewers know what they could win.', { kind: 'bad' }); return }
    if (e.people.length > 0 && !show.done && !e.practice && !confirm(`Start over? This clears the ${e.people.length} ${e.people.length === 1 ? 'entry' : 'entries'} you have.`)) return
    openEntries(practice)
  }

  /** The prize by its Live #: name, photo and value come from the seller's stock. */
  async function findPrize(ev: FormEvent) {
    ev.preventDefault()
    const n = toLiveNumber(prizeNum)
    if (!n || !shop) { toast('A Live # is 1 to 4 digits, like 4821.', { kind: 'bad' }); return }
    setFinding(true)
    try {
      const f = await lookupFeatured(shop.id, n)
      if (!f) { toast(`Live # ${showLive(n)} isn’t in your inventory.`, { kind: 'bad' }); return }
      const label = f.label && !/^(default|one size)$/i.test(f.label) ? ` (${f.label})` : ''
      setShow(s => ({ ...s, prize: `${f.name ?? 'Prize'}${label}`.slice(0, 60), item: { live_number: n, photo: f.photo ?? null, value: f.price || null } }))
      setPrizeNum('')
    } catch { toast('That didn’t load. Check your internet and try again.', { kind: 'bad' }) } finally { setFinding(false) }
  }

  const running = !!cd.endsAt && cd.endsAt > Date.now()
  function startTimer() { setShow(s => ({ ...s, visible: true, countdown: { ...s.countdown, endsAt: Date.now() + (s.countdown.left > 0 ? s.countdown.left : s.countdown.seconds * 1000) } })) }
  function pauseTimer() { setShow(s => ({ ...s, countdown: { ...s.countdown, left: Math.max(0, (s.countdown.endsAt ?? 0) - Date.now()), endsAt: null } })) }
  function resetTimer(seconds = cd.seconds) { setShow(s => ({ ...s, countdown: { ...s.countdown, seconds, left: seconds * 1000, endsAt: null } })) }
  function addTime(sec: number) {
    setShow(s => {
      const c = s.countdown
      return c.endsAt && c.endsAt > Date.now()
        ? { ...s, countdown: { ...c, endsAt: c.endsAt + sec * 1000, seconds: c.seconds + sec } }
        : { ...s, countdown: { ...c, left: Math.max(0, c.left) + sec * 1000, seconds: Math.max(c.seconds, Math.ceil((Math.max(0, c.left) + sec * 1000) / 1000)), endsAt: null } }
    })
  }

  function newBoxes(count = show.boxes.count) {
    setShow(s => ({ ...s, boxes: { ...s.boxes, count, deck: dealBoxes(count, s.boxes.prizes), opened: {} } }))
  }
  function openBox(n: number) {
    setShow(s => {
      const deck = s.boxes.deck.length === s.boxes.count ? s.boxes.deck : dealBoxes(s.boxes.count, s.boxes.prizes)
      return { ...s, visible: true, boxes: { ...s.boxes, deck, opened: { ...s.boxes.opened, [String(n)]: deck[n - 1] } } }
    })
    if (sound) fanfare()
  }

  function addEntrant(e: FormEvent) {
    e.preventDefault()
    const n = name.trim()
    if (!n) return
    setShow(s => ({ ...s, wheel: { ...s.wheel, entrants: parseEntrants(`${n} ${Math.max(1, slots)}`, s.wheel.entrants) } }))
    setName(''); setSlots(1); nameRef.current?.focus()
  }
  function changeSlots(id: string, by: number) {
    setShow(s => ({ ...s, wheel: { ...s.wheel, entrants: s.wheel.entrants.map(x => x.id === id ? { ...x, slots: Math.max(1, x.slots + by) } : x) } }))
  }
  function removeEntrant(id: string) { setShow(s => ({ ...s, wheel: { ...s.wheel, entrants: s.wheel.entrants.filter(x => x.id !== id) } })) }

  function sendWinner(e: FormEvent) {
    e.preventDefault()
    if (!announce.name.trim()) return
    setShow(s => ({ ...s, visible: true, winner: { name: announce.name.trim(), detail: announce.detail.trim() || (s.prize ? `Wins ${s.prize}` : ''), at: Date.now() } }))
    logWinner({ name: announce.name.trim(), game: game.name, prize: show.prize, live_number: show.item?.live_number })
    setAnnounce({ name: '', detail: '' })
  }

  const overlayUrl = token ? `${OVERLAY_BASE()}${token}` : ''
  const copy = (text: string, what: string) => navigator.clipboard.writeText(text).then(() => toast(`${what} copied`, { kind: 'ok' }), () => toast('Copy did not work. Press and hold to copy.', { kind: 'bad' }))
  const view = publicShow(show)
  const entryRules = giveawayRules({ ...view, entry: { ...view.entry, openedAt: view.entry.openedAt ?? 1, practice: false } })

  /** The one big button for the game that's showing. */
  const mainAction = (big = false) => {
    const cls = `btn gold ${big ? 'gw-go' : 'big'}`
    if (comments) {
      if (open) return <button type="button" className={cls} onClick={() => closeEntries()}>🔒 Close entries ({e.people.length} in)</button>
      if (!e.openedAt || show.game === 'first' || show.done || (!e.people.length && show.game !== 'number')) {
        if (show.game === 'first' && e.closedAt && !show.done && e.people.length) return <button type="button" className={cls} disabled>Checking the last comments…</button>
        return <button type="button" className={cls} onClick={() => startEntries(false)}>{show.done ? '✋ Open entries for a new round' : '✋ Open entries'}</button>
      }
      if (!ready) return <button type="button" className={cls} disabled>Catching the last comments…</button>
    }
    if (show.game === 'wheel') return <button type="button" className={cls} disabled={busy || !entrants.length} onClick={spinNow}>{busy ? 'Spinning…' : '🎡 Spin the wheel'}</button>
    if (show.game === 'names') return <button type="button" className={cls} disabled={busy || !entrants.length} onClick={spinNow}>{busy ? 'Drawing…' : '🎟️ Draw a name'}</button>
    if (show.game === 'number') return <button type="button" className={cls} disabled={busy} onClick={spinNow}>{busy ? 'Drawing…' : '🎲 Draw the number'}</button>
    if (show.game === 'countdown') return running
      ? <button type="button" className={`btn ghost ${big ? 'gw-go' : 'big'}`} onClick={pauseTimer}>⏸ Pause</button>
      : <button type="button" className={cls} onClick={startTimer}>▶ {cd.left > 0 && cd.left < cd.seconds * 1000 ? 'Keep going' : 'Start the countdown'}</button>
    return <button type="button" className={`btn ghost ${big ? 'gw-go' : 'big'}`} onClick={() => newBoxes()}>🔀 New round of boxes</button>
  }

  return (
    <div className="stack wide-gap giveaways">
      <div className="page-head">
        {embed ? <p className="muted">Runs right on your video. Your camera and your bot keep going.</p> : <div>
          <span className="script">Make it a party</span>
          <h1>Live <em>giveaways</em></h1>
          <p className="muted">Pick a prize, pick a game, and let viewers get in by commenting. It all shows right on your live.</p>
        </div>}
        <div className="row-gap">
          <button type="button" className={`chip ${sound ? 'on' : ''}`} onClick={() => setSound(v => !v)} aria-pressed={sound}>{sound ? '🔊 Sound on' : '🔈 Sound off'}</button>
          <button type="button" className="btn gold" onClick={() => setFull(true)}>⛶ Full screen</button>
        </div>
      </div>

      <div className="gw-games" role="tablist" aria-label="Pick a game">
        {GAMES.map(g => (
          <button key={g.id} type="button" role="tab" aria-selected={show.game === g.id} className={`gw-game ${show.game === g.id ? 'on' : ''}`} onClick={() => pick(g.id)}>
            <span className="gw-game-emoji" aria-hidden="true">{g.emoji}</span>
            <b>{g.name}</b>
            <span>{g.blurb}</span>
          </button>
        ))}
      </div>

      <div className="gw-layout">
        <div className="stack">
          <GiveawayStage show={view} variant="panel" sound={sound} onSpin={show.game === 'wheel' && !busy && ready && !show.done && entrants.length ? spinNow : undefined} onOpenBox={show.game === 'boxes' ? openBox : undefined} />
          {mainAction()}
          {comments && !open && (!e.openedAt || show.done || !e.people.length) && <button type="button" className="btn ghost" onClick={() => startEntries(true)}>Practice with pretend viewers</button>}
          {won && (
            <div className="row-gap">
              {entrants.length > 1 && <button type="button" className="btn outline-gold" onClick={() => drawAgain()}>Take {show.done!.names[0]} off and {show.game === 'wheel' ? 'spin' : 'draw'} again</button>}
              {!comments && <button type="button" className="btn ghost" onClick={() => setShow(s => ({ ...s, done: null, wheel: { ...s.wheel, spin: null } }))}>Clear the winner</button>}
            </div>
          )}
          {comments && show.done && (show.autoReset
            ? <p className="muted small">Entries clear by themselves {RESET_MS / 1000} seconds after the winner{show.setupId && show.lineup.some(l => !l.doneAt && l.id !== show.setupId) ? ', then your next giveaway loads' : ''}. <button type="button" className="link-btn" onClick={() => setShow(s => ({ ...s, autoReset: false }))}>Keep them this time</button></p>
            : <button type="button" className="btn ghost" onClick={resetEntries}>Clear the entries</button>)}
          {show.winner && <button type="button" className="btn ghost" onClick={() => setShow(s => ({ ...s, winner: null }))}>Hide the winner banner</button>}
          <div className="gw-tools">
            <button type="button" className={`gw-switch ${show.visible ? 'on' : ''}`} role="switch" aria-checked={show.visible} onClick={() => setShow(s => ({ ...s, visible: !s.visible }))}>
              <span /> {show.visible ? 'Showing on stream' : 'Hidden from stream'}
            </button>
            <div className="row-gap">
              <button type="button" className="btn ghost small" onClick={() => setPanel('announce')}>🎉 Announce a winner</button>
              <button type="button" className="btn ghost small" onClick={() => setPanel('winners')}>Winners{winners.length ? ` · ${winners.length}` : ''}</button>
              <button type="button" className="btn ghost small" onClick={() => setPanel('stream')}>Stream setup</button>
            </div>
          </div>
        </div>

        <div className="stack">
          <div className="card stack">
            <div className="row-between"><h2>Tonight's giveaways</h2><div className="row-gap">{show.setupId && <button type="button" className="btn ghost small" disabled={open || busy} onClick={() => { if (!e.people.length || show.done || e.practice || confirm('Start a new one? It clears the entries you have now.')) newSetup() }}>+ Another</button>}<button type="button" className="btn ghost small" disabled={!show.prize.trim()} onClick={() => { saveSetup(); toast('Saved to tonight’s list', { kind: 'ok' }) }}>{show.lineup.some(l => l.id === show.setupId && !l.doneAt) ? 'Save changes' : 'Add this one'}</button></div></div>
            {show.lineup.length ? (
              <ul className="gw-list gw-lineup">
                {show.lineup.map(l => (
                  <li key={l.id} className={l.id === show.setupId ? 'won' : ''}>
                    <span aria-hidden="true">{GAMES.find(g => g.id === l.game)?.emoji}</span>
                    <div className="grow gw-who"><b>{l.prize || l.title}</b><span className="gw-odds">{l.doneAt ? `Done · ${l.winner}` : GAMES.find(g => g.id === l.game)?.name}</span></div>
                    {!l.doneAt && l.id !== show.setupId && <button type="button" className="btn gold small" disabled={open || busy} onClick={() => { if (!e.people.length || show.done || e.practice || confirm('Load this giveaway? It clears the entries you have now.')) loadSetup(l.id) }}>Load</button>}
                    <button type="button" className="icon-btn gw-x" aria-label={`Remove ${l.prize || l.title}`} onClick={() => removeSetup(l.id)}>×</button>
                  </li>
                ))}
              </ul>
            ) : <p className="muted small">Running more than one tonight? Set each one up below and tap Add this one. When one is done, the next is ready to go.</p>}
          </div>

          <div className="card stack">
            <h2>What are we giving away?</h2>
            {shop && can(shop.plan, 'inventory') && (
              <form className="gw-add" onSubmit={findPrize}>
                <label className="grow">Prize from your stock<input inputMode="numeric" value={prizeNum} maxLength={5} onChange={ev => setPrizeNum(ev.target.value)} placeholder="Live #, like 4821" autoComplete="off" /></label>
                <button className="btn primary" type="submit" disabled={finding || !prizeNum.trim()}>{finding ? 'Looking…' : 'Use it'}</button>
              </form>
            )}
            {show.item && <p className="gw-item">{show.item.photo && <img src={show.item.photo} alt="" />}<span className="grow">Live # {showLive(show.item.live_number)} is the prize</span><button type="button" className="link-btn" onClick={() => setShow(s => ({ ...s, item: null, prize: '' }))}>Take it off</button></p>}
            <div className="row2">
              <label>Headline<input value={show.title} maxLength={40} onChange={e => setShow(s => ({ ...s, title: e.target.value }))} placeholder="Giveaway time!" /></label>
              <label>Prize<input value={show.prize} maxLength={60} onChange={e => setShow(s => ({ ...s, prize: e.target.value }))} placeholder="Designer tote" /></label>
            </div>
          </div>

          {show.game === 'wheel' && (
            <div className="seg gw-source" role="group" aria-label="Who goes on the wheel">{([['comments', 'Viewers comment'], ['slots', 'My own list']] as const).map(([k, label]) => <button key={k} type="button" disabled={open || busy} className={show.wheel.source === k ? 'on' : ''} onClick={() => setShow(s => ({ ...s, done: null, wheel: { ...s.wheel, source: k, spin: null } }))}>{label}</button>)}</div>
          )}

          {comments && (
            <div className="card stack">
              <div className="row-between"><h2>How viewers get in</h2><span className="muted small">{e.people.length} in</span></div>
              {e.kind === 'number'
                ? <p className="muted small">Viewers comment one number from {Math.min(show.number.min, show.number.max)} to {Math.max(show.number.min, show.number.max)}. Their first number counts. While entries are open, a plain number is a guess, never a claim.</p>
                : <label>Word to comment<input value={e.word} disabled={open} maxLength={16} onChange={ev => setShow(s => ({ ...s, entry: { ...s.entry, word: cleanWord(ev.target.value) } }))} placeholder="ENTER" />{badWord && <span className="danger-text small">{badWord}</span>}</label>}
              {show.game === 'first' && <label>How many people get it?<input type="number" inputMode="numeric" min={1} max={50} disabled={open} value={show.first.count} onChange={ev => setShow(s => ({ ...s, first: { count: Math.max(1, Math.min(50, Math.floor(Number(ev.target.value)) || 1)) } }))} /></label>}
              <span className="eyebrow">Close entries</span>
              <div className="chips">{[0, 1, 2, 5, 10].map(m => <button key={m} type="button" disabled={open} className={`chip ${e.minutes === m ? 'on' : ''}`} onClick={() => setShow(s => ({ ...s, entry: { ...s.entry, minutes: m } }))}>{m ? `After ${m} min` : 'When I tap'}</button>)}</div>
              <button type="button" className={`gw-switch ${show.autoReset ? 'on' : ''}`} role="switch" aria-checked={show.autoReset} onClick={() => setShow(s => ({ ...s, autoReset: !s.autoReset }))}><span /> Clear entries after each winner</button>
              {!embed && <p className="gw-note">Entries come from your live's comments. On the night, open this from <b>On Air</b> (Run a giveaway), or keep your comment bot on.</p>}
              {hidden > 0 && <p className="gw-note">Facebook is hiding {hidden === 1 ? 'a name' : `${hidden} names`}, so they show as “Shopper 1”, “Shopper 2”. The app can't tell if one of them got in twice. This stops once Meta approves the app. Until then, find the winner by their comment on your Page.</p>}
              {e.people.length > 0 && (
                <ul className="gw-list gw-people">
                  {e.people.slice(-100).reverse().map(p => (
                    <li key={p.id} className={show.done?.names.includes(p.name) ? 'won' : ''}>
                      <div className="grow gw-who"><b>{p.name}</b><span className="gw-odds">{p.guess != null ? `Guessed ${p.guess} · ` : ''}{when(p.at)}{p.commentId ? '' : ' · added by you'}</span></div>
                      {!show.done && !busy && <button type="button" className="icon-btn gw-x" aria-label={`Remove ${p.name}`} onClick={() => removePerson(p.id)}>×</button>}
                    </li>
                  ))}
                </ul>
              )}
              {e.people.length > 100 && <p className="muted small">Showing the newest 100. All {e.people.length} are in.</p>}
              {open && (
                <details className="gw-paste">
                  <summary>Add someone by hand</summary>
                  <form className="gw-add" onSubmit={ev => { ev.preventDefault(); const g = e.kind === 'number' ? Number(hand.guess) : undefined; addByHand(hand.name, g); setHand({ name: '', guess: '' }) }}>
                    <label className="grow">Name<input value={hand.name} maxLength={40} onChange={ev => setHand(h => ({ ...h, name: ev.target.value }))} autoComplete="off" /></label>
                    {e.kind === 'number' && <label>Number<input type="number" inputMode="numeric" min={Math.min(show.number.min, show.number.max)} max={Math.max(show.number.min, show.number.max)} value={hand.guess} onChange={ev => setHand(h => ({ ...h, guess: ev.target.value }))} required /></label>}
                    <button className="btn primary" type="submit" disabled={!hand.name.trim()}>Add</button>
                  </form>
                </details>
              )}
              <details className="gw-paste">
                <summary>Giveaway rules viewers can read</summary>
                <p className="muted small">These show on your room rules page while this giveaway is up. Check them against the rules in your state.</p>
                <label>Run by<input value={show.rules.host} maxLength={80} onChange={ev => setShow(s => ({ ...s, rules: { ...s.rules, host: ev.target.value } }))} /></label>
                <label>Who can enter<input value={show.rules.who} maxLength={160} onChange={ev => setShow(s => ({ ...s, rules: { ...s.rules, who: ev.target.value } }))} /></label>
                <label>How the winner claims it<textarea rows={2} value={show.rules.claim} maxLength={240} onChange={ev => setShow(s => ({ ...s, rules: { ...s.rules, claim: ev.target.value } }))} /></label>
                {entryRules && <ol className="gw-rules">{entryRules.lines.map((l, i) => <li key={i}>{l}</li>)}</ol>}
              </details>
            </div>
          )}

          {show.game === 'wheel' && !comments && (
            <div className="card stack">
              <div className="row-between"><h2>Who's on the wheel</h2><span className="muted small">{entrants.length} people · {total} slots</span></div>
              <form className="gw-add" onSubmit={addEntrant}>
                <label className="grow">Name<input ref={nameRef} value={name} onChange={e => setName(e.target.value)} placeholder="Tasha B." autoComplete="off" /></label>
                <label>Slots bought
                  <div className="gw-stepper">
                    <button type="button" aria-label="One less" onClick={() => setSlots(n => Math.max(1, n - 1))}>−</button>
                    <input type="number" inputMode="numeric" min={1} max={999} value={slots} onChange={e => setSlots(Math.max(1, Math.min(999, Number(e.target.value) || 1)))} />
                    <button type="button" aria-label="One more" onClick={() => setSlots(n => Math.min(999, n + 1))}>+</button>
                  </div>
                </label>
                <button className="btn primary" type="submit" disabled={!name.trim()}>Add</button>
              </form>
              {entrants.length > 0 ? (
                <ul className="gw-list">
                  {entrants.map(e => (
                    <li key={e.id} className={spin?.winnerId === e.id && !busy ? 'won' : ''}>
                      <i style={{ background: colors.get(e.id) ?? WHEEL_COLORS[0] }} aria-hidden="true" />
                      <div className="grow gw-who"><b>{e.name}</b><span className="gw-odds">{pct(e.slots, total)} chance</span></div>
                      <div className="gw-stepper small">
                        <button type="button" aria-label={`One less slot for ${e.name}`} onClick={() => changeSlots(e.id, -1)} disabled={busy}>−</button>
                        <span>{e.slots}</span>
                        <button type="button" aria-label={`One more slot for ${e.name}`} onClick={() => changeSlots(e.id, 1)} disabled={busy}>+</button>
                      </div>
                      <button type="button" className="icon-btn gw-x" aria-label={`Remove ${e.name}`} onClick={() => removeEntrant(e.id)} disabled={busy}>×</button>
                    </li>
                  ))}
                </ul>
              ) : <p className="muted">Nobody yet. Add each buyer and how many slots they bought. 3 slots = 3 times the room on the wheel.</p>}
              <details className="gw-paste">
                <summary>Paste a whole list at once</summary>
                <p className="muted small">One person per line, name then slots. Like <code>Tasha 3</code> or <code>Mary Ann, 2</code>. A name with no number gets 1 slot. Same name twice? We add them up.</p>
                <textarea rows={5} value={paste} onChange={e => setPaste(e.target.value)} placeholder={'Tasha 3\nMary Ann, 2\nDee x5'} />
                <button type="button" className="btn gold small" disabled={!paste.trim()} onClick={() => { setShow(s => ({ ...s, wheel: { ...s.wheel, entrants: parseEntrants(paste, s.wheel.entrants) } })); setPaste(''); toast('Added to the wheel', { kind: 'ok' }) }}>Add to the wheel</button>
              </details>
              {entrants.length > 0 && <button type="button" className="link-btn danger-text" onClick={() => { if (confirm('Clear everyone off the wheel?')) setShow(s => ({ ...s, done: null, wheel: { ...s.wheel, entrants: [], spin: null } })) }}>Start a new wheel (clears everyone)</button>}
            </div>
          )}

          {show.game === 'number' && (
            <div className="card stack">
              <h2>Number range</h2>
              <p className="muted small">The app draws one number at random and finds the closest guess for you. Two just as close? The one who commented first wins.</p>
              <div className="row2">
                <label>From<input type="number" inputMode="numeric" disabled={open} value={show.number.min} onChange={e => setShow(s => ({ ...s, number: { ...s.number, min: Math.floor(Number(e.target.value) || 0) } }))} /></label>
                <label>To<input type="number" inputMode="numeric" disabled={open} value={show.number.max} onChange={e => setShow(s => ({ ...s, number: { ...s.number, max: Math.floor(Number(e.target.value) || 0) } }))} /></label>
              </div>
              <div className="chips">{[[1, 10], [1, 50], [1, 100], [1, 500]].map(([a, b]) => <button key={b} type="button" disabled={open} className={`chip ${show.number.min === a && show.number.max === b ? 'on' : ''}`} onClick={() => setShow(s => ({ ...s, number: { ...s.number, min: a, max: b } }))}>{a} to {b}</button>)}</div>
            </div>
          )}

          {show.game === 'countdown' && (
            <div className="card stack">
              <h2>Countdown</h2>
              <label>Message on screen<input value={cd.message} maxLength={60} onChange={e => setShow(s => ({ ...s, countdown: { ...s.countdown, message: e.target.value } }))} /></label>
              <div className="chips">{['Comment ENTER to get in!', 'Last call for slots!', 'Flash sale ends in…', 'Last call to join the wheel!'].map(m => <button key={m} type="button" className={`chip ${cd.message === m ? 'on' : ''}`} onClick={() => setShow(s => ({ ...s, countdown: { ...s.countdown, message: m } }))}>{m}</button>)}</div>
              <span className="eyebrow">How long</span>
              <div className="chips">{[30, 60, 120, 300, 600].map(sec => <button key={sec} type="button" className={`chip ${cd.seconds === sec ? 'on' : ''}`} disabled={running} onClick={() => resetTimer(sec)}>{sec < 60 ? `${sec} sec` : `${sec / 60} min`}</button>)}</div>
              <div className="row-gap">
                <button type="button" className="btn ghost" onClick={() => addTime(30)}>+30 seconds</button>
                <button type="button" className="btn ghost" onClick={() => resetTimer()}>Reset</button>
              </div>
            </div>
          )}

          {show.game === 'boxes' && (
            <div className="card stack">
              <h2>Mystery boxes</h2>
              <p className="muted small">Write the prizes, one per line. We shuffle them into the boxes in secret. A buyer calls a number, you tap that box, and it opens on screen. Only you can see what's inside before it opens.</p>
              <label>Prizes<textarea rows={5} value={show.boxes.prizes} onChange={e => setShow(s => ({ ...s, boxes: { ...s.boxes, prizes: e.target.value, deck: [] } }))} /></label>
              <span className="eyebrow">How many boxes</span>
              <div className="chips">{[4, 6, 9, 12, 16].map(n => <button key={n} type="button" className={`chip ${show.boxes.count === n ? 'on' : ''}`} onClick={() => newBoxes(n)}>{n}</button>)}</div>
              <p className="muted small">More boxes than prizes? The extra boxes get your last prize line, so end the list with "Try again" or a small treat.</p>
            </div>
          )}

        </div>
      </div>

      <Sheet open={panel === 'announce'} onClose={() => setPanel(null)} title="Announce a winner">
          <form className="stack" onSubmit={e => { sendWinner(e); setPanel(null) }}>
            <p className="muted small">Pops a big "We have a winner!" banner with confetti for 30 seconds. Use it for the closest number, a box prize, or the first comment.</p>
            <div className="row2">
              <label>Winner's name<input value={announce.name} onChange={e => setAnnounce(a => ({ ...a, name: e.target.value }))} placeholder="Keisha M." /></label>
              <label>Note (optional)<input value={announce.detail} onChange={e => setAnnounce(a => ({ ...a, detail: e.target.value }))} placeholder={show.prize ? `Wins ${show.prize}` : 'Wins a free bag!'} /></label>
            </div>
            <button className="btn primary" type="submit" disabled={!announce.name.trim()}>🎉 Show the winner</button>
          </form>
      </Sheet>

      <Sheet open={panel === 'stream'} onClose={() => setPanel(null)} title="Stream setup" wide>
          <div className="stack">
            <div className="row-between">
              <span className="muted small">Turn it on when you want the giveaway on your video.</span>
              <button type="button" className={`gw-switch ${show.visible ? 'on' : ''}`} role="switch" aria-checked={show.visible} onClick={() => setShow(s => ({ ...s, visible: !s.visible }))}>
                <span /> {show.visible ? 'Showing on stream' : 'Hidden from stream'}
              </button>
            </div>
            <div className="row-gap">
              <span className="muted small">Pop up in the</span>
              <div className="seg">{(['middle', 'corner'] as const).map(p => <button key={p} type="button" className={show.spot === p ? 'on' : ''} onClick={() => setShow(s => ({ ...s, spot: p }))}>{p === 'middle' ? 'Middle' : 'Top corner'}</button>)}</div>
            </div>
            <ol className="plain-steps">
              <li><b>Sharing your screen or holding up a tablet?</b> Tap <b>Full screen</b>. Everything gets big and bright, and the spin button stays at the bottom.</li>
              <li><b>Streaming with OBS, Streamlabs or Prism?</b> Add your overlay link once (below). The giveaway pops up on your video whenever "Showing on stream" is on.</li>
            </ol>
            {overlayUrl ? (
              <div className="stack tight-gap">
                <div className="key-row"><span className="key-label">Overlay link</span><code className="key-value">{overlayUrl}</code><button type="button" className="btn gold small" onClick={() => copy(overlayUrl, 'Overlay link')}>Copy</button></div>
                <div className="key-row"><span className="key-label">Giveaway only</span><code className="key-value">{overlayUrl}/giveaway</code><button type="button" className="btn ghost small" onClick={() => copy(`${overlayUrl}/giveaway`, 'Giveaway link')}>Copy</button></div>
                <p className="muted small">The first link also shows your product card, so if it's already in your app you're done. In Prism, add the <b>Giveaway only</b> link as a second Web widget and stretch it over the whole screen. In OBS or Streamlabs, add a Browser source at 1280 × 720. Keep these links private.</p>
              </div>
            ) : <p className="muted small">Your overlay link shows up here once you're signed in and online.</p>}
            {synced === false && <p className="gw-note">Stream popups need a one-time setup step from your admin (database update 015). Full screen works right now.</p>}
          </div>
      </Sheet>

      <Sheet open={panel === 'winners'} onClose={() => setPanel(null)} title="Winners">
          <div className="stack">
            <div className="row-between">
              <span className="muted small">{winners.length} winner{winners.length === 1 ? '' : 's'} on this device</span>
              {winners.length > 0 && <div className="row-gap">
                <button type="button" className="btn ghost small" onClick={() => copy(winners.map(w => `${when(w.at)}  ${w.name}  (${w.game}${w.prize ? `, ${w.prize}` : ''})`).join('\n'), 'Winners list')}>Copy list</button>
                <button type="button" className="link-btn" onClick={() => { if (confirm('Clear the winners list on this device?')) clearWinners() }}>Clear</button>
              </div>}
            </div>
            {winners.length ? (
              <ul className="gw-winners">{winners.slice(0, 20).map((w, i) => <li key={`${w.at}-${i}`}><span className="muted small">{when(w.at)}</span><b>{w.name}</b><span className="muted small">{w.game}{w.prize ? ` · ${w.prize}` : ''}{w.live_number ? ` · #${showLive(w.live_number)}` : ''}{w.entries ? ` · ${w.entries} in` : ''}{w.commentId && <> · <a href={`https://www.facebook.com/${w.commentId}`} target="_blank" rel="noreferrer">Their comment</a></>}</span></li>)}</ul>
            ) : <p className="muted small">Winners land here automatically so you can message them and ship their prize.</p>}
          </div>
      </Sheet>

      {full && createPortal(
        <div className="gw-fullscreen" ref={fullRef}>
          <GiveawayStage show={view} variant="full" sound={sound} onSpin={show.game === 'wheel' && !busy && ready && !show.done && entrants.length ? spinNow : undefined} onOpenBox={show.game === 'boxes' ? openBox : undefined} />
          <div className="gw-full-bar">
            {mainAction(true)}
            {won && entrants.length > 1 && <button type="button" className="btn glass" onClick={() => drawAgain()}>Take winner off, {show.game === 'wheel' ? 'spin' : 'draw'} again</button>}
            <button type="button" className="btn glass" onClick={() => setFull(false)}>Exit full screen</button>
          </div>
        </div>, document.body,
      )}
    </div>
  )
}
