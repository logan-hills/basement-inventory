import { useEffect, useState } from 'react'
import { useSession } from './session'
import { loadLayout, whereIs, type Layout } from './layout'

/** The shop's room map, for pages that only point at it. Null while loading, or if the shop hasn't built a room. */
export function useLayout(): Layout | null {
  const { shop } = useSession()
  const [layout, setLayout] = useState<Layout | null>(null)
  const id = shop?.id
  useEffect(() => {
    if (!id) return
    let live = true
    loadLayout(id).then(l => { if (live) setLayout(l.rooms.length ? l : null) }, () => null)
    return () => { live = false }
  }, [id])
  return layout
}

/** "Shelf 2, level B" for a bin code, or '' when it isn't on the map. */
export function spotText(layout: Layout | null, code: string | null | undefined) {
  const bin = layout?.bins.find(b => b.code === code)
  return (bin && whereIs(layout!, bin)?.text) ?? ''
}
