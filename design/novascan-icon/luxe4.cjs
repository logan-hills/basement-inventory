const { chromium } = require('playwright'); const fs=require('fs')
const FONTS='<link href="https://fonts.googleapis.com/css2?family=Fraunces:ital,opsz,wght@1,9..144,800&family=Inter:wght@800&display=swap" rel="stylesheet">'+'<link href="https://fonts.googleapis.com/css2?family=Bodoni+Moda:ital,opsz,wght@0,6..96,700;1,6..96,700&family=Cinzel:wght@400;700&family=Inter:wght@600&display=swap" rel="stylesheet">'
const nova='data:image/png;base64,'+fs.readFileSync('nova_clean.png').toString('base64'),ngold='data:image/png;base64,'+fs.readFileSync('nova_gold.png').toString('base64'),njewel='data:image/png;base64,'+fs.readFileSync('nova_jewel.png').toString('base64')
const optB=fs.readFileSync('opts.cjs','utf8'); const bagB=optB.slice(optB.indexOf('<!-- handle -->'),optB.indexOf('<!-- scan beam'))
const foil=(id,a=0,b=0,c=1,d=1)=>`<linearGradient id="${id}" x1="${a}" y1="${b}" x2="${c}" y2="${d}"><stop offset="0" stop-color="#8A5E1C"/><stop offset=".18" stop-color="#F7E3A1"/><stop offset=".36" stop-color="#C8952F"/><stop offset=".52" stop-color="#FFF4CF"/><stop offset=".7" stop-color="#B8862B"/><stop offset=".86" stop-color="#F2D48A"/><stop offset="1" stop-color="#7A5418"/></linearGradient>`
const defs=`${foil('g')}${foil('gv',0,0,0,1)}
<linearGradient id="bag" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#2FC874"/><stop offset=".45" stop-color="#0E8A45"/><stop offset="1" stop-color="#05401F"/></linearGradient>
<linearGradient id="lens" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3a3a3a"/><stop offset="1" stop-color="#050505"/></linearGradient>
<radialGradient id="lac" cx=".5" cy=".38" r=".85"><stop offset="0" stop-color="#1F1A14"/><stop offset=".6" stop-color="#0B0907"/><stop offset="1" stop-color="#020202"/></radialGradient>
<radialGradient id="vel" cx=".5" cy=".4" r=".8"><stop offset="0" stop-color="#1D7A4C"/><stop offset=".5" stop-color="#0B3B24"/><stop offset="1" stop-color="#03130B"/></radialGradient>
<radialGradient id="glowE" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="#22B074" stop-opacity=".55"/><stop offset="1" stop-color="#22B074" stop-opacity="0"/></radialGradient>
<radialGradient id="glowG" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="#FFD36E" stop-opacity=".35"/><stop offset="1" stop-color="#FFD36E" stop-opacity="0"/></radialGradient>
<pattern id="quilt" width="96" height="96" patternUnits="userSpaceOnUse" patternTransform="rotate(45 512 512)"><rect width="96" height="96" fill="none" stroke="#E8C46A" stroke-opacity=".09" stroke-width="2"/><circle cx="0" cy="0" r="4" fill="#E8C46A" fill-opacity=".22"/></pattern>
<filter id="rim" x="-20%" y="-20%" width="140%" height="140%"><feMorphology in="SourceAlpha" operator="dilate" radius="4" result="d"/><feFlood flood-color="#F2D48A"/><feComposite in2="d" operator="in" result="gold"/><feGaussianBlur in="gold" stdDeviation="1.2" result="gb"/><feGaussianBlur in="SourceAlpha" stdDeviation="22" result="sh"/><feOffset in="sh" dy="18" result="sho"/><feFlood flood-color="#000" flood-opacity=".7"/><feComposite in2="sho" operator="in" result="shadow"/><feMerge><feMergeNode in="shadow"/><feMergeNode in="gb"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
<filter id="emb" x="-10%" y="-10%" width="120%" height="120%"><feGaussianBlur in="SourceAlpha" stdDeviation="14" result="b"/><feOffset in="b" dy="14" result="o"/><feFlood flood-color="#000" flood-opacity=".75"/><feComposite in2="o" operator="in" result="s"/><feMerge><feMergeNode in="s"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
<linearGradient id="beamglow" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FFE29A" stop-opacity="0"/><stop offset=".5" stop-color="#FFE29A" stop-opacity=".5"/><stop offset="1" stop-color="#FFE29A" stop-opacity="0"/></linearGradient>
<linearGradient id="sheen" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".10"/><stop offset=".4" stop-color="#fff" stop-opacity="0"/></linearGradient>`
const sparkle=(x,y,r,o=1)=>`<path transform="translate(${x} ${y})" opacity="${o}" fill="url(#g)" d="M0,-${r}C${r*.1},-${r*.1} ${r*.1},-${r*.1} ${r},0C${r*.1},${r*.1} ${r*.1},${r*.1} 0,${r}C-${r*.1},${r*.1} -${r*.1},${r*.1} -${r},0C-${r*.1},-${r*.1} -${r*.1},-${r*.1} 0,-${r}Z"/>`
const beam=(y,x1,x2)=>`<rect x="${x1}" y="${y-30}" width="${x2-x1}" height="60" fill="url(#beamglow)"/><rect x="${x1}" y="${y-3}" width="${x2-x1}" height="6" rx="3" fill="#FFF4CF"/>`
// thin elegant scan corners
const corners=(m,len,w)=>{const a=m,b=1024-m;return `<g fill="none" stroke="url(#g)" stroke-width="${w}" stroke-linecap="square"><path d="M${a},${a+len}V${a}H${a+len}"/><path d="M${b-len},${a}H${b}V${a+len}"/><path d="M${a},${b-len}V${b}H${a+len}"/><path d="M${b-len},${b}H${b}V${b-len}"/></g>`}
// deco frame: double fine border with notched corners
const deco=(m)=>{const a=m,b=1024-m,n=34;return `<g fill="none" stroke="url(#g)"><path stroke-width="7" d="M${a+n},${a}H${b-n}L${b},${a+n}V${b-n}L${b-n},${b}H${a+n}L${a},${b-n}V${a+n}Z"/><path stroke-width="2.5" d="M${a+n+14},${a+16}H${b-n-14}L${b-16},${a+n+14}V${b-n-14}L${b-n-14},${b-16}H${a+n+14}L${a+16},${b-n-14}V${a+n+14}Z"/></g>`}
const wrap=s=>`<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024"><defs>${defs}</defs>${s}</svg>`
const novaImg=(x,y,w,src=nova,f="rim")=>`<image href="${src}" x="${x}" y="${y}" width="${w}" height="${w*1480/1220}" filter="url(#${f})"/>`
const I={}
// L1: black lacquer medallion with Nova's real art
I.L1=wrap(`<rect width="1024" height="1024" fill="url(#lac)"/><rect width="1024" height="1024" fill="url(#quilt)"/>
<circle cx="512" cy="512" r="420" fill="url(#vel)"/>
<clipPath id="med"><circle cx="512" cy="512" r="412"/></clipPath>
<linearGradient id="fadeM" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#03130B" stop-opacity="0"/><stop offset=".35" stop-color="#03130B" stop-opacity=".95"/><stop offset="1" stop-color="#03130B"/></linearGradient>
<g clip-path="url(#med)">${novaImg(-40,96,1000)}<rect x="0" y="700" width="1024" height="330" fill="url(#fadeM)"/><circle cx="512" cy="512" r="420" fill="url(#sheen)"/></g>
<circle cx="512" cy="512" r="420" fill="none" stroke="url(#g)" stroke-width="16"/><circle cx="512" cy="512" r="446" fill="none" stroke="url(#g)" stroke-width="3"/>
${beam(742,150,874)}${sparkle(900,130,40)}${sparkle(120,890,26,.9)}${sparkle(905,880,22,.8)}`)
// L2: emerald velvet, Nova large, fine deco frame
I.L2=wrap(`<rect width="1024" height="1024" fill="url(#vel)"/><circle cx="560" cy="430" r="380" fill="url(#glowG)"/>
<clipPath id="in"><rect x="60" y="60" width="904" height="904"/></clipPath>
<g clip-path="url(#in)">${novaImg(-120,-10,1290)}<rect x="60" y="805" width="904" height="170" fill="url(#fadeB)"/></g>
<linearGradient id="fadeB" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#03130B" stop-opacity="0"/><stop offset=".3" stop-color="#03130B" stop-opacity="1"/></linearGradient>
${deco(84)}${beam(812,110,914)}${sparkle(880,170,34)}`)
// L3: drawn Nova, luxe
I.L3=wrap(`<rect width="1024" height="1024" fill="url(#lac)"/><rect width="1024" height="1024" fill="url(#quilt)"/><circle cx="512" cy="560" r="400" fill="url(#glowE)"/>
<g filter="url(#emb)" transform="translate(512 560) scale(.98) translate(-512 -560)">${bagB}</g>
${deco(84)}${sparkle(860,180,30)}`)
// L4: deco N monogram in foil, Nova bow
I.L4=wrap(`<rect width="1024" height="1024" fill="url(#lac)"/><rect width="1024" height="1024" fill="url(#quilt)"/><circle cx="512" cy="512" r="380" fill="url(#glowE)"/>
<g filter="url(#emb)"><path d="M300,290 H404 L626,624 V320 L596,290 H724 V734 H624 L398,398 V704 L428,734 H300 Z" fill="url(#g)" stroke="#6B4512" stroke-width="5" stroke-linejoin="miter"/>
<path d="M320,306 H396 L640,672 V318" fill="none" stroke="#FFF4CF" stroke-opacity=".55" stroke-width="4"/></g>
${corners(150,110,10)}${beam(512,180,844)}
<g transform="translate(712 270) rotate(14) scale(.5)" filter="url(#emb)"><path d="M0,0 C-70,-90 -160,-40 -130,30 C-110,70 -40,40 0,0Z" fill="url(#bag)" stroke="url(#g)" stroke-width="10"/><path d="M0,0 C70,-90 160,-40 130,30 C110,70 40,40 0,0Z" fill="url(#bag)" stroke="url(#g)" stroke-width="10"/><path d="M-8,10 L-50,120 L-20,105 L0,135 L6,18Z" fill="url(#bag)" stroke="url(#g)" stroke-width="8"/><path d="M8,10 L50,115 L22,104 L10,130 L-2,18Z" fill="url(#bag)" stroke="url(#g)" stroke-width="8"/><circle r="30" fill="url(#g)"/></g>
${deco(84)}`)
// L5: nova star with deco sunburst rays
const rays=Array.from({length:36},(_,i)=>{const t=i*10*Math.PI/180,r1=150,r2=i%2?330:400;return `<line x1="${512+r1*Math.cos(t)}" y1="${512+r1*Math.sin(t)}" x2="${512+r2*Math.cos(t)}" y2="${512+r2*Math.sin(t)}"/>`}).join('')
I.L5=wrap(`<rect width="1024" height="1024" fill="url(#lac)"/><circle cx="512" cy="512" r="420" fill="url(#glowE)"/>
<g stroke="url(#g)" stroke-width="3" stroke-opacity=".55">${rays}</g>
<circle cx="512" cy="512" r="420" fill="none" stroke="url(#g)" stroke-width="4"/>
<path filter="url(#emb)" transform="translate(512 512)" fill="url(#g)" stroke="#6B4512" stroke-width="5" d="M0,-330 C22,-60 60,-22 330,0 C60,22 22,60 0,330 C-22,60 -60,22 -330,0 C-60,-22 -22,-60 0,-330Z"/>
<path transform="translate(512 512)" fill="#FFF4CF" opacity=".45" d="M0,-300 C14,-60 30,-20 0,0 C-6,-40 -10,-80 0,-300Z"/>
<circle cx="512" cy="512" r="34" fill="#0E8A45" stroke="url(#g)" stroke-width="8"/>
${deco(84)}`)

const cornersF=(m,len,w)=>{const a=m,b=1024-m;return `<g fill="none" stroke="url(#g)" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"><path d="M${a},${a+len}V${a+24}Q${a},${a} ${a+24},${a}H${a+len}"/><path d="M${b-len},${a}H${b-24}Q${b},${a} ${b},${a+24}V${a+len}"/><path d="M${a},${b-len}V${b-24}Q${a},${b} ${a+24},${b}H${a+len}"/><path d="M${b-len},${b}H${b-24}Q${b},${b} ${b},${b-24}V${b-len}"/></g>`}
I.L6=wrap(`<rect width="1024" height="1024" fill="url(#lac)"/><rect width="1024" height="1024" fill="url(#quilt)"/>
<circle cx="540" cy="440" r="440" fill="url(#glowG)"/><ellipse cx="512" cy="800" rx="420" ry="140" fill="url(#glowE)"/>
<linearGradient id="fadeK" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#050404" stop-opacity="0"/><stop offset=".35" stop-color="#050404" stop-opacity="1"/></linearGradient>
<clipPath id="k"><rect x="0" y="0" width="1024" height="1024"/></clipPath>
<g clip-path="url(#k)">${novaImg(-150,0,1240)}</g><rect x="0" y="770" width="1024" height="260" fill="url(#fadeK)"/>
${beam(800,90,934)}${cornersF(64,150,22)}${sparkle(880,160,36)}${sparkle(140,660,22,.9)}`)

const spot=`<radialGradient id="spot" cx=".5" cy=".18" r=".7"><stop offset="0" stop-color="#FFE9B0" stop-opacity=".28"/><stop offset=".5" stop-color="#FFE9B0" stop-opacity=".06"/><stop offset="1" stop-color="#FFE9B0" stop-opacity="0"/></radialGradient>
<radialGradient id="velB" cx=".5" cy=".35" r=".85"><stop offset="0" stop-color="#1A1612"/><stop offset=".6" stop-color="#080706"/><stop offset="1" stop-color="#000"/></radialGradient>
<filter id="sh" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur in="SourceAlpha" stdDeviation="20" result="b"/><feOffset in="b" dy="20" result="o"/><feFlood flood-color="#000" flood-opacity=".85"/><feComposite in2="o" operator="in" result="s"/><feMerge><feMergeNode in="s"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
<linearGradient id="fadeV" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#000" stop-opacity="0"/><stop offset=".4" stop-color="#000" stop-opacity="1"/></linearGradient>`
const ring=(r)=>`<circle cx="512" cy="512" r="${r}" fill="none" stroke="url(#g)" stroke-width="14"/><circle cx="512" cy="512" r="${r-24}" fill="none" stroke="url(#g)" stroke-width="2.5"/><circle cx="512" cy="512" r="${r+22}" fill="none" stroke="url(#g)" stroke-width="2.5"/>`
I.G1=wrap(`${spot}<rect width="1024" height="1024" fill="url(#velB)"/><rect width="1024" height="1024" fill="url(#spot)"/>
<clipPath id="c1"><circle cx="512" cy="512" r="400"/></clipPath>
<g clip-path="url(#c1)">${novaImg(-10,110,980,ngold,'sh')}<rect x="0" y="690" width="1024" height="340" fill="url(#fadeV)"/></g>
${ring(410)}<rect x="230" y="760" width="564" height="3" fill="url(#g)"/>${sparkle(512,808,18)}`)
I.G2=wrap(`${spot}<rect width="1024" height="1024" fill="url(#velB)"/><rect width="1024" height="1024" fill="url(#spot)"/>
<ellipse cx="512" cy="935" rx="280" ry="34" fill="#FFD36E" opacity=".14"/><ellipse cx="512" cy="935" rx="180" ry="18" fill="#000" opacity=".8"/>
${novaImg(87,36,780,ngold,"sh")}
${sparkle(812,210,30)}${sparkle(230,300,18,.8)}`)
I.G3=wrap(`${spot}<rect width="1024" height="1024" fill="url(#velB)"/><rect width="1024" height="1024" fill="url(#quilt)"/><rect width="1024" height="1024" fill="url(#spot)"/>
<circle cx="512" cy="512" r="400" fill="#041F14"/>
<clipPath id="c3"><circle cx="512" cy="512" r="400"/></clipPath>
<g clip-path="url(#c3)">${novaImg(-10,110,980,njewel,'sh')}<rect x="0" y="690" width="1024" height="340" fill="url(#fadeV)"/><circle cx="512" cy="512" r="400" fill="url(#sheen)"/></g>
${ring(410)}<rect x="230" y="760" width="564" height="3" fill="url(#g)"/>${sparkle(512,808,18)}`)
const names=['G1','G2','G3']
const lock=(k)=>`<div id="L" style="display:flex;align-items:center;gap:34px;padding:40px 56px;background:#140E0B;border-radius:28px;width:max-content">
<img src="data:image/png;base64,${fs.readFileSync('lux'+k+'.png').toString('base64')}" style="width:150px;height:150px;border-radius:34px">
<div><div style="font:italic 800 104px/1 Fraunces;letter-spacing:-2px"><span style="background:linear-gradient(100deg,#FFF1BF,#FFD36E 40%,#E0A23A 75%,#FFE29A);-webkit-background-clip:text;color:transparent">Nova</span><span style="font:800 92px Inter;color:#22B074;letter-spacing:-3px;font-style:normal">Scan</span></div>
<div style="font:800 22px Inter;letter-spacing:6px;color:#C2B19B;margin-top:14px">SCAN · SELL · SHINE</div></div></div>`
;(async()=>{const b=await chromium.launch();const p=await b.newPage({viewport:{width:1024,height:1024}})
for(const k of names){await p.setContent(`<html><body style="margin:0">${I[k]}</body></html>`);await p.screenshot({path:`lux${k}.png`});fs.writeFileSync(`lux${k}.svg`,I[k])}
const q=await b.newPage({viewport:{width:1400,height:400}})
for(const k of names){await q.setContent(`<html><head>${FONTS}</head><body style="margin:0;background:transparent">${lock(k)}</body></html>`,{waitUntil:'networkidle'});await q.evaluate(()=>document.fonts.ready);await (await q.$('#L')).screenshot({path:`luxlogo${k}.png`,omitBackground:true})}
await b.close()})()
