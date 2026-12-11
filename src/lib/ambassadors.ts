import { supabase } from './supabase'

/* Nova Ambassadors (Logan, 2026-12-11). Top sellers apply on the website (dynamicdazzle.com); the app
   only explains the program and sends them there. Logan picks 5 after the pool closes and they sign an
   ambassador agreement for free merchandise each month in exchange for posts on their lives and stories.
   Applications live in supabase/034_ambassadors.sql: anyone can send one, only the platform owner can read them. */

/** The website page with the application form. */
export const AMBASSADOR_FORM_URL = 'https://dynamicdazzle.com/nova-ambassadors'
/** End of January 31, 2027, Eastern. The database has the same date (ambassador_settings.closes_at). */
export const AMBASSADOR_CLOSES = new Date('2027-02-01T00:00:00-05:00')
export const AMBASSADOR_SPOTS = 5

export const ambassadorPoolOpen = (now = new Date()) => now < AMBASSADOR_CLOSES

export type AmbassadorStatus = 'new' | 'shortlist' | 'selected' | 'declined'
export type AmbassadorPlatform = { platform: string; handle: string; followers: number }
export type AmbassadorApplication = {
  id: string; created_at: string; updated_at: string
  name: string; email: string; phone: string | null; page_name: string | null; city_state: string | null
  platforms: AmbassadorPlatform[]; total_followers: number
  lives_per_week: string | null; posts_per_week: string | null; activity: string | null
  why: string; marketing_approach: string; vibe: string; audience: string
  sample_links: string | null; extra: string | null
  status: AmbassadorStatus; notes: string | null
}

export async function listAmbassadorApplications(): Promise<{ list: AmbassadorApplication[]; error?: string }> {
  const { data, error } = await supabase.rpc('list_ambassador_applications')
  if (error) return { list: [], error: /list_ambassador_applications/.test(error.message) ? 'The applicant pool switches on once the ambassador update runs in Supabase.' : error.message }
  return { list: (data ?? []) as AmbassadorApplication[] }
}

export async function reviewAmbassador(id: string, status: AmbassadorStatus, notes: string): Promise<string | null> {
  const { error } = await supabase.rpc('review_ambassador_application', { p_id: id, p_status: status, p_notes: notes })
  return error ? error.message : null
}

export async function deleteAmbassador(id: string): Promise<string | null> {
  const { error } = await supabase.rpc('delete_ambassador_application', { p_id: id })
  return error ? error.message : null
}
