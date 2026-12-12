/* Driveable Oldham ground, reconstructed from the separately printed 3MF layers. */
(function(g){
 'use strict';
 const T=g.THREE;
 const tile=100, count=20, step=tile/count;
 const hash=(x,z)=>{const f=Math.sin(x*123.13+z*93.77)*41215.13;return f-Math.floor(f);};
 g.buildOldham=function(man,group,chunks,texture,ground,sample,nav){
   const mat=new T.MeshStandardMaterial({map:texture,roughness:.94});
   mat.onBeforeCompile=shader=>{
     shader.vertexShader='varying vec2 groundCoord;\n'+shader.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\ngroundCoord=position.xz;');
     shader.fragmentShader='varying vec2 groundCoord;\n'+shader.fragmentShader.replace('#include <map_fragment>',`#include <map_fragment>
       float noise=fract(sin(dot(floor(groundCoord*13.0),vec2(12.9898,78.233)))*43758.5453);
       float amount=1.0-smoothstep(.025,.12,length(fwidth(groundCoord)));
       diffuseColor.rgb *= 1.0 + (noise-.5)*.15*amount;`);
   };
   const marking=new T.MeshStandardMaterial({color:0xccc5af,roughness:.91,side:T.DoubleSide});
   const tmp=new T.Object3D(), props={lamp:DriveGarage.whole('light-square'),tree:DriveGarage.whole('tree-small')};
   const w=man.w,d=man.d, span=count+1;
   const lane=(x,z)=>nav.road(x,z);
   for(let iz=0;iz<d/tile;iz++)for(let ix=0;ix<w/tile;ix++){
     const x0=-w/2+ix*tile,z0=-d/2+iz*tile;
     const p=[],uv=[],idx=[],marks=[];
     const ch=new T.Group();ch.userData.x=x0+tile*.5;ch.userData.z=z0+tile*.5;group.add(ch);chunks.set('surface:'+ix+':'+iz,ch);
     function at(x,z,up=0){return [x,ground(x,z)+up,z];}
     for(let j=0;j<=count;j++)for(let i=0;i<=count;i++){
       const x=x0+i*step,z=z0+j*step; p.push(...at(x,z));uv.push((x+w/2)/w,1-(z+d/2)/d);
       if(i<count&&j<count){const a=j*span+i;idx.push(a,a+span,a+1,a+1,a+span,a+span+1);}
     }
     function make(positions,material){const geo=new T.BufferGeometry();geo.setAttribute('position',new T.Float32BufferAttribute(positions,3));const o=new T.Mesh(geo,material);o.receiveShadow=true;ch.add(o);return geo;}
     const geo=make(p,mat);geo.setIndex(idx);geo.setAttribute('uv',new T.Float32BufferAttribute(uv,2));geo.computeVertexNormals();
     // Edged road markings: mark only clearly identified straight/wide road cells.
     for(let j=10;j<100;j+=10)for(let i=10;i<100;i+=10){
       const x=x0+i,z=z0+j,c=lane(x,z);if(c<65||c>105)continue;
       const nx=(lane(x+4,z)-lane(x-4,z)),nz=(lane(x,z+4)-lane(x,z-4));
       const fx=Math.abs(nx)<Math.abs(nz)?1:0,fz=1-fx;
       if(lane(x+4*fx,z+4*fz)<60||lane(x-4*fx,z-4*fz)<60||lane(x+10*fz,z+10*fx)>30||lane(x-10*fz,z-10*fx)>30)continue;
       const a=at(x-fx*1.9-fz*.14,z-fz*1.9-fx*.14,.05),b=at(x+fx*1.9-fz*.14,z+fz*1.9-fx*.14,.05),c1=at(x-fx*1.9+fz*.14,z-fz*1.9+fx*.14,.05),d1=at(x+fx*1.9+fz*.14,z+fz*1.9+fx*.14,.05);
       if(fx) marks.push(...a,...c1,...b,...b,...c1,...d1);else marks.push(...a,...b,...c1,...b,...d1,...c1);
     }
     // The starting arterial bends slightly. Find its paint line from the road
     // centre at each short segment; skip any interval that leaves asphalt.
     const h=man.spawn.heading, fx=Math.sin(h),fz=-Math.cos(h),rx=Math.cos(h),rz=Math.sin(h);
     function centre(dist){
       const ox=man.spawn.x+fx*dist,oz=man.spawn.z+fz*dist;
       let pick=null,best=-1;
       for(let s=-17;s<=17;s+=1){const x=ox+rx*s,z=oz+rz*s,v=lane(x,z)-Math.abs(s)*.55;if(v>best&&v>75){pick=[x,z];best=v;}}
       return pick;
     }
     for(let t=-24;t<210;t+=12){
       const a=centre(t),b=centre(t+3.2);if(!a||!b||Math.hypot(a[0]-b[0],a[1]-b[1])>5.4)continue;
       if(a[0]<x0||a[0]>=x0+tile||a[1]<z0||a[1]>=z0+tile)continue;
       const al=at(a[0]-rx*.13,a[1]-rz*.13,.063),ar=at(a[0]+rx*.13,a[1]+rz*.13,.063),bl=at(b[0]-rx*.13,b[1]-rz*.13,.063),br=at(b[0]+rx*.13,b[1]+rz*.13,.063);
       marks.push(...al,...ar,...bl,...bl,...ar,...br);
     }
     if(marks.length) make(marks,marking).computeVertexNormals();
     const points={lamp:[],tree:[]};
     for(let j=12;j<92;j+=20)for(let i=12;i<92;i+=20){
       const x=x0+i+hash(ix+i,iz+j)*7,z=z0+j+hash(ix-j,iz+i)*7;
       if(sample(x,z)&7)continue;
       const road4=[[x+5,z],[x-5,z],[x,z+5],[x,z-5]].some(([a,b])=>sample(a,b)&2);
       if(road4&&![[x+2,z],[x-2,z],[x,z+2],[x,z-2]].some(([a,b])=>sample(a,b)&7))points.lamp.push([x,z,5.4]);
       else if(hash(x,z)>.55&&![[x+8,z],[x-8,z],[x,z+8],[x,z-8]].some(([a,b])=>sample(a,b)&7))points.tree.push([x,z,3+hash(z,x)*3]);
     }
     for(const id of Object.keys(points))if(points[id].length){
       const mesh=new T.InstancedMesh(props[id],DriveGarage.mat,points[id].length);
       for(const [i,[x,z,s]] of points[id].entries()){tmp.position.set(x,ground(x,z),z);tmp.rotation.y=hash(x,z)*Math.PI*2;tmp.scale.setScalar(s);tmp.updateMatrix();mesh.setMatrixAt(i,tmp.matrix);}
       mesh.frustumCulled=false;mesh.userData.small=true;ch.add(mesh);
     }
   }
 };
})(window);
