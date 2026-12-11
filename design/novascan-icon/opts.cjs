const { chromium } = require('playwright'); const fs=require('fs')
const nova='data:image/png;base64,'+fs.readFileSync('nova2x.png').toString('base64')
const FONTS='<link href="https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,900&display=swap" rel="stylesheet">'
const gold=`<linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#FFF1BF"/><stop offset=".35" stop-color="#FFD36E"/><stop offset=".7" stop-color="#E0A23A"/><stop offset="1" stop-color="#FFE29A"/></linearGradient>`
const corners=(m,len,w,col='url(#g)')=>{const a=m,b=1024-m;return `<g fill="none" stroke="${col}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round">
<path d="M${a},${a+len}V${a+18}Q${a},${a} ${a+18},${a}H${a+len}"/><path d="M${b-len},${a}H${b-18}Q${b},${a} ${b},${a+18}V${a+len}"/>
<path d="M${a},${b-len}V${b-18}Q${a},${b} ${a+18},${b}H${a+len}"/><path d="M${b-len},${b}H${b-18}Q${b},${b} ${b},${b-18}V${b-len}"/></g>`}
const sparkle=(x,y,r,o=1)=>`<path transform="translate(${x} ${y})" opacity="${o}" fill="#FFE29A" d="M0,-${r}C${r*.12},-${r*.12} ${r*.12},-${r*.12} ${r},0C${r*.12},${r*.12} ${r*.12},${r*.12} 0,${r}C-${r*.12},${r*.12} -${r*.12},${r*.12} -${r},0C-${r*.12},-${r*.12} -${r*.12},-${r*.12} 0,-${r}Z"/>`
// beam: glowing horizontal scan line
const beam=(y,x1,x2,col)=>`<g><rect x="${x1}" y="${y-40}" width="${x2-x1}" height="80" fill="url(#beamglow)"/><rect x="${x1}" y="${y-5}" width="${x2-x1}" height="10" rx="5" fill="${col}"/></g>`
const beamDef=(c)=>`<linearGradient id="beamglow" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${c}" stop-opacity="0"/><stop offset=".5" stop-color="${c}" stop-opacity=".45"/><stop offset="1" stop-color="${c}" stop-opacity="0"/></linearGradient>`

const A=`<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024"><defs>${gold}${beamDef('#FFE29A')}
<radialGradient id="bg" cx=".5" cy=".42" r=".75"><stop offset="0" stop-color="#1E6B47"/><stop offset=".55" stop-color="#0F2F22"/><stop offset="1" stop-color="#070B09"/></radialGradient>
<linearGradient id="fade" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#070B09" stop-opacity="0"/><stop offset=".45" stop-color="#070B09" stop-opacity=".9"/><stop offset="1" stop-color="#070B09"/></linearGradient>
<linearGradient id="fadeL" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#070B09" stop-opacity=".95"/><stop offset="1" stop-color="#070B09" stop-opacity="0"/></linearGradient></defs>
<rect width="1024" height="1024" fill="url(#bg)"/>
<image href="${nova}" x="-170" y="-20" width="1300" height="1577" preserveAspectRatio="none"/>
<rect x="0" y="0" width="230" height="1024" fill="url(#fadeL)" opacity=".7"/>
<rect x="0" y="760" width="1024" height="264" fill="url(#fade)"/>
${beam(800,90,934,'#FFE29A')}
${corners(56,150,26)}
${sparkle(870,170,34)}${sparkle(130,640,22,.9)}
</svg>`
// B: flat vector Nova bag
const B=`<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024"><defs>${gold}${beamDef('#FF7A59')}
<radialGradient id="bg" cx=".5" cy=".45" r=".75"><stop offset="0" stop-color="#3A2A12"/><stop offset=".6" stop-color="#140E0B"/><stop offset="1" stop-color="#050404"/></radialGradient>
<linearGradient id="bag" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#3BD17E"/><stop offset=".45" stop-color="#16A355"/><stop offset="1" stop-color="#0A6B34"/></linearGradient>
<linearGradient id="side" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#0B5E2E"/><stop offset="1" stop-color="#0E7A3C"/></linearGradient>
<linearGradient id="lens" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3a3a3a"/><stop offset="1" stop-color="#050505"/></linearGradient></defs>
<rect width="1024" height="1024" fill="url(#bg)"/>
<circle cx="512" cy="540" r="380" fill="#FFD36E" opacity=".08"/>
<!-- handle -->
<path d="M400,330 C400,170 624,170 624,330" fill="none" stroke="url(#g)" stroke-width="40" stroke-linecap="round"/>
<!-- bag -->
<path d="M250,300 L774,300 L812,860 Q814,890 784,890 L240,890 Q210,890 212,860 Z" fill="url(#bag)"/>
<path d="M250,300 L774,300 L780,380 L244,380Z" fill="#000" opacity=".12"/>
<path d="M300,330 L360,330 L330,850 L272,850Z" fill="#fff" opacity=".13"/>
<circle cx="400" cy="335" r="20" fill="#0A4F27" stroke="url(#g)" stroke-width="12"/><circle cx="624" cy="335" r="20" fill="#0A4F27" stroke="url(#g)" stroke-width="12"/>
<!-- face: wink + open eye -->
<path d="M352,505 Q402,470 452,505" fill="none" stroke="#06270F" stroke-width="20" stroke-linecap="round"/>
<ellipse cx="625" cy="480" rx="58" ry="66" fill="#fff"/><circle cx="615" cy="492" r="38" fill="#3a1806"/><circle cx="615" cy="492" r="20" fill="#000"/><circle cx="602" cy="476" r="11" fill="#fff"/>
<path d="M560,420 Q620,388 690,424" fill="none" stroke="#06270F" stroke-width="14" stroke-linecap="round"/>
<path d="M676,428 l26,-22 M660,414 l18,-28" stroke="#06270F" stroke-width="10" stroke-linecap="round"/>
<!-- cat-eye shades low -->
<g transform="rotate(-8 512 580)">
<path d="M300,560 Q300,540 330,538 L470,538 Q492,540 488,566 Q478,628 400,632 Q322,630 306,596 Z" fill="url(#lens)" stroke="url(#g)" stroke-width="12"/>
<path d="M548,538 L700,538 Q736,536 740,516 L752,512 Q748,560 720,600 Q690,632 626,632 Q550,628 538,566 Q536,540 548,538Z" fill="url(#lens)" stroke="url(#g)" stroke-width="12"/>
<path d="M488,556 Q518,540 548,556" fill="none" stroke="url(#g)" stroke-width="12"/>
<path d="M300,560 L282,538" stroke="url(#g)" stroke-width="12" stroke-linecap="round"/>
<path d="M330,560 L360,560" stroke="#fff" stroke-width="8" stroke-linecap="round" opacity=".4"/><path d="M572,560 L604,560" stroke="#fff" stroke-width="8" stroke-linecap="round" opacity=".4"/>
</g>
<!-- smile -->
<path d="M430,690 Q520,690 610,670 Q598,770 520,772 Q446,770 430,690Z" fill="#7A0E22"/>
<path d="M440,694 Q520,694 604,676 L600,700 Q520,716 444,712Z" fill="#fff"/>
<path d="M470,745 Q520,722 572,745 Q540,770 500,766Z" fill="#FF6B8B"/>
<!-- bow -->
<g transform="translate(262 318) rotate(-18)">
<path d="M0,0 C-70,-90 -160,-40 -130,30 C-110,70 -40,40 0,0Z" fill="url(#g)" stroke="#9C6A15" stroke-width="6"/>
<path d="M0,0 C70,-90 160,-40 130,30 C110,70 40,40 0,0Z" fill="url(#g)" stroke="#9C6A15" stroke-width="6"/>
<path d="M-8,10 L-50,120 L-20,105 L0,135 L6,18Z" fill="url(#g)" stroke="#9C6A15" stroke-width="5"/>
<path d="M8,10 L50,115 L22,104 L10,130 L-2,18Z" fill="#E0A23A" stroke="#9C6A15" stroke-width="5"/>
<circle r="26" fill="url(#g)" stroke="#9C6A15" stroke-width="6"/>
<path d="M-34,-30 L-40,-78 L-18,-56 L0,-88 L18,-56 L40,-78 L34,-30Z" fill="url(#g)" stroke="#9C6A15" stroke-width="5" stroke-linejoin="round"/>
</g>
<!-- scan beam across the bag -->
${beam(812,150,874,'#FF7A59')}
${corners(70,140,24)}
${sparkle(860,200,30)}${sparkle(170,700,20,.85)}
</svg>`

// C: N monogram with scan
const C=`<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024"><defs>${gold}${beamDef('#22B074')}
<radialGradient id="bg" cx=".5" cy=".4" r=".8"><stop offset="0" stop-color="#14523A"/><stop offset=".6" stop-color="#0B2419"/><stop offset="1" stop-color="#040806"/></radialGradient></defs>
<rect width="1024" height="1024" fill="url(#bg)"/>
${corners(110,170,30)}
<path d="M296,286 H410 L628,620 V286 H728 V738 H616 L396,404 V738 H296Z" fill="url(#g)" stroke="#9C6A15" stroke-width="6" stroke-linejoin="round"/>
${beam(560,150,874,'#3BE08F')}
<g transform="translate(700 250) rotate(14) scale(.62)">
<path d="M0,0 C-70,-90 -160,-40 -130,30 C-110,70 -40,40 0,0Z" fill="#1FB56A" stroke="#0A4F27" stroke-width="8"/>
<path d="M0,0 C70,-90 160,-40 130,30 C110,70 40,40 0,0Z" fill="#1FB56A" stroke="#0A4F27" stroke-width="8"/>
<path d="M-8,10 L-50,120 L-20,105 L0,135 L6,18Z" fill="#17994F" stroke="#0A4F27" stroke-width="7"/>
<path d="M8,10 L50,115 L22,104 L10,130 L-2,18Z" fill="#12853F" stroke="#0A4F27" stroke-width="7"/>
<circle r="28" fill="url(#g)" stroke="#9C6A15" stroke-width="7"/></g>
${sparkle(250,820,26)}${sparkle(800,830,18,.8)}
</svg>`
;(async()=>{const b=await chromium.launch();const p=await b.newPage({viewport:{width:1024,height:1024},deviceScaleFactor:1})
for(const [n,s] of [['A',A],['B',B],['C',C]]){await p.setContent(`<html><head>${FONTS}</head><body style="margin:0">${s}</body></html>`);await p.evaluate(()=>document.fonts.ready);await p.waitForTimeout(300);await p.screenshot({path:`opt${n}.png`});fs.writeFileSync(`opt${n}.svg`,s)}
await b.close()})()
