import Icon from './Icon'
import { tap } from '../lib/feedback'
import type { useQuietKeyboard } from '../lib/scanner'

/** Sits under a scan box on phones and tablets: brings the phone's own keyboard up or puts it away. Tapping the box works too. */
export default function KeyboardButton({ kb }: { kb: ReturnType<typeof useQuietKeyboard> }) {
  return (
    // Pressing it must not take focus from the scan box, or the box would think you left it.
    <button type="button" className="btn ghost kb-toggle" aria-pressed={kb.showing} onMouseDown={e => e.preventDefault()} onClick={() => { tap(); kb.toggle() }}>
      <Icon name="keyboard" size={20} />{kb.showing ? 'Hide keyboard' : 'Show keyboard'}
    </button>
  )
}
