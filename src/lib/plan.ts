/* Subscription plans (NovaScan plans, approved by Logan 2026-12-11; doc in the project). shops.plan holds the shop's plan.
   Each plan includes everything in the plans before it:
     stream  = Basic (free): profile, shared live calendar, On Air
     bot     = Bot Only: + the comment bot and its sales report
     gem     = + the inventory system (stock, tags, scanning, bins)
     crown   = + everything else in the app (live prep, orders, pick and pack, customers, sales reports)
   Reports open on every plan and show the reports for that plan's tools (Logan, 2026-12-11).
     empire  = + Dazzle University business courses (premium)
   'founder' = Dynamic Dazzle's own shop (LaVerne, the creator) and her team: every feature, free forever.
   Only the platform owner (Supabase SQL editor) or the Queen's hosts (Host desk) can set it: supabase/020_founder_plan + 021 + 029.
   null = a shop from before plans existed, which 020 turns into founder; until that update runs we treat it the same way. */
export type Plan = 'stream' | 'bot' | 'gem' | 'crown' | 'empire' | 'founder'
export type PaidPlan = 'bot' | 'gem' | 'crown' | 'empire'
export const PLAN_NAMES: Record<Plan, string> = { stream: 'Basic (free)', bot: 'Bot Only', gem: 'Gem', crown: 'Crown', empire: 'Empire', founder: 'Founder (free forever)' }
const RANK: Record<Plan, number> = { stream: 0, bot: 1, gem: 2, crown: 3, empire: 4, founder: 5 }
export const isFounder = (plan: Plan | null | undefined) => plan == null || plan === 'founder'
export const atLeast = (plan: Plan | null | undefined, min: Plan) => isFounder(plan) || RANK[plan!] >= RANK[min]

/** What a plan unlocks. Each feature comes with one plan and every plan above it. */
export type Feature = 'live' | 'bot' | 'inventory' | 'toolkit' | 'courses'
export const FEATURE_PLAN: Record<Feature, Plan> = { live: 'stream', bot: 'bot', inventory: 'gem', toolkit: 'crown', courses: 'empire' }
export const FEATURE_NAMES: Record<Feature, string> = {
  live: 'Going live on the shared Page', bot: 'The comment bot', inventory: 'The inventory system',
  toolkit: 'Live prep, orders, pick and pack, customers and money', courses: 'Dazzle University business courses',
}
export const can = (plan: Plan | null | undefined, f: Feature) => atLeast(plan, FEATURE_PLAN[f])
/** Business courses, certificates, the Resource desk and Nova's course picks come with Empire (and Founder). */
export const hasCourses = (plan: Plan | null | undefined) => can(plan, 'courses')

/** Which feature each app lesson teaches, so a seller sees the lessons for the tools on her plan. */
export const LESSON_FEATURE: Record<string, Feature> = {
  launch: 'live', tour: 'live', profile: 'live', settings: 'live', gear: 'live', host: 'live', plans: 'live',
  calendar: 'live', sharedpage: 'live', consult: 'live',
  bot: 'bot',
  team: 'inventory', inventory: 'inventory', receive: 'inventory', bulk: 'inventory', labels: 'inventory', printer: 'inventory',
  scan: 'inventory', warehouse: 'inventory', audit: 'inventory', damaged: 'inventory', free: 'inventory', pricetags: 'inventory',
  liveprep: 'toolkit', sale: 'toolkit', planner: 'toolkit', banners: 'toolkit', giveaways: 'toolkit',
  pick: 'toolkit', shipping: 'toolkit', upload: 'toolkit', shown: 'inventory', customers: 'toolkit', reports: 'live',
}
export const lessonFeature = (id: string): Feature => LESSON_FEATURE[id] ?? 'live'

/** Prices in US dollars. Quarterly saves 10%; yearly is 2 months free. */
export type Billing = 'month' | 'quarter' | 'year'
export const BILLING_NAMES: Record<Billing, string> = { month: 'Monthly', quarter: 'Every 3 months', year: 'Yearly' }
export const PRICES: Record<PaidPlan, Record<Billing, number>> = {
  bot: { month: 14.99, quarter: 40.49, year: 149.99 },
  gem: { month: 19.99, quarter: 53.99, year: 199.99 },
  crown: { month: 24.99, quarter: 67.49, year: 249.99 },
  empire: { month: 29.99, quarter: 80.99, year: 299.99 },
}
/** First 100 paid sign-ups on the website: 20% off for as long as they stay subscribed. */
export const FOUNDING_OFF = 0.2
export const FOUNDING_SPOTS = 100
export const TRIAL_DAYS = 7
export const ONBOARDING_FEE = 99

/** Square checkout links, one per plan and billing. Empty until the Square subscription plans exist;
    until then the Plans page asks sellers to message us and a host turns the plan on from the Host desk. */
export const CHECKOUT_LINKS: Partial<Record<PaidPlan, Partial<Record<Billing, string>>>> = {}
