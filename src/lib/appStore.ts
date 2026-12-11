// Apple subscriptions inside the iPhone app (RevenueCat). The website keeps Square checkout (CHECKOUT_LINKS).
// The app logs in to RevenueCat with the SHOP's id; our revenuecat-webhook function then sets the shop's plan,
// so a purchase shows up everywhere (website too) a few seconds later. Founder shops never buy anything.
//
// VITE_REVENUECAT_IOS_KEY is RevenueCat's PUBLIC Apple app key (starts with appl_). It is made to ship inside apps.
// Empty -> Apple buying stays hidden and the Plans page shows the website checkout note instead.
import { Capacitor } from '@capacitor/core'
import type { PurchasesStoreProduct } from '@revenuecat/purchases-capacitor'
import type { Billing, PaidPlan } from './plan'

const KEY = (import.meta.env.VITE_REVENUECAT_IOS_KEY as string | undefined) ?? ''
export const appleBilling = () => Capacitor.getPlatform() === 'ios' && !!KEY

/** App Store Connect product ids (subscription group "NovaScan Plans"). Keep in step with the launch guide. */
const PERIOD: Record<Billing, string> = { month: 'monthly', quarter: 'quarterly', year: 'yearly' }
const PREFIX: Record<PaidPlan, string> = { bot: 'botonly', gem: 'gem', crown: 'crown', empire: 'empire' }
export const productId = (plan: PaidPlan, bill: Billing) => `com.basementinventory.app.${PREFIX[plan]}.${PERIOD[bill]}`
export const MANAGE_URL = 'https://apps.apple.com/account/subscriptions'

let ready: Promise<typeof import('@revenuecat/purchases-capacitor')['Purchases']> | null = null
let who = ''

/** Starts RevenueCat once, logged in as this shop. */
async function rc(shopId: string) {
  if (!ready) ready = import('@revenuecat/purchases-capacitor').then(async ({ Purchases }) => {
    await Purchases.configure({ apiKey: KEY, appUserID: shopId })
    who = shopId
    return Purchases
  }).catch(e => { ready = null; throw e })
  const P = await ready
  if (who !== shopId) { await P.logIn({ appUserID: shopId }); who = shopId }
  return P
}

/** Apple's own prices and trial for every plan (in the shopper's currency). Missing products are left out. */
export async function appleProducts(shopId: string): Promise<Record<string, PurchasesStoreProduct>> {
  const P = await rc(shopId)
  const ids = (['bot', 'gem', 'crown', 'empire'] as PaidPlan[]).flatMap(p => (['month', 'quarter', 'year'] as Billing[]).map(b => productId(p, b)))
  const { products } = await P.getProducts({ productIdentifiers: ids })
  return Object.fromEntries(products.map(p => [p.identifier, p]))
}

/** Buys a plan with Apple. Returns 'bought', 'cancelled', or throws with a plain message. */
export async function buyWithApple(shopId: string, product: PurchasesStoreProduct): Promise<'bought' | 'cancelled'> {
  const P = await rc(shopId)
  try {
    await P.purchaseStoreProduct({ product })
    return 'bought'
  } catch (e: any) {
    if (e?.userCancelled || e?.code === '1' || e?.code === 1) return 'cancelled'
    throw new Error(e?.message || 'Apple could not finish the purchase. Please try again.')
  }
}

/** Brings back a subscription bought earlier with this Apple ID (new phone, reinstalled app). */
export async function restoreApple(shopId: string): Promise<boolean> {
  const P = await rc(shopId)
  const { customerInfo } = await P.restorePurchases()
  return Object.keys(customerInfo.entitlements.active ?? {}).length > 0
}
