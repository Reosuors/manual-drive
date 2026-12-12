/* Packed, offline city geometry. Identical simulation data at every quality. */
(function (global) {
  'use strict';
  const T = global.THREE, clamp = (v,a,b) => Math.min(b,Math.max(v,a));
  const get = async (url, type) => {
    const r = await fetch(url);
    if (!r.ok) throw new Error('HTTP ' + r.status + ': ' + url);
    return r[type]();
  };
  global.loadDriveWorld = async function(id, progress) {
    const path = 'data/' + id + '/', isOld = id === 'oldham3d', coastal=id==='coastal';
    const man = await get(path + 'manifest.json','json');
    progress(.10);
    let completed=0;
    const track = (task,weight) => task.then(x=>{completed+=weight;progress(.10+completed);return x;});
    const [mesh, groundBin, masks, mapImg, roads, tex] = await Promise.all([
      track(coastal?Promise.resolve(null):get(path+'mesh.bin','arrayBuffer'),.65), track(get(path+'ground.bin','arrayBuffer'),.08),
      track(get(path+'surface.bin','arrayBuffer'),.04), track(get(path+'map.jpg','blob'),.05),
      isOld?track(get(path+'roads.bin','arrayBuffer'),.035):null, isOld?track(new T.TextureLoader().loadAsync(path+'terrain.jpg'),.04):null]);
    const grid = new Int16Array(groundBin), mask = new Uint8Array(masks);
    const n=man.n, w=man.w, d=man.d;
    if (grid.length!==n*n || mask.length!==n*n) throw new Error('Invalid city grid');
    const refX = x => clamp((x/w+.5)*n-.5,0,n-1), refZ = z => clamp((z/d+.5)*n-.5,0,n-1);
    const sample = (x,z) => mask[Math.round(refZ(z))*n+Math.round(refX(x))];
    function groundHeight(x,z) {
      let fx=refX(x), fz=refZ(z), ax=Math.floor(fx), az=Math.floor(fz), bx=Math.min(ax+1,n-1), bz=Math.min(az+1,n-1);
      fx-=ax; fz-=az;
      return ((grid[az*n+ax]*(1-fx)+grid[az*n+bx]*fx)*(1-fz)+(grid[bz*n+ax]*(1-fx)+grid[bz*n+bx]*fx)*fz)/100;
    }
    const nav=isOld?DriveRoads.make(new Uint8Array(roads),n,w,d):null;
    const group = new T.Group(); group.visible=false;
    let chunks = new Map(), animate=null;
    const materials = new Map();
    const oldVisible=new Set(['b8a494','d7c9ab','a59481','bab29d']);
    for (const m of man.mesh || []) {
      if(isOld&&!oldVisible.has(m.color)) continue;
      if (!materials.has(m.color)) materials.set(m.color,new T.MeshStandardMaterial({color:'#'+m.color,side:T.DoubleSide,flatShading:isOld,roughness:.87,metalness:.02}));
      const geo=new T.BufferGeometry();
      geo.setAttribute('position',new T.BufferAttribute(new Float32Array(mesh,m.off,m.v*3),3));
      geo.setIndex(new T.BufferAttribute(new Uint32Array(mesh,m.off+m.v*12,m.i),1));
      if(!isOld) geo.computeVertexNormals();
      const b=m.bounds;
      geo.boundingSphere=new T.Sphere(new T.Vector3((b[0]+b[3])/2,(b[1]+b[4])/2,(b[2]+b[5])/2),Math.hypot(b[3]-b[0],b[4]-b[1],b[5]-b[2])/2);
      const o=new T.Mesh(geo,materials.get(m.color));
      o.userData.small=m.small; o.receiveShadow=true;
      o.userData.canCast= isOld ? m.color==='b8a494' || m.small : b[4]-b[1]>5;
      const cx=Math.floor(((b[0]+b[3])/2+w/2)/104), cz=Math.floor(((b[2]+b[5])/2+d/2)/104), key=cx+':'+cz;
      if(!chunks.has(key)){const chunk=new T.Group();chunk.userData.worldChunk=true;chunk.userData.x=(cx+.5)*104-w/2;chunk.userData.z=(cz+.5)*104-d/2;group.add(chunk);chunks.set(key,chunk);}
      chunks.get(key).add(o);
    }
    if(coastal){const state=buildCoastal(group,man,groundHeight,sample);chunks=state.chunks;animate=state.animate;}
    else if (isOld) { tex.colorSpace=T.SRGBColorSpace;buildOldham(man,group,chunks,tex,groundHeight,sample,nav); }
    const thumb = document.createElement('canvas');
    const bitmap = await createImageBitmap(mapImg);
    thumb.width = bitmap.width;thumb.height=bitmap.height;thumb.getContext('2d').drawImage(bitmap,0,0);bitmap.close();
    progress(1);
    const cols=n/4, rows=cols, heights=new Float32Array(cols*rows), surface=new Uint8Array(cols*rows);
    for(let z=0;z<rows;z++)for(let x=0;x<cols;x++){
      const at=(z*4+2)*n+x*4+2;
      heights[z*cols+x]=grid[at]/100; surface[z*cols+x]=mask[at];
    }
    return {id:isOld?'oldham':id, nameAr:isOld?'أولدهام':'تلال الساحل',nameEn:isOld?'Oldham':'Coastal Heights',
      extentW:w,extentD:d,group,thumb,chunks,animate,spawn:man.spawn,groundHeight,sample,nav, collidesAt:(x,z)=>!!(sample(x,z)&1),
      collide:true,waterY:null, route:{cols,rows,cellW:w/cols,cellD:d/rows, heights,surface,originX:-w/2,originZ:-d/2}};
  };
})(window);
