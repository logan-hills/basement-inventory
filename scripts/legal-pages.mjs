// Writes plain HTML copies of the Terms and Privacy Policy, plus a data deletion page, into dist/ after the
// app is built. Meta (Facebook App Review) and Apple read these addresses without running the app, so they
// must be real pages, not app screens: https://www.novascanapp.com/privacy.html, /terms.html, /data-deletion.html
// The words come straight from src/lib/legal.ts, so the pages never drift from what users agree to in the app.
import { writeFileSync } from 'node:fs'

const L = await import('../src/lib/legal.ts')
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

const page = (title, body) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} · NovaScan</title><link rel="icon" href="favicon-32.png">
<style>
body{margin:0;background:#17110c;color:#f6ead7;font:18px/1.6 system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
main{max-width:760px;margin:0 auto;padding:32px 20px 64px}h1{color:#e2be5a;font-size:2rem;margin:.2em 0}
h2{color:#e2be5a;font-size:1.25rem;margin-top:1.6em}a{color:#e2be5a}.muted{opacity:.75}
.box{border:1px solid #4a3a26;border-radius:12px;padding:12px 16px;margin:16px 0;background:#21180f}
ol li,ul li{margin:.4em 0}
</style></head><body><main>
<p class="muted"><a href="./">NovaScan</a> · <a href="privacy.html">Privacy</a> · <a href="terms.html">Terms</a> · <a href="data-deletion.html">Data deletion</a></p>
${body}
<p class="muted">${esc(L.COPYRIGHT_LINE)}</p>
</main></body></html>
`

const doc = d => page(d.title, `<h1>${esc(d.title)}</h1>
<p class="muted">Last updated ${esc(L.LEGAL_UPDATED)}</p>
<div class="box"><b>The short version</b><ul>${d.summary.map(x => `<li><b>${esc(x.b)}</b> ${esc(x.t)}</li>`).join('')}</ul></div>
<p>${esc(d.intro)}</p>
${d.sections.map(s => `<h2>${esc(s.h)}</h2>${s.p.map(p => `<p>${esc(p)}</p>`).join('')}`).join('\n')}`)

const deletion = page('Data deletion', `<h1>How to delete your data</h1>
<p class="muted">Last updated ${esc(L.LEGAL_UPDATED)}</p>
<p>NovaScan is run by ${esc(L.COMPANY)}. You can have your data deleted at any time. Pick the line that fits you.</p>
<h2>If you have a NovaScan account (sellers and their team)</h2>
<ol><li>Open NovaScan and sign in.</li><li>Go to <b>My profile</b>.</li><li>Tap <b>Delete my account</b> and confirm.</li></ol>
<p>Your account is removed right away, together with your shop and everything in it if you own one.</p>
<h2>If you commented on or bought from a live on Facebook</h2>
<p>When you comment on a seller's live, NovaScan reads your public Facebook name, your Facebook ID and your comment so the seller knows who claimed which item. To have that removed:</p>
<ol><li>Email <a href="mailto:${esc(L.CONTACT)}">${esc(L.CONTACT)}</a> with the subject <b>Delete my data</b>.</li>
<li>Include your Facebook name and the shop or live you bought from.</li></ol>
<p>Or, in Facebook, go to <b>Settings &amp; privacy</b>, <b>Settings</b>, <b>Apps and websites</b>, find <b>Dazzle Warehouse</b> or <b>NovaScan</b>, and tap <b>Remove</b>, then email us so we delete what is already saved.</p>
<p>We delete or anonymise your data within 30 days and email you when it is done. We only keep what the law makes a seller keep, such as records of a paid order.</p>
<h2>Questions</h2><p>Email <a href="mailto:${esc(L.CONTACT)}">${esc(L.CONTACT)}</a>. Read the full <a href="privacy.html">Privacy Policy</a>.</p>`)

writeFileSync('dist/privacy.html', doc(L.PRIVACY))
writeFileSync('dist/terms.html', doc(L.TERMS))
writeFileSync('dist/data-deletion.html', deletion)
console.log('legal pages: dist/privacy.html, dist/terms.html, dist/data-deletion.html')
