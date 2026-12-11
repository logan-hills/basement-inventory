import sys, json
from PIL import Image
src, repo = sys.argv[1], sys.argv[2]
im = Image.open(src).convert('RGB'); assert im.size == (1024, 1024)
im.save(f'{repo}/ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png', optimize=True)
pub = f'{repo}/public'
for name, sz in [('icon-512.png',512),('icon-192.png',192),('apple-touch-icon.png',180),('favicon-32.png',32),('favicon-16.png',16)]:
    im.resize((sz,sz), Image.LANCZOS).save(f'{pub}/{name}', optimize=True)
im.resize((48,48), Image.LANCZOS).save(f'{pub}/favicon.ico', sizes=[(16,16),(32,32),(48,48)])
# maskable: shrink art into the 80% safe zone on the icon's own dark background
bg = Image.new('RGB', (512,512), im.getpixel((6,6)))
inner = im.resize((440,440), Image.LANCZOS); bg.paste(inner, (36,36)); bg.save(f'{pub}/icon-maskable-512.png', optimize=True)
json.dump({"name":"NovaScan","short_name":"NovaScan","start_url":"./","scope":"./","display":"standalone",
  "background_color":"#140E0B","theme_color":"#140E0B",
  "icons":[{"src":"icon-192.png","sizes":"192x192","type":"image/png"},
           {"src":"icon-512.png","sizes":"512x512","type":"image/png"},
           {"src":"icon-maskable-512.png","sizes":"512x512","type":"image/png","purpose":"maskable"}]},
  open(f'{pub}/manifest.webmanifest','w'), indent=2)
