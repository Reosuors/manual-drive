/* The car and prop meshes are Kenney CC0 models. See credits/ for sources. */
(function(g){
  'use strict';
  const T=g.THREE, src=g.KenneyModels, cache=new Map();
  const mat=new T.MeshStandardMaterial({vertexColors:true,roughness:.66,metalness:.14});
  const cars={
    race:{en:'Formula R',ar:'فورمولا R',sub:'Open-wheel racer',subAr:'سيارة سباق',model:'race',torque:1.35,mass:980,grip:10.7,color:0xefb942},
    sprint:{en:'Sprint GT',ar:'سبرنت GT',sub:'Sport sedan',subAr:'سيدان رياضية',model:'sedan-sports',torque:1.08,mass:1340,grip:9.9,color:0x2bd0b3},
    trail:{en:'Trail XR',ar:'تريل XR',sub:'Off-road SUV',subAr:'دفع رباعي',model:'suv',torque:1.05,mass:1820,grip:8.5,color:0xf3a757},
    metro:{en:'Metro RS',ar:'مترو RS',sub:'Hot hatch',subAr:'هاتشباك رياضية',model:'hatchback-sports',torque:.88,mass:1120,grip:9.4,color:0x79a9f6}
  };
  const linear=Array.from({length:256},(_,i)=>{const c=i/255;return c<.04045?c/12.92:Math.pow((c+.055)/1.055,2.4);});
  function geometry(pos,col){
    const geo=new T.BufferGeometry(); geo.setAttribute('position',new T.Float32BufferAttribute(pos,3));
    geo.setAttribute('color',new T.Float32BufferAttribute(col.map(c=>linear[c]),3));
    geo.computeVertexNormals();geo.computeBoundingBox();return geo;
  }
  function whole(name){
    if(cache.has(name))return cache.get(name);
    const pos=[],col=[];
    for(const item of Object.values(src[name])){for(const p of item.p)pos.push(p);for(const c of item.c)col.push(c);}
    const geo=geometry(pos,col);cache.set(name,geo);return geo;
  }
  function make(id){
    const p=cars[id], root=new T.Group(), wheels={}, names={'wheel-front-left':'FL','wheel-front-right':'FR','wheel-back-left':'RL','wheel-back-right':'RR'};
    const total=whole(p.model).boundingBox,size=total.getSize(new T.Vector3()),mid=total.getCenter(new T.Vector3());
    const sx=1.93/size.x, sy=id==='race'?1.38:id==='trail'?1.53:1.37, sz=(id==='metro'?3.93:4.28)/size.z;
    for(const [name,item] of Object.entries(src[p.model])){
      const tr=item.p.map((v,i)=>i%3===0?(v-mid.x)*sx : i%3===1?(v-total.min.y)*sy:(v-mid.z)*sz);
      const geo=geometry(tr,item.c), m=new T.Mesh(geo,mat);m.castShadow=true;
      if(names[name]){
        const center=geo.boundingBox.getCenter(new T.Vector3());geo.translate(-center.x,-center.y,-center.z);
        const steer=new T.Group(),spin=new T.Group();steer.position.copy(center);spin.add(m);steer.add(spin);root.add(steer);
        wheels[names[name]]={steer,spin,centre:center.toArray()};
      } else root.add(m);
    }
    return {root,wheels};
  }
  g.DriveGarage={cars,make,whole,mat};
})(window);
