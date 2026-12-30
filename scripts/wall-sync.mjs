// The wall-drops function is pasted into Supabase as one file, so it carries its own copy of the claim rules and post
// words the app uses. Run `npm run wall:sync` after changing src/lib/livebot.ts or src/lib/wallText.ts, then deploy the
// function again. `npm run wall:check` (part of the build) stops a release where the two have drifted apart.
import { readFileSync, writeFileSync } from 'node:fs'

const FN = 'supabase/functions/wall-drops/index.ts'
const START = '// ==== COPIED FROM THE APP by scripts/wall-sync.mjs. Do not edit below this line ===='
const src = ['src/lib/livebot.ts', 'src/lib/wallText.ts'].map(f => {
  const t = readFileSync(f, 'utf8')
  if (/^import /m.test(t)) { console.error(`${f} has an import now, so it can't be copied into the function.`); process.exit(1) }
  return `// ---- ${f} ----\n${t.trim()}\n`
}).join('\n')
const old = readFileSync(FN, 'utf8')
const at = old.indexOf(START)
if (at < 0) { console.error(`${FN} lost its marker line`); process.exit(1) }
const next = `${old.slice(0, at)}${START}\n${src}`
if (process.argv.includes('--check')) {
  if (next !== old) { console.error('The wall-drops function has an old copy of the claim rules. Run: npm run wall:sync'); process.exit(1) }
} else {
  writeFileSync(FN, next)
  console.log(next === old ? 'Already in step.' : `Updated ${FN}. Deploy it again in Supabase.`)
}
