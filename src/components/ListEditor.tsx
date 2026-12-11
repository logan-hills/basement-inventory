import { useState } from 'react'

import { abc as abcOrder } from '../lib/settings'

/** Chips you can add to, remove from and reorder. Used for categories, tags, themes…
 *  With `abc`, the list stays A to Z on its own (no move arrows) and a new chip slots into its spot. */
export default function ListEditor({ items: raw, onChange, placeholder, abc }: { items: string[]; onChange: (next: string[]) => void; placeholder: string; abc?: boolean }) {
  const items = abc ? [...raw].sort(abcOrder) : raw
  const [draft, setDraft] = useState('')
  function add() {
    const v = draft.trim()
    if (!v || items.some(i => i.toLowerCase() === v.toLowerCase())) { setDraft(''); return }
    onChange(abc ? [...items, v].sort(abcOrder) : [...items, v]); setDraft('')
  }
  function move(i: number, d: number) {
    const j = i + d
    if (j < 0 || j >= items.length) return
    const n = [...items];[n[i], n[j]] = [n[j], n[i]]; onChange(n)
  }
  return (
    <div className="stack">
      <div className="chip-list">
        {items.map((it, i) => (
          <span key={it} className="edit-chip">
            {!abc && <button className="chip-move" aria-label={`Move ${it} left`} onClick={() => move(i, -1)} disabled={i === 0}>‹</button>}
            {it}
            {!abc && <button className="chip-move" aria-label={`Move ${it} right`} onClick={() => move(i, 1)} disabled={i === items.length - 1}>›</button>}
            <button className="chip-x" aria-label={`Remove ${it}`} onClick={() => onChange(items.filter(x => x !== it))}>×</button>
          </span>
        ))}
        {!items.length && <span className="muted small">Nothing yet.</span>}
      </div>
      <form className="input-suffix" onSubmit={e => { e.preventDefault(); add() }}>
        <input value={draft} onChange={e => setDraft(e.target.value)} placeholder={placeholder} />
        <button className="btn ghost small">Add</button>
      </form>
    </div>
  )
}
