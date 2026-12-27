import { Link } from 'react-router-dom'
import Icon from './Icon'
import { useSession } from '../lib/session'
import { can, FEATURE_PLAN, PLAN_NAMES } from '../lib/plan'
import { HELP, NO_WHEEL, PLATFORMS, TOOLS, toolIsOn, type HelpKey, type PlatformKey, type ToolKey } from '../lib/tools'
import type { Settings } from '../lib/settings'
import { tap } from '../lib/feedback'

const flip = <T,>(list: T[], k: T) => list.includes(k) ? list.filter(x => x !== k) : [...list, k]

/** One big row to tap on or off, with a clear tick box. */
function PickRow({ on, onClick, icon, label, hint }: { on: boolean; onClick: () => void; icon?: string; label: string; hint?: string }) {
  return (
    <button type="button" className={`pick-row${on ? ' on' : ''}`} aria-pressed={on} onClick={() => { tap(); onClick() }}>
      {icon && <span className="action-ico"><Icon name={icon} size={22} /></span>}
      <span className="action-text"><b>{label}</b>{hint && <small>{hint}</small>}</span>
      <span className="pick-box" aria-hidden="true">{on ? '✓' : ''}</span>
    </button>
  )
}

/** "Where do you sell?" Pick as many as you like. */
export function PlatformPicker({ value, onChange }: { value: PlatformKey[]; onChange: (v: PlatformKey[]) => void }) {
  return (
    <div className="pick-grid" role="group" aria-label="Where do you sell?">
      {PLATFORMS.map(p => <PickRow key={p.key} label={p.label} on={value.includes(p.key)} onClick={() => onChange(flip(value, p.key))} />)}
    </div>
  )
}

/** "What do you want help with?" Pick as many as you like. */
export function HelpPicker({ value, onChange }: { value: HelpKey[]; onChange: (v: HelpKey[]) => void }) {
  return (
    <div className="stack tight-gap" role="group" aria-label="What do you want help with?">
      {HELP.map(h => <PickRow key={h.key} icon={h.icon} label={h.label} hint={h.hint} on={value.includes(h.key)} onClick={() => onChange(flip(value, h.key))} />)}
    </div>
  )
}

/** Settings > Add more tools: every tool, grouped by what it helps with, on or off. */
export default function ToolSettings({ save }: { save: (patch: Partial<Settings>) => void }) {
  const { settings, shop } = useSession()
  const platforms = settings.platforms ?? []
  const toggle = (k: ToolKey) => save({ toolsOff: flip(settings.toolsOff ?? [], k) })
  return (
    <div className="settings-one stack wide-gap">
      <p className="lede">Tick a tool to put it in your menus. Untick it to tuck it away. Nothing you saved is ever deleted, and Home, Stock, Scan, Lives and Orders always stay.</p>
      {HELP.map(h => (
        <section className="card stack" key={h.key}>
          <h2>{h.label}</h2>
          <div className="stack tight-gap">
            {TOOLS.filter(t => t.help === h.key).map(t => (
              <div key={t.key} className="stack tight-gap">
                <PickRow icon={t.icon} label={t.label} hint={t.hint} on={toolIsOn(settings, t.key)} onClick={() => toggle(t.key)} />
                {!can(shop?.plan, t.need) && <small className="muted pick-note">Comes with the {PLAN_NAMES[FEATURE_PLAN[t.need]]} plan. <Link className="link-text" to="/plans">See plans</Link></small>}
                {t.key === 'giveaways' && platforms.some(p => NO_WHEEL.includes(p)) && <small className="muted pick-note">TikTok Shop and Whatnot don't allow prize wheels, so keep these for your lives elsewhere.</small>}
              </div>
            ))}
          </div>
        </section>
      ))}
      <section className="card stack">
        <h2>Where you sell</h2>
        <p className="muted">This helps us decide which platforms to build for next. Changing it doesn't change your tools.</p>
        <PlatformPicker value={platforms} onChange={p => save({ platforms: p })} />
      </section>
    </div>
  )
}
