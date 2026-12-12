#!/usr/bin/env python3
"""Original fictional coastal city layout. No third-party map geometry."""
from pathlib import Path
import json, numpy as np
from PIL import Image

N=560; W=1680; D=1680
out=Path(__file__).resolve().parents[1]/'www/data/coastal';out.mkdir(parents=True,exist_ok=True)
coord=(np.arange(N)+.5)*W/N-W/2
x,z=np.meshgrid(coord,coord)
beach=210+66*np.sin(z/250)+28*np.sin(z/77)
inland=beach-x
rim=np.clip(inland/130,0,1)
heights=-1.35+rim*(8+9*(np.sin(z/143)*.5+.5)+45*np.exp(-((x+240)/370)**2-((z+315)/320)**2)+28*np.exp(-((x+450)/370)**2-((z-280)/260)**2))
heights=np.maximum(heights,-1.35)
# The elevated seafront bridge follows z=0 and has a flat spur/island at its east end.
bridge=(np.abs(z)<9)&(x>108)&(x<650)
island=((x-645)**2+(z+8)**2<111**2)
heights=np.where(island,4.5,heights)
bridgeSpan=(np.abs(z)<9)&(x>211)&(x<650)
bridgeApproach=(np.abs(z)<9)&(x>108)&(x<650)
bridgeBed=np.interp(x,[108,155,210,300,650],[15,11,8,4.5,4.5])
heights=np.where(bridgeApproach,bridgeBed,heights)
land=(heights>-.1)
road=(((np.abs((x+36+48)%96-48)<7) | (np.abs((z+48)%96-48)<7)) & (inland>20))|bridge
road|=(np.abs(z+8)<10)&island
road|=(np.abs(x-650)<9)&island
water=(~land)&(~bridge)
props=[];bmap=np.zeros((N,N),dtype=bool);rng=np.random.default_rng(63)
def add(name,cx,cz,yaw,width,height,depth,small=False):
    props.append([name,float(cx),float(cz),float(yaw),float(width),float(height),float(depth),bool(small)])
for ix in range(-8,3):
  for iz in range(-8,9):
    for ox,oz in [(-30,-26),(-30,26),(25,-26),(25,26)]:
      bx=ix*96-36+ox; bz=iz*96+oz
      if abs(bx)>790 or abs(bz)>790:continue
      y=int((bz+D/2)/D*N);u=int((bx+W/2)/W*N)
      if inland[y,u]<40:continue
      if rng.random()<.16:
        add('tree-large',bx,bz,0,6,8.2,6,True);continue
      skyline=-185<bx<145 and abs(bz)<266
      if skyline:
        model=rng.choice(['building-skyscraper-a','building-skyscraper-c','building-skyscraper-e','building-f']); width=rng.uniform(17,34);h=rng.uniform(23,76)
      elif rng.random()<.28:
        model=rng.choice(['building-a','building-f','building-j']);width=rng.uniform(15,29);h=rng.uniform(10,21)
      else:
        model=rng.choice(['building-type-a','building-type-m','building-type-q']);width=rng.uniform(12,22);h=rng.uniform(6,12)
      yaw=0.0;dep=width*rng.uniform(.77,1.13)
      add(model,bx,bz,yaw,width,h,dep)
      bmap|=(np.abs(x-bx)<width*.48)&(np.abs(z-bz)<dep*.48)
for ix in range(-7,3):
 for iz in range(-7,8):
  dx=ix*96-25; dz=iz*96+12
  iy=int((dz+D/2)/D*N);ix2=int((dx+W/2)/W*N)
  if inland[iy,ix2]>48:
   add('light-square',dx,dz,0,2.2,5.4,2.2,True)
   if (ix+iz)%3==0:add('traffic-light',dx-18,dz-22,1.57,1.1,4.3,1.0,True)
for dz in range(-760,761,37):
 bx=210+66*np.sin(dz/250)+28*np.sin(dz/77)-19
 if abs(dz)>21:add('tree-small',bx,dz,0,4.2,5.2,4.2,True)
for cx in range(325,562,12):
 for cz in [-10,10]:add('construction-barrier',cx,cz,1.57,1.1,1.0,2.3,True)
for bx,bz in [(672,-38),(683,42),(610,27),(622,-49)]:add('tree-large',bx,bz,0,8,9,8,True)
np.rint(heights*100).astype('<i2').tofile(out/'ground.bin')
(bmap.astype('u1')+2*(road&~water).astype('u1')+4*water.astype('u1')).tofile(out/'surface.bin')
image=np.tile([116,151,112],(N,N,1));image[water]=[45,99,130];image[road&~water]=[66,73,82];image[bmap]=[191,171,147]
f=np.clip(1+np.gradient(heights)[1]*.11,.75,1.2)
Image.fromarray(np.uint8(np.clip(image*f[...,None],0,255))).resize((512,512)).save(out/'map.jpg',quality=91)
(out/'manifest.json').write_text(json.dumps(dict(id='coastal',w=W,d=D,n=N,spawn=dict(x=60,z=102,heading=0),props=props),separators=(',',':')))
print('Coastal Heights:',len(props),'licensed model instances')
