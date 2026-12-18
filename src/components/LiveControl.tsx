import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import StreamBanner from './StreamBanner'
import { addLiveComments } from '../lib/liveComments'
import { HIDDEN_NAME } from '../lib/fbcomments'
import { useSession } from '../lib/session'
import { loadStreamCard, setRoomRules } from '../lib/streamBanner'

type Comment = { id: string; message: string; created_time: string; from?: { id: string; name: string } }

/** Claim-looking comments: "sold", 4-digit Live Numbers, or DD-style claim words. */
const isClaim = (m: string) => /\b(sold|claim|mine)\b|\b\d{4}\b|\bDD\w*/i.test(m)

/**
 * The seller's live control panel on a booked Shared Page slot: the product banner and room rules for
 * the stream (type the next Live # and press Enter), and the Facebook comments in real time.
 */
export default function LiveControl({ slotId, liveId, active }: { slotId: string; liveId: string | null; active: boolean }) {
  const [comments, setComments] = useState<Comment[]>([])
  const [commentNote, setCommentNote] = useState('')
  const { shop } = useSession()
  const shopId = shop?.id

  // Comments in real time (every 3 seconds while live).
  useEffect(() => {
    if (!active) return
    let alive = true, since: string | undefined, lastPop = 0
    async function poll() {
      const { data, error } = await supabase.functions.invoke('facebook-live-comments', { body: { live_slot_id: slotId, since } })
      if (!alive) return
      if (error) { const msg = (await (error as any).context?.json?.().catch(() => null))?.error; setCommentNote(msg ? `Facebook isn’t sending comments right now: ${msg}` : 'Comments show here once the Facebook Page is connected.'); return }
      setCommentNote('')
      const fresh = ((data?.comments ?? []) as Comment[])
      if (fresh.length) {
        // Someone typed RULES: pop the rules note open on the video for everyone (at most once a minute).
        if (shopId && fresh.some(c => /^\W*rules?\W*$/i.test(c.message)) && Date.now() - lastPop > 60000) {
          lastPop = Date.now()
          loadStreamCard(shopId).then(({ rules: r }) => { if (r?.on && r.lines?.length) return setRoomRules(shopId, { ...r, openAt: new Date().toISOString() }) }).catch(() => null)
        }
        addLiveComments(fresh.map(c => ({ id: c.id, name: c.from?.name ?? HIDDEN_NAME, text: c.message, at: c.created_time, claim: isClaim(c.message) })))
        setComments(prev => {
          const seen = new Set(prev.map(c => c.id))
          return [...fresh.filter(c => !seen.has(c.id)).reverse(), ...prev].slice(0, 200)
        })
        // Comments come oldest first: ask again from a little before the newest one.
        since = new Date(Date.parse(fresh[fresh.length - 1].created_time) - 10000).toISOString()
      }
    }
    poll()
    const t = setInterval(poll, 2000)
    return () => { alive = false; clearInterval(t) }
  }, [active, slotId, shopId])

  return (
    <div className="live-control">
      <StreamBanner liveId={liveId} />

      <div className="card stack">
        <h2>Live comments</h2>
        {commentNote && <p className="muted small">{commentNote}</p>}
        {!active && <p className="muted small">Comments appear here while you are live.</p>}
        <div className="comment-feed" aria-live="polite">
          {comments.map(c => (
            <div key={c.id} className={`comment ${isClaim(c.message) ? 'claim' : ''}`}>
              <b>{c.from?.name ?? HIDDEN_NAME}</b> <span>{c.message}</span>
            </div>
          ))}
        </div>
      </div>

    </div>
  )
}
