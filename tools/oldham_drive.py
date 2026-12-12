#!/usr/bin/env python3
"""Build the driveable terrain/material/navigation layers from the supplied Oldham 3MF.
Usage: python3 tools/oldham_drive.py ORIGINAL.3mf (NumPy, SciPy, Pillow and g++).
The building/landmark pack is from the original review converter, unchanged.
"""
import ctypes as C
import json
from pathlib import Path
import subprocess
import sys
import tempfile

import numpy as np
from PIL import Image
from scipy import ndimage as nd
from convert_worlds import old as read_3mf

ROOT=Path(__file__).resolve().parents[1]
N=1000
W=2000
CELL=W/N
STEP=4
BANDS={4:46.35,5:50.13,6:50.58,7:51.75,8:53.10,9:53.55,10:53.55,14:47.7}

def make(path):
    with tempfile.TemporaryDirectory() as tmp:
        so=Path(tmp)/'raster.so'
        subprocess.run(['g++','-O3','-fPIC','-shared',str(ROOT/'tools/raster.cpp'),'-o',str(so)],check=True)
        lib=C.CDLL(str(so))
        p32=np.ctypeslib.ndpointer(np.float32,flags='C_CONTIGUOUS')
        u32=np.ctypeslib.ndpointer(np.uint32,flags='C_CONTIGUOUS')
        lib.raster.argtypes=[C.c_int,C.c_float,C.c_float,p32,u32,C.c_int,p32,p32]
        lib.raster.restype=None
        hi={}
        for k,v,f in read_3mf(path):
            a=np.full((N,N),-np.inf,dtype='<f4'); b=np.full_like(a,np.inf)
            lib.raster(N,W,W,v,f,len(f),a,b);hi[k]=a
    road=np.isfinite(hi[6]); water=np.isfinite(hi[4])&~road
    # The 3MF used a flat print substrate with roads, rail and sports layers
    # deliberately raised by different fixed amounts. Retain actual deviations
    # from each layer baseline rather than letting those steps enter suspension.
    grade=np.zeros((N,N),np.float32)
    for k,nom in BANDS.items():
        valid=np.isfinite(hi[k]); grade[valid]=np.clip(hi[k][valid]-nom,-1.4,3.2)
    grade[road]=np.clip(hi[6][road]-BANDS[6],-1.4,3.2)
    base=46.4 + nd.gaussian_filter(grade,3.2)
    water_in=nd.distance_transform_edt(water)*CELL
    base-=1.08*(1-np.exp(-water_in/4.2))
    # The triangulated scene and the physics grid share these exact samples.
    ground=np.rint(base*100).astype('<i2')
    # Include every source solid that can reach the bumper, even if <=2.3 m tall.
    roof=np.maximum.reduce([hi[k] for k in [3,11,12,13]])
    solid=roof>base+.58
    trees=np.isfinite(hi[15])
    # Signed distances support a firm road-only route without forbidding off-road free driving.
    shoulder=nd.distance_transform_edt(road)*CELL
    clearance=nd.distance_transform_edt(~(solid|water))*CELL
    flags=solid.astype('u1')|2*road.astype('u1')|4*water.astype('u1')
    nav=np.where(road & (clearance>=2.5),np.minimum(255,shoulder*10),0).astype('u1')
    nav[:12,:]=nav[-12:,:]=nav[:,:12]=nav[:,-12:]=0
    zi,xi=np.indices(road.shape)
    # Find long straights in 16 directions, aligned down the middle of real roads.
    best=(-1,None)
    candidates=np.argwhere((shoulder>=4)&(clearance>=6)&(xi>220)&(xi<780)&(zi>220)&(zi<780))[::4]
    for h in np.arange(16)*np.pi/8:
        fx,fz=np.sin(h),-np.cos(h)
        sx,sz=candidates[:,1],candidates[:,0]; score=np.zeros(len(sx)); alive=np.ones(len(sx),dtype=bool)
        for dist in range(-12,210,4):
            zz=np.rint(sz+fz*dist/CELL).astype(int); xx=np.rint(sx+fx*dist/CELL).astype(int)
            ok=(shoulder[zz,xx]>=4)&(clearance[zz,xx]>=5.5)
            alive &= ok; score += alive*(4+np.minimum(shoulder[zz,xx],13)*.23)
        score += np.minimum(shoulder[sz,sx],14)*1.4-np.hypot(sx-N/2,sz-N/2)*.05
        idx=score.argmax()
        if score[idx]>best[0]: best=(score[idx],(int(sx[idx]),int(sz[idx]),float(h)))
    x,z,h=best[1]
    # Texture pass: asphalt is flush, footways have a narrow contrasting edge,
    # landscaped ground keeps parks/water and respects the footprint map.
    image=np.full((N,N,3),(102,128,95),dtype='f4')
    for k,c in {14:(153,146,130),5:(147,136,109),7:(114,106,94),8:(83,123,81),9:(128,99,90),10:(143,98,85)}.items(): image[np.isfinite(hi[k])]=c
    outward=nd.distance_transform_edt(~road)*CELL
    image[(outward<=4.3)&~solid&~road]=(156,150,140)
    image[road]=(63,72,77)
    image[water]=(68,116,139)
    rng=np.random.default_rng(711)
    shade=rng.normal(0,2.2,road.shape)+2.3*np.sin(xi*.121)*np.cos(zi*.097)
    rgb=np.uint8(np.clip(image+shade[...,None],0,255))
    # The map keeps its own high-contrast survey palette.
    survey=np.full_like(rgb,(45,64,57));survey[road]=(137,151,150);survey[solid]=(99,111,114)
    survey[water]=(55,106,132);survey[trees&~road&~solid]=(54,84,64)
    folders=ROOT/'www/data/oldham3d'
    ground.tofile(folders/'ground.bin');flags.tofile(folders/'surface.bin');nav.tofile(folders/'roads.bin')
    Image.fromarray(rgb).save(folders/'terrain.jpg',quality=90,optimize=True)
    Image.fromarray(survey).resize((640,640),Image.Resampling.LANCZOS).save(folders/'map.jpg',quality=92,optimize=True)
    m=json.loads((folders/'manifest.json').read_text());m.update(n=N,terrainStep=STEP,spawn={'x':(x+.5)*CELL-W/2,'z':(z+.5)*CELL-W/2,'heading':h})
    (folders/'manifest.json').write_text(json.dumps(m,separators=(',',':')))
    print('Oldham spawn',m['spawn'],'road clearance',shoulder[z,x],clearance[z,x], 'navigable tiles',np.count_nonzero(nav))

if __name__=='__main__': make(sys.argv[1])
