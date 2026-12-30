// What to recommend for a live: reads its theme ("$2 Tuesday", "Jewelry Night") and the key categories the seller chose,
// then scores every piece on the shelf by price, category, name, tags, color, season and description.
import { isFree } from './liveNumbers'
import { abc } from './settings'
import { shelfPrice, type StockRow } from './stock'

export type PriceAsk = { min: number; max: number; text: string }

const cash = (n: number) => `$${Number.isInteger(n) ? n : n.toFixed(2)}`
/** "$2 Tuesday" and "Everything $5" mean pieces up to that price; "Under $10", "$10 to $20" and "$25 and up" mean what they say. */
export function themePrice(text: string): PriceAsk | null {
  const n = '(\\d+(?:\\.\\d+)?)', $ = (re: string) => text.match(new RegExp(re, 'i'))
  const between = $(`\\$\\s?${n}\\s*(?:to|-|–|and)\\s*\\$?\\s?${n}`)
  if (between) { const a = Number(between[1]), b = Number(between[2]); return { min: Math.min(a, b), max: Math.max(a, b), text: `${cash(Math.min(a, b))} to ${cash(Math.max(a, b))}` } }
  const up = $(`(?:over|above)\\s+\\$\\s?${n}`) ?? $(`\\$\\s?${n}\\s*(?:and up|and over|\\+)`)
  if (up) return { min: Number(up[1]), max: Infinity, text: `${cash(Number(up[1]))} and up` }
  const one = $(`\\$\\s?${n}(?!\\s*off)`) ?? $(`\\b${n}[\\s-]dollars?\\b`)
  return one && Number(one[1]) > 0 ? { min: 0, max: Number(one[1]), text: `up to ${cash(Number(one[1]))}` } : null
}

type Idea = { on: RegExp; name: string; words?: string; test?: (r: StockRow, oldDays: number) => boolean }
const words = (s: string) => new RegExp(`\\b(?:${s.split(',').map(w => w.trim()).join('|')})(?:s|es)?\\b`, 'i')
/** What sellers mean by a theme, and the words that show up on pieces like that. */
const IDEAS: (Idea & { re?: RegExp })[] = [
  { on: /\b(jewel|bling|earring|necklace|bracelet|stack and shine)/i, name: 'jewelry', words: 'jewelry,jewellery,necklace,earring,hoop,bracelet,ring,bangle,cuff,pendant,chain,anklet,brooch,choker,watch,charm' },
  { on: /\b(bags?|purses?|handbags?|totes?|clutch(es)?)\b(?<!mystery bags?)(?<!fill-a-bag)(?<!goodie bags?)/i, name: 'bags', words: 'bag,handbag,purse,tote,crossbody,crossbodies,clutch,satchel,hobo,backpack,wristlet,wallet' },
  { on: /\b(shoes?|heels?|sneakers?|boots?|sandals?|kicks)\b/i, name: 'shoes', words: 'shoe,heel,flat,sneaker,boot,bootie,sandal,pump,loafer,mule,slide,wedge,slipper' },
  { on: /\b(hats?|crowns for)\b/i, name: 'hats', words: 'hat,fascinator,beret,fedora,cap,headband,headwrap' },
  { on: /\bchurch|sunday best|easter/i, name: 'Sunday best', words: 'church,hat,fascinator,pearl,modest,midi,maxi,blazer,suit,pastel,easter,brooch' },
  { on: /\b(dress(es)?|gowns?)\b/i, name: 'dresses', words: 'dress,gown,maxi,midi' },
  { on: /\b(denim|jeans?)\b/i, name: 'denim', words: 'denim,jean,chambray' },
  { on: /\bdiamond|\bpearl/i, name: 'pearls and sparkle', words: 'pearl,diamond,crystal,rhinestone,cz,cubic zirconia,tennis bracelet' },
  { on: /\b(gold rush|all gold|gold night|gold party)/i, name: 'gold', words: 'gold,golden,gold-tone,brass' },
  { on: /\b(glam|sparkle|red carpet|gatsby|gala|wedding guest|date night|new year'?s eve|velvet rope|masquerade)/i, name: 'dressy pieces', words: 'sequin,sparkle,sparkly,glitter,glam,rhinestone,crystal,satin,velvet,metallic,cocktail,evening,gown,formal,party,clutch,statement,feather,fringe' },
  { on: /\b(holiday|christmas|xmas|12 days|ugly sweater|santa)/i, name: 'holiday', words: 'holiday,christmas,xmas,santa,reindeer,snowflake,ornament,winter,plaid,festive' },
  { on: /\b(winter|snow|frost)/i, name: 'winter', words: 'winter,snow,snowflake,sweater,coat,scarf,glove,beanie,knit,fleece,boot,silver' },
  { on: /\b(spring|garden|tea party)\b/i, name: 'spring', words: 'spring,floral,flower,pastel,garden,lace' },
  { on: /\b(summer|brunch|beach|vacation|girls trip|cruise)/i, name: 'summer', words: 'summer,sundress,sandal,swim,swimsuit,beach,straw,sunglasses,shades,short,romper,tank,linen,tropical' },
  { on: /\b(fall|autumn|friendsgiving|thanksgiving|harvest)\b/i, name: 'fall', words: 'fall,autumn,sweater,cardigan,boot,bootie,plaid,flannel,scarf,shacket,jacket,rust,mustard,pumpkin,thanksgiving' },
  { on: /\b(spooky|halloween)/i, name: 'Halloween', words: 'halloween,spooky,witch,bat,pumpkin,skull,costume,black cat' },
  { on: /\bvalentine|galentine/i, name: 'Valentine\'s', words: 'valentine,heart,love,red,pink,rose,lace' },
  { on: /\b(all red|red party|red night)\b/i, name: 'red', words: 'red,ruby,crimson,scarlet,burgundy' },
  { on: /\b(breast cancer|all pink|pink party|think pink)/i, name: 'pink', words: 'pink,blush,rose,fuchsia,magenta' },
  { on: /\b(lucky|st\.? patrick)/i, name: 'green and gold', words: 'green,emerald,shamrock,clover,gold' },
  { on: /\bmardi gras/i, name: 'purple, green and gold', words: 'purple,green,gold,mask,bead,feather' },
  { on: /\bfourth of july|july 4|memorial day|patriotic/i, name: 'red, white and blue', words: 'red,white,blue,navy,star,flag,patriotic' },
  { on: /\b(juneteenth|kwanzaa|black history|heritage)/i, name: 'heritage', words: 'juneteenth,kwanzaa,heritage,african,africa,ankara,kente,dashiki,black-owned,black owned' },
  { on: /\b(leopard|animal print|wild)/i, name: 'animal print', words: 'leopard,cheetah,animal print,zebra,snakeskin,python,tiger' },
  { on: /\bneon/i, name: 'neon', words: 'neon,hot pink,lime,electric,fluorescent' },
  { on: /\b(workwear|office|9 to 5|boss)/i, name: 'workwear', words: 'blazer,slack,trouser,blouse,pencil skirt,button down,button-up,work,office,career,loafer,pump,tote' },
  { on: /\b(curvy|plus[- ]size)/i, name: 'plus sizes', words: 'plus size,plus-size,curvy,1x,2x,3x,4x,5x,xxl,2xl,3xl,4xl,5xl' },
  { on: /\b(cozy|lounge|pajama|pj|self-care|comfy)/i, name: 'cozy pieces', words: 'cozy,lounge,lounger,pajama,pj,robe,slipper,sweatshirt,hoodie,jogger,legging,knit,cardigan,blanket,candle,sock' },
  { on: /\b(self-care|spa|beauty|pamper)/i, name: 'self-care', words: 'candle,bath,lotion,body butter,scrub,skincare,skin care,soap,fragrance,perfume,robe,diffuser,wax melt,beauty,makeup,lip' },
  { on: /\b(candle|home decor|kitchen|housewarming)/i, name: 'home', words: 'home,candle,decor,vase,pillow,throw,blanket,mug,kitchen,frame' },
  { on: /\bfather|\bmen'?s\b|for him\b|\bkings\b/i, name: 'men\'s', words: 'men,men\'s,mens,him,wallet,watch,tie,cologne,belt,cufflink' },
  { on: /\bmother'?s day|\bmom\b/i, name: 'gifts for Mom', words: 'mom,mama,mother,gift,candle,robe,pearl,scarf,brooch,perfume' },
  { on: /\b(mommy and me|kids?|back to school|children)\b/i, name: 'kids', words: 'kid,girl,boy,toddler,baby,child,children,youth,matching,backpack,school' },
  { on: /\b(designer|brand[- ]name|name[- ]brand|luxury)/i, name: 'name brands', words: 'coach,michael kors,kate spade,tory burch,guess,dooney,calvin klein,ralph lauren,gucci,louis vuitton,prada,fendi,marc jacobs,steve madden,nine west,designer,vera bradley,dkny,betsey johnson' },
  { on: /\b(old money|elegan)/i, name: 'classic pieces', words: 'pearl,camel,cashmere,blazer,trench,loafer,silk,classic,elegant,tweed,quilted' },
  { on: /\b(throwback|vintage|retro)/i, name: 'throwback', words: 'vintage,retro,throwback,70s,80s,90s,y2k,bell bottom,flare' },
  { on: /\b(clearance|blowout|last chance|closeout|final sale)/i, name: 'older stock', test: (r, old) => r.ageDays >= old },
  { on: /\b(new arrivals?|new collection|grand opening|haul|just in|new drop)\b/i, name: 'new arrivals', test: r => r.ageDays <= 14 },
]
for (const i of IDEAS) if (i.words) i.re = words(i.words)

/** Words in a theme that say nothing about what to sell. */
const FILLER = new Set('a an and the of for to in on at with my your our live lives show shows night nights day days sale sales party special event edition week weekend monday tuesday wednesday thursday friday saturday sunday new all it is deal deals steal steals everything every under over about each off free fun big best good great shop shopping dollar dollars price prices up me you payday mystery bag madness spin wheel bingo beat clock dash bonanza finds small business customer appreciation picks birthday bash black cyber red carpet'.split(' '))
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const stem = (w: string) => (w.length > 4 && w.endsWith('ies') ? w.slice(0, -3) + 'y' : w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w)

type Read = { price: PriceAsk | null; ideas: typeof IDEAS; own: RegExp | null; ownWords: string[] }
function readTheme(text: string): Read {
  const ideas = IDEAS.filter(i => i.on.test(text))
  // Words we don't know a meaning for still count: "Croc Party" finds croc bags.
  const known = ideas.length > 0
  const own = known ? [] : [...new Set(text.toLowerCase().replace(/\$\s?[\d.]+/g, ' ').split(/[^a-z]+/))].filter(w => w.length > 2 && !FILLER.has(w)).map(stem)
  return { price: themePrice(text), ideas, own: own.length ? words(own.map(esc).join(',')) : null, ownWords: own }
}

/** The shop's own categories that go with a theme: "Jewelry Night" lights up Jewelry. Prices alone ("$2 Tuesday") light up none. */
export function suggestCategories(theme: string, cats: string[]): string[] {
  const t = readTheme(theme)
  return cats.filter(c => {
    if (t.own?.test(c)) return true
    const w = stem(c.toLowerCase())
    if (w.length > 2 && !FILLER.has(w) && new RegExp(`\\b${esc(w)}(?:s|es)?\\b`, 'i').test(theme)) return true
    return t.ideas.some(i => new RegExp(`\\b${esc(i.name)}\\b`, 'i').test(c) || new RegExp(`\\b${esc(w)}(?:s|es)?\\b`, 'i').test(i.name))
  })
}

export type Recommended = {
  /** Every recommended piece and how well it fits (higher is better). */
  score: Map<string, number>
  /** What we looked for, in plain words: "up to $2", "Jewelry". */
  looking: string[]
  /** True when pieces priced a little over tonight's price were added because few match it exactly. */
  near?: boolean
}

/** How strongly a piece says one of these words: its category or name counts most, its description least. */
function hit(r: StockRow, re: RegExp) {
  const i = r.item
  if (i.category && re.test(i.category)) return 6
  if (re.test(i.name)) return 5
  if (re.test([...i.tags, i.season, i.color, i.material, i.department, i.brand, r.label].filter(Boolean).join(' · '))) return 4
  return i.description && re.test(i.description) ? 1 : 0
}

function match(rows: StockRow[], text: string, cats: string[] | undefined, oldDays: number): Recommended {
  const t = readTheme(text), chosen = new Set((cats ?? []).map(c => c.trim().toLowerCase()))
  const hasWords = t.ideas.length > 0 || !!t.own
  const looking = [...(t.price ? [t.price.text] : []), ...[...cats ?? []].sort(abc), ...t.ideas.map(i => i.name), ...t.ownWords]
    .filter((x, i, l) => l.findIndex(y => y.toLowerCase() === x.toLowerCase()) === i)
  const score = new Map<string, number>()
  if (!t.price && !hasWords && !chosen.size) return { score, looking: [] }
  const near: [string, number][] = []
  for (const r of rows) {
    if (isFree(r.live_number)) continue
    const fits = t.ideas.reduce((s, i) => s + (i.test ? (i.test(r, oldDays) ? 5 : 0) : hit(r, i.re!)), 0) + (t.own ? hit(r, t.own) : 0)
    const inCat = chosen.has((r.item.category ?? '').trim().toLowerCase())
    // The seller's key categories lead. A piece with no category yet still counts when its words fit the theme.
    if (chosen.size ? !inCat && !(fits && !r.item.category) : hasWords && !fits) continue
    if (!t.price) { score.set(r.id, fits + (inCat ? 3 : 0)); continue }
    if (r.price == null) continue
    const p = shelfPrice(r), { min, max } = t.price
    if (p >= min && p <= max) score.set(r.id, fits + 10 + (max < Infinity && max > 0 ? 5 * p / max : 0))
    // A little over tonight's price, and she'd still come out ahead at that price after about 3% in fees.
    else if (!min && p > max && p <= Math.max(max + 1, max * 1.5) && r.cost != null && Number(r.cost) < max * .97) near.push([r.id, fits + 5 - p / max])
  }
  const few = score.size < 20 && near.length > 0
  if (few) for (const [id, n] of near) score.set(id, n)
  return { score, looking, near: few }
}

/** What to show for this live. Title and theme are read together; if that finds nothing, each gets a try on its own. */
export function recommend(rows: StockRow[], live: { title: string; theme: string | null }, cats: string[] | undefined, oldDays: number): Recommended {
  const theme = live.theme ?? '', both = theme && !live.title.toLowerCase().includes(theme.toLowerCase()) ? `${theme} · ${live.title}` : live.title || theme
  let first: Recommended | null = null
  for (const text of new Set([both, live.title, theme])) {
    const r = match(rows, text, cats, oldDays)
    if (r.score.size) return r
    first ??= r
  }
  return first!
}
