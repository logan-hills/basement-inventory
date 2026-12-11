import { stepKey, steps, type Phase, type Plan } from './planner'

/** The six steps of getting ready for a live, in order. Each step is one screen with one big button. */
export type ReadyKey = 'theme' | 'items' | 'prices' | 'poster' | 'bot' | 'check'
export const READY_STEPS: { key: ReadyKey; title: string; short: string; why: string; icon: string }[] = [
  { key: 'theme', title: 'Pick a theme', short: 'Theme', why: 'A theme that fits the day gives you a poster, a vibe and comment ideas in one tap.', icon: 'sparkle' },
  { key: 'items', title: "Pick what you'll sell", short: 'Items', why: 'Shop your own shelves. Everything you add goes on this live\'s list.', icon: 'cart' },
  { key: 'prices', title: 'Check your prices', short: 'Prices', why: 'Set any live prices for tonight and make sure each one still pays you.', icon: 'dollar' },
  { key: 'poster', title: 'Make your poster', short: 'Poster', why: 'Looks made for your theme. Download it or share it to Facebook.', icon: 'print' },
  { key: 'bot', title: 'Load your comment bot', short: 'Bot', why: 'Give your bot tonight\'s list so it can catch every SOLD.', icon: 'live' },
  { key: 'check', title: 'Final checklist', short: 'Checklist', why: 'Pull the pieces, set up the lights, then you are ready to shine.', icon: 'pack' },
]

/** Which steps are done for a live. `units` is how many pieces are on its list. */
export function readyState(plan: Plan, units: number, checklist: Record<Phase, string[]>) {
  const before = steps(checklist, plan).filter(s => s.phase === 'before')
  const beforeDone = before.filter(s => plan.checked?.[stepKey('before', s.text)]).length
  const done: Record<ReadyKey, boolean> = {
    theme: !!plan.ready?.theme || !!plan.vibe,
    items: units > 0,
    prices: !!plan.ready?.prices,
    poster: !!plan.ready?.poster,
    bot: !!plan.ready?.bot,
    check: before.length > 0 && beforeDone === before.length,
  }
  const count = READY_STEPS.filter(s => done[s.key]).length
  const next = READY_STEPS.find(s => !done[s.key])?.key ?? null
  return { done, count, total: READY_STEPS.length, next, before, beforeDone }
}

export const stepNumber = (key: ReadyKey) => READY_STEPS.findIndex(s => s.key === key) + 1
