import { parseCsv } from './csv'

/** File types a seller can upload: CSV from any bot, or an Excel workbook (.xlsx). */
export const SHEET_ACCEPT = '.csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

const cell = (v: unknown): string => {
  if (v == null) return ''
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? '' : v.toISOString()
  return String(v).trim()
}

/** Reads a CSV or Excel file into rows of text. The first row is the header. Excel opens only on first use. */
export async function readSheetFile(f: File): Promise<string[][]> {
  const name = f.name.toLowerCase()
  if (name.endsWith('.xls')) throw new Error('That is an old Excel file (.xls). In Excel, choose File → Save As → Excel Workbook (.xlsx) or CSV, then upload that.')
  if (name.endsWith('.xlsx') || f.type.includes('spreadsheetml')) {
    const { readSheet } = await import('read-excel-file/browser')
    const rows = (await readSheet(f)) as unknown[][]
    return rows.map(r => r.map(cell)).filter(r => r.some(Boolean))
  }
  return parseCsv(await f.text())
}

/** Excel drops the leading zero from ZIP codes like 08012. Put it back for 5-digit US ZIPs. */
export const fixZip = (z: string) => (/^\d{3,4}$/.test(z) ? z.padStart(5, '0') : /^\d{3,4}-\d{4}$/.test(z) ? z.padStart(10, '0') : z)
