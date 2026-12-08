import { Link } from 'react-router-dom'

/** What Receive items hands to the Stock page after a plain Save (no printing). */
export type JustSaved = { id: string; name: string; lives: string[]; tags: number }

/** The green "Saved" note at the top of Stock after a new product is saved without printing. */
export default function SavedNote({ saved, onClose }: { saved: JustSaved; onClose: () => void }) {
  return (
    <section className="card stack success-card saved-note" role="status">
      <div className="saved-note-head">
        <b className="big-text">✓ Saved: {saved.name}</b>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Close this note">×</button>
      </div>
      <span>Live # {saved.lives.join(', ')} {saved.lives.length === 1 ? 'is' : 'are'} in your stock. No tags printed yet. Print them now or any time from the item's page.</span>
      <div className="save-pair">
        <Link className="btn gold big" to={`/labels?item=${saved.id}`}>Print {saved.tags === 1 ? 'its tag' : `its ${saved.tags} tags`} now</Link>
        <Link className="btn primary big" to="/intake">+ Add another item</Link>
      </div>
    </section>
  )
}
