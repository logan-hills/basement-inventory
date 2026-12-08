import { useMemo } from 'react'
import qrcode from 'qrcode-generator'

/**
 * A QR code sized for label printers. Each square is a whole number of printer dots (203 dots per inch on most
 * shipping label printers, 300 on DYMO), so the squares print crisp and phone cameras and 2D scanners read it first time.
 * QR codes scan from any angle, even a little smudged, and take far less room than a long barcode, which leaves
 * room on a small tag for a big live number and name.
 */
export default function CrispQr({ value, maxIn, dpi = 203, quiet = 2, maxDots = 9 }: { value: string; maxIn: number; dpi?: number; quiet?: number; maxDots?: number }) {
  const { path, n, dots } = useMemo(() => {
    const qr = qrcode(0, 'M')
    qr.addData(value, /^[0-9A-Z $%*+\-./:]*$/.test(value) ? 'Alphanumeric' : 'Byte')
    qr.make()
    const count = qr.getModuleCount()
    const total = count + quiet * 2
    const d = Math.max(2, Math.min(maxDots, Math.floor((maxIn * dpi) / total)))
    let p = ''
    for (let r = 0; r < count; r++) for (let c = 0; c < count; c++) if (qr.isDark(r, c)) p += `M${c + quiet} ${r + quiet}h1v1h-1z`
    return { path: p, n: total, dots: d }
  }, [value, maxIn, dpi, quiet, maxDots])
  const size = `${(n * dots) / dpi}in`
  return (
    <svg className="crisp-qr" viewBox={`0 0 ${n} ${n}`} style={{ width: size, height: size }} shapeRendering="crispEdges" aria-label={`QR code ${value}`}>
      <rect width={n} height={n} fill="#fff" />
      <path d={path} fill="#000" />
    </svg>
  )
}
