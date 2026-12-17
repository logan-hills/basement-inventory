import { downloadFile, toCsv } from './csv'
import { localDay, localTimeTag } from './dates'
import { isFree } from './liveNumbers'
import type { Live, LiveItem } from './lives'
import { livePrice } from './stock'

/** Header row of Loyal Shops' Live Assistant Pro inventory template (loyalshops.com/lapro/templates). */
export const LOYAL_SHOPS_HEADERS = ['claim_number', 'claim_number_range_end', 'product_title', 'quantity', 'price', 'variant_option1_type', 'variant_option1', 'variant_option2_type', 'variant_option2', 'barcode', 'sku', 'Notes:'] as const

export function botValue(key: string, li: LiveItem): string | number | null {
  const v = li.variant, it = v.item
  const inStock = v.units.filter(u => u.status === 'in_stock')
  const variation = v.label === 'One size' ? '' : v.label
  switch (key) {
    case 'live_number': return v.live_number
    case 'name': return it.name
    case 'variation': return variation
    case 'title': return variation ? `${it.name} - ${variation}` : it.name
    case 'price': return livePrice(li, v).toFixed(2)
    case 'regular_price': return v.price != null ? Number(v.price).toFixed(2) : ''
    case 'qty': return li.qty
    case 'in_stock': return inStock.length
    case 'cost': return v.cost != null ? Number(v.cost).toFixed(2) : ''
    case 'brand': return it.brand
    case 'category': return it.category
    case 'tags': return (it.tags ?? []).join('; ')
    case 'weight': return v.weight_lb
    case 'bins': return [...new Set(inStock.map(u => u.location?.code).filter(Boolean))].join(' ')
    case 'description': return it.description
    case 'upc': return (v as any).upc ?? ''
    case 'sku': return `${v.live_number}${variation ? '-' + variation.toUpperCase().replace(/[^A-Z0-9]+/g, '') : ''}`
    default: return ''
  }
}

/** "Two-Dollar-Tuesday-2026-12-10-7pm": the live's name, day and start time on the seller's own clock. */
export const liveFileBase = (live: Live) => `${live.title.replace(/[^\w$ -]+/g, '').trim().replace(/\s+/g, '-')}-${localDay(live.starts_at)}-${localTimeTag(live.starts_at)}`

/** Loyal Shops (Live Assistant Pro) inventory import, using their published template headers.
    Each variation has its own Live #, so it goes in claim_number and the variant columns stay empty. */
export function downloadLoyalShops(live: Live, items: LiveItem[]) {
  const rows: (string | number | null)[][] = [[...LOYAL_SHOPS_HEADERS]]
  // Every free item shares claim number 100, so they go in as ONE row: "Free item", $0, all of them counted.
  // Buyers type "sold 100"; the seller picks which free piece each one gets from the replay.
  const free = items.filter(li => isFree(li.variant.live_number))
  if (free.length) rows.push([
    '100', '', 'Free item', free.reduce((n, li) => n + li.qty, 0), '0.00', '', '', '', '', '', 'FREE',
    `Free: ${free.map(li => botValue('title', li)).join('; ')}`,
  ])
  for (const li of items.filter(li => !isFree(li.variant.live_number))) rows.push([
    String(Number(li.variant.live_number)), '', botValue('title', li), li.qty, botValue('price', li),
    '', '', '', '', botValue('upc', li), botValue('sku', li), botValue('bins', li),
  ])
  downloadFile(`${liveFileBase(live)}-loyal-shops.csv`, toCsv(rows) + '\r\n')
}

/** The seller's own bot CSV, with the columns chosen in Settings, Bot CSV columns. */
export function downloadBotCsv(live: Live, items: LiveItem[], cols: { key: string; header: string }[]) {
  const rows = [cols.map(c => c.header), ...items.map(li => cols.map(c => botValue(c.key, li)))]
  downloadFile(`${liveFileBase(live)}.csv`, toCsv(rows) + '\r\n')
}
