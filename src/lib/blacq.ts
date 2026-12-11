import { supabase } from './supabase'

/* VIP Blacq Access (Logan, 2026-12-11). Shoppers apply for the Basement Blacq Access loyalty membership on the
   website (dynamicdazzle.com, docs/blacq/blacq-form.html). Separate from Nova Ambassadors, which is for sellers.
   Applications live in supabase/037_blacq_members.sql: anyone can send one, only the platform owner can read them. */

export const BLACQ_PAGE_URL = 'https://dynamicdazzle.com/vip-blacq-access'

export type BlacqStatus = 'new' | 'approved' | 'waitlist' | 'declined'
export type BlacqApplication = {
  id: string; created_at: string; updated_at: string
  first_name: string; last_name: string; email: string; phone: string
  address1: string; address2: string | null; city: string; state: string; zip: string
  facebook_name: string | null; how_heard: string | null; texts_ok: boolean
  status: BlacqStatus; notes: string | null
  invited_at?: string | null; last_sign_in_at?: string | null; password_set_at?: string | null
}

/* The members portal (supabase/038_blacq_portal.sql + functions/blacq-portal): the VIP Blacq Access page is our own
   invite-only sign-in. Approved members create a password from their invite email, then sign in with email + password; there is no "Create account". */
export type BlacqDeal = { title: string; detail: string; price: string; link: string; image: string }
export type BlacqContent = { welcome: string; coupon_code: string | null; coupon_note: string; deals: BlacqDeal[]; updated_at?: string }

/** Email an approved member their welcome invite with a one-time Create my password link (good for 7 days). */
export async function inviteBlacq(id: string): Promise<string | null> {
  const { data, error } = await supabase.functions.invoke('blacq-portal', { body: { action: 'invite', id } })
  if (error) return /not found|404|Failed to send/i.test(error.message) ? 'VIP invites switch on once the Blacq portal is set up in Supabase.' : error.message
  return data?.ok ? null : (data?.error ?? 'The invite could not be sent.')
}

/** Platform owner: a 10-minute link that opens the members lounge in preview mode (view only). */
export async function blacqPreviewUrl(): Promise<{ url?: string; error?: string }> {
  const { data, error } = await supabase.functions.invoke('blacq-portal', { body: { action: 'preview_link' } })
  if (error) return { error: error.message }
  return data?.ok ? { url: data.url as string } : { error: data?.error ?? 'Preview could not open.' }
}

export async function getBlacqContent(): Promise<{ content: BlacqContent | null; error?: string }> {
  const { data, error } = await supabase.rpc('get_blacq_content')
  if (error) return { content: null, error: /get_blacq_content/.test(error.message) ? 'This switches on once the Blacq portal update runs in Supabase.' : error.message }
  return { content: data as BlacqContent }
}

export async function setBlacqContent(c: BlacqContent): Promise<string | null> {
  const { error } = await supabase.rpc('set_blacq_content', { p: c })
  return error ? error.message : null
}

export const blacqAddress = (a: BlacqApplication) =>
  [a.address1, a.address2, `${a.city}, ${a.state} ${a.zip}`].filter(Boolean).join('\n')

export async function listBlacqApplications(): Promise<{ list: BlacqApplication[]; error?: string }> {
  const { data, error } = await supabase.rpc('list_blacq_applications')
  if (error) return { list: [], error: /list_blacq_applications/.test(error.message) ? 'The member list switches on once the Blacq update runs in Supabase.' : error.message }
  return { list: (data ?? []) as BlacqApplication[] }
}

export async function reviewBlacq(id: string, status: BlacqStatus, notes: string): Promise<string | null> {
  const { error } = await supabase.rpc('review_blacq_application', { p_id: id, p_status: status, p_notes: notes })
  return error ? error.message : null
}

export async function deleteBlacq(id: string): Promise<string | null> {
  const { error } = await supabase.rpc('delete_blacq_application', { p_id: id })
  return error ? error.message : null
}

/** A spreadsheet of the list (for mailers, Square customers, etc.). */
export function blacqCsv(list: BlacqApplication[]): string {
  const cols: (keyof BlacqApplication)[] = ['first_name', 'last_name', 'email', 'phone', 'facebook_name', 'address1', 'address2', 'city', 'state', 'zip', 'texts_ok', 'how_heard', 'status', 'created_at', 'notes']
  const q = (v: unknown) => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s }
  return [cols.join(','), ...list.map(a => cols.map(c => q(c === 'created_at' ? new Date(a.created_at).toLocaleString() : a[c])).join(','))].join('\n')
}
