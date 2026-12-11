import { useEffect, useState, type FormEvent } from 'react'
import Sheet from './Sheet'
import { supabase } from '../lib/supabase'
import { useSession } from '../lib/session'
import { useToast } from '../lib/toast'
import { customerToForm, formToRow, saveCustomerRow, type CustomerForm } from '../lib/customers'

/** One pop-up for adding or fixing a customer's shipping details: first and last name, address, email and phone.
    Used on Customers and on an order. Pass customer null to add a new one. */
export default function CustomerEditor({ open, customer, title, onClose, onSaved }: {
  open: boolean
  customer: Record<string, any> | null
  title?: string
  onClose: () => void
  onSaved: (saved: Record<string, any>) => void | Promise<void>
}) {
  const { shop } = useSession()
  const toast = useToast()
  const [f, setF] = useState<CustomerForm>(() => customerToForm(customer))
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (open) setF(customerToForm(customer)) }, [open, customer])
  const set = (k: keyof CustomerForm) => (e: { target: { value: string } }) => setF(x => ({ ...x, [k]: e.target.value }))

  async function save(e: FormEvent) {
    e.preventDefault()
    if (!shop) return
    if (!f.first_name.trim() && !f.handle.trim()) { toast('Add a first name', { kind: 'bad' }); return }
    setBusy(true)
    try {
      const saved = await saveCustomerRow(supabase, shop.id, customer?.id ?? null, formToRow(f))
      toast('Saved. Ready for shipping.', { kind: 'ok' })
      await onSaved({ ...formToRow(f), ...saved })
    } catch (err: any) { toast(err.message ?? 'That didn’t save. Try again.', { kind: 'bad' }) }
    setBusy(false)
  }

  return (
    <Sheet open={open} onClose={onClose} title={title ?? (customer ? 'Customer details' : 'Add a customer')}>
      <form className="stack cust-form" onSubmit={save}>
        <p className="muted small">Everything here saves with the customer, so it's ready on the order page, the box label and your Pirate Ship download.</p>
        <fieldset className="cust-group">
          <legend>Name</legend>
          <div className="cust-two">
            <label>First name<input value={f.first_name} onChange={set('first_name')} autoComplete="off" autoCapitalize="words" /></label>
            <label>Last name<input value={f.last_name} onChange={set('last_name')} autoComplete="off" autoCapitalize="words" /></label>
          </div>
          <label>Facebook name <span className="muted small">(how they show up on your live)</span><input value={f.handle} onChange={set('handle')} autoComplete="off" /></label>
        </fieldset>
        <fieldset className="cust-group">
          <legend>Ship to</legend>
          <label>Street address<input value={f.address1} onChange={set('address1')} autoComplete="off" /></label>
          <label>Apt, suite or unit <span className="muted small">(if any)</span><input value={f.address2} onChange={set('address2')} autoComplete="off" /></label>
          <div className="cust-three">
            <label>City<input value={f.city} onChange={set('city')} autoComplete="off" autoCapitalize="words" /></label>
            <label>State<input value={f.state} onChange={set('state')} maxLength={20} autoComplete="off" autoCapitalize="characters" placeholder="PA" /></label>
            <label>ZIP<input value={f.zip} onChange={set('zip')} inputMode="numeric" autoComplete="off" /></label>
          </div>
          <label>Country <span className="muted small">(leave blank for the US)</span><input value={f.country} onChange={set('country')} autoComplete="off" /></label>
        </fieldset>
        <fieldset className="cust-group">
          <legend>Reach them</legend>
          <div className="cust-two">
            <label>Email<input type="email" value={f.email} onChange={set('email')} inputMode="email" autoComplete="off" autoCapitalize="none" /></label>
            <label>Phone<input type="tel" value={f.phone} onChange={set('phone')} inputMode="tel" autoComplete="off" /></label>
          </div>
        </fieldset>
        <div className="row-gap sticky-actions">
          <button className="btn gold big" disabled={busy}>{busy ? 'Saving…' : 'Save customer'}</button>
          <button type="button" className="btn ghost big" onClick={onClose}>Cancel</button>
        </div>
      </form>
    </Sheet>
  )
}
