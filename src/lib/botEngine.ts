import { useEffect, useMemo, useState } from 'react'
import { supabase } from './supabase'
import { selectAll } from './selectAll'
import { feedbackOk } from './feedback'
import { recomputeOrderTotal } from './orders'
import { loadLive, liveEnd, type Live } from './lives'
import { loadLiveProducts, type Product } from './liveStock'
import { showLive } from './liveNumbers'
import { can, PLAN_NAMES } from './plan'
import { useSession, type Shop } from './session'
import { findPageLives, getPageToken, listenToComments, listenToSlot, parseVideoId, readAllComments, type PageLive, type StreamStatus } from './fbcomments'
import { loadSlot, SLOT_FIELDS, type Slot } from './stage'
import { loadStreamCard, setRoomRules } from './streamBanner'
import { dropPracticeComments, addLiveComments } from './liveComments'
import {
  allocate, alreadyCounted, applyComment, availability, buyerKey, commentOf, DEFAULT_BOT_RULES, movedUp, parseComment, practiceComments,
  type Allocation, type BotComment, type BotRules, type Claim, type Parsed,
} from './livebot'

/**
 * The comment bot itself. It lives outside React on purpose, like the camera (lib/studio): once it's on, it keeps
 * reading comments while the seller is On Air, looking up stock, or on any other screen. Only "Turn bot off",
 * signing out, or closing NovaScan stops it, and if the page reloads mid-live it turns itself back on.
 * The comment bot screen, On Air and the bar at the top all show this same bot, so they always agree.
 */

export type FeedRow = { c: BotComment; parsed: Parsed; note: string }
export type BotState = {
  live: Live | null | undefined
  products: Map<string, Product>
  claims: Claim[]
  feed: FeedRow[]
  mode: 'idle' | 'facebook' | 'practice'
  status: { s: StreamStatus; detail?: string } | null
  /** The booked Shared Page time this live runs in. */
  slot: Slot | null
  /** A host live on the Page without a booked time. */
  pageLive: PageLive | null
  replayEnded: boolean
  connectErr: string
  watchErr: string
  replyErr: string | null
}

const CLAIM_SELECT = 'id,live_number,variant_id,buyer_fb_id,buyer_name,qty,state,commented_at,created_at,comment_text,comment_id,source,order_id,passed_at,pass_text'
const loadClaims = (liveId: string) => selectAll<Claim>((from, to) =>
  supabase.from('live_claims').select(CLAIM_SELECT).eq('live_id', liveId).order('commented_at').order('created_at').order('id').range(from, to))

const ON_KEY = 'nova-bot-on'
/** After the live, a bot watching the replay from another screen rests after this long. */
const REPLAY_REST_MS = 30 * 60000

/** A buyer passed on a piece that's already on their order. Takes it off, if it isn't picked yet. False = check by hand. */
async function releaseFromOrder(claim: Claim): Promise<boolean> {
  if (!claim.order_id) return true
  const { data: o } = await supabase.from('orders').select('id,status').eq('id', claim.order_id).maybeSingle()
  if (!o || !['open', 'picking'].includes(o.status)) return false
  // By the item itself when we know it: its Live # may have changed since the order was made.
  const own = supabase.from('order_lines').select('id,qty,picked').eq('order_id', o.id)
  const { data: lines } = await (claim.variant_id ? own.eq('variant_id', claim.variant_id) : own.eq('live_number', claim.live_number)).order('created_at', { ascending: false })
  const free = ((lines ?? []) as { id: string; qty: number; picked: number }[]).filter(l => !l.picked)
  if (free.reduce((n, l) => n + l.qty, 0) < claim.qty) return false // already in the box: the seller sorts it out
  let left = claim.qty
  for (const l of free) {
    if (!left) break
    const take = Math.min(l.qty, left)
    const { error } = take === l.qty
      ? await supabase.from('order_lines').delete().eq('id', l.id)
      : await supabase.from('order_lines').update({ qty: l.qty - take }).eq('id', l.id)
    if (error) return false
    left -= take
  }
  await recomputeOrderTotal(o.id)
  const { count } = await supabase.from('order_lines').select('id', { count: 'exact', head: true }).eq('order_id', o.id)
  // Nothing left on the order: it's cancelled, so nobody packs an empty box.
  if (count === 0) await supabase.from('orders').update({ status: 'cancelled' }).eq('id', o.id)
  return true
}

/** The words an Edge Function sent back with an error. */
const fnError = async (error: any): Promise<string> => (await error.context?.json?.().catch(() => null))?.error ?? error.message

const bots = new Map<string, LiveBotEngine>()
const listSubs = new Set<() => void>()
const tellList = () => listSubs.forEach(f => f())

/** How long past its booked time a show run straight from Facebook still counts as on. */
const DIRECT_EXTRA_MS = 4 * 3600000

export class LiveBotEngine {
  readonly liveId: string
  state: BotState = {
    live: undefined, products: new Map(), claims: [], feed: [], mode: 'idle', status: null, slot: null, pageLive: null,
    replayEnded: false, connectErr: '', watchErr: '', replyErr: null,
  }
  private shop: Shop | null = null
  private rules: BotRules = DEFAULT_BOT_RULES
  private wantedSlot: string | null = null
  private subs = new Set<() => void>()
  private viewers = 0
  private leftAt = 0
  private stopReading: (() => void) | null = null
  private watching: { key: string; stop: () => void } | null = null
  private timers: ReturnType<typeof setInterval>[] = []
  private channel: ReturnType<typeof supabase.channel> | null = null
  private refreshTimer: ReturnType<typeof setTimeout> | null = null
  private queue: Promise<unknown> = Promise.resolve()
  private loading: Promise<void> | null = null
  private loadedAt = 0
  private asked = new Set<string>()
  private replied = new Set<string>()
  private lastPop = 0

  constructor(liveId: string) { this.liveId = liveId }

  // ---- Screens -----------------------------------------------------------------------------------------------
  subscribe(f: () => void) { this.subs.add(f); return () => { this.subs.delete(f) } }
  private set(patch: Partial<BotState>) {
    const was = this.state.mode
    this.state = { ...this.state, ...patch }
    this.subs.forEach(f => f())
    if (this.state.mode !== was) tellList()
  }
  private setClaims(claims: Claim[]) { this.set({ claims }) }

  /** The shop, its claim words, and (when known) the booked time this live runs in. */
  setup(shop: Shop | null, rules: BotRules, slotId?: string | null) {
    this.shop = shop; this.rules = rules
    if (slotId && slotId !== this.wantedSlot) { this.wantedSlot = slotId; if (this.timers.length) void this.findSlot() }
  }

  /** A screen showing this live's bot opened. Returns what to call when it closes: a bot that's on keeps going. */
  attach() {
    this.viewers++
    bots.set(this.liveId, this)
    this.begin()
    void this.load()
    return () => {
      this.viewers--
      this.leftAt = Date.now()
      if (this.viewers > 0) return
      if (this.state.mode === 'facebook') this.sync()
      else this.shutdown()
    }
  }

  private begin() {
    if (this.timers.length) return
    void this.findSlot()
    this.timers = [
      setInterval(() => { void this.findSlot() }, 10000),
      setInterval(() => { void this.findPage() }, 20000),
      setInterval(() => this.sync(), 5000),
    ]
    // Everyone helping with the live (host's phone, a helper's laptop) sees the same claims as they happen.
    this.channel = supabase.channel(`claims-${this.liveId}-${Math.random().toString(36).slice(2, 8)}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'live_claims', filter: `live_id=eq.${this.liveId}` }, () => {
        if (this.refreshTimer) clearTimeout(this.refreshTimer)
        this.refreshTimer = setTimeout(() => { void this.reloadClaims() }, 400)
      }).subscribe()
  }

  shutdown() {
    this.stopReading?.(); this.stopReading = null
    this.watching?.stop(); this.watching = null
    this.timers.forEach(clearInterval); this.timers = []
    if (this.refreshTimer) clearTimeout(this.refreshTimer)
    if (this.channel) { void supabase.removeChannel(this.channel); this.channel = null }
    bots.delete(this.liveId)
    this.set({ mode: 'idle', status: null })
    tellList()
  }

  // ---- What's for sale, and who claimed it ---------------------------------------------------------------------
  /** Reads the live, tonight's list, the stock and the claims again. */
  load(): Promise<void> {
    this.loading ??= this.readAll().finally(() => { this.loading = null })
    return this.loading
  }
  private async readAll() {
    const r = await loadLive(this.liveId).catch(() => undefined)
    if (r === undefined) { this.set({ connectErr: 'Your live didn’t load. Check your internet and try again.', live: this.state.live ?? null }); return }
    if (!r) { this.set({ live: null }); return }
    const [products, claims] = await Promise.all([
      loadLiveProducts(r.live, r.items).catch(() => null),
      loadClaims(this.liveId).catch(() => null),
    ])
    if (products) this.loadedAt = Date.now()
    this.set({
      live: r.live,
      ...(products ? { products } : {}),
      ...(claims ? { claims } : {}),
      connectErr: products && claims ? '' : 'Your items didn’t load. Check your internet and open this page again before you turn the bot on.',
    })
  }
  private async reloadClaims() {
    const claims = await loadClaims(this.liveId).catch(() => null)
    if (claims) this.setClaims(claims)
  }

  /** Bot Only shops keep no stock in the app, and orders come with Crown. */
  get inv() { return can(this.shop?.plan, 'inventory') }
  get kit() { return can(this.shop?.plan, 'toolkit') }
  get known() { return new Set(this.state.products.keys()) }
  /** How many of each Live # there are. No stock in the app (Bot Only): each Live # is one piece, the rest wait in line. */
  available(claims = this.state.claims) {
    return availability(new Map([...this.state.products.values()].map(p => [p.liveNumber, p.available])), claims, !this.inv)
  }
  private soldOut(liveNumber: string) {
    const claimed = this.state.claims.reduce((n, c) => n + (c.state === 'active' && c.live_number === liveNumber ? c.qty : 0), 0)
    return claimed >= (this.available().get(liveNumber) ?? 0)
  }
  allocation(claims = this.state.claims) { return allocate(claims, this.available(claims)) }

  /** When the show ends: the booked time (which can be extended) when there is one, else the planned end. */
  get endsAt() {
    const { slot, live } = this.state
    return slot ? Date.parse(slot.ends_at) : live ? liveEnd(live).getTime() : Infinity
  }
  get over() {
    // A show run straight from Facebook can go past its booked time: it isn't over while it's still on the Page.
    const until = this.state.slot && this.state.pageLive ? this.endsAt + DIRECT_EXTRA_MS : this.endsAt
    return this.state.replayEnded || until < Date.now()
  }
  /** Facebook has a live video for this slot (the private preview or the public live): its comments can be read. */
  get slotReadable() {
    const s = this.state.slot
    return !!s && !this.state.pageLive && !!s.fb_live_video_id && ['ready', 'live'].includes(s.status) && Date.parse(s.ends_at) > Date.now()
  }

  // ---- Finding the live on the Page ----------------------------------------------------------------------------
  // The bot is linked to the Page by itself: it finds the booked Shared Page slot this live runs in (the one
  // from On Air, or the newest slot linked to this live) and keeps checking whether that slot is on air.
  // Opening the bot after the live still finds the slot, so the replay's comments can be read.
  private async findSlot() {
    let s: Slot | null = null
    try {
      if (this.wantedSlot) s = await loadSlot(this.wantedSlot)
      if (!s) {
        const { data, error } = await supabase.from('live_slots').select(SLOT_FIELDS).eq('live_id', this.liveId).neq('status', 'cancelled').order('starts_at', { ascending: false }).limit(1)
        if (error) return // weak internet: keep what we know
        s = ((data as any)?.[0] as Slot) ?? null
      }
      // Not linked to this live? Use YOUR slot that's on the Page right now (or starting soon), and link it,
      // so the bot never needs a pasted link: the Page is already connected.
      if (!s) {
        const { data: u } = await supabase.auth.getUser()
        if (u.user) {
          const soon = new Date(Date.now() + 15 * 60000).toISOString()
          const { data: mine } = await supabase.from('live_slots').select(SLOT_FIELDS).eq('user_id', u.user.id)
            .in('status', ['ready', 'live']).lt('starts_at', soon).gt('ends_at', new Date().toISOString()).order('starts_at').limit(1)
          const near = ((mine as any)?.[0] as Slot) ?? null
          // A slot that already belongs to another of your lives stays with that one.
          if (near && (!near.live_id || near.live_id === this.liveId)) {
            s = near
            if (!near.live_id) await supabase.rpc('link_slot_live', { p_slot: near.id, p_live: this.liveId }).then(() => null, () => null)
          }
        }
      }
    } catch { return }
    if (!this.timers.length) return
    this.set({ slot: s })
    this.sync()
    void this.findPage()
  }

  // A host can also be live on the Page without a booked slot: then the bot finds the Page's current live.
  // A live that belongs to a booked slot is that seller's: its shoppers are never read into this one.
  private async findPage() {
    if (this.state.mode !== 'idle' || !this.viewers) return
    const { slot, pageLive: had } = this.state
    if (slot) {
      // Booked, but the seller may have gone live straight from Facebook instead of On Air. Her booked slot's own
      // video then stays empty, so read the show that's really on. Once her booked video is on air, that one wins.
      const now = Date.now(), end = Date.parse(slot.ends_at)
      const mayBeDirect = !slot.went_live_at && !['ended', 'cancelled'].includes(slot.status) && now >= Date.parse(slot.starts_at) - 15 * 60000 && (now < end || !!had)
      if (!mayBeDirect) { if (had) { this.set({ pageLive: null }); this.sync() } return }
    }
    const on = await findPageLives(slot?.stage_id)
    if (!on && slot) return // couldn't ask: keep what we know
    let l: PageLive | null = null
    if (on?.length) {
      const { data, error } = await supabase.from('live_slots').select('live_id,fb_live_video_id').in('fb_live_video_id', on.map(v => v.videoId))
      if (error) return
      const owner = new Map((data ?? []).map((r: any) => [String(r.fb_live_video_id), r.live_id as string | null]))
      const open = on.filter(v => slot ? !owner.has(v.videoId) : !owner.has(v.videoId) || owner.get(v.videoId) === this.liveId)
      // After the booked time, only the same show counts: a new live on the Page is somebody else's.
      l = (slot && Date.now() >= Date.parse(slot.ends_at) ? open.find(v => v.videoId === had?.videoId) : open[0]) ?? null
    }
    if (!this.timers.length || this.state.mode !== 'idle') return
    this.set({ pageLive: l })
    this.sync()
  }

  /** Bot off but you're live: still show every comment as it comes in (claims are counted once the bot is turned
   *  on, and it then catches up on the ones it missed, so nothing is lost). Also rests a forgotten replay watch. */
  private sync() {
    if (this.state.mode === 'facebook' && !this.viewers && this.over && Date.now() - Math.max(this.leftAt, this.endsAt) > REPLAY_REST_MS) { this.stop(); return }
    const { mode, slot, pageLive } = this.state
    const key = mode !== 'idle' || !this.viewers ? '' : this.slotReadable ? `slot:${slot!.id}` : pageLive ? `page:${pageLive.videoId}` : ''
    if ((this.watching?.key ?? '') === key) return
    this.watching?.stop(); this.watching = null
    if (!key) { if (this.state.watchErr) this.set({ watchErr: '' }); return }
    const show = (cs: BotComment[]) => {
      const known = this.known, have = new Set(this.state.feed.map(x => x.c.id))
      const rows = cs.map(c => ({ c, parsed: parseComment(c.text, this.rules, known) }))
      this.dock(rows)
      if (cs.some(c => isRules(c.text) && Date.now() - Date.parse(c.at) < 60000)) void this.popRules()
      const add = rows.filter(r => !have.has(r.c.id)).map(r => ({ ...r, note: r.parsed.kind === 'none' ? '' : 'Bot is off: tap Activate bot to count this' }))
      this.set({ feed: [...add.reverse(), ...this.state.feed].slice(0, 300) })
    }
    const onStat = (s: StreamStatus, detail?: string) => {
      const watchErr = s === 'error' ? detail ?? 'Facebook didn’t answer' : ''
      if (watchErr !== this.state.watchErr) this.set({ watchErr })
    }
    this.watching = { key, stop: key.startsWith('slot:') ? listenToSlot(slot!.id, show, onStat) : listenToComments(pageLive!.videoId, pageLive!.token, show, onStat) }
  }

  private dock(rows: { c: BotComment; parsed: Parsed }[]) {
    addLiveComments(rows.map(({ c, parsed }) => ({ id: c.id, name: c.fromName, text: c.text, at: c.at, claim: parsed.kind === 'claim' })), this.liveId)
  }
  /** Adds a comment to the feed, replacing the same comment if it's already there (say, shown before the bot was on). */
  private push(row: FeedRow) {
    this.dock([row])
    this.set({ feed: [row, ...this.state.feed.filter(x => x.c.id !== row.c.id)].slice(0, 300) })
  }

  // ---- On and off ----------------------------------------------------------------------------------------------
  /** Activate bot: only while you're live on the Page. Practice and preview work any time. */
  async start(opts: { token?: string; video?: string } = {}) {
    if (this.state.mode === 'facebook') return
    this.set({ connectErr: '' })
    if (!this.loadedAt) await this.load()
    if (!this.loadedAt) return // the message about the internet is already up
    const token = opts.token?.trim() ?? ''
    const listen = (read: (onStatus: (s: StreamStatus, detail?: string) => void) => () => void) => {
      this.stopReading?.()
      this.set({ mode: 'facebook', status: { s: 'connecting' } })
      this.sync()
      this.stopReading = read((s, detail) => { if (this.state.status?.s !== s || this.state.status?.detail !== detail) this.set({ status: { s, detail } }) })
    }
    const byVideo = (vid: string, t: string) => listen(st => listenToComments(vid, t, cs => { void this.handle(cs, 'facebook', vid) }, st))
    // Testing with a Page token from Facebook's developer tools: any live video, by its link.
    if (token) {
      const vid = parseVideoId(opts.video ?? '')
      if (!vid) { this.set({ connectErr: 'Paste the link to the live video (or its number) from Facebook.' }); return }
      await this.dropPractice()
      return byVideo(vid, token)
    }
    const { slot, pageLive } = this.state
    if (slot && (this.slotReadable || (this.over && !parseVideoId(opts.video ?? '')))) {
      // A booked slot on the shared Page: the app's server reads the comments for us.
      await this.dropPractice()
      listen(st => listenToSlot(slot.id, (cs, vid) => { void this.handle(cs, 'facebook', vid) }, st, ended => { if (ended !== this.state.replayEnded) this.set({ replayEnded: ended }) }))
      if (!this.over) remember({ liveId: this.liveId, slotId: slot.id })
      return
    }
    if (pageLive) { await this.dropPractice(); return byVideo(pageLive.videoId, pageLive.token) }
    const vid = parseVideoId(opts.video ?? '')
    if (this.over && vid) {
      // After the show, without a booked slot: a host can still watch the replay by its link.
      const t = await getPageToken()
      if (!t) { this.set({ connectErr: 'Facebook isn’t connected to the app yet, so the bot can’t read the replay.' }); return }
      await this.dropPractice()
      return byVideo(vid, t)
    }
    this.set({ connectErr: 'The app can’t find a live on your connected Facebook Page yet. Start your live from On Air (or go live on the Page), then tap Activate bot again.' })
  }

  /** Turn the bot off (or stop the practice live). */
  stop() {
    this.stopReading?.(); this.stopReading = null
    if (remembered()?.liveId === this.liveId) remember(null)
    this.set({ mode: 'idle', status: null })
    if (this.viewers) this.sync(); else this.shutdown()
  }

  startPractice(onDone: () => void) {
    this.stopReading?.()
    this.set({ mode: 'practice', status: null })
    this.sync()
    const all = [...this.state.products.values()]
    const tonight = all.filter(p => p.onList)
    const script = practiceComments((tonight.length ? tonight : all.slice(0, 4)).map(p => p.liveNumber))
    let i = 0
    const t = setInterval(() => {
      if (i >= script.length) { clearInterval(t); this.stopReading = null; this.set({ mode: 'idle' }); this.sync(); onDone(); return }
      const c = script[i++]
      void this.handle([{ ...c, id: `practice-${Date.now()}-${i}`, at: new Date().toISOString() }], 'practice', null)
    }, 1100)
    this.stopReading = () => clearInterval(t)
  }

  /** Replay shopping: buyers keep claiming in the comments after the live ends. Reads every comment once more. */
  async checkReplay(opts: { token?: string; video?: string } = {}) {
    this.set({ connectErr: '' })
    try {
      await this.load() // a pass or a sale since the live changes what's left
      await this.dropPractice()
      const manual = opts.token?.trim() ?? ''
      const { slot } = this.state
      let list: BotComment[], vid: string | null = null
      if (slot && !manual && !parseVideoId(opts.video ?? '')) list = await readAllComments({ slotId: slot.id })
      else {
        vid = parseVideoId(opts.video ?? '')
        if (!vid) { this.set({ connectErr: 'This live wasn’t on a booked time on your Page, so the app can’t find it by itself. Open “This live wasn’t on a booked Page time?” and add its link.' }); return null }
        const token = manual || await getPageToken()
        if (!token) { this.set({ connectErr: 'Facebook isn’t connected to the app yet, so the bot can’t read the replay. You can still upload your Loyal Shops sales sheet again.' }); return null }
        list = await readAllComments({ videoId: vid, token })
      }
      return { ...await this.handle(list, 'facebook', vid), read: list.length, at: new Date() }
    } catch (e: any) {
      this.set({ connectErr: `Couldn’t read the replay: ${e?.message ?? e}` })
      return null
    }
  }

  // ---- REGISTER and RULES: private messages ----------------------------------------------------------------------
  private async message(commentId: string, extra: Record<string, unknown>): Promise<{ data?: any; error?: string }> {
    const { data, error } = await supabase.functions.invoke('fb-register', { body: { comment_id: commentId, live_id: this.liveId, slot_id: this.state.slot?.id ?? this.wantedSlot, ...extra } })
    return error ? { error: await fnError(error) } : { data }
  }
  private async registerShopper(commentId: string): Promise<string> {
    if (this.asked.has(commentId)) return 'Already messaged privately'
    this.asked.add(commentId)
    const { data, error } = await this.message(commentId, {})
    if (error) return `Couldn’t message them: ${error}`
    return data?.status === 'already' ? 'Already messaged privately' : 'Sent a private message to sign them up 💌'
  }
  /** RULES: the rules note pops open on the video for everyone (at most once a minute). */
  private async popRules() {
    if (!this.shop || Date.now() - this.lastPop < 60000) return
    this.lastPop = Date.now()
    const { rules: r } = await loadStreamCard(this.shop.id).catch(() => ({ rules: null }))
    if (r?.on && r.lines?.length) await setRoomRules(this.shop.id, { ...r, openAt: new Date().toISOString() }).catch(() => null)
  }
  // And the Page sends that shopper the rules in one private message (a Facebook video can't be tapped).
  private async sendRules(c: BotComment): Promise<string> {
    if (this.asked.has(c.id)) return 'Already sent the rules privately'
    this.asked.add(c.id)
    if (Date.now() - Date.parse(c.at) < 2 * 60000) void this.popRules()
    const { data, error } = await this.message(c.id, { kind: 'rules' })
    if (error) return `Couldn’t send the rules: ${error}`
    return data?.status === 'already' ? 'Already sent the rules privately' : data?.status === 'replied' ? 'Replied under their comment with the rules link 📝' : data?.replied ? 'Sent the rules privately and replied with the link 📝' : 'Sent them the room rules privately 📝'
  }

  // ---- Claim replies: the Page answers under the comment so the shopper knows where they stand -------------------
  // "You snagged it", "Sorry, it's taken, you're 2nd in line", "Got it, you passed", and "Someone passed, it's yours".
  private reply(comment: string | null | undefined, event: 'won' | 'waiting' | 'passed' | 'moved_up', liveNumber: string, position = 1) {
    const commentId = commentOf(comment)
    if (!commentId || commentId.startsWith('practice')) return
    const key = `${commentId}:${event}:${liveNumber}`
    if (this.replied.has(key)) return
    this.replied.add(key)
    void this.message(commentId, { kind: 'claim', event, live_number: showLive(liveNumber), title: this.state.products.get(liveNumber)?.name ?? '', position })
      .then(({ error }) => this.set({ replyErr: error ?? null }))
  }
  /** Tells everyone who just moved up that the piece is theirs. */
  private tellMovedUp(up: Allocation[]) { for (const a of up) if (a.claim.source === 'facebook') this.reply(a.claim.comment_id, 'moved_up', a.claim.live_number) }

  /** Where a waiting claim stands in line for its Live # (1 = next to get it). */
  private lineSpot(a: Map<string, Allocation>, claim: Claim) {
    return [...a.values()].filter(x => x.claim.live_number === claim.live_number && x.waiting > 0).findIndex(x => x.claim.id === claim.id) + 1
  }

  // ---- Passes: "Pass 7384" hands the piece to the next person in line, during the live or after it ----------------
  private async pass(c: BotComment, ids: string[], source: 'facebook' | 'practice'): Promise<string> {
    const mark = { passed_at: c.at, pass_text: c.text }
    // Mark it first: if two devices run the bot, only one of them gets to hand the piece on. A claim that isn't on an
    // order is let go in the same step, so losing the internet halfway can't leave the piece stuck with nobody.
    const claims = () => supabase.from('live_claims')
    const free = await claims().update({ ...mark, state: 'passed' }).in('id', ids).eq('state', 'active').is('passed_at', null).is('order_id', null).select('id')
    if (free.error) throw new Error(free.error.message)
    const held = await claims().update(mark).in('id', ids).eq('state', 'active').is('passed_at', null).select('id,order_id')
    if (held.error) throw new Error(held.error.message)
    const orderOf = new Map((held.data ?? []).map(x => [x.id as string, x.order_id as string | null]))
    const won = new Set([...(free.data ?? []).map(x => x.id as string), ...orderOf.keys()])
    if (!won.size) return 'Pass already counted'
    const now = this.state.claims, before = this.allocation(now)
    const mine = now.filter(x => won.has(x.id)).map(x => ({ ...x, order_id: orderOf.get(x.id) ?? null }))
    // Already on an order: take it off (if it isn't picked yet). If it's already in the box, flag it for the seller.
    const stuck = new Set<string>()
    for (const x of mine) if (x.order_id && !(await releaseFromOrder(x))) stuck.add(x.id)
    const done = mine.filter(x => !stuck.has(x.id)).map(x => x.id)
    const off = done.filter(id => orderOf.has(id))
    if (off.length) await claims().update({ state: 'passed' }).in('id', off)
    const next = this.state.claims.map(x => done.includes(x.id) ? { ...x, state: 'passed' as const, ...mark } : stuck.has(x.id) ? { ...x, ...mark } : x)
    this.setClaims(next)
    const nums = new Set(mine.map(x => x.live_number))
    const up = movedUp(before, this.allocation(next), nums)
    const which = [...nums].map(n => `#${showLive(n)}`).join(', ')
    if (source === 'facebook') {
      for (const n of new Set(mine.filter(x => !stuck.has(x.id)).map(x => x.live_number))) this.reply(c.id, 'passed', n)
      this.tellMovedUp(up)
    }
    if (stuck.size) return `Passed on ${which}, but it’s already picked or packed. Check by hand.`
    const after = this.endsAt < Date.parse(c.at) ? ' (after the show)' : ''
    if (up.length) return `Passed on ${which}${after}. Next in line gets it: ${up.map(a => a.claim.buyer_name).join(', ')}${this.kit && mine.some(x => x.order_id) ? '. Tap Make orders to add it to their order.' : ''}`
    return `Passed on ${which}${after}. Nobody is waiting, so it’s open again.`
  }

  // ---- Reading comments ------------------------------------------------------------------------------------------
  /** Reads comments in order. Resolves with how many made new claims and how many were already counted. */
  private handle(list: BotComment[], source: 'facebook' | 'practice', videoId: string | null) {
    const stats = { fresh: 0, counted: 0, passes: 0 }
    const run = this.queue.then(async () => {
      for (const c of list) {
        // One comment going wrong never stops the bot: show it and keep reading.
        try { await this.read(c, source, videoId, stats) }
        catch (e: any) { this.push({ c, parsed: { kind: 'none' }, note: `Couldn’t handle this one: ${e?.message ?? e}` }) }
      }
    })
    this.queue = run.catch(() => {})
    return run.then(() => stats)
  }

  private async read(c: BotComment, source: 'facebook' | 'practice', videoId: string | null, stats: { fresh: number; counted: number; passes: number }) {
    // Already saved as a claim (say, the bot read it during the live): never count it twice.
    if (alreadyCounted(c, this.state.claims)) {
      stats.counted++
      if (!this.state.feed.some(f => f.c.id === c.id && f.note && !/^Bot is off/.test(f.note))) this.push({ c, parsed: parseComment(c.text, this.rules, this.known), note: 'Counted' })
      return
    }
    // REGISTER: the Page messages them privately in Messenger. Nobody watching sees it.
    if (/\bregister(ed|ing)?\b/i.test(c.text)) {
      const note = source === 'practice' ? 'Practice: on a real live they get a private message asking for name, email and phone'
        : this.kit ? await this.registerShopper(c.id) : `Wants to sign up. REGISTER sign-ups come with ${PLAN_NAMES.crown}.`
      return this.push({ c, parsed: { kind: 'none' }, note })
    }
    // RULES (any case, like "rules", "Rules?" or "what are the rules"): the room rules in a private message.
    if (isRules(c.text)) return this.push({ c, parsed: { kind: 'none' }, note: source === 'facebook' ? await this.sendRules(c) : 'Practice: on a real live they get your room rules in a private message' })

    let parsed = parseComment(c.text, this.rules, this.known)
    // A number we don't know may be an item added or renumbered since the live started: look again (at most every 30 seconds).
    // The same goes for one that looks sold out (at most every minute): more may have been put on the live from another screen.
    const age = Date.now() - this.loadedAt
    if (source === 'facebook' && this.inv && parsed.kind === 'claim' && (
      (age > 30000 && parsed.items.some(i => !this.state.products.has(i.liveNumber))) || (age > 60000 && parsed.items.some(i => this.soldOut(i.liveNumber))))) {
      await this.load()
      parsed = parseComment(c.text, this.rules, this.known)
    }
    const { add, cancel } = applyComment(c, parsed, this.state.claims)
    let note = ''
    if (add.length) {
      const rows = add.map(a => ({
        shop_id: this.shop!.id, live_id: this.liveId, fb_video_id: videoId, comment_id: c.id, comment_text: c.text, commented_at: c.at,
        buyer_fb_id: c.fromId, buyer_name: c.fromName, live_number: a.live_number, variant_id: this.state.products.get(a.live_number)?.variantId || null,
        qty: a.qty, source,
      }))
      const { data, error } = await supabase.from('live_claims').insert(rows).select(CLAIM_SELECT)
      if (error && error.code !== '23505') note = `Not saved: ${error.message}`
      else if (error) { stats.counted++; await this.reloadClaims() } // another device's bot got to it first: show it here too
      else if (data) {
        const fresh = data as Claim[], ids = new Set(fresh.map(x => x.id))
        this.setClaims([...this.state.claims.filter(x => !ids.has(x.id)), ...fresh]); feedbackOk(); stats.fresh += fresh.length
        if (source === 'facebook') {
          const a = this.allocation()
          for (const cl of fresh) {
            const got = a.get(cl.id)
            if (got?.won) this.reply(cl.comment_id, 'won', cl.live_number)
            else if (got?.waiting) this.reply(cl.comment_id, 'waiting', cl.live_number, this.lineSpot(a, cl))
          }
        }
      }
      if (!note) note = add.map(a => `#${showLive(a.live_number)}${a.qty > 1 ? ` ×${a.qty}` : ''}${this.state.products.has(a.live_number) || !this.inv ? '' : ' (not in inventory)'}`).join(', ')
    } else if (cancel.length) {
      note = await this.pass(c, cancel, source)
      if (note === 'Pass already counted') stats.counted++; else stats.passes++
    } else if (parsed.kind === 'claim') note = 'Already claimed'
    else if (parsed.kind === 'cancel') {
      const who = buyerKey({ buyer_fb_id: c.fromId, buyer_name: c.fromName, comment_id: c.id })
      const nums = new Set(parsed.items.map(i => i.liveNumber))
      note = this.state.claims.some(x => x.passed_at && buyerKey(x) === who && nums.has(x.live_number)) ? 'Pass already counted' : 'Pass, but they had no claim on that Live #'
      if (note === 'Pass already counted') stats.counted++
    }
    this.push({ c, parsed, note })
  }

  // ---- Fixing things by hand -------------------------------------------------------------------------------------
  /** Takes a piece back from a buyer, so the next in line gets it. Returns the undo. */
  async unclaim(c: Claim): Promise<() => Promise<void>> {
    const mark = async (state: Claim['state']) => {
      const { data, error } = await supabase.from('live_claims').update({ state }).eq('id', c.id).is('order_id', null).select('id')
      if (error) throw new Error(error.message)
      if (!data?.length) { await this.reloadClaims(); throw new Error(`${c.buyer_name}’s claim was just put on an order. Open the order to change it.`) }
      this.setClaims(this.state.claims.map(x => (x.id === c.id ? { ...x, state } : x)))
    }
    await mark('cancelled')
    return () => mark('active')
  }

  async addByHand(name: string, liveNumber: string, qty: number) {
    if (!this.state.products.has(liveNumber)) await this.load()
    const { data, error } = await supabase.from('live_claims').insert({
      shop_id: this.shop!.id, live_id: this.liveId, buyer_name: name, live_number: liveNumber, variant_id: this.state.products.get(liveNumber)?.variantId || null,
      qty, source: 'manual', comment_text: 'Added by hand',
    }).select(CLAIM_SELECT).single()
    if (error) throw new Error(error.message)
    const made = data as Claim
    this.setClaims([...this.state.claims.filter(x => x.id !== made.id), made])
  }

  /** Pretend buyers go away before real comments are read, so only real shoppers are in line. */
  async dropPractice() {
    dropPracticeComments()
    if (this.state.feed.some(f => f.c.id.startsWith('practice-'))) this.set({ feed: this.state.feed.filter(f => !f.c.id.startsWith('practice-')) })
    if (!this.state.claims.some(c => c.source === 'practice' && !c.order_id)) return
    const { error } = await supabase.from('live_claims').delete().eq('live_id', this.liveId).eq('source', 'practice').is('order_id', null)
    if (!error) this.setClaims(this.state.claims.filter(c => c.source !== 'practice' || c.order_id))
  }
}

const isRules = (text: string) => /\brules\b|^\W*rule\W*$/i.test(text)

// ---- Which bots are on ---------------------------------------------------------------------------------------------
type On = { liveId: string; slotId: string }
function remembered(): On | null { try { return JSON.parse(localStorage.getItem(ON_KEY) ?? 'null') } catch { return null } }
function remember(on: On | null) { try { if (on) localStorage.setItem(ON_KEY, JSON.stringify(on)); else localStorage.removeItem(ON_KEY) } catch { /* private mode */ } }

export const getBot = (liveId: string) => {
  let b = bots.get(liveId)
  if (!b) { b = new LiveBotEngine(liveId); bots.set(liveId, b) }
  return b
}
const running = () => [...bots.values()].find(b => b.state.mode === 'facebook') ?? null

/** The page reloaded (or the app updated) while the bot was on: turn it back on if that live is still going. */
async function resumeBot(shop: Shop, rules: BotRules) {
  const on = remembered()
  if (!on || bots.get(on.liveId)?.state.mode === 'facebook') return
  let slot: Slot | null
  try { slot = await loadSlot(on.slotId) } catch { return } // weak internet: the next screen tries again
  if (!slot || Date.parse(slot.ends_at) < Date.now() || slot.status === 'cancelled') { remember(null); return }
  const bot = getBot(on.liveId)
  bot.setup(shop, rules, on.slotId)
  const done = bot.attach()
  await bot.load()
  bot.state = { ...bot.state, slot }
  await bot.start()
  done()
}

// Signing out turns every bot off: the next person on this device never sees or runs it.
supabase.auth.onAuthStateChange(event => { if (event === 'SIGNED_OUT') { remember(null); for (const b of [...bots.values()]) b.shutdown() } })

function useRules(): BotRules {
  const { settings } = useSession()
  return useMemo(() => ({ ...DEFAULT_BOT_RULES, ...(settings.botRules ?? {}) }), [settings.botRules])
}

/** This live's bot, for the screens that show it. Null until there's a live to show. */
export function useBot(liveId: string | null | undefined, slotId?: string | null): LiveBotEngine | null {
  const { shop } = useSession()
  const rules = useRules()
  const bot = useMemo(() => (liveId ? getBot(liveId) : null), [liveId])
  const [, draw] = useState(0)
  bot?.setup(shop, rules, slotId)
  useEffect(() => {
    if (!bot) return
    const off = bot.subscribe(() => draw(n => n + 1))
    const close = bot.attach()
    return () => { off(); close() }
  }, [bot])
  return bot
}

/** The bot that's on right now, for the bar at the top of every screen. Also brings it back after a reload. */
export function useRunningBot(): LiveBotEngine | null {
  const { shop } = useSession()
  const rules = useRules()
  const [bot, setBot] = useState<LiveBotEngine | null>(running())
  const [, draw] = useState(0)
  useEffect(() => { const f = () => setBot(running()); listSubs.add(f); f(); return () => { listSubs.delete(f) } }, [])
  useEffect(() => bot?.subscribe(() => draw(n => n + 1)), [bot])
  useEffect(() => { bot?.setup(shop, rules) }, [bot, shop, rules])
  useEffect(() => { if (shop && can(shop.plan, 'bot')) void resumeBot(shop, rules) }, [shop?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  return bot
}
