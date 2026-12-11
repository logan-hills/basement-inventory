import { useEffect, useRef, useState } from 'react'
import { toBlob, toPng } from 'html-to-image'
import Icon from './Icon'
import { burst } from './Nova'
import { tap } from '../lib/feedback'
import { MOTIFS, PALETTES, PERK_IDEAS, POSTER_FEELS, POSTER_FONTS, POSTER_SIZES, POSTER_STYLES, lookName, posterCaption, posterPhotos, themeLooks, type Look, type Motif, type Poster } from '../lib/planner'

/** The poster fonts as one CSS block with the font files inlined, so a downloaded PNG keeps the fancy lettering.
 *  (The image maker can't read Google's stylesheet on its own.) Only the Latin letters are pulled in, and only once. */
let fontCss: Promise<string> | null = null
function posterFontCss() {
  fontCss ??= (async () => {
    const href = [...document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')].map(l => l.href).find(h => h.includes('fonts.googleapis.com'))
    if (!href) return ''
    const css = await (await fetch(href)).text()
    const blocks = css.split(/(?=\/\* )/).filter(b => b.startsWith('/* latin */'))
    const toData = async (url: string) => {
      const blob = await (await fetch(url)).blob()
      return await new Promise<string>(r => { const fr = new FileReader(); fr.onload = () => r(String(fr.result)); fr.readAsDataURL(blob) })
    }
    const out = await Promise.all(blocks.map(async b => {
      const m = b.match(/url\((https:[^)]+)\)/)
      return m ? b.replace(m[1], await toData(m[1])) : b
    }))
    return out.join('\n')
  })().catch(() => { fontCss = null; return '' })
  return fontCss
}

/** Headlines shrink a little as they get longer, so they always fit. */
function headlineScale(text: string) {
  const n = text.length
  return n <= 10 ? 1 : n <= 16 ? 0.86 : n <= 24 ? 0.72 : n <= 34 ? 0.6 : 0.5
}


/* ---- Decorations: drawn shapes, so a downloaded poster looks the same on every phone ---- */

/** Shapes on a 24 x 24 grid. `s` = drawn as a line instead of filled. */
const SHAPES: Record<Exclude<Motif, 'none' | 'confetti' | 'flowers' | 'balloons'>, { d: string; s?: boolean }> = {
  sparkles: { d: 'M12 0L14.4 9.6 24 12 14.4 14.4 12 24 9.6 14.4 0 12 9.6 9.6z' },
  hearts: { d: 'M12 21.5S2 15.4 2 8.6C2 5 4.6 2.5 7.6 2.5c2 0 3.5 1 4.4 2.6.9-1.6 2.4-2.6 4.4-2.6 3 0 5.6 2.5 5.6 6.1 0 6.8-10 12.9-10 12.9z' },
  stars: { d: 'M12 1l3.2 6.9 7.5.8-5.6 5.1 1.6 7.4L12 17.4l-6.7 3.8 1.6-7.4L1.3 8.7l7.5-.8z' },
  snow: { d: 'M12 1v22M2.5 6.5l19 11M2.5 17.5l19-11M9 2.5l3 3 3-3M9 21.5l3-3 3 3M3 10.5l4.1-.9L5.8 5.6M21 13.5l-4.1.9 1.3 4M3 13.5l4.1.9-1.3 4M21 10.5l-4.1-.9 1.3-4', s: true },
  leaves: { d: 'M3 21C3 10 10 3 21 3c0 11-7 18-18 18zM3 21L15 9M9 15h5M12 12V8' },
  bats: { d: 'M12 9.5c.7-1.6 1.4-2.6 1.4-2.6l.6 1.8c2.2-1.2 5.4-1.6 8.5-.6-2 1.2-3 3-3 5.2-1.6-1-3.8-1-5.2.6-.4-1-1.3-1.6-2.3-1.6s-1.9.6-2.3 1.6c-1.4-1.6-3.6-1.6-5.2-.6 0-2.2-1-4-3-5.2 3.1-1 6.3-.6 8.5.6l.6-1.8s.7 1 1.4 2.6z' },
  fireworks: { d: 'M12 1v6M12 17v6M1 12h6M17 12h6M4.2 4.2l4.2 4.2M15.6 15.6l4.2 4.2M4.2 19.8l4.2-4.2M15.6 8.4l4.2-4.2', s: true },
  crowns: { d: 'M2 19L3.5 7l5 5L12 4l3.5 8 5-5L22 19z' },
  notes: { d: 'M9 18.5a3 3 0 1 1-2-2.8V4.5l13-2.5v13.5a3 3 0 1 1-2-2.8V6.3L9 8z' },
  money: { d: 'M12 2v20M17 6.5C16.3 4.9 14.5 4 12.2 4 9.3 4 7.3 5.5 7.3 7.6c0 4.8 10 2.6 10 7.6 0 2.2-2.1 4-5 4-2.6 0-4.6-1.2-5.3-3.2', s: true },
  gifts: { d: 'M3 9h18v4H3zM5 13v8h14v-8M12 9v12M12 9c-2-4-6-4-6-1.5S10 9 12 9zM12 9c2-4 6-4 6-1.5S14 9 12 9z', s: true },
}
/** Where decorations sit: [left %, top %, size px, turn]. Mostly around the edges, away from the words. */
const SPOTS: [number, number, number, number][] = [
  [4, 3, 96, -12], [86, 2, 78, 14], [20, 11, 46, 6], [74, 13, 54, -18], [2, 30, 60, 10], [91, 28, 66, -8],
  [8, 52, 42, 20], [92, 52, 48, 0], [3, 71, 74, -15], [90, 72, 60, 12], [14, 88, 54, 4], [80, 89, 84, -10],
  [33, 3, 38, 18], [60, 4, 42, -6],
]
const CONFETTI = ['var(--acc)', 'var(--ink)', '#ffffff', 'color-mix(in srgb, var(--acc) 50%, var(--a))']

function Decor({ motif, mirror }: { motif?: Motif; mirror?: boolean }) {
  if (!motif || motif === 'none') return null
  return (
    <div className={`pa-decor m-${motif}`} aria-hidden>
      {SPOTS.map(([x, y, size, turn], i) => {
        const pos = { left: `${mirror ? 97 - x : x}%`, top: `${mirror ? Math.min(92, y + 6) : y}%`, width: size, height: size, transform: `rotate(${turn}deg)` }
        if (motif === 'confetti') return <i key={i} className={`pa-bit b${i % 3}`} style={{ ...pos, height: size * (i % 3 === 0 ? .4 : i % 3 === 1 ? 1 : .4), width: size * (i % 3 === 1 ? .4 : i % 3 === 0 ? .9 : .4), background: CONFETTI[i % 4] }} />
        if (motif === 'flowers') return (
          <svg key={i} viewBox="0 0 24 24" style={pos}>{[0, 72, 144, 216, 288].map(a => <ellipse key={a} cx="12" cy="6.5" rx="4" ry="5.5" transform={`rotate(${a} 12 12)`} fill={i % 2 ? 'var(--acc)' : '#ffffff'} />)}<circle cx="12" cy="12" r="3.2" fill={i % 2 ? '#ffffff' : 'var(--acc)'} /></svg>
        )
        if (motif === 'balloons') return (
          <svg key={i} viewBox="0 0 24 34" style={{ ...pos, height: size * 1.4 }}><ellipse cx="12" cy="10" rx="9" ry="10" fill={CONFETTI[i % 4]} /><path d="M10.5 20l1.5-1 1.5 1zM12 20c-2 4 2 7 0 13" stroke="var(--ink)" strokeWidth=".8" fill="none" opacity=".7" /><ellipse cx="9" cy="6.5" rx="2" ry="3" fill="#fff" opacity=".35" /></svg>
        )
        const sh = SHAPES[motif as keyof typeof SHAPES]
        return <svg key={i} viewBox="0 0 24 24" style={pos}><path d={sh.d} {...(sh.s ? { fill: 'none', stroke: 'var(--acc)', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round' } : { fill: i % 3 === 2 ? 'var(--ink)' : 'var(--acc)' })} /></svg>
      })}
    </div>
  )
}

/** Holiday Lights: a wire of glowing bulbs along the top. */
function Bulbs() {
  const n = 13
  const colors = ['var(--acc)', '#ff5a5f', '#ffffff', '#4fd18b', '#ffd36e']
  return (
    <div className="pa-lights" aria-hidden>
      <svg viewBox="0 0 100 20" preserveAspectRatio="none"><path d="M-2 4 Q 12 18 25 6 T 50 6 T 75 6 T 102 4" fill="none" stroke="#1d2a1d" strokeWidth="2" vectorEffect="non-scaling-stroke" /></svg>
      {Array.from({ length: n }, (_, i) => {
        const x = (i + .5) / n
        // Follow the wire's dips: four swoops across.
        const y = 40 + Math.abs(Math.sin(x * Math.PI * 4)) * 58
        return <i key={i} style={{ left: `${x * 100}%`, top: y, background: colors[i % colors.length], color: colors[i % colors.length], transform: `rotate(${(i % 2 ? 1 : -1) * 12}deg)` }} />
      })}
    </div>
  )
}

/** Gift Wrap: a bow where the two ribbons cross. */
const Bow = () => (
  <svg className="pa-bow" viewBox="0 0 120 90" aria-hidden>
    <path d="M60 45C40 10 6 8 10 30s34 22 50 15zM60 45c20-35 54-37 50-15S76 52 60 45z" fill="var(--acc)" stroke="color-mix(in srgb, var(--acc) 60%, #000)" strokeWidth="2" />
    <path d="M58 48L36 88l12-4 6 6 6-40zM62 48l22 40-12-4-6 6-6-40z" fill="var(--acc)" stroke="color-mix(in srgb, var(--acc) 60%, #000)" strokeWidth="2" />
    <circle cx="60" cy="46" r="11" fill="color-mix(in srgb, var(--acc) 80%, #fff)" stroke="color-mix(in srgb, var(--acc) 60%, #000)" strokeWidth="2" />
  </svg>
)

/** Renders a poster at full size and shows it scaled down. Every style works at every size. */
export function PosterArt({ p, photoUrls, shop, innerRef }: { p: Poster; photoUrls: string[]; shop: string; innerRef?: React.Ref<HTMLDivElement> }) {
  const size = POSTER_SIZES[p.size] ?? POSTER_SIZES.portrait
  const [a, b, accent, ink] = PALETTES[p.palette]?.c ?? PALETTES[0].c
  const font = POSTER_FONTS.find(f => f.id === p.font && f.id !== 'auto')?.css
  const photos = photoUrls.filter(Boolean).slice(0, 3)
  const cover = p.template === 'couture' && photos.length > 0
  const inline = cover ? photos.slice(1) : photos
  const perks = (p.perks ?? []).filter(Boolean).slice(0, 3)
  const style: Record<string, string | number> = { width: size.w, height: size.h, color: ink, '--a': a, '--b': b, '--acc': accent, '--ink': ink, '--hs': headlineScale(p.headline) }
  if (font) style['--hf'] = font
  return (
    <div ref={innerRef} className={`poster-art t-${p.template} s-${p.size} ${inline.length ? 'with-photos' : 'no-photos'} ${cover ? 'cover' : ''} ${p.foil ? 'foil-on' : ''}`} style={style as React.CSSProperties}>
      {cover && <div className="pa-cover" style={{ backgroundImage: `url(${photos[0]})` }} />}
      {p.template === 'block' && <div className="pa-stripes" />}
      {p.template === 'regal' && <div className="pa-frame" />}
      {p.template === 'glow' && <><div className="pa-orb one" /><div className="pa-orb two" /></>}
      {p.template === 'deco' && <><div className="pa-sunburst" /><div className="pa-deco-frame"><i /><i /><i /><i /></div></>}
      {p.template === 'noir' && <><div className="pa-sheen" /><div className="pa-hairline" /></>}
      {p.template === 'marble' && <><div className="pa-veins" /><div className="pa-hairline" /></>}
      {p.template === 'minimal' && <div className="pa-hairline" />}
      {p.template === 'party' && <Decor motif="confetti" mirror={!!p.motif && p.motif !== 'none'} />}
      {p.template === 'lights' && <><div className="pa-snowfall" /><Bulbs /></>}
      {p.template === 'weave' && <><div className="pa-weave l" /><div className="pa-weave r" /></>}
      {p.template === 'garden' && <div className="pa-garden"><Decor motif="flowers" mirror={!!p.motif && p.motif !== 'none'} /></div>}
      {p.template === 'retro' && <div className="pa-arcs" />}
      {p.template === 'tag' && <div className="pa-tagshape"><i /></div>}
      {p.template === 'neon' && <div className="pa-tube" />}
      {p.template === 'leopard' && <div className="pa-spots" />}
      {p.template === 'ribbon' && <><div className="pa-ribbon v" /><div className="pa-ribbon h" /><Bow /></>}
      <Decor motif={p.motif} />
      {cover && <div className="pa-shade" />}
      <div className="pa-content">
        <div className="pa-kicker">{p.kicker}</div>
        {inline.length > 0 && (
          <div className={`pa-photos n${inline.length}`}>
            {inline.map((u, i) => <div key={i} className="pa-ph" style={{ backgroundImage: `url(${u})` }} />)}
          </div>
        )}
        <div className="pa-text">
          <div className="pa-headline"><span>{p.headline}</span></div>
          <div className="pa-rule"><span /><b>♛</b><span /></div>
          <div className="pa-when">{p.when}</div>
          {p.tagline && <div className="pa-tagline">{p.tagline}</div>}
          {perks.length > 0 && <div className="pa-perks">{perks.map(x => <span key={x}>{x}</span>)}</div>}
        </div>
        <div className="pa-footer"><span className="pa-crown">♛</span><span>{p.footer || shop}</span>{p.handle && <em>{p.handle}</em>}</div>
      </div>
      {p.badge && <div className="pa-badge"><span>{p.badge}</span></div>}
    </div>
  )
}

type PhotoChoice = { path: string; url: string; label?: string }

/** A big, friendly section header with a number. */
const Step = ({ n, title, sub }: { n: number; title: string; sub?: string }) => (
  <div className="ps-step"><span className="ps-num">{n}</span><div><b>{title}</b>{sub && <span className="muted small">{sub}</span>}</div></div>
)

/** Small live preview of a style, drawn with the seller's own words and photo. */
function StyleThumb({ p, photoUrls, shop, on, name, onPick }: { p: Poster; photoUrls: string[]; shop: string; on: boolean; name: string; onPick: () => void }) {
  const size = POSTER_SIZES.portrait
  const s = 132 / size.w
  return (
    <button className={`ps-style ${on ? 'on' : ''}`} onClick={onPick} aria-pressed={on}>
      <div className="ps-thumb" style={{ height: size.h * s }}>
        <div style={{ transform: `scale(${s})`, transformOrigin: 'top left', width: size.w, height: size.h }}>
          <PosterArt p={{ ...p, size: 'portrait' }} photoUrls={photoUrls} shop={shop} />
        </div>
      </div>
      <b>{name}</b>
    </button>
  )
}

export default function PosterStudio({ poster, setPoster, photoChoices, onUpload, onOpenInspo, shop, fileName, theme, date, onMade, onImage }: {
  poster: Poster
  /** The live's theme and date: the first looks shown are made for them. */
  theme?: string
  date?: Date
  /** Called after the poster is downloaded or shared, so Get ready can tick the step. */
  onMade?: () => void
  /** Gets the finished poster picture after a download or share, so it can show on the website's Current Shows. */
  onImage?: (png: Blob) => void
  setPoster: (patch: Partial<Poster>) => void
  /** Photos the seller can use: their mood board and the pieces picked for this live. */
  photoChoices: PhotoChoice[]
  onUpload: (files: FileList) => Promise<string[]>
  onOpenInspo: () => void
  shop: string
  fileName: string
}) {
  const boxRef = useRef<HTMLDivElement>(null)
  const artRef = useRef<HTMLDivElement>(null)
  const allRef = useRef<Record<string, HTMLDivElement | null>>({})
  const [scale, setScale] = useState(0.4)
  const [busy, setBusy] = useState<'' | 'one' | 'all' | 'share'>('')
  const [feel, setFeel] = useState<{ i: number; n: number } | null>(null)
  const [copied, setCopied] = useState(false)
  const [renderAll, setRenderAll] = useState(false)
  const [page, setPage] = useState(0)
  const [ownLook, setOwnLook] = useState(false)
  const looks = themeLooks(theme || poster.headline, date)
  const PER = 6
  const pages = Math.max(1, Math.ceil(looks.length / PER))
  const shownLooks = looks.slice((page % pages) * PER, (page % pages) * PER + PER)
  const isOn = (l: Look) => poster.template === l.template && poster.palette === l.palette
  const size = POSTER_SIZES[poster.size] ?? POSTER_SIZES.portrait
  const chosen = posterPhotos(poster)
  const urlOf = (path: string) => photoChoices.find(c => c.path === path)?.url ?? ''
  const photoUrls = chosen.map(urlOf).filter(Boolean)

  useEffect(() => {
    if (!boxRef.current) return
    const ro = new ResizeObserver(([e]) => setScale(Math.min(e.contentRect.width / size.w, 680 / size.h)))
    ro.observe(boxRef.current)
    return () => ro.disconnect()
  }, [size.w, size.h])

  // Start fetching the fonts as soon as the studio opens, so Download is quick.
  useEffect(() => { posterFontCss() }, [])
  const opts = async (w: number, h: number) => {
    const fontEmbedCSS = await posterFontCss()
    return { width: w, height: h, pixelRatio: 1, cacheBust: true, style: { transform: 'none' }, ...(fontEmbedCSS ? { fontEmbedCSS } : {}) }
  }
  const save = (url: string, name: string) => { const el = document.createElement('a'); el.href = url; el.download = name; el.click() }

  async function download() {
    if (!artRef.current) return
    setBusy('one')
    try {
      const url = await toPng(artRef.current, await opts(size.w, size.h))
      save(url, fileName); onMade?.()
      if (onImage) fetch(url).then(r => r.blob()).then(onImage).catch(() => {})
    } finally { setBusy('') }
  }

  async function downloadAll() {
    setBusy('all'); setRenderAll(true)
    try {
      await new Promise(r => setTimeout(r, 400))
      for (const [k, v] of Object.entries(POSTER_SIZES)) {
        const el = allRef.current[k]
        if (el) save(await toPng(el, await opts(v.w, v.h)), fileName.replace(/\.png$/, `-${k}.png`))
      }
      onMade?.()
      const main = artRef.current
      if (onImage && main) toBlob(main, await opts(size.w, size.h)).then(b => { if (b) onImage(b) }).catch(() => {})
    } finally { setRenderAll(false); setBusy('') }
  }

  async function share() {
    if (!artRef.current) return
    setBusy('share')
    try {
      const blob = await toBlob(artRef.current, await opts(size.w, size.h))
      if (!blob) return
      onImage?.(blob)
      const file = new File([blob], fileName, { type: 'image/png' })
      if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file], text: posterCaption(poster) })
      else save(URL.createObjectURL(blob), fileName)
      onMade?.()
    } catch { /* closed the share sheet */ } finally { setBusy('') }
  }

  function designForMe(i: number, e?: { clientX: number; clientY: number }) {
    const n = feel && feel.i === i ? (feel.n + 1) % POSTER_FEELS[i].looks.length : 0
    setFeel({ i, n }); tap()
    setPoster({ motif: 'none', ...POSTER_FEELS[i].looks[n] })
    if (e) burst(e.clientX, e.clientY)
  }

  function surprise(e: { clientX: number; clientY: number }) {
    const st = POSTER_STYLES[Math.floor(Math.random() * POSTER_STYLES.length)]
    const pal = Math.random() < 0.5 ? st.palette : Math.floor(Math.random() * PALETTES.length)
    const fonts = POSTER_FONTS.filter(f => f.id !== 'auto')
    const motifs = MOTIFS.filter(m => m.id !== 'none')
    setPoster({ template: st.id, palette: pal, font: Math.random() < 0.5 ? 'auto' : fonts[Math.floor(Math.random() * fonts.length)].id, foil: !!st.luxe, motif: Math.random() < 0.4 ? motifs[Math.floor(Math.random() * motifs.length)].id : 'none' })
    setFeel(null); tap(); burst(e.clientX, e.clientY)
  }

  function togglePhoto(path: string) {
    const has = chosen.includes(path)
    setPoster({ photos: has ? chosen.filter(x => x !== path) : [...chosen, path].slice(-3), photo: null })
  }

  const perks = [...(poster.perks ?? []), '', '', ''].slice(0, 3)
  const setPerk = (i: number, v: string) => { const next = [...perks]; next[i] = v; setPoster({ perks: next }) }

  return (
    <div className="poster-layout">
      <section className="card stack ps-panel">
        <Step n={1} title="Pick a look" sub={theme ? `Made for ${theme}. Tap one, and your words and photos drop right in.` : 'Tap one, and your words and photos drop right in.'} />
        <div className="ps-styles ps-looks">
          {shownLooks.map(l => (
            <StyleThumb key={`${l.template}-${l.palette}`} name={lookName(l)} on={isOn(l)} shop={shop} photoUrls={photoUrls}
              p={{ ...poster, ...l }}
              onPick={() => { setPoster({ ...l, motif: l.motif ?? 'none' }); setFeel(null); tap() }} />
          ))}
        </div>
        <div className="row-gap">
          <button className="btn glass grow" onClick={() => { setPage(n => n + 1); tap() }}><Icon name="sparkle" size={18} />More looks</button>
          <button className="btn ghost grow" onClick={surprise}>Surprise me</button>
        </div>
        <span className="muted small">Look set {(page % pages) + 1} of {pages}. There are {looks.length} looks for this theme, from {POSTER_STYLES.length} styles and {PALETTES.length} color sets.</span>

        <Step n={2} title="Photos" sub="Up to three. Tap to add or remove." />
        {photoChoices.length > 0 ? (
          <div className="ps-photos">
            {photoChoices.map(c => {
              const n = chosen.indexOf(c.path)
              return (
                <button key={c.path} className={`ps-photo ${n >= 0 ? 'on' : ''}`} onClick={() => togglePhoto(c.path)} aria-pressed={n >= 0} title={c.label}>
                  <img src={c.url} alt={c.label ?? ''} loading="lazy" />
                  {n >= 0 && <span className="ps-photo-n">{n + 1}</span>}
                </button>
              )
            })}
          </div>
        ) : <p className="muted small">Add pieces to this live, or photos to your mood board, and they show up here.</p>}
        <div className="row-gap">
          <label className="btn ghost file-btn"><Icon name="upload" size={18} />Upload a photo<input type="file" accept="image/*" multiple onChange={async e => { const f = e.target.files; e.target.value = ''; if (f?.length) { const added = await onUpload(f); if (added.length) setPoster({ photos: [...chosen, ...added].slice(-3), photo: null }) } }} /></label>
          <button className="link-btn" onClick={onOpenInspo}>Open mood board</button>
        </div>

        <Step n={3} title="Words" sub="Short and big reads best on a phone." />
        <label>Top line<input value={poster.kicker} onChange={e => setPoster({ kicker: e.target.value })} placeholder="LIVE TONIGHT" /></label>
        <label>Headline<input value={poster.headline} onChange={e => setPoster({ headline: e.target.value })} /></label>
        <label>Day and time<input value={poster.when} onChange={e => setPoster({ when: e.target.value })} /></label>
        <label>Tagline<input value={poster.tagline} onChange={e => setPoster({ tagline: e.target.value })} placeholder="Everything $2 to $15" /></label>
        <label>Price seal (optional)<input value={poster.badge ?? ''} onChange={e => setPoster({ badge: e.target.value })} placeholder="ALL $2" maxLength={14} /></label>
        <span className="label-text">Little extras (optional)</span>
        {perks.map((v, i) => <input key={i} aria-label={`Extra ${i + 1}`} value={v} onChange={e => setPerk(i, e.target.value)} placeholder={PERK_IDEAS[i]} />)}
        <div className="chip-list">{PERK_IDEAS.filter(x => !perks.includes(x)).slice(0, 5).map(x => <button key={x} className="idea-chip" onClick={() => { const i = perks.findIndex(v => !v); if (i >= 0) setPerk(i, x) }}>+ {x}</button>)}</div>
        <label>Bottom line<input value={poster.footer} onChange={e => setPoster({ footer: e.target.value })} /></label>
        <label>Page or handle (optional)<input value={poster.handle ?? ''} onChange={e => setPoster({ handle: e.target.value })} placeholder="@yourshop" /></label>

        <button className={`ps-own ${ownLook ? 'open' : ''}`} onClick={() => setOwnLook(o => !o)} aria-expanded={ownLook}>
          <span className="ps-num">4</span><span className="grow"><b>Change the look yourself</b><span className="muted small">Optional: feelings, styles, colors, lettering and decorations</span></span><Icon name="chevron" size={20} />
        </button>
        {ownLook && (
          <div className="stack">
        <span className="label-text">Pick a feeling and Nova designs it</span>
        <div className="ps-feels">
          {POSTER_FEELS.map((f, i) => (
            <button key={f.name} className={`ps-feel ${feel?.i === i ? 'on' : ''}`} onClick={e => designForMe(i, e)}>
              <b>{f.name}</b><span>{f.blurb}</span>
              {feel?.i === i && <small>Look {feel.n + 1} of {f.looks.length} · tap for another</small>}
            </button>
          ))}
        </div>

        <span className="label-text">Or choose a style</span>
        <div className="ps-styles">
          {POSTER_STYLES.map(st => (
            <StyleThumb key={st.id} name={st.name} on={poster.template === st.id} shop={shop} photoUrls={photoUrls}
              p={{ ...poster, template: st.id, foil: poster.template === st.id ? poster.foil : !!st.luxe }}
              onPick={() => { setPoster({ template: st.id, foil: poster.template === st.id ? poster.foil : !!st.luxe }); setFeel(null); tap() }} />
          ))}
        </div>

        <span className="label-text">Colors</span>
        <div className="palette-row">
          {PALETTES.map((p, i) => <button key={p.name} className={`palette ${poster.palette === i ? 'on' : ''}`} onClick={() => setPoster({ palette: i })} title={p.name}><span style={{ background: `linear-gradient(135deg, ${p.c[0]}, ${p.c[1]} 70%, ${p.c[2]})` }} /><small>{p.name}</small></button>)}
        </div>
        <span className="label-text">Lettering</span>
        <div className="ps-fonts">
          {POSTER_FONTS.map(f => <button key={f.id} className={`chip ${(poster.font ?? 'auto') === f.id ? 'on' : ''}`} style={f.css ? { fontFamily: f.css } : undefined} onClick={() => setPoster({ font: f.id })}>{f.name}</button>)}
        </div>
        <span className="label-text">Decorations</span>
        <div className="ps-fonts">
          {MOTIFS.map(m => <button key={m.id} className={`chip ${(poster.motif ?? 'none') === m.id ? 'on' : ''}`} onClick={() => { setPoster({ motif: m.id }); tap() }}>{m.name}</button>)}
        </div>
        <label className="ps-switch"><input type="checkbox" checked={!!poster.foil} onChange={e => setPoster({ foil: e.target.checked })} /><span>Gold foil headline</span></label>

          </div>
        )}
      </section>

      <section className="card stack ps-preview">
        <h2 className="ps-title">Your poster</h2>
        <div className="ps-sizes">
          {Object.entries(POSTER_SIZES).map(([k, v]) => (
            <button key={k} className={`ps-size ${poster.size === k ? 'on' : ''}`} onClick={() => setPoster({ size: k as Poster['size'] })}>
              <i style={{ aspectRatio: `${v.w} / ${v.h}` }} /><b>{v.short}</b><span>{v.label}</span>
            </button>
          ))}
        </div>
        <div ref={boxRef} className="poster-stage-wrap">
          <div className="poster-stage" style={{ height: size.h * scale, width: size.w * scale }}>
            <div style={{ transform: `scale(${scale})`, transformOrigin: 'top left', width: size.w, height: size.h }}>
              <PosterArt p={poster} photoUrls={photoUrls} shop={shop} innerRef={artRef} />
            </div>
          </div>
        </div>
        <button className="btn gold big" onClick={download} disabled={!!busy}><Icon name="print" size={18} />{busy === 'one' ? 'Making your poster…' : 'Download poster'}</button>
        <div className="row-gap">
          <button className="btn glass grow" onClick={share} disabled={!!busy}>{busy === 'share' ? 'Getting it ready…' : 'Share'}</button>
          <button className="btn ghost grow" onClick={downloadAll} disabled={!!busy}>{busy === 'all' ? 'Making all four…' : 'All four sizes'}</button>
        </div>
        {onImage && <p className="muted small">When you download or share it, this poster also shows as your show's picture on dynamicdazzle.com.</p>}
        <div className="ps-caption">
          <div className="row-between"><b>Caption to paste with it</b><button className="link-btn" onClick={() => { navigator.clipboard?.writeText(posterCaption(poster)); setCopied(true); setTimeout(() => setCopied(false), 1800) }}>{copied ? 'Copied ✓' : 'Copy'}</button></div>
          <pre>{posterCaption(poster)}</pre>
        </div>
        <p className="muted small">Post it two days ahead, then again an hour before you go live. Use the event cover on your Facebook event.</p>
      </section>

      {renderAll && (
        <div className="ps-offscreen" aria-hidden>
          {Object.keys(POSTER_SIZES).map(k => (
            <PosterArt key={k} p={{ ...poster, size: k as Poster['size'] }} photoUrls={photoUrls} shop={shop} innerRef={el => { allRef.current[k] = el }} />
          ))}
        </div>
      )}
    </div>
  )
}
