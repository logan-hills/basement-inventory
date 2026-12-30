// Puts an Edge Function and the app code it shares into ONE file, ready to paste into Supabase > Edge Functions > Code.
// Run: node scripts/bundle-function.mjs wall-drops   ->  dist-functions/wall-drops.js (not kept in git)
import { build } from 'rolldown'
const name = process.argv[2]
if (!/^[a-z-]+$/.test(name ?? '')) { console.error('Which function? For example: node scripts/bundle-function.mjs wall-drops'); process.exit(1) }
await build({
  input: `supabase/functions/${name}/index.ts`, external: [/^npm:/], platform: 'neutral',
  output: { file: `dist-functions/${name}.js`, format: 'esm', banner: `// Built from supabase/functions/${name}/index.ts by scripts/bundle-function.mjs. Change it there, not here.` },
})
