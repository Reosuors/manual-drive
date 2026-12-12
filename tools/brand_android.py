#!/usr/bin/env python3
"""Apply the dedicated review identity and render launcher/splash assets. Requires ImageMagick and Pillow."""
from pathlib import Path
import re
import subprocess
import tempfile
from PIL import Image, ImageDraw

root=Path(__file__).resolve().parents[1]
android=root/'android/app'; res=android/'src/main/res'

def edit(p,fn):
    src=p.read_text();p.write_text(fn(src))
edit(android/'build.gradle',lambda s:re.sub(r'applicationId "[^"]+"','applicationId "com.reosuors.shiftandroam.review"',re.sub(r'versionName "[^"]+"','versionName "3.0-review"',re.sub(r'versionCode \d+','versionCode 4',s))))
edit(android/'src/main/AndroidManifest.xml',lambda s:re.sub(r'android:allowBackup="[^"]+"','android:allowBackup="false"',s if 'android:screenOrientation' in s else s.replace('android:configChanges=','android:screenOrientation="sensorLandscape"\n            android:configChanges=')))
edit(res/'values/strings.xml',lambda s:re.sub(r'(<string name="(?:app_name|title_activity_main)">)[^<]+',r'\1Shift &amp; Roam',s))
for f in ['ic_launcher.xml','ic_launcher_round.xml']:
    p=res/'mipmap-anydpi-v26'/f
    p.write_text('''<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
  <background android:drawable="@color/shift_launcher_bg"/>
  <foreground android:drawable="@mipmap/ic_launcher_foreground"/>
</adaptive-icon>
''')
(res/'values/shift_brand.xml').write_text('''<?xml version="1.0" encoding="utf-8"?>
<resources><color name="shift_launcher_bg">#132630</color></resources>
''')
with tempfile.TemporaryDirectory() as tmp:
    svg=root/'www/brand/mark.svg'; txt=svg.read_text(); t=Path(tmp)
    for typ,xml in [('full',txt),('foreground',re.sub(r'<rect width="512" height="512"[^>]*/>','',txt))]:
        (t/f'{typ}.svg').write_text(xml)
        subprocess.run(['convert','-background','none',str(t/f'{typ}.svg'),str(t/f'{typ}.png')],check=True)
    icon=Image.open(t/'full.png').convert('RGBA'); fg=Image.open(t/'foreground.png').convert('RGBA')
    icon.save(root/'www/brand/mark.png')
    for dpi,dim,adaptive in [('mdpi',48,108),('hdpi',72,162),('xhdpi',96,216),('xxhdpi',144,324),('xxxhdpi',192,432)]:
        box=icon.resize((dim,dim),Image.Resampling.LANCZOS); folder=res/f'mipmap-{dpi}'
        box.save(folder/'ic_launcher.png');clip=Image.new('L',(dim*4,dim*4));ImageDraw.Draw(clip).ellipse((0,0,dim*4-1,dim*4-1),fill=255)
        clip=clip.resize((dim,dim),Image.Resampling.LANCZOS);from PIL import ImageChops
        roundbox=box.copy();roundbox.putalpha(ImageChops.multiply(roundbox.getchannel('A'),clip));roundbox.save(folder/'ic_launcher_round.png')
        layer=Image.new('RGBA',(adaptive,adaptive));sz=round(adaptive*.71);layer.alpha_composite(fg.resize((sz,sz),Image.Resampling.LANCZOS),((adaptive-sz)//2,)*2);layer.save(folder/'ic_launcher_foreground.png')
    for p in res.glob('drawable*/splash.png'):
        orig=Image.open(p);w,h=orig.size
        art=Image.new('RGBA',(w,h),'#10212b');size=round(min(w,h)*.27)
        art.alpha_composite(icon.resize((size,size),Image.Resampling.LANCZOS),((w-size)//2,(h-size)//2));art.convert('RGB').save(p,optimize=True)
