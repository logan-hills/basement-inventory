import { useEffect, useState } from 'react'
import { Capacitor } from '@capacitor/core'
import { isMacApp } from '../lib/macApp'

/** The website's file name changes with every update (index-AbC123.js). */
const scriptName = (html: string) => html.match(/assets\/(index-[\w-]+\.js)/)?.[1] ?? null

/**
 * A tab left open keeps running the version it loaded, even after we put fixes live. Every few minutes (and when
 * the tab comes back into view) this checks for a newer version and offers a one-tap update. Not in the iPhone,
 * Android or Mac app: their files are built in, so they update through the app stores instead.
 */
export default function UpdateBar() {
  const [ready, setReady] = useState(false)
  useEffect(() => {
    if (Capacitor.isNativePlatform() || isMacApp() || import.meta.env.DEV) return
    const mine = scriptName(document.documentElement.innerHTML) ??
      [...document.scripts].map(s => s.src.match(/(index-[\w-]+\.js)/)?.[1]).find(Boolean) ?? null
    if (!mine) return
    let stop = false
    const check = async () => {
      try {
        const html = await fetch(`./index.html?v=${Date.now()}`, { cache: 'no-store' }).then(r => r.text())
        const live = scriptName(html)
        if (!stop && live && live !== mine) setReady(true)
      } catch { /* offline: try later */ }
    }
    const id = window.setInterval(check, 3 * 60 * 1000)
    const onShow = () => { if (document.visibilityState === 'visible') check() }
    document.addEventListener('visibilitychange', onShow)
    check()
    return () => { stop = true; clearInterval(id); document.removeEventListener('visibilitychange', onShow) }
  }, [])
  if (!ready) return null
  return (
    <div className="update-bar no-print" role="status">
      <span>A newer version of the app is ready.</span>
      {/* A plain reload can get the old page back from the web cache, so load a fresh copy by its own address. */}
      <button className="btn gold" onClick={() => { window.location.replace(`${window.location.pathname}?v=${Date.now()}${window.location.hash}`) }}>Update now</button>
    </div>
  )
}
