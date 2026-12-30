/* Subscription plans (NovaScan plans, approved by Logan 2026-12-11; doc in the project). shops.plan holds the shop's plan.
   Each plan includes everything in the plans before it:
     stream  = Basic (free): profile, shared live calendar, On Air
     bot     = Bot Only: + the comment bot and its sales report
     gem     = + the inventory system (stock, tags, scanning, bins)
     crown   = + everything else in the app (live prep, orders, pick and pack, customers, sales reports)
   Reports open on every plan and show the reports for that plan's tools (Logan, 2026-12-11).
     empire  = + Dazzle University business courses (premium)
     enterprise = + sharing her own Facebook Page with other sellers through Facebook Live Codes (Logan, 2026-12-27).
               Its own kind of subscription, priced by how many sellers share the Page (ENTERPRISE_SIZES). Sold only by
               contacting sales; a Founder host turns it on from the Host desk (supabase/054 + 055).
   'founder' = Dynamic Dazzle's own shop (LaVerne, the creator) and her team: every feature, free forever.
   Only the platform owner (Supabase SQL editor) or the Queen's hosts (Host desk) can set it: supabase/020_founder_plan + 021 + 029.
   null = a shop from before plans existed, which 020 turns into founder; until that update runs we treat it the same way. */
export type Plan = 'stream' | 'bot' | 'gem' | 'crown' | 'empire' | 'enterprise' | 'founder'
/** Plans with a price and a checkout. Enterprise is set up by our team, so it isn't one of them. */
export type PaidPlan = 'bot' | 'gem' | 'crown' | 'empire'
export const PLAN_NAMES: Record<Plan, string> = { stream: 'Basic (free)', bot: 'Bot Only', gem: 'Gem', crown: 'Crown', empire: 'Empire', enterprise: 'Enterprise', founder: 'Founder (free forever)' }
const RANK: Record<Plan, number> = { stream: 0, bot: 1, gem: 2, crown: 3, empire: 4, enterprise: 5, founder: 6 }
export const isFounder = (plan: Plan | null | undefined) => plan == null || plan === 'founder'
export const atLeast = (plan: Plan | null | undefined, min: Plan) => isFounder(plan) || RANK[plan!] >= RANK[min]

/** What a plan unlocks. Each feature comes with one plan and every plan above it. */
export type Feature = 'live' | 'bot' | 'inventory' | 'toolkit' | 'courses' | 'pages'
export const FEATURE_PLAN: Record<Feature, Plan> = { live: 'stream', bot: 'bot', inventory: 'gem', toolkit: 'crown', courses: 'empire', pages: 'enterprise' }
export const FEATURE_NAMES: Record<Feature, string> = {
  live: 'Going live on the shared Page', bot: 'The comment bot', inventory: 'The inventory system',
  toolkit: 'Live prep, orders, pick and pack, customers and money', courses: 'The Queen\'s business courses',
  pages: 'Sharing your own Facebook Page with other sellers',
}
export const can = (plan: Plan | null | undefined, f: Feature) => atLeast(plan, FEATURE_PLAN[f])
/** Only the business courses (the Queen's tips and tricks) come with Empire (and Founder). Orientation is open on every plan. */
export const hasCourses = (plan: Plan | null | undefined) => can(plan, 'courses')


/** Prices in US dollars. Every 3 months saves 10%; yearly saves 20% (Logan, 2026-12-11). Tiers stay fixed. */
export type Billing = 'month' | 'quarter' | 'year'
export const BILLING_NAMES: Record<Billing, string> = { month: 'Monthly', quarter: 'Every 3 months', year: 'Yearly' }
export const PRICES: Record<PaidPlan, Record<Billing, number>> = {
  bot: { month: 14.99, quarter: 40.47, year: 143.90 },
  gem: { month: 19.99, quarter: 53.97, year: 191.90 },
  crown: { month: 24.99, quarter: 67.47, year: 239.90 },
  empire: { month: 29.99, quarter: 80.97, year: 287.90 },
}
/** Enterprise is monthly, priced by how many sellers share the Page (Logan, 2026-12-27). The owner doesn't count.
    More than the biggest size = our team gives her a quote. supabase/055 holds each shop's seller limit. */
export const ENTERPRISE_SIZES = [
  { sellers: 5, month: 99.99 },
  { sellers: 15, month: 249.99 },
  { sellers: 40, month: 499.99 },
]
export const ENTERPRISE_MAX = ENTERPRISE_SIZES[ENTERPRISE_SIZES.length - 1].sellers
/** How much each billing period saves against paying monthly. No first-subscription or founding discount (Logan removed it). */
export const SAVINGS: Record<Billing, number> = { month: 0, quarter: 0.1, year: 0.2 }
/** Wall drops: an add-on, monthly. It needs a plan with the comment bot (Logan, 2026-12-30), and it posts from Stock, so today
    that means Gem and higher: Bot Only has the bot but no Stock. Founder shops have it free. supabase/057 holds who has it. */
export const WALL_DROPS_PRICE = 9.99
export const TRIAL_DAYS = 7
export const ONBOARDING_FEE = 99

/** Website checkout: the Queen's Stan Store memberships (LaVerne chose Stan, 2026-12-11). Stan bills monthly or
    yearly only, with no free trial, so the website offers those two; the iPhone app sells all three through Apple.
    The stan-membership function turns the plan on when Stan (through Zapier) reports a payment. */
const STAN = 'https://stan.store/Thebasement/p/novascan-'
export const CHECKOUT_LINKS: Partial<Record<PaidPlan, Partial<Record<Billing, string>>>> = {
  bot: { month: `${STAN}bot-only-monthly`, year: `${STAN}bot-only-yearly` },
  gem: { month: `${STAN}gem-monthly`, year: `${STAN}gem-yearly` },
  crown: { month: `${STAN}crown-monthly`, year: `${STAN}crown-yearly` },
  empire: { month: `${STAN}empire-monthly`, year: `${STAN}empire-yearly` },
}
/** Billing choices on the website (Stan): monthly and yearly. */
export const WEB_BILLING: Billing[] = ['month', 'year']
