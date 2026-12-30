import { useSession } from './session'
import type { Settings } from './settings'
import type { Feature } from './plan'

/* Show each seller only the tools they use (Logan, 2026-12-27).
   Two sign-up questions (where do you sell, what do you want help with) decide which tools start on.
   Everything else waits in Settings > Add more tools. Turning a tool off only takes it out of the menus:
   nothing is deleted, and its page still opens from a link.
   Shops from before the questions have no toolsOff list, so they keep every tool.
   Home, Stock, Scan, Lives (planner and calendar), Orders and Settings are always there. */

export type PlatformKey = 'facebook' | 'instagram' | 'tiktok' | 'whatnot' | 'ebay' | 'youtube' | 'other'
export const PLATFORMS: { key: PlatformKey; label: string }[] = [
  { key: 'facebook', label: 'Facebook' },
  { key: 'instagram', label: 'Instagram' },
  { key: 'tiktok', label: 'TikTok Shop' },
  { key: 'whatnot', label: 'Whatnot' },
  { key: 'ebay', label: 'eBay Live' },
  { key: 'youtube', label: 'YouTube' },
  { key: 'other', label: 'Other' },
]

export type HelpKey = 'stock' | 'lives' | 'ship' | 'money'
export const HELP: { key: HelpKey; label: string; hint: string; icon: string }[] = [
  { key: 'stock', label: 'Keeping track of my stock', hint: 'Know what you have and where it is', icon: 'inventory' },
  { key: 'lives', label: 'Running my lives', hint: 'Plan the show, take claims, do giveaways', icon: 'sparkle' },
  { key: 'ship', label: 'Packing and shipping', hint: 'The right piece in the right box', icon: 'pack' },
  { key: 'money', label: 'Seeing my money', hint: 'Sales, profit and reports', icon: 'dollar' },
]

export type ToolKey = 'bins' | 'damaged' | 'prep' | 'bot' | 'loyal' | 'walldrops' | 'shared' | 'giveaways' | 'shipping' | 'customers' | 'money'
export type Tool = {
  key: ToolKey; label: string; hint: string; icon: string; help: HelpKey; need: Feature
  /** The menu buttons this tool owns. */
  paths: string[]
  /** Only starts on for sellers on one of these platforms. Left out = works everywhere. */
  platforms?: PlatformKey[]
}
export const TOOLS: Tool[] = [
  { key: 'bins', label: 'Warehouse and bins', hint: 'Map your space, give every piece a spot, count a bin', icon: 'warehouse', help: 'stock', need: 'inventory', paths: ['/locations', '/layout', '/bin-labels', '/audit'] },
  { key: 'damaged', label: 'Damaged pieces', hint: 'Keep track of broken or missing pieces', icon: 'damaged', help: 'stock', need: 'inventory', paths: ['/damaged'] },
  { key: 'prep', label: 'Get ready for live', hint: 'Pick what you will sell, step by step, with theme ideas', icon: 'live', help: 'lives', need: 'toolkit', paths: ['/live', '/planner/ideas', '/leftovers'] },
  { key: 'bot', label: 'Comment bot', hint: 'Catches the claims in your Facebook live comments', icon: 'live', help: 'lives', need: 'bot', paths: [], platforms: ['facebook'] },
  { key: 'loyal', label: 'Loyal Shops file', hint: 'Your live\'s item list, ready for the Loyal Shops bot', icon: 'download', help: 'lives', need: 'toolkit', paths: ['/loyal-shops'], platforms: ['facebook'] },
  { key: 'walldrops', label: 'Wall drops', hint: 'Sell from regular Facebook posts. An add-on', icon: 'tag', help: 'lives', need: 'inventory', paths: ['/wall-drops'], platforms: ['facebook'] },
  { key: 'shared', label: 'Shared Page lives', hint: 'Book a time to go live on our Facebook Page', icon: 'clock', help: 'lives', need: 'live', paths: ['/shared-page'], platforms: ['facebook'] },
  { key: 'giveaways', label: 'Giveaways', hint: 'Wheel, boxes and lucky number', icon: 'gift', help: 'lives', need: 'live', paths: ['/giveaways'], platforms: ['facebook', 'instagram', 'youtube', 'other'] },
  { key: 'shipping', label: 'Shipping', hint: 'Pirate Ship file, tracking and box audit', icon: 'truck', help: 'ship', need: 'toolkit', paths: ['/shipping', '/box-audit'] },
  { key: 'customers', label: 'Customers', hint: 'Addresses, and who bought what', icon: 'users', help: 'ship', need: 'toolkit', paths: ['/customers'] },
  { key: 'money', label: 'Money', hint: 'Sales, profit and reports', icon: 'dollar', help: 'money', need: 'live', paths: ['/reports'] },
]

/** Which tools start off, from the two sign-up answers. A question left empty doesn't turn anything off. */
export function startOff(platforms: PlatformKey[], help: HelpKey[]): ToolKey[] {
  return TOOLS.filter(t =>
    (help.length > 0 && !help.includes(t.help)) ||
    (platforms.length > 0 && !!t.platforms && !t.platforms.some(p => platforms.includes(p))),
  ).map(t => t.key)
}

/** TikTok Shop (US) and Whatnot don't allow prize wheels, even free ones (checked 2026-12-27). */
export const NO_WHEEL: PlatformKey[] = ['tiktok', 'whatnot']

export const toolIsOn = (s: Pick<Settings, 'toolsOff'>, key: ToolKey) => !(s.toolsOff ?? []).includes(key)

/** Does this menu button belong to a tool the shop has on? Buttons no tool owns always show. */
export function pathIsOn(s: Pick<Settings, 'toolsOff'>, to: string) {
  const owner = TOOLS.find(t => t.paths.includes(to))
  return !owner || toolIsOn(s, owner.key)
}

export function useTools() {
  const { settings } = useSession()
  return { on: (key: ToolKey) => toolIsOn(settings, key), shows: (to: string) => pathIsOn(settings, to) }
}
