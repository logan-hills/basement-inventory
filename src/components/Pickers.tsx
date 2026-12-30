import { useState } from 'react'
import { sortCategories } from '../lib/settings'
import { useSession } from '../lib/session'
import { useToast } from '../lib/toast'
import { cursorReady } from '../lib/keyboard'

/** Category drop-down fed by Settings, always A to Z. Keeps an old value visible even if it was removed from the list. */
export function CategorySelect({ value, onChange, options }: { value: string; onChange: (v: string) => void; options: string[] }) {
  const list = sortCategories(value && !options.includes(value) ? [value, ...options] : options)
  const { settings, updateSettings } = useSession()
  const [adding, setAdding] = useState(false)
  if (adding) return <AddNew what="category" existing={list} onCancel={() => setAdding(false)}
    onAdd={async c => { if (!settings.categories.includes(c)) await updateSettings({ categories: sortCategories([...settings.categories, c]) }); onChange(c); setAdding(false) }} />
  return (
    <select value={value} onChange={e => { if (e.target.value === NEW) setAdding(true); else onChange(e.target.value) }}>
      <option value="">No category</option>
      {list.map(c => <option key={c} value={c}>{c}</option>)}
      <option value={NEW}>+ Add a new category…</option>
    </select>
  )
}

const NEW = '__new'
/** Type a new category or tag right where you need it. It joins the shop's list in Settings too. */
function AddNew({ what, existing, onAdd, onCancel }: { what: string; existing: string[]; onAdd: (v: string) => Promise<void>; onCancel: () => void }) {
  const toast = useToast()
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  async function add() {
    const t = text.trim()
    if (!t || busy) return
    setBusy(true)
    // Same word, different capitals? Use the one that's already there.
    try { await onAdd(existing.find(x => x.toLowerCase() === t.toLowerCase()) ?? t) }
    catch (e: any) { toast(e?.message ?? `Could not add that ${what}. Try again.`, { kind: 'bad' }); setBusy(false) }
  }
  return (
    <div className="add-new">
      <input autoFocus={cursorReady()} value={text} maxLength={40} placeholder={`New ${what}`} aria-label={`New ${what}`} onChange={e => setText(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); add() } if (e.key === 'Escape') { e.stopPropagation(); onCancel() } }} />
      <button type="button" className="btn primary" disabled={!text.trim() || busy} onClick={add}>Add</button>
      <button type="button" className="btn ghost" onClick={onCancel}>Cancel</button>
    </div>
  )
}

/** Tap-to-toggle tag chips fed by Settings. */
export function TagPicker({ value, onChange, options }: { value: string[]; onChange: (v: string[]) => void; options: string[] }) {
  const all = [...options, ...value.filter(v => !options.includes(v))]
  const { settings, updateSettings } = useSession()
  const [adding, setAdding] = useState(false)
  return (
    <div className="chip-list">
      {all.map(t => {
        const on = value.includes(t)
        return <button type="button" key={t} className={`chip ${on ? 'on' : ''}`} aria-pressed={on} onClick={() => onChange(on ? value.filter(x => x !== t) : [...value, t])}>{t}</button>
      })}
      {adding
        ? <AddNew what="tag" existing={all} onCancel={() => setAdding(false)}
            onAdd={async t => { if (!settings.itemTags.includes(t)) await updateSettings({ itemTags: [...settings.itemTags, t] }); if (!value.includes(t)) onChange([...value, t]); setAdding(false) }} />
        : <button type="button" className="chip chip-new" onClick={() => setAdding(true)}>+ New tag</button>}
    </div>
  )
}
