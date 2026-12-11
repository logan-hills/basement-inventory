import { useEffect, useState } from 'react'
import Sheet from './Sheet'
import Icon from './Icon'
import { photoUrls } from '../lib/data'
import { chooseFreeItem, loadFreeChoices, type OrderLine } from '../lib/orders'
import { useSession } from '../lib/session'
import { useToast } from '../lib/toast'

type Choice = Awaited<ReturnType<typeof loadFreeChoices>>[number]

/** "Which free item did they win?" Lists every free item (#100) with a photo and how many are on the shelf.
    The seller watches the replay, then taps the one this buyer gets. */
export default function FreeChooser({ line, buyer, onClose, onChosen }: {
  line: OrderLine | null; buyer: string; onClose: () => void; onChosen: (l: OrderLine) => void
}) {
  const { shop } = useSession()
  const toast = useToast()
  const [list, setList] = useState<Choice[] | null>(null)
  const [urls, setUrls] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!line) return
    setList(null)
    loadFreeChoices().then(async l => {
      setList(l)
      setUrls(await photoUrls(l.map(c => c.photo).filter(Boolean) as string[]))
    }, () => setList([]))
  }, [line])

  async function pick(c: Choice) {
    if (!shop || !line) return
    setBusy(true)
    try {
      const l = await chooseFreeItem(shop.id, line, c)
      toast(`${buyer} gets ${c.name}${c.label !== 'One size' ? ` · ${c.label}` : ''}`, { kind: 'ok' })
      onChosen(l)
    } catch (e: any) { toast(e.message ?? 'That didn’t save. Try again.', { kind: 'bad' }) }
    setBusy(false)
  }

  return (
    <Sheet open={!!line} onClose={onClose} title={`Which free item for ${buyer}?`}>
      <div className="stack">
        <p className="muted">Check your replay to see which free piece {buyer} won, then tap it. {line && line.qty > 1 ? `They won ${line.qty} free items, so pick one at a time.` : ''}</p>
        {list === null && <p className="muted">Loading your free items…</p>}
        {list?.length === 0 && <p className="warn-box">You have no free items yet. Open a product and tap 🎁 Make it free.</p>}
        <div className="free-choices">
          {(list ?? []).map(c => (
            <button key={c.id} className="free-choice" disabled={busy} onClick={() => pick(c)}>
              {c.photo && urls[c.photo] ? <img src={urls[c.photo]} alt="" /> : <span className="free-choice-ph"><Icon name="tag" size={24} /></span>}
              <span className="grow"><b>{c.name}</b><span className="muted small">{c.label !== 'One size' ? `${c.label} · ` : ''}{c.inStock} on the shelf</span></span>
              <span className="free-badge">#100</span>
            </button>
          ))}
        </div>
        <button className="btn ghost big" onClick={onClose}>Not now</button>
      </div>
    </Sheet>
  )
}
