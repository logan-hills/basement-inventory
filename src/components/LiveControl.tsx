import { useEffect, useMemo, useState, type ReactNode } from 'react'
import Sheet from './Sheet'
import StreamBanner from './StreamBanner'
import Giveaways from '../pages/Giveaways'
import LiveBot from '../pages/LiveBot'
import { addLiveComments, liveComments, onLiveComments, type LiveComment } from '../lib/liveComments'
import { listenToSlot } from '../lib/fbcomments'
import { useSession } from '../lib/session'
import { loadStreamCard, setRoomRules } from '../lib/streamBanner'
import { DEFAULT_BOT_RULES, parseComment, type BotRules } from '../lib/livebot'
import type { LiveBotEngine } from '../lib/botEngine'
import { showLive } from '../lib/liveNumbers'
import { money } from '../lib/data'
import { useGiveaway } from '../lib/giveawayStore'
import { isOpen } from '../lib/giveaway'

/** On a live with no bot, any number up to 4 digits counts as a Live # when we mark which comments look like claims. */
const looksLikeClaim = (text: string, rules: BotRules) =>
  parseComment(text, rules, new Set((text.match(/\d{1,4}/g) ?? []).map(n => n.padStart(4, '0')))).kind === 'claim'

/**
 * The seller's live control panel on a booked Shared Page slot: the comment bot, the product banner and room rules
 * for the stream (type the next Live # and press Enter), and the Facebook comments in real time.
 * It shows the same bot as the comment bot screen, so turning it on here or there is the same thing.
 */
export default function LiveControl({ slotId, liveId, active, bot, hasBot, onActivate, onCancel, waiting, opening, children }: {
  slotId: string; liveId: string | null; active: boolean
  /** This live's comment bot (null when the slot isn't tied to one of your lives yet, or the plan has no bot). */
  bot: LiveBotEngine | null
  /** The plan comes with the comment bot. */
  hasBot: boolean
  /** Turns the bot on now, or as soon as the video reaches Facebook. `waiting` is that second case; `onCancel` calls it off. */
  onActivate: () => void
  onCancel: () => void
  waiting: boolean
  opening?: boolean
  /** Your camera: it leads the main column. */
  children?: ReactNode
}) {
  const { shop, settings } = useSession()
  const [comments, setComments] = useState<LiveComment[]>(liveComments())
  const [gift, setGift] = useState(false)
  const [note, setNote] = useState('')
  const round = useGiveaway().entry
  const shopId = shop?.id
  const rules = useMemo<BotRules>(() => ({ ...DEFAULT_BOT_RULES, ...(settings.botRules ?? {}) }), [settings.botRules])
  useEffect(() => { setComments(liveComments()); return onLiveComments(setComments) }, [])

  // The bot reads the comments when there is one (on or off). Without it, this screen reads them itself.
  const alone = !bot
  useEffect(() => {
    if (!active || !alone) return
    let lastPop = 0
    return listenToSlot(slotId, cs => {
      // Someone typed RULES: pop the rules note open on the video for everyone (at most once a minute).
      if (shopId && cs.some(c => /^\W*rules?\W*$/i.test(c.text) && Date.now() - Date.parse(c.at) < 60000) && Date.now() - lastPop > 60000) {
        lastPop = Date.now()
        loadStreamCard(shopId).then(({ rules: r }) => { if (r?.on && r.lines?.length) return setRoomRules(shopId, { ...r, openAt: new Date().toISOString() }) }).catch(() => null)
      }
      addLiveComments(cs.map(c => ({ id: c.id, name: c.fromName, text: c.text, at: c.at, fromId: c.fromId, claim: looksLikeClaim(c.text, rules) })))
    }, (s, detail) => setNote(s === 'error' ? `Facebook isn’t sending comments right now: ${detail ?? 'no answer'}` : ''))
  }, [active, alone, slotId, shopId, rules])

  const won = bot ? [...bot.allocation().values()].filter(a => a.won > 0) : []
  const claimed = new Map<string, number>()
  for (const a of won) claimed.set(a.claim.live_number, (claimed.get(a.claim.live_number) ?? 0) + a.won)
  const trouble = note || (bot?.state.mode === 'idle' && bot.state.watchErr ? `Facebook isn’t sending comments right now: ${bot.state.watchErr}` : '')

  return (
    <div className="live-control">
      <div className="live-control-main">
        {children}
        <StreamBanner liveId={liveId} claimed={claimed} />
        <div className="card row-between live-gift">
          <span><b>🎁 Giveaway</b> <span className="muted small">{isOpen(round) ? `${round.practice ? 'Practice entries' : 'Entries'} are open. ${round.people.length} in so far.` : 'Wheel, name draw, lucky number, freebies and more, right on your video.'}</span></span>
          <button className="btn outline-gold" onClick={() => setGift(true)}>{isOpen(round) ? 'Back to the giveaway' : 'Run a giveaway'}</button>
        </div>
        {bot && liveId && <div className="card live-claims-card"><LiveBot embed={{ liveId, slotId }} /></div>}
      </div>
      <div className="live-control-side">
        {hasBot && <BotPanel bot={bot} won={won} onActivate={onActivate} onCancel={onCancel} waiting={waiting} opening={!!opening} />}
        <div className="card stack">
          <div className="row-between"><h2>💬 Live comments</h2>{comments.length > 0 && <span className="muted small">{comments.length}</span>}</div>
          {trouble && <p className="muted small">{trouble}</p>}
          {!active && <p className="muted small">Comments show here as soon as your test or your live reaches Facebook, even with the bot off.</p>}
          {active && !trouble && !comments.length && <p className="muted small">No comments yet. They pop up here the moment someone types.</p>}
          <div className="comment-feed" aria-live="polite">
            {[...comments].reverse().map(c => (
              <div key={c.id} className={`comment ${c.claim ? 'claim' : ''}`}>
                <b>{c.name}</b> <span>{c.text}</span> <time className="muted small">{new Date(c.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</time>
              </div>
            ))}
          </div>
        </div>
      </div>
      <Sheet open={gift} onClose={() => setGift(false)} title="🎁 Giveaway" wide><Giveaways embed /></Sheet>
    </div>
  )
}

/** The comment bot, right on the On Air screen: turn it on, and see who got what without leaving your camera. */
function BotPanel({ bot, won, onActivate, onCancel, waiting, opening }: { bot: LiveBotEngine | null; won: { claim: { id: string; buyer_name: string; live_number: string; commented_at: string }; won: number }[]; onActivate: () => void; onCancel: () => void; waiting: boolean; opening: boolean }) {
  const on = bot?.state.mode === 'facebook'
  const ready = !!bot?.slotReadable
  const trouble = on && bot.state.status?.s === 'error' ? bot.state.status.detail ?? 'Facebook didn’t answer' : ''
  const sales = bot ? won.reduce((s, a) => s + a.won * (bot.state.products.get(a.claim.live_number)?.price ?? 0), 0) : 0
  const last = [...won].sort((a, b) => b.claim.commented_at.localeCompare(a.claim.commented_at)).slice(0, 4)
  return (
    <div className={`card stack bot-connect ${on ? 'on-air' : ''}`}>
      <div className="row-between">
        <b className="big-text">🤖 Your comment bot</b>
        <span className={`bot-status ${on ? 'facebook' : 'idle'}`}><span className="bot-dot" />{on ? (trouble ? 'On, having trouble' : 'On') : waiting ? (ready ? 'Turning on…' : 'Waiting for your live') : 'Off'}</span>
      </div>
      <span className="muted">{on ? 'It’s counting claims right here, and keeps going on any screen you open.'
        : waiting ? 'You’re set. The bot turns itself on the moment your test or your live reaches Facebook. Keep this screen open.'
        : ready ? 'Turn it on and it reads every comment on this live and gives each claim to the first person in line. You stay right here with your camera.'
        : 'Tap Activate bot any time. If you’re not on Facebook yet, it waits and turns itself on when your live starts.'}</span>
      {trouble && <p className="danger-text small">Facebook isn’t answering: {trouble}. The bot keeps trying and catches up on every comment.</p>}
      {on && bot.state.replyErr && <p className="muted small">Replies under claims aren’t posting yet: {bot.state.replyErr}. The bot still counts every claim.</p>}
      {bot?.state.connectErr && <p className="danger-text small">{bot.state.connectErr}</p>}
      {(on || won.length > 0) && (
        <div className="bot-stats">
          <div className="stat"><span>🛍️ Claimed</span><b>{won.reduce((s, a) => s + a.won, 0)}</b></div>
          <div className="stat"><span>💰 Sales so far</span><b className="gold">{money(sales)}</b></div>
        </div>
      )}
      {last.map(a => <span key={a.claim.id} className="small"><b className="gold">#{showLive(a.claim.live_number)}</b> {a.claim.buyer_name}{a.won > 1 ? ` ×${a.won}` : ''}</span>)}
      <div className="row-gap">
        {!on && !waiting && <button className="btn gold" disabled={opening} onClick={onActivate}>{opening ? 'One moment…' : '🤖 Activate bot'}</button>}
        {!on && waiting && <button className="btn ghost" onClick={onCancel}>Don’t turn it on</button>}
        {bot && <button className="btn outline-gold" onClick={() => document.querySelector('.live-claims')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>Claims and buyers</button>}
        {on && <button className="btn ghost" onClick={() => bot.stop()}>Turn bot off</button>}
      </div>
    </div>
  )
}
