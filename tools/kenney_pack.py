#!/usr/bin/env python3
"""Bake selected Kenney OBJ palette UVs to vertex colors. Local ZIPs only."""
import argparse, io, json
from pathlib import Path
from zipfile import ZipFile
from PIL import Image
PACKS = {
    'car-kit': ('race','sedan-sports','suv','hatchback-sports'),
    'city-kit-roads': ('light-square','construction-barrier','traffic-light'),
    'city-kit-suburban': ('tree-large','tree-small','building-type-a','building-type-m','building-type-q'),
    'city-kit-commercial': ('building-a','building-f','building-j','building-skyscraper-a','building-skyscraper-c','building-skyscraper-e','low-detail-building-a','low-detail-building-f','low-detail-building-j','low-detail-building-wide-a'),
}

def pack_model(data, im):
    v=[]; uv=[]; mesh={}; name='body'
    for line in data.splitlines():
        cols=line.split()
        if not cols:continue
        key=cols[0]
        if key=='v':v.append(tuple(float(a) for a in cols[1:4]))
        if key=='vt':uv.append(tuple(float(a) for a in cols[1:3]))
        if key=='g':name=cols[1]
        if key=='f':
            f=[tuple(int(c)-1 for c in t.split('/')[:2]) for t in cols[1:]]
            buf=mesh.setdefault(name,{'p':[],'c':[]})
            for i in range(1,len(f)-1):
                for vi,ui in (f[0],f[i],f[i+1]):
                    u,w=uv[ui]
                    x=min(im.width-1,max(0,int(u*im.width)));y=min(im.height-1,max(0,int((1-w)*im.height)))
                    buf['p'].extend(round(a,4) for a in v[vi]);buf['c'].extend(im.getpixel((x,y)))
    return mesh

def main():
    p=argparse.ArgumentParser();p.add_argument('packs',type=Path);a=p.parse_args();assets={}
    out=Path(__file__).resolve().parents[1]/'www';dest=out/'credits';dest.mkdir(exist_ok=True)
    for pack,models in PACKS.items():
        with ZipFile(a.packs/(pack+'.zip')) as z:
            notice=z.read('License.txt'); assert b'CC0' in notice and b'Kenney' in notice
            (dest/(pack+'-license.txt')).write_bytes(notice)
            base='Models/OBJ format/'; im=Image.open(io.BytesIO(z.read(base+'Textures/colormap.png'))).convert('RGB')
            for m in models:
                assets[m]=pack_model(z.read(base+m+'.obj').decode(),im)
    (out/'js/kenney-models.js').write_text('window.KenneyModels='+json.dumps(assets,separators=(',',':'))+';\n')
    print('Packed',len(assets),'Kenney models')
if __name__=='__main__':main()
