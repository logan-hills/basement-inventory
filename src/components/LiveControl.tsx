import { useEffect, useMemo, useState } from 'react'
import StreamBanner from './StreamBanner'
import { addLiveComments, liveComments, onLiveComments, type LiveComment } from '../lib/liveComments'
import { listenToSlot } from '../lib/fbcomments'
import { useSession } from '../lib/session'
import { useToast } from '../lib/toast'
import { loadStreamCard, setRoomRules } from '../lib/streamBanner'
import { DEFAULT_BOT_RULES, parseComment, type BotRules } from '../lib/livebot'
import type { LiveBotEngine } from '../lib/botEngine'
import { showLive } from '../lib/liveNumbers'
import { money } from '../lib/data'

/** On a live with no bot, any number up to 4 digits counts as a Live # when we mark which comments look like claims. */
const looksLikeClaim = (text: string, rules: BotRules) =>
  parseComment(text, rules, new Set((text.match(/\d{1,4}/g) ?? []).map(n => n.padStart(4, '0')))).kind === 'claim'

/**
 * The seller's live control panel on a booked Shared Page slot: the comment bot, the product banner and room rules
 * for the stream (type the next Live # and press Enter), and the Facebook comments in real time.
 * It shows the same bot as the comment bot screen, so turning it on here or there is the same thing.
 */
export default function LiveControl({ slotId, liveId, active, bot, onOpenBot, opening }: {
  slotId: string; liveId: string | null; active: boolean
  /** This live's comment bot (null when the slot isn't tied to one of your lives yet, or the plan has no bot). */
  bot: LiveBotEngine | null
  /** Opens the bot (making the live first if the slot has none). Missing when the plan has no bot. */
  onOpenBot?: () => void
  opening?: boolean
}) {
  const { shop, settings } = useSession()
  const [comments, setComments] = useState<LiveComment[]>(liveComments())
  const [note, setNote] = useState('')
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
      addLiveComments(cs.map(c => ({ id: c.id, name: c.fromName, text: c.text, at: c.at, claim: looksLikeClaim(c.text, rules) })))
    }, (s, detail) => setNote(s === 'error' ? `Facebook isn’t sending comments right now: ${detail ?? 'no answer'}` : ''))
  }, [active, alone, slotId, shopId, rules])

  const won = bot ? [...bot.allocation().values()].filter(a => a.won > 0) : []
  const claimed = new Map<string, number>()
  for (const a of won) claimed.set(a.claim.live_number, (claimed.get(a.claim.live_number) ?? 0) + a.won)
  const trouble = note || (bot?.state.mode === 'idle' && bot.state.watchErr ? `Facebook isn’t sending comments right now: ${bot.state.watchErr}` : '')

  return (
    <div className="live-control">
      <StreamBanner liveId={liveId} claimed={claimed} />
      <div className="live-control-side">
        {onOpenBot && <BotPanel bot={bot} won={won} onOpen={onOpenBot} opening={!!opening} />}
        <div className="card stack">
          <h2>Live comments</h2>
          {trouble && <p className="muted small">{trouble}</p>}
          {!active && <p className="muted small">Comments appear here while you are live.</p>}
          <div className="comment-feed" aria-live="polite">
            {[...comments].reverse().map(c => (
              <div key={c.id} className={`comment ${c.claim ? 'claim' : ''}`}>
                <b>{c.name}</b> <span>{c.text}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}

/** The comment bot, right on the On Air screen: turn it on, and see who got what without leaving your camera. */
function BotPanel({ bot, won, onOpen, opening }: { bot: LiveBotEngine | null; won: { claim: { id: string; buyer_name: string; live_number: string; commented_at: string }; won: number }[]; onOpen: () => void; opening: boolean }) {
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  const on = bot?.state.mode === 'facebook'
  const ready = !!bot?.slotReadable
  const trouble = on && bot.state.status?.s === 'error' ? bot.state.status.detail ?? 'Facebook didn’t answer' : ''
  const sales = bot ? won.reduce((s, a) => s + a.won * (bot.state.products.get(a.claim.live_number)?.price ?? 0), 0) : 0
  const last = [...won].sort((a, b) => b.claim.commented_at.localeCompare(a.claim.commented_at)).slice(0, 4)
  async function turnOn() {
    if (!bot) return
    setBusy(true)
    try { await bot.start() } catch (e: any) { toast(e?.message ?? String(e), { kind: 'bad' }) } finally { setBusy(false) }
  }
  return (
    <div className={`card stack bot-connect ${on ? 'on-air' : ''}`}>
      <div className="row-between">
        <b className="big-text">🤖 Your comment bot</b>
        <span className={`bot-status ${on ? 'facebook' : 'idle'}`}><span className="bot-dot" />{on ? (trouble ? 'On, having trouble' : 'On') : 'Off'}</span>
      </div>
      <span className="muted">{on ? 'It’s counting claims right here, and keeps going on any screen you open.'
        : ready ? 'Turn it on and it reads every comment on this live and gives each claim to the first person in line. You stay right here with your camera.'
        : 'It can turn on as soon as your test or your live reaches Facebook. You can open it and practice any time before then.'}</span>
      {trouble && <p className="danger-text small">Facebook isn’t answering: {trouble}. The bot keeps trying and catches up on every comment.</p>}
      {bot?.state.connectErr && <p className="danger-text small">{bot.state.connectErr}</p>}
      {(on || won.length > 0) && (
        <div className="bot-stats">
          <div className="stat"><span>🛍️ Claimed</span><b>{won.reduce((s, a) => s + a.won, 0)}</b></div>
          <div className="stat"><span>💰 Sales so far</span><b className="gold">{money(sales)}</b></div>
        </div>
      )}
      {last.map(a => <span key={a.claim.id} className="small"><b className="gold">#{showLive(a.claim.live_number)}</b> {a.claim.buyer_name}{a.won > 1 ? ` ×${a.won}` : ''}</span>)}
      <div className="row-gap">
        {ready && !on && <button className="btn gold" disabled={busy} onClick={turnOn}>{busy ? 'Turning on…' : '🤖 Activate bot'}</button>}
        <button className={`btn ${ready && !on ? 'ghost' : 'outline-gold'}`} disabled={opening} onClick={onOpen}>{opening ? 'Opening…' : 'Open the bot'}</button>
        {on && <button className="btn ghost" onClick={() => bot.stop()}>Turn bot off</button>}
      </div>
    </div>
  )
}
