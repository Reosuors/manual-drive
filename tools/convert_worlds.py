#!/usr/bin/env python3
"""Convert the supplied local review assets. Requires numpy, scipy, pillow and g++."""
import argparse, ctypes as C, json, pathlib as P, subprocess, tempfile
import xml.etree.ElementTree as ET
from zipfile import ZipFile
import numpy as np
from PIL import Image
from scipy import ndimage as nd

N = 640
ROOT = P.Path(__file__).resolve().parents[1]
OLD = {2:'527356',3:'b8a494',4:'357b9b',5:'b6aa92',6:'494e57',7:'645e5b',8:'669650',9:'8d8062',10:'935c51',11:'d7c9ab',12:'a59481',13:'bab29d',14:'a1a19b',15:'3e7657'}

def safe_members(p, names):
    z = ZipFile(p)
    assert set(z.namelist()) == set(names) and len(z.infolist()) == len(names)
    assert sum(m.file_size for m in z.infolist()) < 90_000_000
    assert not any(m.flag_bits & 1 for m in z.infolist())
    return z

def old(p):
    with safe_members(p, ['[Content_Types].xml','_rels/','_rels/.rels','3D/','3D/3dmodel.model']) as z:
        raw = z.read('3D/3dmodel.model')
    assert b'<!DOCTYPE' not in raw.upper() and b'<!ENTITY' not in raw.upper()
    root = ET.fromstring(raw)
    ns = '{http://schemas.microsoft.com/3dmanufacturing/core/2015/02}'
    objs = []
    for o in root.findall(f'{ns}resources/{ns}object'):
        key=int(o.get('id')); mesh=o.find(ns+'mesh')
        v=np.asarray([[float(e.get(k)) for k in ('x','z','y')] for e in mesh.find(ns+'vertices')],dtype='<f4')
        v *= [10, 9, -10]
        f=np.asarray([[int(e.get(k)) for k in ('v1','v2','v3')] for e in mesh.find(ns+'triangles')],dtype='<u4')
        assert (f<len(v)).all() and np.isfinite(v).all()
        # Drop the solid 3D print base below the map. Keep the lowest valid surface.
        if key == 2: f=f[(v[f,1]>0.1).all(1)]
        objs.append((key,v,f))
    return objs

def sf(p):
    vs=[]; fs=[]
    with safe_members(p,['SanFrancisco_City.obj','SanFrancisco_City.mtl']) as z, z.open('SanFrancisco_City.obj') as stream:
        for l in stream:
            if l.startswith(b'v '): vs.append(tuple(map(float,l.split()[1:4])))
            if l.startswith(b'f '):
                q=[int(t.split(b'/')[0]) for t in l.split()[1:]]
                assert all(i!=0 and -len(vs)<=i<=len(vs) for i in q)
                q=[i-1 if i>0 else len(vs)+i for i in q]
                fs.extend((q[0],q[i],q[i+1]) for i in range(1,len(q)-1))
    v=np.asarray(vs,dtype='<f4'); f=np.asarray(fs,dtype='<u4')
    assert np.isfinite(v).all() and (f<len(v)).all()
    # Coordinate fit to a ~2 km tile; the model has no reliable physical units.
    v -= [-.855, .005, -.782]; v *= [260, 215, 260]
    return [(0,v,f)]

def fill(a, default):
    missing=~np.isfinite(a)
    if missing.all(): return np.full_like(a, default)
    near=nd.distance_transform_edt(missing,return_distances=False,return_indices=True)
    return a[tuple(near)]

def colors(v, faces, ground, w,d):
    c=v[faces].mean(1)
    z=np.clip(((c[:,2]/d+.5)*N).astype(int),0,N-1)
    x=np.clip(((c[:,0]/w+.5)*N).astype(int),0,N-1)
    delta=c[:,1]-ground[z,x]
    # Asphalt, coastal/park ground, concrete and varied roof colors.
    sel=np.where(delta>4,2+((np.floor(c[:,0]/16).astype(int)*13+np.floor(c[:,2]/16).astype(int)*7)%4),np.where(((x*11+z*7)%29)<4,1,0))
    return sel

def build(path, id, fn, lib):
    w,d=(2000.,2000.) if id=='oldham3d' else (2000.,1960.)
    objs=fn(path); hi={}; lo={};
    for k,v,f in objs:
        a=np.full((N,N),-np.inf,dtype='<f4'); b=np.full((N,N),np.inf,dtype='<f4')
        lib.raster(N,w,d,v,f,len(f),a,b); hi[k]=a;lo[k]=b
    if id=='oldham3d':
        found = np.isfinite(hi[2]); ground=fill(hi[2],44)
        for k in [4,5,6,7,8,9,10,14]:ground=np.maximum(ground,hi[k])
        block = np.maximum(hi[3],np.maximum(hi[11],np.maximum(hi[12],hi[13]))) > ground + 2.3
        drive = np.isfinite(hi[6]); water=np.isfinite(hi[4]) & ~drive; water_y=None
        palette=OLD
    else:
        found=np.isfinite(hi[0]); low=fill(lo[0],-2)
        # Keep steep city streets by estimating the local base instead of the top of roofs.
        seed = nd.percentile_filter(low, 22, size=11)
        est = nd.gaussian_filter(nd.grey_opening(seed, size=(7,7)), 1.15)
        block = (hi[0]-est > 5.8) | (found & (low-est>2.8))
        ground=np.where(block,est,low)
        ground=np.where(found, ground, -2.5)
        ground=nd.gaussian_filter(ground,.7)
        drive=found & ~block & (ground>-.4); water=~found | (ground<-.6); water_y=-.6
        palette={0:'706d67',1:'6b765a',2:'b8a597',3:'a09c94',4:'a58776',5:'c5b6a2'}
    # Best starting straight: use real ground and look for the largest clear approach.
    clear=drive & ~block & (nd.maximum_filter(ground,3)-nd.minimum_filter(ground,3)<2.75)
    viable=clear & (nd.distance_transform_edt(~block)>2) & (nd.distance_transform_edt(found)>3)
    xx,zz=np.meshgrid(np.arange(N),np.arange(N)); score=np.full((N,N),-1e6); heading=np.zeros_like(score)
    for dx,dz,h in [(0,-1,0),(1,0,np.pi/2),(0,1,np.pi),(-1,0,-np.pi/2)]:
        s=viable.astype(float)*45
        for n in range(1,29):
            p=np.roll(clear,(-dz*n,-dx*n),(0,1)); s+=p*(1.25 if n<12 else .65)
            p=np.roll(block,(-dz*n,-dx*n),(0,1)); s-=p*(4 if n<9 else .9)
        s-=np.hypot(xx-N/2,zz-N/2)*.032
        s[:30]=-1e6;s[-30:]=-1e6;s[:,:30]=-1e6;s[:,-30:]=-1e6
        sel=s>score;score[sel]=s[sel];heading[sel]=h
    z,x=np.unravel_index(np.argmax(score),score.shape)
    out=ROOT/'www/data'/id; out.mkdir(parents=True,exist_ok=True)
    np.clip(np.rint(ground*100),-32768,32767).astype('<i2').tofile(out/'ground.bin')
    (block.astype('u1')+2*drive.astype('u1')+4*water.astype('u1')).tofile(out/'surface.bin')
    rgb=lambda key: np.array(list(bytes.fromhex(palette[key])),dtype=float)
    image=np.tile(rgb(2 if id=='oldham3d' else 0),(N,N,1))
    if id=='oldham3d':
        for k in [8,9,14,5,7,6,4,3,15]:image[np.isfinite(hi[k])]=rgb(k)
    else:
        image[water]=[42,86,107];image[block]=[170,155,137];image[drive]=[98,106,112]
    dd, dx=np.gradient(ground); shade=np.clip(1+.09*(dd+dx),.68,1.3)
    Image.fromarray(np.uint8(np.clip(image*shade[...,None],0,255))).resize((512,512)).save(out/'map.jpg',quality=88,optimize=True)
    mesh=[]
    with (out/'mesh.bin').open('wb') as stream:
        for k,v,f in objs:
            ctr=v[f].mean(1)
            cid=(np.floor((ctr[:,0]+w/2)/104).astype(int)*64+np.floor((ctr[:,2]+d/2)/104).astype(int))%4096
            mat=np.full(len(f),k) if k else colors(v,f,ground,w,d)
            ids=cid*32+mat
            order=np.argsort(ids); key, starts=np.unique(ids[order],return_index=True)
            for k2,sub in zip(key,np.split(f[order],starts[1:])):
                used, ix=np.unique(sub.ravel(),return_inverse=True)
                vp=v[used]; box=np.r_[vp.min(0),vp.max(0)]
                mesh.append(dict(off=stream.tell(),v=len(vp),i=len(ix),color=palette[int(k2%32)],bounds=box.round(3).tolist(),small=int(k2%32) in [5,7,9,10,11,12,13,15] if id=='oldham3d' else False))
                stream.write(vp.astype('<f4').tobytes());stream.write(ix.astype('<u4').tobytes())
    man=dict(id=id,w=w,d=d,n=N,waterY=water_y,spawn=dict(x=(float(x)+.5)/N*w-w/2,z=(float(z)+.5)/N*d-d/2,heading=float(heading[z,x])),mesh=mesh)
    (out/'manifest.json').write_text(json.dumps(man,separators=(',',':')))
    print(id, len(mesh), sum(m['i'] for m in mesh)//3, man['spawn'], 'spawn mask',int(block[z,x]),int(drive[z,x]),'ground',ground[z,x],flush=True)

def main():
    p=argparse.ArgumentParser();p.add_argument('oldham');p.add_argument('sanfrancisco');a=p.parse_args()
    with tempfile.TemporaryDirectory() as tmp:
        so=P.Path(tmp)/'raster.so';subprocess.run(['g++','-O3','-shared','-fPIC',str(ROOT/'tools/raster.cpp'),'-o',str(so)],check=True)
        lib=C.CDLL(str(so));p32=np.ctypeslib.ndpointer(np.float32,flags='C_CONTIGUOUS');u32=np.ctypeslib.ndpointer(np.uint32,flags='C_CONTIGUOUS')
        lib.raster.argtypes=[C.c_int,C.c_float,C.c_float,p32,u32,C.c_int,p32,p32];lib.raster.restype=None
        build(a.oldham,'oldham3d',old,lib);build(a.sanfrancisco,'sanfrancisco',sf,lib)
if __name__=='__main__':main()
