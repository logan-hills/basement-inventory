import { useEffect, useRef, useState } from 'react'
import { liveComments, onLiveComments, type LiveComment } from '../lib/liveComments'

/**
 * Your live's comments, always at the bottom of the screen while you sell (made for phones):
 * the newest few as a ticker, tap to open the full chat. Shows every comment, not just claims,
 * so you can read along and talk with your buyers.
 */
export default function CommentDock() {
  const [all, setAll] = useState<LiveComment[]>(liveComments())
  const [open, setOpen] = useState(false)
  const [seen, setSeen] = useState(0)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => onLiveComments(setAll), [])
  useEffect(() => { if (open) { setSeen(all.length); box.current?.scrollTo({ top: box.current.scrollHeight }) } }, [open, all.length])
  if (!all.length) return null
  const last = all.slice(-3)
  const unread = open ? 0 : all.length - seen
  const when = (at: string) => new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  return (
    <div className={`comment-dock no-print ${open ? 'open' : ''}`}>
      <button type="button" className="comment-dock-bar" onClick={() => setOpen(o => !o)} aria-expanded={open}>
        <span>💬 Comments <b>{all.length}</b>{unread > 0 && <em>{unread} new</em>}</span>
        <span aria-hidden>{open ? '▼ Close' : '▲ Open'}</span>
      </button>
      {open ? (
        <div className="comment-dock-list" ref={box} aria-live="polite">
          {all.map(c => (
            <div key={c.id} className={`dock-comment ${c.claim ? 'claim' : ''}`}>
              <div><b>{c.name}</b><span className="muted small">{when(c.at)}</span></div>
              <span>{c.text}</span>
            </div>
          ))}
        </div>
      ) : (
        <div className="comment-dock-peek" aria-live="polite">
          {last.map(c => <div key={c.id} className={`dock-peek ${c.claim ? 'claim' : ''}`}><b>{c.name}</b> {c.text}</div>)}
        </div>
      )}
    </div>
  )
}
