const assert=require('node:assert/strict');
const fs=require('node:fs');
const {make}=require('../www/js/road-nav');
const path=__dirname+'/../www/data/oldham3d/';
const {n,w,d,spawn}=JSON.parse(fs.readFileSync(path+'manifest.json'));
const f=fs.readFileSync(path+'surface.bin'), roads=fs.readFileSync(path+'roads.bin');
const h=fs.readFileSync(path+'ground.bin');
const nav=make(roads,n,w,d);
const idx=(x,z)=>Math.floor((z/d+.5)*n)*n+Math.floor((x/w+.5)*n);
let max=0,maxStep=0,targets=0;
for(let t=-10;t<=120;t+=2){
  const i=idx(spawn.x+Math.sin(spawn.heading)*t,spawn.z-Math.cos(spawn.heading)*t);
  assert.equal(f[i]&7,2,`blocked spawn approach at ${t}m`);
  assert(roads[i]>=34,`spawn route too narrow at ${t}m`);
  if(t>-10)maxStep=Math.max(maxStep,Math.abs(h.readInt16LE(i*2)-max));max=h.readInt16LE(i*2);
}
assert(maxStep<45,'sharp step at spawn');
for(const [dx,dz] of [[45,110],[-120,150],[-350,5],[100,-240],[250,30],[20,310],[420,-60],[-225,125]]){
  const a=nav.snap(spawn.x,spawn.z),b=nav.snap(spawn.x+dx,spawn.z+dz),path=nav.find(a,b);
  if(!path)continue;
  assert(path.length>1);targets++;
  for(let j=1;j<path.length;j++)assert(nav.segmentClear(path[j-1],path[j]),`road route left asphalt: ${dx}/${dz}`);
}
assert(targets>=6,`did not route to six representative targets (${targets})`);
const tiny=Uint8Array.from([0,30,0,30,0,0,0,0,0]), toy=make(tiny,3,6,6);
assert.equal(toy.find(toy.snap(0,-2,1),toy.snap(-2,0,1)),null,'diagonal route must not clip corner');
console.log(`Oldham: 130 m of clear spawn approach, ${maxStep} cm max step at sampled positions, ${targets} connected road-only routes, diagonal corner blocked`);
