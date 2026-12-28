import type { Plan } from './plan'
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import type { Session } from '@supabase/supabase-js'
import { supabase } from './supabase'
import { saveSettings, withDefaults, type Settings } from './settings'
import { loadProfile, type Profile } from './profile'

/** role: 'owner' runs the shop; 'staff' is a team member the owner invited (no classes, Queen or Shared Page booking). */
export type Shop = { id: string; name: string; settings: Settings; plan: Plan | null; role: 'owner' | 'staff' }

type Ctx = {
  session: Session | null
  shop: Shop | null
  loading: boolean
  /** Signed in, but the shop couldn't be read yet (weak internet). */
  offline: boolean
  /** null = needs to finish sign-up; undefined = profiles not set up in the database yet. */
  profile: Profile | null | undefined
  refreshProfile: () => Promise<void>
  refreshShop: () => Promise<void>
  settings: Settings
  updateSettings: (patch: Partial<Settings>) => Promise<void>
  /** A team member (employee) of someone else's shop. Seller-only extras are hidden from them. */
  isTeam: boolean
}

const SessionContext = createContext<Ctx>({ session: null, shop: null, loading: true, offline: false, profile: undefined, refreshProfile: async () => {}, refreshShop: async () => {}, settings: withDefaults(null), updateSettings: async () => {}, isTeam: false })

/** The signed-in person's shop, or null when they truly have none. Throws when it couldn't be read. */
async function fetchShop(userId: string): Promise<Shop | null> {
  const read = (cols: string) => supabase.from('shops').select(cols).order('created_at').limit(1)
  let { data, error } = await read('id,name,settings,plan')
  // Before newer columns exist, fall back step by step.
  if (error?.code === '42703') ({ data, error } = await read('id,name,settings'))
  if (error?.code === '42703') ({ data, error } = await read('id,name'))
  if (error) throw error
  const row: any = data?.[0]
  if (!row) return null
  const { data: me, error: mErr } = await supabase.from('shop_members').select('role').eq('shop_id', row.id).eq('user_id', userId).maybeSingle()
  if (mErr) throw mErr
  return { id: row.id, name: row.name, settings: withDefaults(row.settings), plan: row.plan ?? null, role: (me as any)?.role === 'staff' ? 'staff' : 'owner' }
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [shop, setShop] = useState<Shop | null>(null)
  const [loading, setLoading] = useState(true)
  const [profile, setProfile] = useState<Profile | null | undefined>(undefined)

  const [offline, setOffline] = useState(false)
  // Whose shop is on screen, and what we know about them. A failed request never erases it.
  const userRef = useRef<string | null>(null)
  const known = useRef<{ shop?: Shop | null; profile?: Profile | null }>({})
  const joined = useRef<string | null>(null)

  /** Reads the shop and profile. If the internet drops, whatever was already loaded stays on screen. */
  async function load(s: Session | null) {
    const uid = s?.user.id ?? null
    if (uid !== userRef.current) {
      userRef.current = uid; known.current = {}
      setShop(null); setProfile(undefined); setOffline(false)
      if (uid) setLoading(true)
    }
    if (!uid) { setLoading(false); return }
    const [sh, p] = await Promise.all([fetchShop(uid).catch(() => undefined), loadProfile(uid).catch(() => undefined)])
    if (userRef.current !== uid) return // someone else signed in meanwhile
    if (sh !== undefined) {
      const same = known.current.shop !== undefined && JSON.stringify(known.current.shop) === JSON.stringify(sh)
      known.current.shop = sh
      if (!same) setShop(sh)
    }
    if (p !== undefined) { known.current.profile = p; setProfile(p) }
    // Everyone joins the community live calendar.
    if (p && joined.current !== uid) { joined.current = uid; supabase.rpc('join_open_stages').then(() => null, () => null) }
    // No shop is only true when the database says so. Until then, ask to reconnect instead of "Create your shop".
    setOffline(known.current.shop === undefined || (known.current.shop === null && known.current.profile === undefined))
    setLoading(false)
  }

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => { setSession(data.session); return load(data.session) })
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => { setSession(s); load(s) })
    return () => sub.subscription.unsubscribe()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // While we can't get through, keep trying: every 8 seconds, and the moment the internet is back.
  useEffect(() => {
    if (!offline || !session) return
    let busy = false
    const again = async () => { if (busy) return; busy = true; await load(session); busy = false }
    const t = window.setInterval(again, 8000)
    window.addEventListener('online', again)
    return () => { clearInterval(t); window.removeEventListener('online', again) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [offline, session])

  return (
    <SessionContext.Provider value={{
      session, shop, loading, offline, refreshShop: () => load(session),
      profile, refreshProfile: () => load(session),
      settings: shop?.settings ?? withDefaults(null),
      isTeam: shop?.role === 'staff',
      updateSettings: async patch => {
        if (!shop) return
        const next = { ...shop.settings, ...patch }
        known.current.shop = { ...shop, settings: next }
        setShop({ ...shop, settings: next })
        await saveSettings(shop.id, next)
      },
    }}>
      {children}
    </SessionContext.Provider>
  )
}

export const useSession = () => useContext(SessionContext)
