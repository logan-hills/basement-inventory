import { useEffect, useState } from 'react'
import { supabase } from './supabase'
import { useSession } from './session'

/* Orientation: 2 hours with a real person, optional but highly recommended, a one-time $99.
   Dynamic Dazzle sellers get Logan's private code that makes it free (supabase/033_orientation_code.sql).
   Only the platform owner (Logan) can see, change or turn off the code: there is no table anyone else can read. */

/** Square checkout link for the one-time $99 orientation. Empty until Logan makes it in Square. */
export const ORIENTATION_LINK = ''

export type OrientationResult = 'free' | 'paid' | 'wrong_code' | 'too_many_tries'

export async function requestOrientation(f: { name: string; email: string; phone: string; bestTime: 'Daytime' | 'Evening'; code: string }): Promise<OrientationResult | { error: string }> {
  const { data, error } = await supabase.rpc('request_orientation', { p_name: f.name, p_email: f.email, p_phone: f.phone, p_best_time: f.bestTime, p_code: f.code })
  if (error) return { error: /request_orientation/.test(error.message) ? 'Orientation sign-up opens very soon. Please message Dynamic Dazzle Bargain Basement on Messenger for now.' : error.message }
  return data as OrientationResult
}

/** True only for the platform owner (Logan). Everyone else, and any error, is false. */
export function useIsPlatformOwner() {
  const { session } = useSession()
  const [owner, setOwner] = useState(false)
  useEffect(() => {
    if (!session) { setOwner(false); return }
    supabase.rpc('is_platform_owner').then(({ data }) => setOwner(data === true), () => setOwner(false))
  }, [session])
  return owner
}

export type OrientationCode = { code: string | null; active: boolean; uses: number; updated_at: string }

export async function getOrientationCode(): Promise<OrientationCode | null> {
  const { data, error } = await supabase.rpc('get_orientation_code')
  if (error) return null
  return ((data ?? []) as OrientationCode[])[0] ?? null
}

export async function setOrientationCode(code: string | null, active: boolean): Promise<string | null> {
  const { error } = await supabase.rpc('set_orientation_code', { p_code: code, p_active: active })
  return error ? error.message : null
}
