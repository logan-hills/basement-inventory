const { chromium } = require('playwright'); const fs=require('fs')
const A='/home/claude/basement-inventory/src/assets/nova/'
const d=n=>'data:image/webp;base64,'+fs.readFileSync(A+n+'.webp').toString('base64')
const L={body:[110,31,445,695],bow:[92,77,219,211],glasses:[177,224,370,146],mouth:[331,311,112,79],eyeR:[375,148,109,145],eyeL:[217,226,122,64],browL:[221,189,99,36]}
const imgs=Object.entries(L).map(([n,[x,y,w,h]])=>`<image href="${d(n)}" x="${x}" y="${y}" width="${w}" height="${h}"/>`).join('')
;(async()=>{const b=await chromium.launch();const p=await b.newPage({viewport:{width:610,height:740},deviceScaleFactor:2})
await p.setContent(`<html><body style="margin:0;background:transparent"><svg width="610" height="740" viewBox="0 0 610 740">${imgs}</svg></body></html>`)
await p.screenshot({path:'nova2x.png',omitBackground:true});await b.close()})()
