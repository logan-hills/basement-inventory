import { supabase } from './supabase'

/** Every file under a folder in a storage bucket (storage lists one level at a time). */
async function listAll(bucket: string, folder: string, depth = 0): Promise<string[]> {
  if (depth > 4) return []
  const out: string[] = []
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await supabase.storage.from(bucket).list(folder, { limit: 1000, offset })
    if (error || !data?.length) break
    for (const f of data) {
      const path = `${folder}/${f.name}`
      // Folders come back without an id.
      if (f.id) out.push(path); else out.push(...await listAll(bucket, path, depth + 1))
    }
    if (data.length < 1000) break
  }
  return out
}

async function removeAll(bucket: string, folder: string) {
  const paths = await listAll(bucket, folder)
  for (let i = 0; i < paths.length; i += 100) await supabase.storage.from(bucket).remove(paths.slice(i, i + 100))
}

/**
 * Deletes the signed-in person's account for good, then signs them out.
 * A shop owner's shop and its photo files go too; a team member's shop stays with its owner.
 * Throws with a plain message if the account can't be deleted here (for example, a Page host).
 */
export async function deleteMyAccount(userId: string) {
  const check = await supabase.rpc('delete_my_account', { p_check_only: true })
  if (check.error) throw new Error(friendly(check.error.message))
  // Files first, while the account can still reach them. Best effort: a missed file is unreachable later anyway.
  try {
    const { data: own } = await supabase.from('shops').select('id').eq('created_by', userId)
    for (const s of own ?? []) await removeAll('item-photos', s.id)
    await removeAll('avatars', userId)
  } catch { /* keep going: the account delete matters most */ }
  const { error } = await supabase.rpc('delete_my_account', { p_check_only: false })
  if (error) throw new Error(friendly(error.message))
  await supabase.auth.signOut()
}

function friendly(msg: string) {
  if (/function .*delete_my_account|Could not find the function/i.test(msg)) return 'Account deleting needs a quick database update first. Please email us and we will delete it for you.'
  return msg
}

/** Turns "keep my data out of AI reviews" on or off for the signed-in person. */
export async function setAiReviewOptOut(userId: string, on: boolean) {
  const { error } = await supabase.from('profiles').update({ ai_review_opt_out: on, ai_review_opt_out_at: new Date().toISOString() }).eq('user_id', userId)
  if (error) throw new Error(/ai_review_opt_out/.test(error.message) ? 'This switch needs a quick database update first. Please email us and we will note your choice by hand.' : error.message)
}
