/* Fictional coastal city, built from original terrain and Kenney geometry. */
(function(g){
 'use strict';
 const T=g.THREE;
 g.buildCoastal=function(group,man,ground,sample){
   const chunks=new Map(), c=new T.Color(), mixing=new T.Color(), tile=120, div=20;
   function chunk(x,z){const ix=Math.floor((x+man.w/2)/tile),iz=Math.floor((z+man.d/2)/tile), key=ix+':'+iz;
     if(!chunks.has(key)){const ch=new T.Group();ch.userData.x=-man.w/2+(ix+.5)*tile;ch.userData.z=-man.d/2+(iz+.5)*tile;group.add(ch);chunks.set(key,ch);}return chunks.get(key);}
   const roadMat=new T.MeshStandardMaterial({color:0x343b46,roughness:.90});
   const stripeMat=new T.MeshStandardMaterial({color:0xe8bb62,roughness:.86});
   const groundMat=new T.MeshStandardMaterial({vertexColors:true,roughness:1});
   const n=Math.ceil(man.w/tile),m=Math.ceil(man.d/tile), cells=div+1;
   for(let iz=0;iz<m;iz++)for(let ix=0;ix<n;ix++){
     const x0=ix*tile-man.w/2,z0=iz*tile-man.d/2;
     const parent=chunk(x0+.01,z0+.01),p=[],colors=[],indices=[],road=[],stripe=[];
     for(let j=0;j<=div;j++)for(let i=0;i<=div;i++){
       const x=x0+tile*i/div,z=z0+tile*j/div,v=ground(x,z), flags=sample(x,z);
       p.push(x,v-.12,z);
       c.setHex((flags&4)?0x6c938e:0x668a66);
       if(v<5 && !(flags&4))c.lerp(mixing.setHex(0xbeb391),.45);
       c.multiplyScalar(.91+.11*Math.sin(x*.036+Math.cos(z*.038)));
       colors.push(c.r,c.g,c.b);
     }
     function quad(out,x,z,dx,dz,offset){
       const f=(a,b)=>[a,ground(a,b)+offset,b],A=f(x,z),B=f(x+dx,z),C=f(x,z+dz),D=f(x+dx,z+dz);
       out.push(...A,...C,...B,...B,...C,...D);
     }
     for(let j=0;j<div;j++)for(let i=0;i<div;i++){
       const a=j*cells+i,b=a+1,c1=a+cells,d=c1+1;indices.push(a,c1,b,b,c1,d);
       const x=x0+tile*i/div,z=z0+tile*j/div;
       const mid=sample(x+3,z+3);
       if(mid&2)quad(road,x,z,6,6,.08);
     }
     // Broken lane markers follow the original road grid and the bridge.
     for(let j=0;j<div;j++)for(let i=0;i<div;i++){
       const x=x0+6*i,z=z0+6*j;
       const vx=(x+36+48)%96, hx=(z+48)%96;
       if (Math.abs((z+48+960)%96-48)<.01 && (Math.round(x/6)%3===0) && sample(x+2,z)&2)quad(stripe,x,z-.12,3.1,.22,.12);
       if (Math.abs((x+36+48+960)%96-48)<.01 && (Math.round(z/6)%3===0) && sample(x,z+2)&2 && Math.abs(z)>9)quad(stripe,x-.12,z,.22,3.1,.12);
     }
     function mesh(p,material){const geo=new T.BufferGeometry();geo.setAttribute('position',new T.Float32BufferAttribute(p,3));const o=new T.Mesh(geo,material);o.receiveShadow=true;parent.add(o);return geo;}
     const geo=mesh(p,groundMat);geo.setIndex(indices);geo.setAttribute('color',new T.Float32BufferAttribute(colors,3));geo.computeVertexNormals();
     if(road.length)mesh(road,roadMat).computeVertexNormals();if(stripe.length)mesh(stripe,stripeMat).computeVertexNormals();
   }
   const buckets=new Map();
   for(const a of man.props){
     const [name,x,z,yaw,w,h,d,small]=a, ch=chunk(x,z), key=ch.id+':'+name;
     if(!buckets.has(key))buckets.set(key,{name,ch,small,props:[]});buckets.get(key).props.push(a);
   }
   const tmp=new T.Object3D();
   const simple={'building-a':'low-detail-building-a','building-f':'low-detail-building-f','building-j':'low-detail-building-j','building-skyscraper-a':'low-detail-building-wide-a','building-skyscraper-c':'low-detail-building-j','building-skyscraper-e':'low-detail-building-wide-a'};
   for(const {name,ch,small,props} of buckets.values()){
     const low=simple[name];
     function make(model,variant){
       const src=DriveGarage.whole(model), p=src.boundingBox, size=p.getSize(new T.Vector3()), center=p.getCenter(new T.Vector3());
       const instances=new T.InstancedMesh(src,DriveGarage.mat,props.length);
       props.forEach((a,i)=>{
         const [,x,z,yaw,w,h,d]=a;
         tmp.rotation.set(0,yaw,0);tmp.scale.set(w/size.x,h/size.y,d/size.z);
         const off=new T.Vector3(-center.x*tmp.scale.x,-p.min.y*tmp.scale.y,-center.z*tmp.scale.z).applyAxisAngle(new T.Vector3(0,1,0),yaw);
         tmp.position.set(x+off.x,ground(x,z)+off.y-.16,z+off.z);tmp.updateMatrix();instances.setMatrixAt(i,tmp.matrix);
       });
       instances.computeBoundingSphere();
       instances.userData.variant=variant;instances.userData.small=small;instances.userData.canCast=!small;instances.receiveShadow=true;ch.add(instances);
     }
     make(name,low?'high':null);if(low)make(low,'low');
   }
   const wave=new T.ShaderMaterial({uniforms:{time:{value:0}},vertexShader:`varying vec3 pos;void main(){pos=(modelMatrix*vec4(position,1.)).xyz;gl_Position=projectionMatrix*viewMatrix*vec4(pos,1.);}`,fragmentShader:`varying vec3 pos;uniform float time;void main(){float z=sin(pos.x*.11+pos.z*.15+time*.9)*.5+.5;float w=sin(pos.z*.32-pos.x*.087-time*.5)*.5+.5;vec3 a=mix(vec3(.13,.31,.47),vec3(.26,.51,.61),clamp((z+w)*.45,0.,1.));float dist=length(cameraPosition-pos),f=1.-exp(-dist*.0006);gl_FragColor=vec4(mix(a,vec3(.61,.72,.8),f),1.);}`});
   const water=new T.Mesh(new T.PlaneGeometry(man.w,man.d),wave);water.rotation.x=-Math.PI/2;water.position.y=-.65;group.add(water);
   // Distinct bridge silhouette, rails and continuous low-slope deck.
   const steel=new T.MeshStandardMaterial({color:0xf09b67,metalness:.34,roughness:.56});
   const rail=new T.MeshStandardMaterial({color:0xbba89c,roughness:.82});
   function box(parent,material,x,y,z,w,h,d){const b=new T.Mesh(new T.BoxGeometry(w,h,d),material);b.position.set(x,y,z);b.castShadow=true;b.receiveShadow=true;parent.add(b);return b;}
   for(let x=280;x<630;x+=16){const c=chunk(x,0);for(const z of [-8.7,8.7])box(c,rail,x,ground(x,0)+.68,z,16,.26,.31);}
   for(const x of [365,503]){
     const c=chunk(x,0),y=ground(x,0);
     for(const z of [-9,9])box(c,steel,x,y+13,z,3.4,34,3.4);
     box(c,steel,x,y+23,0,3,2.6,19);
   }
   return {chunks,animate:t=>wave.uniforms.time.value=t};
 };
})(window);
