/* The NovaScan app for Mac (mac/ in this repo). It shows these same screens, in their computer layout, and gives the
   page a few things a browser tab can't do or a plain app window lacks: the Mac's print window with the label size
   already set, Bluetooth label printers, and downloads saved to the Downloads folder.
   The page asks for them with macAsk(); mac/NovaScan/Bridge.swift answers. */

type Handler = { postMessage(msg: unknown): Promise<any> }
const handler = (): Handler | undefined =>
  typeof window === 'undefined' ? undefined : (window as any).webkit?.messageHandlers?.novascanMac

/** True inside the Mac app, false on the website and in the iPhone and Android apps. */
export const isMacApp = () => !!handler()

/** Asks the Mac app to do something. Rejects with a plain sentence when it can't. */
export async function macAsk<T = void>(what: string, details: Record<string, unknown> = {}): Promise<T> {
  const h = handler()
  if (!h) throw new Error('This only works in the NovaScan app for Mac.')
  try { return await h.postMessage({ do: what, ...details }) as T }
  catch (e: any) { throw new Error(String(e?.message ?? e)) }
}

/** Bytes as base64, the form the Mac app takes print jobs in. */
export function toBase64(data: Uint8Array) {
  let s = ''
  for (let i = 0; i < data.length; i += 0x8000) s += String.fromCharCode(...data.subarray(i, i + 0x8000))
  return btoa(s)
}
