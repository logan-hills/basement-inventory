import { supabase } from './supabase'
import { selectAll } from './selectAll'
import { isHiddenName } from './livebot'

/**
 * Tying a Facebook claim to the shop's customer record.
 *
 * Every comment Facebook gives the bot carries the commenter's Facebook id (once the app has Meta's
 * "Business Asset User Profile Access"). We save that id on the customer (customers.facebook_id), so the next
 * time she comments "DD 4821" the bot knows exactly who she is, even if she changes her Facebook name or two
 * shoppers share a name. Order of trust:
 *   1. A link the seller picked by hand on this screen.
 *   2. The Facebook id saved on a customer.
 *   3. The Facebook name saved on a customer (handle or name), but never one already tied to a DIFFERENT
 *      Facebook id: same name, different person.
 */
export type LinkCustomer = {
  id: string; name: string; handle: string | null; facebook_id: string | null
  email: string | null; phone: string | null; address1: string | null; city: string | null; state: string | null; zip: string | null
  first_name?: string | null; last_name?: string | null
}

export const LINK_FIELDS = 'id,name,first_name,last_name,handle,facebook_id,email,phone,address1,city,state,zip'

export async function loadShopCustomers(shopId: string): Promise<LinkCustomer[]> {
  return selectAll<LinkCustomer>((from, to) => supabase.from('customers').select(LINK_FIELDS).eq('shop_id', shopId).order('id').range(from, to))
}

const norm = (s: string | null | undefined) => (s ?? '').trim().toLowerCase()

export function findCustomer(
  buyer: { fbId: string | null; name: string; key: string },
  custs: LinkCustomer[],
  picked: Map<string, string>,
): { cust: LinkCustomer; how: 'picked' | 'facebook' | 'name' } | null {
  const p = picked.get(buyer.key)
  const byPick = p ? custs.find(c => c.id === p) : undefined
  if (byPick) return { cust: byPick, how: 'picked' }
  if (buyer.fbId) {
    const byId = custs.find(c => c.facebook_id === buyer.fbId)
    if (byId) return { cust: byId, how: 'facebook' }
  }
  const n = norm(buyer.name)
  if (!n || isHiddenName(buyer.name)) return null
  const byName = custs.find(c => (norm(c.handle) === n || norm(c.name) === n) && (!c.facebook_id || !buyer.fbId || c.facebook_id === buyer.fbId))
  return byName ? { cust: byName, how: 'name' } : null
}

/**
 * Saves the link so it sticks for every future live: the Facebook id goes on the customer (taken off anyone
 * else who had it), and her Facebook name fills the customer's Facebook name if that was blank.
 * Returns an error message for the seller, or null when it worked.
 */
export async function saveLink(buyer: { fbId: string | null; name: string }, cust: LinkCustomer, custs: LinkCustomer[]): Promise<string | null> {
  const patch: Record<string, string> = {}
  if (buyer.fbId) {
    if (cust.facebook_id && cust.facebook_id !== buyer.fbId) {
      return `${cust.name} is already tied to a different Facebook account. Open them on Customers and tap “Unlink Facebook” first.`
    }
    const other = custs.find(c => c.id !== cust.id && c.facebook_id === buyer.fbId)
    if (other) {
      const { error } = await supabase.from('customers').update({ facebook_id: null }).eq('id', other.id)
      if (error) return error.message
      other.facebook_id = null
    }
    if (cust.facebook_id !== buyer.fbId) patch.facebook_id = buyer.fbId
  }
  if (!isHiddenName(buyer.name) && !cust.handle?.trim()) patch.handle = buyer.name.trim()
  if (!Object.keys(patch).length) return null
  const { error } = await supabase.from('customers').update(patch).eq('id', cust.id)
  if (error) return error.message
  Object.assign(cust, patch)
  return null
}
