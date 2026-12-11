from PIL import Image, ImageDraw, ImageFont
logo=Image.open('/tmp/nslogo.png').convert('RGBA')
icon=Image.open('/mnt/project-files/novascan-icon/round4/icon-C.png').convert('RGBA')
bg=logo.getpixel((367,10))[:3]
F='/usr/share/fonts/opentype/inter/'
big=ImageFont.truetype(F+'Inter-ExtraBold.otf',96)
mid=ImageFont.truetype(F+'Inter-SemiBold.otf',46)
sm=ImageFont.truetype(F+'Inter-Medium.otf',34)
GOLD=(226,190,90); EM=(36,178,110); CREAM=(225,214,190)
plans=[('bot-only','BOT ONLY','The comment bot',14.99,143.90),('gem','GEM','Bot + inventory',19.99,191.90),('crown','CROWN','The full toolkit',24.99,239.90),('empire','EMPIRE','Everything + courses',29.99,287.90)]
for slug,name,tag,m,y in plans:
  for bill,price,per in (('monthly',m,'month'),('yearly',y,'year')):
    W=1080; im=Image.new('RGB',(W,W),bg); d=ImageDraw.Draw(im)
    d.rounded_rectangle((24,24,W-24,W-24),36,outline=GOLD,width=4)
    S=400; ic=icon.resize((S,S),Image.LANCZOS)
    from PIL import ImageFilter
    mk=Image.new('L',(S,S),0); ImageDraw.Draw(mk).ellipse((S*0.065,S*0.065,S*0.935,S*0.935),fill=255); mk=mk.filter(ImageFilter.GaussianBlur(2))
    im.paste(ic,((W-S)//2,55),mk)
    wm=logo.crop((236,48,680,192)); wm=wm.resize((600,int(wm.height*600/wm.width)),Image.LANCZOS)
    im.paste(wm,((W-wm.width)//2,480),wm)
    yy=480+wm.height+55
    def ctr(t,f,c,y):
      w=d.textlength(t,font=f); d.text(((W-w)/2,y),t,font=f,fill=c)
    ctr(name,big,GOLD,yy); ctr(tag,sm,CREAM,yy+120)
    ctr(f"${price:.2f} / {per}"+("  ·  save 20%" if bill=='yearly' else ''),mid,EM,yy+175)
    im.save(f'/mnt/project-files/stan-plans/novascan-{slug}-{bill}.png')
print('ok')
