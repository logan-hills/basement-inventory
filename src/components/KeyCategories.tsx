import { useEffect, useMemo, useState } from 'react'
import { selectAll } from '../lib/selectAll'
import { useSession } from '../lib/session'
import { abc } from '../lib/settings'
import { supabase } from '../lib/supabase'
import { suggestCategories } from '../lib/themeMatch'
import { tap } from '../lib/feedback'

/** Every category this shop uses: the ones in Settings plus any typed on an item. */
function useShopCategories(on: boolean) {
  const { settings } = useSession()
  const [used, setUsed] = useState<string[]>([])
  useEffect(() => {
    if (!on) return
    let alive = true
    selectAll<{ category: string | null }>((from, to) => supabase.from('items').select('id,category').not('category', 'is', null).order('id').range(from, to))
      .then(l => { if (alive) setUsed(l.map(x => x.category!.trim()).filter(Boolean)) }).catch(() => { /* the Settings list still shows */ })
    return () => { alive = false }
  }, [on])
  return useMemo(() => {
    const m = new Map<string, string>()
    for (const c of [...settings.categories, ...used]) if (!m.has(c.toLowerCase())) m.set(c.toLowerCase(), c)
    return [...m.values()].sort(abc)
  }, [settings.categories, used])
}

/** Choose which categories a live is about. Left alone (`undefined`), the theme decides and its matches show ticked. */
export default function KeyCategories({ on, theme, value, onChange }: { on: boolean; theme: string; value: string[] | undefined; onChange: (v: string[]) => void }) {
  const cats = useShopCategories(on)
  const fromTheme = useMemo(() => suggestCategories(theme, cats), [theme, cats])
  const picked = value ?? fromTheme
  const has = (c: string) => picked.some(x => x.toLowerCase() === c.toLowerCase())
  if (!cats.length) return null
  return (
    <div className="stack tight-gap key-cats" role="group" aria-label="Key categories">
      <b>Key categories</b>
      <span className="muted small">{value === undefined && fromTheme.length ? 'Picked from your theme. Tap to change.' : 'Tap the categories this live is about, and we\'ll recommend those pieces first. Leave them all off to let the theme decide.'}</span>
      <div className="chips">
        {cats.map(c => <button key={c} type="button" className={`chip ${has(c) ? 'on' : ''}`} aria-pressed={has(c)} onClick={() => { tap(); onChange(has(c) ? picked.filter(x => x.toLowerCase() !== c.toLowerCase()) : [...picked, c]) }}>{has(c) ? '✓ ' : ''}{c}</button>)}
      </div>
    </div>
  )
}
