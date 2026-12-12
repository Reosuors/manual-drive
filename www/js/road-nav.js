/* Road-only route search for the Oldham simulation. No DOM/WebGL dependencies. */
(function(g){
  'use strict';
  const dirs=[[-1,0],[1,0],[0,-1],[0,1],[-1,-1],[1,-1],[-1,1],[1,1]];
  function make(roads,n,w,d){
    const dx=w/n,dz=d/n, index=(x,z)=>z*n+x, valid=(x,z)=>x>=0&&z>=0&&x<n&&z<n;
    const coord=i=>({x:(i%n+.5)*dx-w/2,z:((i/n|0)+.5)*dz-d/2});
    const cell=(x,z)=>[Math.floor((x+w/2)/dx),Math.floor((z+d/2)/dz)];
    const road=(x,z)=>{const [a,b]=cell(x,z);return valid(a,b)?roads[index(a,b)]:0;};
    function snap(x,z,max=60){
      const [a,b]=cell(x,z), rx=Math.ceil(max/dx),rz=Math.ceil(max/dz);
      let best=-1,dist=max;
      for(let iz=Math.max(0,b-rz);iz<=Math.min(n-1,b+rz);iz++)for(let ix=Math.max(0,a-rx);ix<=Math.min(n-1,a+rx);ix++){
        const i=index(ix,iz); if(roads[i]<18)continue;
        const p=coord(i), err=Math.hypot(x-p.x,z-p.z)+(roads[i]>=38?0:1.2);
        if(err<dist){best=i;dist=err;}
      }
      return best===-1?null:Object.assign(coord(best),{i:best});
    }
    function segmentClear(a,b,min=1){
      const steps=Math.max(1,Math.ceil(Math.hypot(b.x-a.x,b.z-a.z)/(.36*Math.min(dx,dz))));
      for(let i=0;i<=steps;i++){const t=i/steps;if(road(a.x+(b.x-a.x)*t,a.z+(b.z-a.z)*t)<min)return false;}
      return true;
    }
    const gscore=new Float32Array(n*n), came=new Int32Array(n*n), stamp=new Uint32Array(n*n), closed=new Uint32Array(n*n);
    let phase=0;
    function find(s,t){
      if(!s||!t)return null;
      if(segmentClear(s,t,30))return [s,t];
      if(++phase>=4294967295){stamp.fill(0);closed.fill(0);phase=1;}
      const nodes=[],f=[];
      const tx=t.i%n,tz=t.i/n|0;
      function push(i,c){let k=nodes.length;while(k){const p=k-1>>1;if(f[p]<=c)break;nodes[k]=nodes[p];f[k]=f[p];k=p;}nodes[k]=i;f[k]=c;}
      function pop(){const top=nodes[0],i=nodes.pop(),c=f.pop();if(nodes.length){let k=0;while(k*2+1<nodes.length){let p=k*2+1;if(p+1<nodes.length&&f[p+1]<f[p])p++;if(f[p]>=c)break;nodes[k]=nodes[p];f[k]=f[p];k=p;}nodes[k]=i;f[k]=c;}return top;}
      push(s.i,0);stamp[s.i]=phase;gscore[s.i]=0;came[s.i]=-1;
      while(nodes.length){
        const i=pop(), x=i%n,z=i/n|0;
        if(closed[i]===phase)continue;
        if(i===t.i){
          const chain=[];let q=i;while(q!==-1){chain.push(coord(q));q=came[q];}chain.reverse();
          const points=[chain[0]];
          for(let a=0;a<chain.length-1;){
            let b=Math.min(a+20,chain.length-1);
            while(b>a+1&&!segmentClear(chain[a],chain[b],23))b--;
            points.push(chain[b]);a=b;
          }
          return points;
        }
        closed[i]=phase;
        for(const [ox,oz] of dirs){
          const x1=x+ox,z1=z+oz;if(!valid(x1,z1))continue;
          const j=index(x1,z1);if(!roads[j]||closed[j]===phase)continue;
          if(ox&&oz&&(!roads[index(x1,z)]||!roads[index(x,z1)]))continue;
          const step=Math.hypot(ox*dx,oz*dz), cost=gscore[i]+step*(1+Math.max(0,57-roads[j])*.010);
          if(stamp[j]!==phase||cost<gscore[j]){stamp[j]=phase;came[j]=i;gscore[j]=cost;push(j,cost+Math.hypot((x1-tx)*dx,(z1-tz)*dz));}
        }
      }
      return null;
    }
    return {snap,find,road,segmentClear};
  }
  if(typeof module!=='undefined')module.exports={make};else g.DriveRoads={make};
})(typeof window!=='undefined'?window:globalThis);
