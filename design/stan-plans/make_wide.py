from PIL import Image, ImageDraw, ImageFont, ImageFilter
logo=Image.open('/tmp/nslogo.png').convert('RGBA')
icon=Image.open('/mnt/project-files/novascan-icon/round4/icon-C.png').convert('RGBA')
bg=logo.getpixel((367,10))[:3]
F='/usr/share/fonts/opentype/inter/'
big=ImageFont.truetype(F+'Inter-ExtraBold.otf',130); mid=ImageFont.truetype(F+'Inter-SemiBold.otf',62); sm=ImageFont.truetype(F+'Inter-Medium.otf',48)
GOLD=(226,190,90); EM=(36,178,110); CREAM=(225,214,190)
plans=[('bot-only','BOT ONLY','The comment bot',14.99,143.90),('gem','GEM','Bot + inventory',19.99,191.90),('crown','CROWN','The full toolkit',24.99,239.90),('empire','EMPIRE','Everything + courses',29.99,287.90)]
W,H=1920,1080
for slug,name,tag,m,y in plans:
  for bill,price,per in (('monthly',m,'month'),('yearly',y,'year')):
    im=Image.new('RGB',(W,H),bg); d=ImageDraw.Draw(im)
    d.rounded_rectangle((30,30,W-30,H-30),44,outline=GOLD,width=5)
    S=720; ic=icon.resize((S,S),Image.LANCZOS)
    mk=Image.new('L',(S,S),0); ImageDraw.Draw(mk).ellipse((S*0.065,S*0.065,S*0.935,S*0.935),fill=255); mk=mk.filter(ImageFilter.GaussianBlur(2))
    im.paste(ic,(140,(H-S)//2),mk)
    x0=960
    wm=logo.crop((236,48,680,192)); wm=wm.resize((820,int(wm.height*820/wm.width)),Image.LANCZOS)
    im.paste(wm,(x0,250),wm)
    yy=250+wm.height+60
    d.text((x0,yy),name,font=big,fill=GOLD)
    d.text((x0,yy+165),tag,font=sm,fill=CREAM)
    d.text((x0,yy+240),f"${price:.2f} / {per}"+("  ·  save 20%" if bill=='yearly' else ''),font=mid,fill=EM)
    im.save(f'design/stan-plans/wide-novascan-{slug}-{bill}.png')
print('ok')
