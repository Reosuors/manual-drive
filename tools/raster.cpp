#include <algorithm>
#include <cmath>
#include <cstdint>
extern "C" void raster(int n, float w, float d, const float *v, const uint32_t *ix, int count, float *hi, float *lo) {
 for (int i=0;i<count;i++) {
  auto a=v+3*ix[3*i], b=v+3*ix[3*i+1], c=v+3*ix[3*i+2];
  float x0=a[0]/w*n+n*.5f-.5f, z0=a[2]/d*n+n*.5f-.5f;
  float x1=b[0]/w*n+n*.5f-.5f, z1=b[2]/d*n+n*.5f-.5f;
  float x2=c[0]/w*n+n*.5f-.5f, z2=c[2]/d*n+n*.5f-.5f;
  float den=(z1-z2)*(x0-x2)+(x2-x1)*(z0-z2);
  if(std::abs(den)<1e-5f)continue;
  int xa=std::max(0,(int)std::ceil(std::min({x0,x1,x2}))), xb=std::min(n-1,(int)std::floor(std::max({x0,x1,x2})));
  int za=std::max(0,(int)std::ceil(std::min({z0,z1,z2}))), zb=std::min(n-1,(int)std::floor(std::max({z0,z1,z2})));
  for(int z=za;z<=zb;z++)for(int x=xa;x<=xb;x++){
   float p=((z1-z2)*(x-x2)+(x2-x1)*(z-z2))/den;
   float q=((z2-z0)*(x-x2)+(x0-x2)*(z-z2))/den, r=1-p-q;
   if(p<-.0001f||q<-.0001f||r<-.0001f)continue;
   float h=p*a[1]+q*b[1]+r*c[1]; int j=z*n+x;
   if(h>hi[j])hi[j]=h;
   if(h<lo[j])lo[j]=h;
  }
 }
}
