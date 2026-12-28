// Puts the built website (dist/) inside the Mac app project, where Xcode picks it up. Run by: npm run mac
import { cpSync, rmSync } from 'node:fs'

const to = 'mac/NovaScan/web'
rmSync(to, { recursive: true, force: true })
cpSync('dist', to, { recursive: true })
console.log(`Copied dist/ to ${to}`)
