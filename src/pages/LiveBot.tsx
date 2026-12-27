import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import Sheet from '../components/Sheet'
import { supabase } from '../lib/supabase'
import { selectAll } from '../lib/selectAll'
import { recomputeOrderTotal } from '../lib/orders'
import { useSession } from '../lib/session'
import { useToast } from '../lib/toast'
import { money } from '../lib/data'
import { downloadFile, toCsv } from '../lib/csv'
import { feedbackOk, tap } from '../lib/feedback'
import { loadLive, liveWhen, type Live } from '../lib/lives'
import { findPageLive, getPageToken, listenToComments, listenToSlot, parseVideoId, readAllComments, type StreamStatus } from '../lib/fbcomments'
import { fmtTime, loadSlot, SLOT_FIELDS, type Slot } from '../lib/stage'
import { localDay, localTimeTag } from '../lib/dates'
import { FREE_LINE, FREE_LIVE, showLive } from '../lib/liveNumbers'
import StreamBanner from '../components/StreamBanner'
import { loadStreamCard, setRoomRules } from '../lib/streamBanner'
import CommentDock from '../components/CommentDock'
import { addLiveComments, liveCommentsFor } from '../lib/liveComments'
import { can, PLAN_NAMES } from '../lib/plan'
import { customerMissing } from '../lib/customers'
import { findCustomer, loadShopCustomers, saveLink, type LinkCustomer } from '../lib/buyerLink'
import {
  type Allocation, allocate, alreadyCounted, applyComment, availability, buyerKey, buyerMessage, DEFAULT_BOT_RULES, DEFAULT_BUYER_MESSAGE, movedUp, parseComment, passWords, practiceComments,
  type BotComment, type BotRules, type Claim, type Parsed,
} from '../lib/livebot'

type Product = { variantId: string; liveNumber: string; name: string; label: string; price: number; available: number; onList: boolean }
type FeedRow = { c: BotComment; parsed: Parsed; note: string }

const CLAIM_SELECT = 'id,live_number,variant_id,buyer_fb_id,buyer_name,qty,state,commented_at,comment_text,comment_id,source,order_id'
// Who passed and when (supabase/032). Before that update is run, the bot still works and passes save as cancelled.
const PASS_SELECT = `${CLAIM_SELECT},passed_at,pass_text`

async function loadClaims(liveId: string) {
  const read = (cols: string) => selectAll<Claim>((from, to) => supabase.from('live_claims').select(cols).eq('live_id', liveId).order('commented_at').order('id').range(from, to))
    .then(data => ({ data, error: null }), (error: Error) => ({ data: null, error }))
  const r = await read(PASS_SELECT)
  return r.error && /passed_at|pass_text/.test(r.error.message) ? read(CLAIM_SELECT) : r
}

/** A buyer passed on a piece that's already on their order. Takes it off, if it isn't picked yet. False = check by hand. */
async function releaseFromOrder(claim: Claim, won: number): Promise<boolean> {
  if (!claim.order_id || won <= 0) return true
  const { data: o } = await supabase.from('orders').select('id,status,total').eq('id', claim.order_id).maybeSingle()
  if (!o || !['open', 'picking'].includes(o.status)) return false
  const { data: lines } = await supabase.from('order_lines').select('id,qty,picked,price').eq('order_id', o.id).eq('live_number', claim.live_number).order('created_at', { ascending: false })
  const free = ((lines ?? []) as { id: string; qty: number; picked: number; price: number | null }[]).filter(l => !l.picked)
  if (free.reduce((n, l) => n + l.qty, 0) < won) return false // already in the box: the seller sorts it out
  let left = won, total = Number(o.total ?? 0)
  for (const l of free) {
    if (!left) break
    const take = Math.min(l.qty, left)
    const { error } = take === l.qty
      ? await supabase.from('order_lines').delete().eq('id', l.id)
      : await supabase.from('order_lines').update({ qty: l.qty - take }).eq('id', l.id)
    if (error) return false
    left -= take; total -= take * Number(l.price ?? 0)
  }
  const { count } = await supabase.from('order_lines').select('id', { count: 'exact', head: true }).eq('order_id', o.id)
  // Nothing left on the order: it's cancelled, so nobody packs an empty box.
  await supabase.from('orders').update({ total: Math.max(0, Math.round(total * 100) / 100), ...(count ? {} : { status: 'cancelled' }) }).eq('id', o.id)
  return true
}

export default function LiveBot() {
  const { id } = useParams()
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const { shop, settings, updateSettings } = useSession()
  const toast = useToast()
  const rules: BotRules = useMemo(() => ({ ...DEFAULT_BOT_RULES, ...(settings.botRules ?? {}) }), [settings.botRules])

  const [live, setLive] = useState<Live | null | undefined>(undefined)
  // The comment dock shows this live's comments only.
  useEffect(() => { if (live?.id) liveCommentsFor(live.id) }, [live?.id])
  const [products, setProducts] = useState<Map<string, Product>>(new Map())
  const [claims, setClaims] = useState<Claim[]>([])
  const claimsRef = useRef<Claim[]>([])
  const [feed, setFeed] = useState<FeedRow[]>([])
  const [mode, setMode] = useState<'idle' | 'facebook' | 'practice'>('idle')
  const [status, setStatus] = useState<{ s: StreamStatus; detail?: string } | null>(null)
  const [videoInput, setVideoInput] = useState(params.get('video') ?? '')
  const [manualToken, setManualToken] = useState('')
  const [connectErr, setConnectErr] = useState('')
  const [rulesOpen, setRulesOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [filter, setFilter] = useState<'all' | 'claims'>('all')
  const [view, setView] = useState<'items' | 'buyers'>('items')
  const [sent, setSent] = useState<Set<string>>(new Set())
  // The shop's customers, so each buyer's claims are tied to her customer record (and her orders land there).
  const [custs, setCusts] = useState<LinkCustomer[]>([])
  const [picked, setPicked] = useState<Map<string, string>>(new Map())
  const [linking, setLinking] = useState<{ key: string; fbId: string | null; name: string } | null>(null)
  const [linkQ, setLinkQ] = useState('')
  const loadCusts = useCallback(() => { if (shop?.id) loadShopCustomers(shop.id).then(setCusts).catch(() => {}) }, [shop?.id])
  useEffect(() => { loadCusts() }, [loadCusts])
  const stopRef = useRef<(() => void) | null>(null)
  const queue = useRef<Promise<void>>(Promise.resolve())
  const foundSlotRef = useRef<string | null>(null)

  // Bot Only shops keep no stock in the app, and orders come with Crown.
  const inv = can(shop?.plan, 'inventory')
  const kit = can(shop?.plan, 'toolkit')

  const setAllClaims = (list: Claim[]) => { claimsRef.current = list; setClaims(list) }
  /** Adds a comment to the feed, replacing the same comment if it's already there (say, shown before the bot was on). */
  const pushFeed = (row: FeedRow) => setFeed(f => [row, ...f.filter(x => x.c.id !== row.c.id)].slice(0, 300))

  const load = useCallback(async () => {
    const r = await loadLive(id!).catch(() => null)
    setLive(r?.live ?? null)
    if (!r) return
    // Every Live # the shop has. Tonight's list sets how many are for sale; anything else uses what's on the shelf.
    const vs = await selectAll<any>((from, to) => supabase.from('variants').select('id,live_number,label,price, item:items(name), units(status)').order('id').range(from, to)).catch(() => null)
    if (!vs) setConnectErr('Your items didn’t load. Check your internet and open this page again before you turn the bot on.')
    const map = new Map<string, Product>()
    // Free items all share #100. They pool into one "Free item" spot: "sold 100" holds one for the buyer,
    // and the seller picks which free piece they get after watching the replay.
    const free: Product = { variantId: '', liveNumber: FREE_LIVE, name: 'Free item', label: 'You pick from the replay', price: 0, available: 0, onList: false }
    for (const v of (vs ?? []) as any[]) {
      if (v.live_number === FREE_LIVE) {
        free.available += (v.units ?? []).filter((u: any) => u.status === 'in_stock').length
        map.set(FREE_LIVE, free)
        continue
      }
      map.set(v.live_number, {
        variantId: v.id, liveNumber: v.live_number, name: v.item?.name ?? 'Item', label: v.label, price: Number(v.price ?? 0),
        available: (v.units ?? []).filter((u: any) => u.status === 'in_stock').length, onList: false,
      })
    }
    const freeOnList = r.items.filter(li => li.variant.live_number === FREE_LIVE)
    if (freeOnList.length) Object.assign(free, { available: freeOnList.reduce((n, li) => n + li.qty, 0), onList: true })
    for (const li of r.items) {
      if (li.variant.live_number === FREE_LIVE) continue
      const p = map.get(li.variant.live_number)
      if (p) Object.assign(p, { available: li.qty, onList: true, price: Number(li.sale_price ?? li.variant.price ?? 0) })
    }
    // "sold 100" always counts as a free-item claim, even before any free pieces are in stock
    // (they wait in line until the seller has a free piece for them).
    if (!map.has(FREE_LIVE)) map.set(FREE_LIVE, free)
    setProducts(map)
    const { data: cs, error } = await loadClaims(id!)
    if (error) setConnectErr(error.message.includes('live_claims') ? 'The bot’s database table isn’t set up yet (run supabase/008_live_bot.sql).' : error.message)
    setAllClaims((cs ?? []) as Claim[])
  }, [id])
  useEffect(() => { load() }, [load])

  // Everyone helping with the live (host's phone, a helper's laptop) sees the same claims as they happen.
  useEffect(() => {
    if (!id) return
    let t: ReturnType<typeof setTimeout> | null = null
    const refresh = () => {
      if (t) clearTimeout(t)
      t = setTimeout(async () => {
        const { data } = await loadClaims(id)
        if (data) setAllClaims(data as Claim[])
      }, 400)
    }
    const ch = supabase.channel(`claims-${id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'live_claims', filter: `live_id=eq.${id}` }, refresh)
      .subscribe()
    return () => { if (t) clearTimeout(t); supabase.removeChannel(ch) }
  }, [id])
  useEffect(() => () => stopRef.current?.(), [])

  // Shoppers signing up through REGISTER, updating as they answer in Messenger.
  type Reg = { id: string; fb_name: string | null; name: string | null; step: string; error: string | null; updated_at: string }
  const [regs, setRegs] = useState<Reg[]>([])
  useEffect(() => {
    if (!id) return
    const get = () => supabase.from('fb_registrations').select('id,fb_name,name,step,error,updated_at').eq('live_id', id).order('created_at', { ascending: false })
      .then(({ data }) => setRegs((data ?? []) as Reg[]), () => null)
    get()
    const ch = supabase.channel(`regs-${id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'fb_registrations', filter: `live_id=eq.${id}` }, () => get())
      .subscribe()
    return () => { supabase.removeChannel(ch) }
  }, [id])

  const known = useMemo(() => new Set(products.keys()), [products])
  const base = useMemo(() => new Map([...products.values()].map(p => [p.liveNumber, p.available])), [products])
  // No stock in the app (Bot Only): each Live # is one piece. The first comment wins, the rest wait in line
  // as backups, like 1st / 2nd / 3rd in a sales sheet.
  const available = useMemo(() => availability(base, claims, !inv), [base, claims, inv])
  const alloc = useMemo(() => allocate(claims, available), [claims, available])

  // ---- REGISTER: private sign-up in Messenger ---------------------------------------------------------------
  const asked = useRef<Set<string>>(new Set())
  const registerShopper = useCallback(async (commentId: string): Promise<string> => {
    if (asked.current.has(commentId)) return 'Already messaged privately'
    asked.current.add(commentId)
    const slot = params.get('slot') ?? foundSlotRef.current
    const { data, error } = await supabase.functions.invoke('fb-register', { body: { comment_id: commentId, live_id: id, slot_id: slot } })
    if (error) {
      const msg = (await (error as any).context?.json?.().catch(() => null))?.error ?? error.message
      return `Couldn’t message them: ${msg}`
    }
    return data?.status === 'already' ? 'Already messaged privately' : 'Sent a private message to sign them up 💌'
  }, [id, params])

  // RULES: the rules note pops open on the video for everyone (at most once a minute),
  // and the Page sends that shopper the rules in one private message (a Facebook video can't be tapped).
  const lastPop = useRef(0)
  const popRules = useCallback(async () => {
    if (!shop || Date.now() - lastPop.current < 60000) return
    lastPop.current = Date.now()
    const { rules: r } = await loadStreamCard(shop.id).catch(() => ({ rules: null }))
    if (r?.on && r.lines?.length) await setRoomRules(shop.id, { ...r, openAt: new Date().toISOString() }).catch(() => null)
  }, [shop])
  const sendRules = useCallback(async (commentId: string): Promise<string> => {
    if (asked.current.has(commentId)) return 'Already sent the rules privately'
    asked.current.add(commentId)
    popRules()
    const slot = params.get('slot') ?? foundSlotRef.current
    const { data, error } = await supabase.functions.invoke('fb-register', { body: { comment_id: commentId, live_id: id, slot_id: slot, kind: 'rules' } })
    if (error) {
      const msg = (await (error as any).context?.json?.().catch(() => null))?.error ?? error.message
      return `Couldn’t send the rules: ${msg}`
    }
    return data?.status === 'already' ? 'Already sent the rules privately' : data?.status === 'replied' ? 'Replied under their comment with the rules link 📝' : data?.replied ? 'Sent the rules privately and replied with the link 📝' : 'Sent them the room rules privately 📝'
  }, [id, params, popRules])

  // ---- Claim replies: the Page answers under the comment so the shopper knows where they stand -----------------
  // "You snagged it", "Sorry, it's taken, you're 2nd in line", "Got it, you passed", and "Someone passed, it's yours".
  const replied = useRef<Set<string>>(new Set())
  const [replyErr, setReplyErr] = useState<string | null>(null)
  const claimReply = useCallback((commentId: string | null | undefined, event: 'won' | 'waiting' | 'passed' | 'moved_up', liveNumber: string, position = 1) => {
    if (!commentId || commentId.startsWith('practice') || !id) return
    const key = `${commentId}:${event}:${liveNumber}`
    if (replied.current.has(key)) return
    replied.current.add(key)
    const slot = params.get('slot') ?? foundSlotRef.current
    supabase.functions.invoke('fb-register', {
      body: { comment_id: commentId, live_id: id, slot_id: slot, kind: 'claim', event, live_number: showLive(liveNumber), title: products.get(liveNumber)?.name ?? '', position },
    }).then(async ({ error }) => {
      if (!error) return setReplyErr(null)
      const msg = (await (error as any).context?.json?.().catch(() => null))?.error ?? error.message
      setReplyErr(String(msg))
    })
  }, [id, params, products])

  /** Where a waiting claim stands in line for its Live # (1 = next to get it). */
  const lineSpot = (list: Claim[], a: Map<string, Allocation>, claim: Claim) =>
    list.filter(x => x.live_number === claim.live_number && (a.get(x.id)?.waiting ?? 0) > 0)
      .sort((x, y) => x.commented_at.localeCompare(y.commented_at) || x.id.localeCompare(y.id))
      .findIndex(x => x.id === claim.id) + 1

  // ---- Passes: "Pass 7384" hands the piece to the next person in line, during the live or after it ------------
  const pass = useCallback(async (c: BotComment, ids: string[], source: 'facebook' | 'practice'): Promise<string> => {
    const now = claimsRef.current
    const before = allocate(now, availability(base, now, !inv))
    const mine = now.filter(x => ids.includes(x.id))
    // Already on an order: take it off (if it isn't picked yet). If it's already in the box, flag it for the seller.
    const stuck = new Set<string>()
    for (const x of mine) if (x.order_id && !(await releaseFromOrder(x, before.get(x.id)?.won ?? 0))) stuck.add(x.id)
    const done = ids.filter(i => !stuck.has(i))
    const mark = { passed_at: c.at, pass_text: c.text }
    if (done.length) {
      const r = await supabase.from('live_claims').update({ state: 'passed', ...mark }).in('id', done)
      if (r.error) await supabase.from('live_claims').update({ state: 'cancelled' }).in('id', done) // before supabase/032
    }
    if (stuck.size) await supabase.from('live_claims').update(mark).in('id', [...stuck])
    const next = now.map(x => done.includes(x.id) ? { ...x, state: 'passed' as const, ...mark } : stuck.has(x.id) ? { ...x, ...mark } : x)
    setAllClaims(next)
    const nums = new Set(mine.map(x => x.live_number))
    const up = movedUp(before, allocate(next, availability(base, next, !inv)), nums)
    const which = [...nums].map(n => `#${showLive(n)}`).join(', ')
    if (source === 'facebook' && !stuck.size) {
      for (const n of nums) claimReply(c.id, 'passed', n)
      for (const a of up) claimReply(a.claim.comment_id, 'moved_up', a.claim.live_number)
    }
    if (stuck.size) return `Passed on ${which}, but it’s already picked or packed. Check by hand.`
    const after = Date.parse(live?.starts_at ?? '') + (live?.duration_min || 90) * 60000 < Date.parse(c.at) ? ' (after the show)' : ''
    if (up.length) return `Passed on ${which}${after}. Next in line gets it: ${up.map(a => a.claim.buyer_name).join(', ')}${kit && mine.some(x => x.order_id) ? '. Tap Make orders to add it to their order.' : ''}`
    return `Passed on ${which}${after}. Nobody is waiting, so it’s open again.`
  }, [base, inv, kit, live, claimReply])

  // ---- Reading comments -------------------------------------------------------------------------------------
  /** Reads comments in order. Resolves with how many made new claims and how many were already counted. */
  const handleComments = useCallback((list: BotComment[], source: 'facebook' | 'practice', videoId: string | null) => {
    const stats = { fresh: 0, counted: 0, passes: 0 }
    const run = queue.current.then(async () => {
      for (const c of list) {
       try {
        // Already saved as a claim (say, the bot read it during the live): never count it twice.
        if (alreadyCounted(c, claimsRef.current)) { stats.counted++; continue }
        // REGISTER: the Page messages them privately in Messenger. Nobody watching sees it.
        if (/\bregister(ed|ing)?\b/i.test(c.text)) {
          let note = 'Practice: on a real live they get a private message asking for name, email and phone'
          if (source === 'facebook') note = kit ? await registerShopper(c.id) : `Wants to sign up. REGISTER sign-ups come with ${PLAN_NAMES.crown}.`
          addLiveComments([{ id: c.id, name: c.fromName, text: c.text, at: c.at }])
          pushFeed({ c, parsed: { kind: 'none' } as Parsed, note })
          continue
        }
        // RULES (any case, like "rules", "Rules?" or "what are the rules"): the room rules in a private message.
        if (/\brules\b|^\W*rule\W*$/i.test(c.text)) {
          const note = source === 'facebook' ? await sendRules(c.id) : 'Practice: on a real live they get your room rules in a private message'
          addLiveComments([{ id: c.id, name: c.fromName, text: c.text, at: c.at }])
          pushFeed({ c, parsed: { kind: 'none' } as Parsed, note })
          continue
        }
        const parsed = parseComment(c.text, rules, known)
        const { add, cancel } = applyComment(c, parsed, claimsRef.current)
        let note = ''
        if (add.length) {
          const rows = add.map(a => ({
            shop_id: shop!.id, live_id: id!, fb_video_id: videoId, comment_id: c.id, comment_text: c.text, commented_at: c.at,
            buyer_fb_id: c.fromId, buyer_name: c.fromName, live_number: a.live_number, variant_id: products.get(a.live_number)?.variantId || null,
            qty: a.qty, source,
          }))
          const { data, error } = await supabase.from('live_claims').insert(rows).select(CLAIM_SELECT)
          if (error && error.code !== '23505') note = `Not saved: ${error.message}`
          else if (data) {
            setAllClaims([...claimsRef.current, ...(data as Claim[])]); feedbackOk(); stats.fresh += data.length
            if (source === 'facebook') {
              const all = claimsRef.current
              const a = allocate(all, availability(base, all, !inv))
              for (const cl of data as Claim[]) {
                const got = a.get(cl.id)
                if (!got) continue
                if (got.won > 0) claimReply(cl.comment_id, 'won', cl.live_number)
                else if (got.waiting > 0) claimReply(cl.comment_id, 'waiting', cl.live_number, lineSpot(all, a, cl))
              }
            }
          }
          if (error?.code === '23505') stats.counted++
          if (!note) note = add.map(a => `#${showLive(a.live_number)}${a.qty > 1 ? ` ×${a.qty}` : ''}${known.has(a.live_number) || !inv ? '' : ' (not in inventory)'}`).join(', ')
        } else if (cancel.length) {
          note = await pass(c, cancel, source)
          stats.passes++
        } else if (parsed.kind === 'claim') note = 'Already claimed'
        else if (parsed.kind === 'cancel') {
          const who = buyerKey({ buyer_fb_id: c.fromId, buyer_name: c.fromName, comment_id: c.id })
          const nums = new Set(parsed.items.map(i => i.liveNumber))
          note = claimsRef.current.some(x => x.passed_at && buyerKey(x) === who && nums.has(x.live_number)) ? 'Pass already counted' : 'Pass, but they had no claim on that Live #'
          if (note === 'Pass already counted') stats.counted++
        }
        addLiveComments([{ id: c.id, name: c.fromName, text: c.text, at: c.at, claim: parsed.kind === 'claim' }])
        pushFeed({ c, parsed, note })
       } catch (e: any) {
        // One comment going wrong never stops the bot: show it and keep reading.
        addLiveComments([{ id: c.id, name: c.fromName, text: c.text, at: c.at }])
        pushFeed({ c, parsed: { kind: 'none' } as Parsed, note: `Couldn’t handle this one: ${e?.message ?? e}` })
       }
      }
    })
    queue.current = run.catch(() => {})
    return run.then(() => stats)
  }, [rules, known, products, shop, id, registerShopper, sendRules, inv, kit, pass, base, claimReply])

  // The bot is linked to the Page by itself: it finds the booked Shared Page slot this live runs in (the one
  // from On Air, or the newest slot linked to this live) and keeps checking whether that slot is on air.
  // Opening the bot after the live still finds the slot, so the replay's comments can be read.
  const [slot, setSlot] = useState<Slot | null>(null)
  useEffect(() => {
    if (!id) return
    let alive = true
    const wanted = params.get('slot')
    async function find() {
      let s: Slot | null = null
      if (wanted) s = await loadSlot(wanted).catch(() => null)
      else {
        const { data } = await supabase.from('live_slots').select(SLOT_FIELDS).eq('live_id', id!).neq('status', 'cancelled').order('starts_at', { ascending: false }).limit(1)
        s = ((data as any)?.[0] as Slot) ?? null
        // Not linked to this live? Use YOUR slot that's on the Page right now (or starting soon), and link it,
        // so the bot never needs a pasted link: the Page is already connected.
        if (!s) {
          const { data: u } = await supabase.auth.getUser()
          if (u.user) {
            const soon = new Date(Date.now() + 15 * 60000).toISOString()
            const { data: mine } = await supabase.from('live_slots').select(SLOT_FIELDS).eq('user_id', u.user.id)
              .in('status', ['ready', 'live']).lt('starts_at', soon).gt('ends_at', new Date().toISOString()).order('starts_at').limit(1)
            s = ((mine as any)?.[0] as Slot) ?? null
            if (s && !s.live_id) await supabase.rpc('link_slot_live', { p_slot: s.id, p_live: id! }).then(() => null, () => null)
          }
        }
      }
      if (alive) setSlot(s)
    }
    find()
    const t = setInterval(find, 10000)
    return () => { alive = false; clearInterval(t) }
  }, [id, params])
  const slotId = slot?.id ?? null
  useEffect(() => { foundSlotRef.current = slotId }, [slotId])
  const [replayEnded, setReplayEnded] = useState(false)

  // A host can also be live on the Page without a booked slot: then the bot finds the Page's current live.
  const [pageLive, setPageLive] = useState<{ videoId: string; title: string; token: string } | null>(null)
  const [now, setNow] = useState(Date.now())
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 5000); return () => clearInterval(t) }, [])
  const slotOnAir = !!slot && slot.status === 'live' && !!slot.fb_live_video_id && Date.parse(slot.ends_at) > now
  const slotPreview = !!slot && slot.status === 'ready'
  // Facebook has a live video for this slot (the private preview or the public live): its comments can be read.
  const slotReadable = !!slot && !!slot.fb_live_video_id && ['ready', 'live'].includes(slot.status) && Date.parse(slot.ends_at) > now
  useEffect(() => {
    if (slotReadable || mode !== 'idle') return
    let alive = true
    const look = () => findPageLive().then(l => { if (alive) setPageLive(l) })
    look()
    const t = setInterval(look, 20000)
    return () => { alive = false; clearInterval(t) }
  }, [slotReadable, mode])
  const onAir = slotReadable || !!pageLive

  // Bot off but you're live: still show every comment as it comes in (claims are counted once you tap Activate,
  // and the bot then catches up on the ones it missed, so nothing is lost).
  const [watchErr, setWatchErr] = useState('')
  useEffect(() => {
    if (mode !== 'idle' || (!slotReadable && !pageLive)) { setWatchErr(''); return }
    const show = (cs: BotComment[]) => {
      addLiveComments(cs.map(c => ({ id: c.id, name: c.fromName, text: c.text, at: c.at })))
      setFeed(f => {
        const have = new Set(f.map(x => x.c.id))
        const add = cs.filter(c => !have.has(c.id)).map(c => {
          const parsed = parseComment(c.text, rules, known)
          return { c, parsed, note: parsed.kind === 'none' ? '' : 'Bot is off: tap Activate bot to count this' }
        })
        return [...add.reverse(), ...f].slice(0, 300)
      })
    }
    const onStat = (s: StreamStatus, detail?: string) => setWatchErr(s === 'error' ? detail ?? 'Facebook didn’t answer' : '')
    const stopWatch = slotReadable && slotId
      ? listenToSlot(slotId, cs => show(cs), onStat)
      : listenToComments(pageLive!.videoId, pageLive!.token, show, onStat)
    return () => stopWatch()
  }, [mode, slotReadable, slotId, pageLive, rules, known])

  /** Activate bot: only while you're live on the Page. Practice and preview work any time. */
  async function startFacebook() {
    setConnectErr('')
    await dropPractice()
    // Testing with a Page token from Facebook's developer tools: any live video, by its link.
    if (manualToken.trim()) {
      const vid = parseVideoId(videoInput)
      if (!vid) { setConnectErr('Paste the link to the live video (or its number) from Facebook.'); return }
      stopRef.current?.()
      setMode('facebook')
      stopRef.current = listenToComments(vid, manualToken.trim(), cs => { handleComments(cs, 'facebook', vid) }, (s, detail) => setStatus({ s, detail }))
      return
    }
    if (slotId && (slotReadable || liveOver)) {
      // A booked slot on the shared Page: the app's server reads the comments for us.
      stopRef.current?.()
      setMode('facebook')
      stopRef.current = listenToSlot(slotId, (cs, vid) => { handleComments(cs, 'facebook', vid) }, (s, detail) => setStatus({ s, detail }), setReplayEnded)
      return
    }
    if (pageLive) {
      const vid = pageLive.videoId
      stopRef.current?.()
      setMode('facebook')
      stopRef.current = listenToComments(vid, pageLive.token, cs => { handleComments(cs, 'facebook', vid) }, (s, detail) => setStatus({ s, detail }))
      return
    }
    if (liveOver && parseVideoId(videoInput)) {
      // After the show, without a booked slot: a host can still watch the replay by its link.
      const vid = parseVideoId(videoInput)!
      const token = await getPageToken()
      if (!token) { setConnectErr('Facebook isn’t connected to the app yet, so the bot can’t read the replay.'); return }
      stopRef.current?.()
      setMode('facebook')
      stopRef.current = listenToComments(vid, token, cs => { handleComments(cs, 'facebook', vid) }, (s, detail) => setStatus({ s, detail }))
      return
    }
    setConnectErr('The app can’t find a live on your connected Facebook Page yet. Start your live from On Air (or go live on the Page), then tap Activate bot again.')
  }

  // ---- Replay shopping: buyers keep claiming in the comments after the live ends ------------------------------
  const [catching, setCatching] = useState(false)
  const [caught, setCaught] = useState<{ fresh: number; counted: number; passes: number; read: number; at: Date } | null>(null)
  async function checkReplay() {
    setConnectErr(''); setCatching(true)
    try {
      await dropPractice()
      let list: BotComment[]
      let vid: string | null = null
      if (slotId && !manualToken.trim()) list = await readAllComments({ slotId })
      else {
        vid = parseVideoId(videoInput)
        if (!vid) { setConnectErr('This live wasn’t on a booked time on your Page, so the app can’t find it by itself. Open “This live wasn’t on a booked Page time?” and add its link.'); return }
        const token = manualToken.trim() || await getPageToken()
        if (!token) { setConnectErr('Facebook isn’t connected to the app yet, so the bot can’t read the replay. You can still upload your Loyal Shops sales sheet again.'); return }
        list = await readAllComments({ videoId: vid, token })
      }
      const { fresh, counted, passes } = await handleComments(list, 'facebook', vid)
      setCaught({ fresh, counted, passes, read: list.length, at: new Date() })
      if (fresh || passes) toast([fresh && `${fresh} new claim${fresh === 1 ? '' : 's'}`, passes && `${passes} pass${passes === 1 ? '' : 'es'}`].filter(Boolean).join(' and ') + ' from the replay', { kind: 'ok' })
      else toast('No new claims or passes since last time', { kind: 'ok' })
    } catch (e: any) {
      setConnectErr(`Couldn’t read the replay: ${e?.message ?? e}`)
    } finally { setCatching(false) }
  }

  function startPractice() {
    stopRef.current?.()
    setMode('practice'); setStatus(null)
    const numbers = [...products.values()].filter(p => p.onList).map(p => p.liveNumber)
    const script = practiceComments(numbers.length ? numbers : [...products.keys()].slice(0, 4))
    let i = 0
    const t = setInterval(() => {
      if (i >= script.length) { clearInterval(t); setMode('idle'); toast('Practice live finished', { kind: 'ok' }); return }
      const c = script[i++]
      handleComments([{ ...c, id: `practice-${Date.now()}-${i}`, at: new Date().toISOString() }], 'practice', null)
    }, 1100)
    stopRef.current = () => clearInterval(t)
  }

  function stop() { stopRef.current?.(); stopRef.current = null; setMode('idle'); setStatus(null) }

  // ---- Fixing things by hand ----------------------------------------------------------------------------------
  async function unclaim(c: Claim) {
    tap()
    await supabase.from('live_claims').update({ state: 'cancelled' }).eq('id', c.id)
    setAllClaims(claimsRef.current.map(x => (x.id === c.id ? { ...x, state: 'cancelled' } : x)))
    toast(`Took #${showLive(c.live_number)} from ${c.buyer_name}`, {
      undo: async () => {
        await supabase.from('live_claims').update({ state: 'active' }).eq('id', c.id)
        setAllClaims(claimsRef.current.map(x => (x.id === c.id ? { ...x, state: 'active' } : x)))
      },
    })
  }

  const [manual, setManual] = useState({ name: '', number: '', qty: '1' })
  async function addManual() {
    const n = manual.number.replace(/\D/g, '').padStart(4, '0')
    if (!manual.name.trim() || !/^\d{4}$/.test(n)) return
    const { data, error } = await supabase.from('live_claims').insert({
      shop_id: shop!.id, live_id: id!, buyer_name: manual.name.trim(), live_number: n, variant_id: products.get(n)?.variantId || null,
      qty: Math.max(1, parseInt(manual.qty, 10) || 1), source: 'manual', comment_text: 'Added by hand',
    }).select(CLAIM_SELECT).single()
    if (error) { toast(error.message, { kind: 'bad' }); return }
    setAllClaims([...claimsRef.current, data as Claim])
    setManual({ name: manual.name, number: '', qty: '1' })
    feedbackOk()
  }

  /** Pretend buyers go away before real comments are read, so only real shoppers are in line. */
  async function dropPractice() {
    if (!claimsRef.current.some(c => c.source === 'practice' && !c.order_id)) return
    const { error } = await supabase.from('live_claims').delete().eq('live_id', id!).eq('source', 'practice').is('order_id', null)
    if (!error) setAllClaims(claimsRef.current.filter(c => c.source !== 'practice' || c.order_id))
  }
  async function clearPractice() {
    if (!window.confirm('Remove all practice claims from this live?')) return
    await dropPractice()
    load()
  }

  // ---- Turning claims into orders -----------------------------------------------------------------------------
  const winners = [...alloc.values()].filter(a => a.won > 0)
  // A claimed number that isn't in your inventory isn't a real sale: it never goes on an order (Logan's rule).
  // Practice claims are pretend: they never become orders or count as sales.
  const toOrder = winners.filter(a => a.claim.source !== 'practice' && !a.claim.order_id && products.has(a.claim.live_number))
  const notOnFile = winners.filter(a => !a.claim.order_id && !products.has(a.claim.live_number))
  const buyersToOrder = new Set(toOrder.map(a => a.claim.buyer_name.trim().toLowerCase()))
  const salesTotal = winners.reduce((s, a) => s + a.won * (products.get(a.claim.live_number)?.price ?? 0), 0)

  async function createOrders() {
    if (!kit) return
    if (!shop || !live || !toOrder.length) return
    setBusy(true)
    const ids: string[] = []
    try {
      const list0 = shop ? await loadShopCustomers(shop.id) : []
      // A claim added by hand joins the same order as that person's comment claims.
      const fbByName = new Map(toOrder.filter(a => a.claim.buyer_fb_id).map(a => [a.claim.buyer_name.trim().toLowerCase(), buyerKey(a.claim)]))
      const groups = new Map<string, typeof toOrder>()
      for (const a of toOrder) {
        const k = a.claim.buyer_fb_id ? buyerKey(a.claim) : fbByName.get(a.claim.buyer_name.trim().toLowerCase()) ?? buyerKey(a.claim)
        groups.set(k, [...(groups.get(k) ?? []), a])
      }
      for (const list of groups.values()) {
        const c0 = list.find(a => a.claim.buyer_fb_id)?.claim ?? list[0].claim
        const name = c0.buyer_name.trim()
        const who = { fbId: c0.buyer_fb_id, name, key: buyerKey(c0) }
        let cust: LinkCustomer | undefined = findCustomer(who, list0, picked)?.cust
        if (!cust) {
          const { data, error } = await supabase.from('customers').insert({ shop_id: shop.id, name, handle: name, facebook_id: c0.buyer_fb_id }).select('id').single()
          if (error) throw error
          cust = { id: data.id, name, handle: name, facebook_id: c0.buyer_fb_id, email: null, phone: null, address1: null, city: null, state: null, zip: null }
          list0.push(cust)
        } else {
          const err = await saveLink(who, cust, list0)
          if (err) throw new Error(err)
        }
        const lines = list.map(a => {
          const p = products.get(a.claim.live_number)
          return {
            shop_id: shop.id, variant_id: p?.variantId || null, live_number: a.claim.live_number,
            description: a.claim.live_number === FREE_LIVE ? FREE_LINE : p ? `${p.name}${p.label && p.label !== 'One size' ? ` - ${p.label}` : ''}` : a.claim.comment_text, qty: a.won, price: p?.price ?? null,
          }
        })
        const total = lines.reduce((s, l) => s + (l.price ?? 0) * l.qty, 0)
        // Bought more from the replay? If their order from this live isn't picked yet, it joins that same box.
        const { data: open } = await supabase.from('orders').select('id,total')
          .eq('live_id', live.id).eq('customer_id', cust.id).eq('status', 'open').order('created_at').limit(1)
        let order: { id: string }
        if (open?.[0]) {
          order = open[0]
        } else {
          const { data: made, error: oErr } = await supabase.from('orders')
            .insert({ shop_id: shop.id, customer_id: cust.id, live_id: live.id, live_date: new Date(live.starts_at).toLocaleDateString('en-CA'), source: 'live_bot', total })
            .select('id').single()
          if (oErr) throw oErr
          order = made
        }
        ids.push(order.id)
        const { error: lErr } = await supabase.from('order_lines').insert(lines.map(l => ({ ...l, order_id: order.id })))
        if (lErr) throw lErr
        await supabase.from('live_claims').update({ order_id: order.id }).in('id', list.map(a => a.claim.id))
        // Total from every line on the order, so replay sales add to the live's sales exactly once.
        await recomputeOrderTotal(order.id)
      }
      loadCusts()
      feedbackOk()
      toast(`Created ${ids.length} order${ids.length === 1 ? '' : 's'}`, { kind: 'ok' })
      navigate(`/pick?orders=${ids.join(',')}`)
    } catch (e: any) {
      toast(`Stopped after ${ids.length} order(s): ${e.message ?? e}`, { kind: 'bad' })
      load()
    } finally { setBusy(false) }
  }

  function downloadSales() {
    // Winners first, then everyone waiting in line (Backup 1, 2, 3… in comment order), then who passed.
    const rows = [['Status', 'Customer name', 'Facebook name', 'Facebook ID', 'Live #', 'Description', 'Qty', 'Price', 'Claimed at', 'Comment']]
    const desc = (n: string) => { const p = products.get(n); return p ? `${p.name} ${p.label === 'One size' ? '' : p.label}`.trim() : '' }
    const price = (n: string) => { const p = products.get(n); return p ? p.price.toFixed(2) : '' }
    const row = (status: string, c: Claim, qty: number) => rows.push([status, c.buyer_name, c.buyer_name, c.buyer_fb_id ?? '', c.live_number, desc(c.live_number), String(qty), price(c.live_number), new Date(c.commented_at).toLocaleTimeString(), c.comment_text ?? ''])
    for (const a of winners) if (a.claim.source !== 'practice') row('Won', a.claim, a.won)
    for (const b of board) b.waiting.filter(a => a.claim.source !== 'practice').forEach((a, i) => row(`Backup ${i + 1}`, a.claim, a.waiting))
    for (const b of board) for (const c of b.passed) if (c.state === 'passed' && c.source !== 'practice') row(`Passed: ${c.pass_text ?? ''}`.trim(), c, c.qty)
    downloadFile(`${(live?.title ?? 'live').replace(/[^\w$ -]+/g, '').trim().replace(/\s+/g, '-')}${live ? `-${localDay(live.starts_at)}-${localTimeTag(live.starts_at)}` : ''}-sales.csv`, toCsv(rows) + '\r\n')
  }

  // ---- Board: one card per Live # that got a claim, plus tonight's list --------------------------------------
  const board = useMemo(() => {
    const nums = new Set<string>([...products.values()].filter(p => p.onList).map(p => p.liveNumber))
    for (const c of claims) if (c.state === 'active' || c.state === 'passed') nums.add(c.live_number)
    return [...nums].map(n => {
      const list = [...alloc.values()].filter(a => a.claim.live_number === n)
      const passed = claims.filter(c => c.live_number === n && (c.state === 'passed' || (c.state === 'active' && c.passed_at)))
      return { n, p: products.get(n), won: list.filter(a => a.won > 0), waiting: list.filter(a => a.waiting > 0), passed }
    }).sort((a, b) => (b.won.length + b.waiting.length) - (a.won.length + a.waiting.length) || a.n.localeCompare(b.n))
  }, [products, claims, alloc])

  // ---- Buyers: each person's cart, with a thank-you message ready to paste into Messenger ----------------------
  const buyers = useMemo(() => {
    type B = { key: string; name: string; fbId: string | null; lines: { liveNumber: string; title: string; qty: number; price: number }[]; waiting: string[]; ordered: boolean }
    const m = new Map<string, B>()
    for (const a of alloc.values()) {
      if (!a.won && !a.waiting) continue
      const key = buyerKey(a.claim)
      const b: B = m.get(key) ?? { key, name: a.claim.buyer_name, fbId: a.claim.buyer_fb_id, lines: [], waiting: [], ordered: true }
      const p = products.get(a.claim.live_number)
      if (a.won) {
        b.lines.push({ liveNumber: a.claim.live_number, title: p ? `${p.name}${p.label && p.label !== 'One size' ? ` - ${p.label}` : ''}` : 'Item', qty: a.won, price: p?.price ?? 0 })
        if (!a.claim.order_id) b.ordered = false
      }
      if (a.waiting) b.waiting.push(a.claim.live_number)
      m.set(key, b)
    }
    const total = (b: B) => b.lines.reduce((s, l) => s + l.qty * l.price, 0)
    return [...m.values()].sort((x, y) => total(y) - total(x))
  }, [alloc, products])

  async function linkTo(cust: LinkCustomer) {
    if (!linking) return
    const err = await saveLink(linking, cust, custs)
    if (err) { toast(err, { kind: 'bad' }); return }
    setPicked(m => new Map(m).set(linking.key, cust.id))
    setCusts(c => [...c])
    toast(`${linking.name} is tied to ${cust.name}`, { kind: 'ok' })
    setLinking(null); setLinkQ('')
  }

  async function copyMessage(b: (typeof buyers)[number]) {
    const text = buyerMessage(rules.message ?? DEFAULT_BUYER_MESSAGE, { name: b.name, live: live?.title ?? 'our live', lines: b.lines })
    try { await navigator.clipboard.writeText(text); toast(`Copied ${b.name.split(' ')[0]}’s message`, { kind: 'ok' }) } catch { window.prompt('Copy this message', text) }
    setSent(s => new Set(s).add(b.key))
  }

  if (live === undefined) return <p className="muted">Loading…</p>
  if (live === null) return <div className="empty card"><b>That live wasn't found</b><Link className="btn ghost" to="/calendar">Calendar</Link></div>

  const statusText = mode === 'practice' ? 'Practice live running'
    : mode === 'facebook' && replayEnded && status?.s === 'polling' ? 'Watching the replay’s comments (checks every 30 seconds)'
    : mode === 'facebook' ? (status?.s === 'live' ? 'Listening to comments' : status?.s === 'polling' ? 'Reading comments (checks every few seconds)' : status?.s === 'error' ? `Having trouble: ${status.detail ?? ''}` : 'Connecting to Facebook…')
    : 'Not listening'
  const liveOver = replayEnded || (slot ? Date.parse(slot.ends_at) < now : Date.parse(live.starts_at) + (live.duration_min || 90) * 60000 < Date.now())
  const practiceCount = claims.filter(c => c.source === 'practice' && !c.order_id).length
  const shown = filter === 'claims' ? feed.filter(f => f.parsed.kind !== 'none') : feed

  const claimedByNum = new Map<string, number>()
  for (const a of winners) claimedByNum.set(a.claim.live_number, (claimedByNum.get(a.claim.live_number) ?? 0) + a.won)
  const airText = slotOnAir ? `You’re live on the Page · ends ${fmtTime(slot!.ends_at)}`
    : pageLive ? `Live on the Page now: ${pageLive.title}`
    : slotPreview ? `Private preview. You go public at ${fmtTime(slot!.starts_at)}`
    : slot && Date.parse(slot.starts_at) > now ? `Booked for ${fmtTime(slot.starts_at)}. Not live yet`
    : 'Not live yet'

  return (
    <div className="stack wide-gap has-comment-dock">
      <Link to={`/lives/${live.id}`} className="back-link">‹ {live.title}</Link>
      <div className="page-head">
        <div>
          <span className="eyebrow">Comment bot · {liveWhen(live)}</span>
          <h1>{live.title}</h1>
          <span className={`bot-status ${mode}`}><span className="bot-dot" />{statusText}</span>
          {mode === 'facebook' && replyErr && <span className="muted small">Replies under claims aren’t posting yet: {replyErr}. The bot still counts every claim.</span>}
        </div>
        <div className="row-gap">
          {slot && !liveOver && <Link className="btn ghost" to={`/on-air/${slot.id}`}>On Air</Link>}
          <button className="btn ghost" onClick={() => setRulesOpen(true)}>Bot settings</button>
        </div>
      </div>

      {!liveOver && (
        <div className={`card bot-go ${onAir ? 'on-air' : ''}`}>
          <div className="row-between">
            <span className={`bot-air ${onAir ? '' : 'off'}`}><span className="bot-dot" />{airText}</span>
            {mode !== 'idle' && <button className="btn ghost small" onClick={stop}>{mode === 'practice' ? 'Stop practice' : 'Turn bot off'}</button>}
          </div>
          {mode === 'idle' && <>
            <button className="btn primary activate" disabled={!onAir && !manualToken.trim()} onClick={startFacebook}>{onAir ? '🤖 Activate bot' : '🤖 Activate bot (once you’re live)'}</button>
            <span className="muted small">
              {onAir
                ? <>The bot reads every comment on your live. When someone writes a claim word and the Live #, like <b>{(rules.prefixes?.[0] ?? 'DD').toUpperCase()}7384</b>, it gives them that piece. Everyone after waits in line, and <b>Pass 7384</b> hands it to the next person. Only you and your team see who claimed.</>
                : slot
                  ? <>The bot is linked to your booked slot on your connected Page. Start your live on <Link to={`/on-air/${slot.id}`}>On Air</Link> and this button lights up by itself. No links to paste.</>
                  : <>The bot works while you’re live on the Page. <Link to={`/shared-page?book=${live.id}`}>Book your time on the Page</Link> to get your Go Live key.</>}
            </span>
            <div className="row-gap">
              <button className="btn outline-gold" onClick={startPractice}>Practice with pretend buyers</button>
              <span className="muted small self-start">Works any time, live or not. Practice claims are marked so you can clear them.</span>
            </div>
            {watchErr && <p className="danger-text small">Facebook isn’t sending this live’s comments right now: {watchErr}</p>}
            <details className="muted small">
              <summary>For developers: test with a Page token</summary>
              <input placeholder="Facebook live link or video number" value={videoInput} onChange={e => setVideoInput(e.target.value)} />
              <input type="password" autoComplete="off" placeholder="Page access token (kept only until you close this page)" value={manualToken} onChange={e => setManualToken(e.target.value)} />
            </details>
          </>}
          {connectErr && <p className="danger-text">{connectErr}</p>}
          <div className="bot-stats">
            <div className="stat"><span>💬 Comments</span><b>{feed.length}</b></div>
            <div className="stat"><span>🛍️ Claimed</span><b>{winners.reduce((s, a) => s + a.won, 0)}</b></div>
            <div className="stat"><span>👑 Buyers</span><b>{new Set(winners.map(a => buyerKey(a.claim))).size}</b></div>
            <div className="stat"><span>💰 Sales so far</span><b className="gold">{money(salesTotal)}</b></div>
          </div>
        </div>
      )}

      {!liveOver && <StreamBanner liveId={live.id} claimed={claimedByNum} />}

      {regs.length > 0 && (
        <div className="card stack">
          <div className="row-between"><b className="big-text">Signing up (REGISTER)</b><span className="muted small">{regs.filter(r => r.step === 'done').length} of {regs.length} finished</span></div>
          <span className="muted small">These shoppers commented REGISTER. The Page sent each one a private link to add their name, email, phone and shipping address. Finished ones are saved in your Customers, and only yours.</span>
          <div className="reg-list">
            {regs.map(r => (
              <div key={r.id} className="reg-row">
                <b className="grow">{r.name || r.fb_name || 'Shopper'}</b>
                <span className={`status-pill ${r.step === 'done' ? 'packed' : r.step === 'failed' ? 'danger' : ''}`}>{REG_STEP[r.step] ?? r.step}</span>
                {r.error && <span className="danger-text small">{r.error}</span>}
              </div>
            ))}
          </div>
        </div>
      )}

      {liveOver && (
        <div className="card stack bot-connect replay-card">
          <b className="big-text">Shoppers still buying from the replay?</b>
          <span className="muted">Lots of buyers watch the replay after the live and claim in the comments. The bot reads those comments too. Tap <b>Check replay comments</b> any time: it reads every comment again, adds only the <b>new</b> claims, and skips the ones it already counted, so nobody is charged twice. <b>Passes after the show count too:</b> when someone writes Pass 7384 on the replay, it comes off their order (if it isn’t picked yet) and the next person in line gets it.</span>
          {!slotId && mode === 'idle' && (
            <details className="muted small">
              <summary>This live wasn’t on a booked Page time?</summary>
              <input placeholder="Facebook live link or video number" value={videoInput} onChange={e => setVideoInput(e.target.value)} />
            </details>
          )}
          <div className="row-gap">
            <button className="btn gold" disabled={catching} onClick={checkReplay}>{catching ? 'Reading the replay…' : 'Check replay comments'}</button>
            {mode === 'idle' && <button className="btn outline-gold" onClick={startFacebook}>Keep watching the replay</button>}
            {mode !== 'idle' && <button className="btn ghost" onClick={stop}>Stop watching</button>}
          </div>
          {caught && (
            <div className="replay-result" role="status">
              <div className="stat"><span>New claims added</span><b className="gold">{caught.fresh}</b></div>
              <div className="stat"><span>New passes</span><b>{caught.passes}</b></div>
              <div className="stat"><span>Already counted (skipped)</span><b>{caught.counted}</b></div>
              <div className="stat"><span>Comments read</span><b>{caught.read}</b></div>
              <span className="muted small">Checked at {caught.at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.{caught.fresh + caught.passes > 0 ? ' Tap Make orders below to add the new sales.' : ''}</span>
            </div>
          )}
          {connectErr && <p className="danger-text">{connectErr}</p>}
        </div>
      )}

      <div className="bot-layout">
        <section className="stack">
          <div className="row-between">
            <h2>{view === 'items' ? 'Who got what' : 'Buyers'}</h2>
            <div className="seg-mini">
              <button className={view === 'items' ? 'on' : ''} onClick={() => setView('items')}>Items ({board.length})</button>
              <button className={view === 'buyers' ? 'on' : ''} onClick={() => setView('buyers')}>Buyers ({buyers.length})</button>
            </div>
          </div>
          {view === 'buyers' && buyers.length === 0 && <div className="empty card"><b>No buyers yet</b><span className="muted">Everyone who claims something gets a cart here, with their total and a thank-you message to send.</span></div>}
          {view === 'buyers' && (
            <div className="bot-board">
              {buyers.map(b => {
                const total = b.lines.reduce((s, l) => s + l.qty * l.price, 0)
                return (
                  <div key={b.key} className="card bot-item">
                    <div className="row-between"><b>{b.name}</b><span className="bot-count">{money(total)}</span></div>
                    {b.lines.map(l => <span key={l.liveNumber} className="small"><span className="gold strong">#{showLive(l.liveNumber)}</span> {l.title}{l.qty > 1 ? ` ×${l.qty}` : ''}</span>)}
                    {b.waiting.length > 0 && <span className="muted small">In line for {b.waiting.map(n => `#${n}`).join(', ')}</span>}
                    {(() => {
                      const hit = findCustomer(b, custs, picked)
                      const missing = hit ? customerMissing(hit.cust) : []
                      return (
                        <div className="buyer-link small">
                          {hit
                            ? <><Link to={`/customers?id=${hit.cust.id}`}>👤 {hit.cust.name}</Link>
                                <span className="muted">{hit.how === 'facebook' ? ' · same Facebook account' : hit.how === 'picked' ? ' · you tied them' : ' · matched by name'}</span>
                                {missing.length > 0 && <span className="chip-mini warn">Needs {missing.join(', ')}</span>}</>
                            : <span className="muted">New shopper: a customer record is made when you create orders.</span>}
                          <button className="link-btn" onClick={() => { setLinking({ key: b.key, fbId: b.fbId, name: b.name }); setLinkQ('') }}>{hit ? 'Change' : 'Tie to a customer'}</button>
                        </div>
                      )
                    })()}
                    <div className="row-gap">
                      {b.lines.length > 0 && <button className={`btn small ${sent.has(b.key) ? 'ghost' : 'outline-gold'}`} onClick={() => copyMessage(b)}>{sent.has(b.key) ? 'Copied ✓' : 'Copy message'}</button>}
                      {b.ordered && b.lines.length > 0 && <span className="status-pill packed">Ordered</span>}
                    </div>
                  </div>
                )
              })}
            </div>
          )}
          {view === 'items' && board.length === 0 && <div className="empty card"><b>No items yet</b><span className="muted">Add items to this live, or start the bot and claims will show up here.</span></div>}
          {view === 'items' && <div className="bot-board">
            {board.map(({ n, p, won, waiting, passed }) => {
              const sold = won.reduce((s, a) => s + a.won, 0)
              const cap = p?.available ?? available.get(n) ?? 0
              return (
                <div key={n} className={`card bot-item ${!p && inv ? 'unknown' : !p ? '' : sold >= cap && cap > 0 ? 'soldout' : ''}`}>
                  <div className="row-between">
                    <span className="live-num small-live">#{showLive(n)}</span>
                    <span className={`bot-count ${sold >= cap && cap > 0 ? 'full' : ''}`}>{p ? `${sold} of ${cap}` : inv ? 'Not in inventory' : won.length ? 'Claimed' : 'Open'}</span>
                  </div>
                  <b>{p ? p.name : inv ? 'Unknown Live #' : `Live #${showLive(n)}`}</b>
                  {p && <span className="muted small">{p.label !== 'One size' ? `${p.label} · ` : ''}{money(p.price)}{p.onList ? '' : ' · not on tonight’s list'}</span>}
                  {won.map(a => (
                    <div key={a.claim.id} className="bot-buyer">
                      <span className="grow">{a.claim.buyer_name}{a.won > 1 ? ` ×${a.won}` : ''}{a.claim.source !== 'facebook' && <span className="muted small"> · {a.claim.source === 'manual' ? 'by hand' : 'practice'}</span>}{a.claim.passed_at && <span className="warn-text small"> · passed after it was packed, check by hand</span>}</span>
                      {a.claim.order_id ? <span className="status-pill packed">Ordered</span> : <button className="icon-btn small" aria-label={`Take from ${a.claim.buyer_name}`} onClick={() => unclaim(a.claim)}>×</button>}
                    </div>
                  ))}
                  {waiting.length > 0 && (
                    <div className="bot-wait">
                      <span className="eyebrow">Waiting in line</span>
                      {waiting.map((a, i) => (
                        <div key={a.claim.id} className="bot-buyer dim">
                          <span className="grow">{i + 1}. {a.claim.buyer_name}{a.waiting > 1 ? ` ×${a.waiting}` : ''}</span>
                          {!a.claim.order_id && <button className="icon-btn small" aria-label={`Remove ${a.claim.buyer_name} from line`} onClick={() => unclaim(a.claim)}>×</button>}
                        </div>
                      ))}
                    </div>
                  )}
                  {passed.some(c => c.state === 'passed') && (
                    <span className="muted small">Passed: {passed.filter(c => c.state === 'passed').map(c => `${c.buyer_name}${live && c.passed_at && Date.parse(c.passed_at) > Date.parse(live.starts_at) + (live.duration_min || 90) * 60000 ? ' (after the show)' : ''}`).join(', ')}</span>
                  )}
                </div>
              )
            })}
          </div>}

          <Sheet open={!!linking} onClose={() => setLinking(null)} title={linking ? `Who is ${linking.name}?` : ''}>
            {linking && (
              <div className="stack">
                <span className="muted">Pick their customer record. {linking.fbId ? 'Their Facebook account is saved on it, so every claim they make from now on finds them by itself.' : 'Their Facebook name is saved on it.'}</span>
                <input autoFocus placeholder="Search name, Facebook name, email or phone" value={linkQ} onChange={e => setLinkQ(e.target.value)} />
                <div className="stack tight-gap">
                  {custs.filter(c => { const s = linkQ.trim().toLowerCase(); return !s || [c.name, c.handle, c.email, c.phone].some(v => (v ?? '').toLowerCase().includes(s)) })
                    .slice(0, 40).map(c => (
                      <button key={c.id} className="box-row" onClick={() => linkTo(c)}>
                        <b className="grow">{c.name}{c.handle && c.handle !== c.name ? <span className="muted"> · {c.handle}</span> : null}</b>
                        {c.facebook_id && <span className="chip-mini">Facebook tied</span>}
                        {c.email && <span className="muted small">{c.email}</span>}
                      </button>
                    ))}
                  {custs.length === 0 && <span className="muted">No customers yet. Create orders and the bot makes one for each buyer.</span>}
                </div>
              </div>
            )}
          </Sheet>

          <details className="card stack bot-more">
            <summary>Add a claim by hand</summary>
            <span className="muted small">For a sale the bot missed, or someone who bought another way.</span>
            <div className="row-gap">
              <input className="grow" placeholder="Buyer’s Facebook name" value={manual.name} onChange={e => setManual({ ...manual, name: e.target.value })} />
              <input style={{ width: 110 }} inputMode="numeric" placeholder="Live #" value={manual.number} onChange={e => setManual({ ...manual, number: e.target.value })} />
              <input style={{ width: 70 }} inputMode="numeric" placeholder="Qty" value={manual.qty} onChange={e => setManual({ ...manual, qty: e.target.value })} />
              <button className="btn ghost" onClick={addManual}>Add</button>
            </div>
          </details>
        </section>

        <aside className="stack">
          <div className="row-between">
            <h2>Comments</h2>
            <div className="seg-mini">
              <button className={filter === 'claims' ? 'on' : ''} onClick={() => setFilter('claims')}>Claims</button>
              <button className={filter === 'all' ? 'on' : ''} onClick={() => setFilter('all')}>All</button>
            </div>
          </div>
          <div className="card bot-feed">
            {shown.length === 0 && <span className="muted small">{mode === 'idle' ? (onAir ? 'Waiting for comments… they show up here the moment shoppers type.' : 'Comments show up here as soon as you’re live.') : 'Waiting for comments…'}</span>}
            {shown.map(f => (
              <div key={f.c.id} className={`bot-comment ${f.parsed.kind}`}>
                <div className="row-between"><b>{f.c.fromName}</b><span className="muted small">{new Date(f.c.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' })}</span></div>
                <span>{f.c.text}</span>
                {f.note && <span className={`small ${f.parsed.kind === 'claim' ? 'gold' : 'muted'}`}>{f.note}</span>}
              </div>
            ))}
          </div>
        </aside>
      </div>

      <div className="card stack bot-finish">
        <div className="row-between">
          <div className="stack tight-gap">
            <b className="big-text">Done selling?</b>
            <span className="muted">{!kit ? (winners.length ? `Download your sales sheet: every winning claim, in the order people commented. Orders and Pick and pack come with ${PLAN_NAMES.crown}.` : 'Your sales sheet fills in once people claim items.') : toOrder.length ? `Make orders for ${buyersToOrder.size} buyer${buyersToOrder.size === 1 ? '' : 's'}. They go straight to Pick and pack. Add addresses in Customers before shipping.` : winners.length ? 'Every claim is already in an order.' : 'Orders appear here once people claim items.'}</span>
            {kit && notOnFile.length > 0 && <span className="small warn-text">{notOnFile.length} claim{notOnFile.length === 1 ? '' : 's'} skipped, number not on file: {notOnFile.map(a => `#${showLive(a.claim.live_number)} (${a.claim.buyer_name})`).join(', ')}. Add the item to your stock if it's real, and the claim joins the next orders.</span>}
          </div>
          <div className="row-gap">
            <button className="btn ghost" disabled={!winners.length} onClick={downloadSales}>Download sales sheet</button>
            {kit && <button className="btn primary" disabled={busy || !toOrder.length} onClick={createOrders}>{busy ? 'Making orders…' : `Make ${buyersToOrder.size} order${buyersToOrder.size === 1 ? '' : 's'}`}</button>}
          </div>
        </div>
        {practiceCount > 0 && <button className="link-btn self-start" onClick={clearPractice}>Remove {practiceCount} practice claim{practiceCount === 1 ? '' : 's'}</button>}
      </div>

      {rulesOpen && <RulesSheet open rules={rules} onClose={() => setRulesOpen(false)} onSave={r => { updateSettings({ botRules: r }); setRulesOpen(false); toast('Saved', { kind: 'ok' }) }} />}
      <CommentDock />
    </div>
  )
}

const REG_STEP: Record<string, string> = {
  sent: 'Messaged', link: 'Link sent, filling it in', name: 'Asked their name', email: 'Asked their email', phone: 'Asked their phone', confirm: 'Checking it’s right',
  fix: 'Fixing something', fix_name: 'Fixing their name', fix_email: 'Fixing their email', fix_phone: 'Fixing their phone',
  done: 'Registered ✓', failed: 'Couldn’t message', stopped: 'Stopped',
}

function RulesSheet({ open, rules, onClose, onSave }: { open: boolean; rules: BotRules; onClose: () => void; onSave: (r: BotRules) => void }) {
  const [message, setMessage] = useState(rules.message ?? DEFAULT_BUYER_MESSAGE)
  const up = (l: string[] | undefined) => (l ?? []).map(w => w.toUpperCase()).join(', ') || 'none'
  return (
    <Sheet open={open} onClose={onClose} title="Bot settings">
      <div className="stack">
        <div className="card stack tight-gap">
          <b>Claim and pass words</b>
          <span className="small">Claim words: <b>{up(rules.prefixes)}</b> (like {(rules.prefixes?.[0] ?? 'DD').toUpperCase()}7384) · Pass words: <b>{up(passWords(rules))}</b></span>
          <Link className="btn outline-gold small self-start" to="/settings/claims" onClick={onClose}>Change them in Settings</Link>
        </div>
        <label>Thank-you message for each buyer<textarea rows={6} value={message} onChange={e => setMessage(e.target.value)} /></label>
        <span className="muted small">These fill in for each buyer: {'{first}'} first name, {'{name}'} full name, {'{items}'} what they got, {'{count}'} how many pieces, {'{total}'} their total, {'{live}'} the live’s title.</span>
        <button className="btn gold" onClick={() => onSave({ ...rules, message: message.trim() || DEFAULT_BUYER_MESSAGE })}>Save</button>
      </div>
    </Sheet>
  )
}
