// Writes plain HTML copies of the Terms, the Privacy Policy and the data deletion instructions into public/,
// so Meta (App Review) and other crawlers can read them without running the app:
//   https://www.novascanapp.com/privacy.html, /terms.html, /data-deletion.html
// The text comes from src/lib/legal.ts, so it never drifts from what the app shows. Runs before every build.
import { writeFileSync } from 'node:fs'
import { TERMS, PRIVACY, LEGAL_UPDATED, CONTACT, COMPANY, COPYRIGHT_LINE } from '../src/lib/legal.ts'

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const link = (s) => esc(s).replace(/([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})/g, '<a href="mailto:$1">$1</a>')

const page = (title, body) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} | NovaScan</title><link rel="icon" href="/favicon.ico">
<style>body{font:16px/1.6 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;max-width:760px;margin:0 auto;padding:24px;color:#1d1b22}
h1{margin-bottom:4px}h2{margin-top:28px;font-size:1.15rem}.muted{color:#666;font-size:.9rem}ul.sum{background:#f6f2fb;border-radius:12px;padding:14px 14px 14px 34px}
nav a{margin-right:14px}footer{margin-top:40px;color:#666;font-size:.85rem}</style></head>
<body><nav><a href="/">NovaScan</a><a href="/privacy.html">Privacy Policy</a><a href="/terms.html">Terms</a><a href="/data-deletion.html">Data deletion</a></nav>
${body}
<footer>${esc(COPYRIGHT_LINE)}</footer></body></html>
`

const doc = (d) => page(d.title, `<h1>${esc(d.title)}</h1><p class="muted">NovaScan (formerly Dazzle Warehouse) · Last updated ${esc(LEGAL_UPDATED)}</p>
<ul class="sum">${d.summary.map((s) => `<li><b>${esc(s.b)}</b> ${link(s.t)}</li>`).join('')}</ul>
<p>${link(d.intro)}</p>
${d.sections.map((s) => `<h2>${esc(s.h)}</h2>${s.p.map((p) => `<p>${link(p)}</p>`).join('')}`).join('\n')}`)

const deletion = page('Data deletion instructions', `<h1>Data deletion instructions</h1><p class="muted">NovaScan (formerly Dazzle Warehouse) · Last updated ${esc(LEGAL_UPDATED)}</p>
<p>NovaScan is run by ${esc(COMPANY)}. This page explains how to have your data deleted, including data that came from Facebook.</p>
<h2>If you have a NovaScan account</h2>
<p>Open the app, go to <b>My profile</b> and choose <b>Delete my account</b>. Your account is removed right away, together with your shop and everything in it if you own one.</p>
<h2>If you commented on or messaged a Facebook live that used NovaScan</h2>
<p>When a seller runs a live sale with NovaScan, the app reads the live's comments (your public Facebook name, your Facebook ID and what you wrote) so the seller can record what you claimed. If you commented REGISTER or RULES, the app also keeps the private Messenger conversation that followed.</p>
<p>To delete this data, email ${link(CONTACT)} with the subject <b>Delete my data</b> and include the Facebook name you used (and, if you can, the Page and date of the live). We delete it within 30 days and email you when it is done. We only keep what the law requires, such as payment records for orders you paid for.</p>
<h2>Remove the app from Facebook</h2>
<p>If you connected a Facebook Page to NovaScan: in Facebook go to <b>Settings &amp; privacy → Settings → Business integrations</b> (or Apps and websites), find <b>NovaScan</b> or <b>Dazzle Warehouse</b> and choose <b>Remove</b>. A host can also disconnect the Page in the app's Host tools, which deletes the Page token we store. Then email us if you also want the records deleted.</p>
<p>Questions: ${link(CONTACT)}. See also our <a href="/privacy.html">Privacy Policy</a>.</p>`)

const out = new URL('../public/', import.meta.url)
writeFileSync(new URL('privacy.html', out), doc(PRIVACY))
writeFileSync(new URL('terms.html', out), doc(TERMS))
writeFileSync(new URL('data-deletion.html', out), deletion)
console.log('legal-static: wrote public/privacy.html, terms.html, data-deletion.html')
