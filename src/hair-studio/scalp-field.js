import {smooth} from '../math/mesh.js'

export const earColliders=[[-.079,1.588,.002,.016,.035,.022],[.079,1.588,.002,.016,.035,.022]]

// Outside radius of the fitted skin in portrait coordinates. A small polar
// texture lets every follower check the skin after its guide displacement.
// Rasterize triangles, not just the roots, to cover the sparse crown.
const w=160,h=96,turn=2*Math.PI
export const scalpOrigin=[0,1.61,.01]
const unit=.2/255

const earSpread=3

// A texel influences all four bilinear footprints that meet there. Require
// the whole 3×3 neighbourhood, plus the same support all the way to the
// measured ridge. Empty angular cells cannot connect separate skin patches.
function connected(surface,x,y,u,v){
  const left=Math.min(x,u)-1,right=Math.max(x,u)+1
  const bottom=Math.min(y,v)-1,top=Math.max(y,v)+1
  for(let j=bottom;j<=top;j++)
    for(let i=left;i<=right;i++)if(!surface[j*w+i])return false
  return true
}

// Measure each side independently. Only reverse the padding within the
// same three-cell footprint used by the conservative ear collision field.
function upperEar(surface){
  const mask=new Uint8Array(w*h)
  const width=Math.ceil(w*.43/turn)
  const low=Math.floor(h*.42),high=Math.ceil(h*.62)
  for(const side of [-1,1]){
    const start=w*(.5+.25*side)-width
    const rim=new Int32Array(2*width+1).fill(-1)
    for(let i=0;i<rim.length;i++){
      for(let j=high;j>=low;j--){
        const k=j*w+start+i
        // A sharp rise moving down the side, beyond radius quantisation.
        if(surface[k+w]&&(surface[k]>surface[k+w]+2||
           (surface[k+2*w]&&surface[k+3*w]&&surface[k]>surface[k+3*w]+4))){
          rim[i]=j
          break
        }
      }
    }
    for(let i=1;i<rim.length-1;i++){
      const x=start+i,first=Math.max(0,i-earSpread),last=Math.min(rim.length-1,i+earSpread)
      let top=-1
      // Protect the adjacent column, then follow the sloping ear edge.
      for(let t=first;t<=last;t++)
        top=Math.max(top,rim[t]-1.5*Math.max(0,Math.abs(t-i)-1))
      if(top<0)continue
      for(let j=Math.floor(top)+1;j<=high;j++){
        for(let t=first;t<=last;t++){
          if(Math.abs(j-rim[t])>earSpread||!connected(surface,x,j,start+t,rim[t]))continue
          const fade=smooth(.42,.46,j/h)*(1-smooth(.58,.62,j/h))
          mask[j*w+x]=Math.round(255*fade*smooth(0,1,j-top))
          break
        }
      }
    }
  }
  return mask
}

export function scalpField(body,head){
  const p=head?.anchor??body.anchor,t=body.triangles
  const coordinates=new Float32Array(Math.min(p.length,24049*3))
  for(let i=0;i<coordinates.length;i+=3){
    const x=p[i],y=p[i+1]-scalpOrigin[1],z=p[i+2]-scalpOrigin[2]
    coordinates[i]=w*(.5+Math.atan2(x,z)/turn)-.5
    coordinates[i+1]=h*(.5+Math.atan2(y,Math.hypot(x,z))/Math.PI)-.5
    coordinates[i+2]=Math.hypot(x,y,z)
  }
  const data=new Uint8Array(w*h),v=coordinates
  for(let i=0;i<t.length;i+=3){
    const a=t[i]*3,b=t[i+1]*3,c=t[i+2]*3
    if(Math.max(a,b,c)>=v.length||Math.max(p[a+1],p[b+1],p[c+1])<1.47)continue
    const x=v[a],y=v[a+1],dy=v[b+1]-y,ey=v[c+1]-y
    let dx=v[b]-x,ex=v[c]-x
    dx-=Math.round(dx/w)*w;ex-=Math.round(ex/w)*w
    const det=dx*ey-ex*dy
    if(Math.abs(det)<1e-8)continue
    for(let j=Math.max(0,Math.ceil(y+Math.min(0,dy,ey)));j<=Math.min(h-1,y+Math.max(0,dy,ey));j++){
      for(let k=Math.ceil(x+Math.min(0,dx,ex));k<=x+Math.max(0,dx,ex);k++){
        const u=((k-x)*ey-(j-y)*ex)/det,q=(dx*(j-y)-dy*(k-x))/det
        if(u<0||q<0||u+q>1)continue
        const r=(1-u-q)*v[a+2]+u*v[b+2]+q*v[c+2]
        const id=j*w+(k+w)%w
        data[id]=Math.max(data[id],Math.min(255,Math.ceil(r/unit)))
      }
    }
  }
  // Cap the pole where longitude is undefined. Leave the neck opening
  // alone, as the moving neck and shoulder contacts handle it.
  let crown=0
  for(let i=0;i<v.length;i+=3)crown=Math.max(crown,p[i+1]-scalpOrigin[1])
  const cap=Math.min(255,Math.ceil(crown/unit))
  for(let j=h-1;j>=h-5;j--)for(let i=j*w;i<(j+1)*w;i++)if(!data[i])data[i]=cap
  // Bridge narrow concavities around the ear rim. An edge between two
  // clear vertices can otherwise pass through the intervening ridge.
  const samples=data.slice()
  for(let j=1;j<h-1;j++)for(let i=0;i<w;i++){
    const k=j*w+i
    if(!samples[k])continue
    const azimuth=Math.abs(turn*((i+.5)/w-.5))
    const rim=Math.hypot((azimuth-Math.PI*.5)/.43,((j+.5)/h-.47)*5.5)
    const extra=Math.round(5*Math.max(0,1-rim*rim)**2)
    const spread=rim<1?earSpread:1
    for(let dy=-spread;dy<=spread;dy++)for(let dx=-spread;dx<=spread;dx++){
      const near=samples[(j+dy)*w+(i+w+dx)%w]
      const falloff=Math.max(Math.abs(dx),Math.abs(dy))
      if(near>data[k]+falloff)data[k]=near-falloff
    }
    data[k]=Math.min(255,data[k]+extra)
  }
  // Preserve the unpadded skin for fine short strands. Collision solvers,
  // baked contacts and serialized fields still use the conservative radius.
  return {...fromScalp(data),surface:samples,upperEar:upperEar(samples)}
}

// Below the jaw a grazing ray can hit the shoulder instead of the neck.
// Sample no lower than the last continuous ring of skull (about 52° down)
// and use its horizontal extent. Fade the correction over the last 14 mm
// where the dressed body field takes over. Keep the face radial.
const neckLatitude=-.91,neckCos=Math.cos(neckLatitude)

export function fromScalp(data){
  if(data.length!==w*h)throw Error('Invalid fitted scalp dimensions')
  function project(points,k,margin=.002){
    const x=points[k],y=points[k+1]-scalpOrigin[1],z=points[k+2]-scalpOrigin[2]
    const r2=x*x+y*y+z*z
    if(y<-.135||r2>.04||r2<1e-12)return
    const horizontal=Math.hypot(x,z)
    const neck=y<-.041&&horizontal>.0001
      ? smooth(.041,.067,-y)*(1-smooth(.3,.7,z/horizontal)*smooth(-.114,-.084,y))
      : 0
    const latitude=Math.atan2(y,horizontal)
    const angle=latitude+neck*Math.max(0,neckLatitude-latitude)
    // Match the shader's pole convention when float32 rounds the origin.
    const u=w*(.5+Math.atan2(x,z+1e-7)/turn)-.5
    const q=Math.min(h-1,Math.max(0,h*(.5+angle/Math.PI)-.5))
    const a=(Math.floor(u)+w)%w,b=(a+1)%w,m=Math.floor(q)*w,n=Math.min(m+w,(h-1)*w)
    const s=u-Math.floor(u),f=q-Math.floor(q)
    const skin=((data[m+a]*(1-s)+data[m+b]*s)*(1-f)+(data[n+a]*(1-s)+data[n+b]*s)*f)*unit
    const radius=skin+margin
    if(!neck&&r2>=radius*radius)return
    const len=Math.sqrt(r2)
    const radial=(1-neck)*Math.max(0,radius/len-1)
    const side=neck?smooth(-.135,-.121,y)*Math.max(0,(skin*Math.max(neckCos,horizontal/len)+margin)/horizontal-1):0
    if(!radial&&!side)return
    const scale=1+radial+neck*side
    points[k]=x*scale;points[k+1]=y*(1+radial)+scalpOrigin[1];points[k+2]=z*scale+scalpOrigin[2]
  }
  return {data,w,h,project}
}

// Strands, lock cards and the game player use the same single texture query
// as the CPU. Replace only the outward push, preserving cuff compression.
export const scalpProjectionGLSL=`
vec3 projectScalp(vec3 p,vec3 r,float len,float margin){
  float horizontal=length(r.xz);
  float neck=0.;
  if(r.y<-.041&&horizontal>.0001){
    float face=smoothstep(.3,.7,r.z/horizontal)*smoothstep(-.114,-.084,r.y);
    neck=smoothstep(.041,.067,-r.y)*(1.-face);
  }
  float latitude=atan(r.y,horizontal);
  float angle=mix(latitude,max(latitude,${neckLatitude}),neck);
  vec2 uv=vec2(.5+atan(r.x,r.z+.0000001)/6.2831853,.5+angle/3.14159265);
  vec3 contact=textureLod(skinRadius,uv,0.).rgb;
  vec2 radii=.2*contact.rg;
  float skin=radii.r;
  #if defined(SHORT_STRAND_CONTACT) && defined(FINE_STRANDS)
  // Only short fitted strands may use the closer scalp. The original
  // envelope still protects the ear, long locks, flyaways and headwear.
  if(radii.g>0.&&hairCover.w<=0.&&fiberLength<.090){
    float temple=smoothstep(.014,.019,r.z)*(1.-smoothstep(.036,.047,r.z))
                *smoothstep(-.031,-.021,r.y)*(1.-smoothstep(.017,.032,r.y))
                *smoothstep(.043,.058,abs(r.x));
    float shortLock=1.-smoothstep(.065,.090,fiberLength);
    float close=(1.-smoothstep(-.0052,-.0008,len-radii.g))*shortLock;
    // Above the fitted rim the coarse shell can stand far off the head.
    // Use the rounded-up surface plus a small guard only where padded.
    float raised=smoothstep(.0015,.0035,radii.r-radii.g);
    float scalp=contact.b*raised*shortLock*(1.-smoothstep(.0005,.003,len-radii.g));
    skin=mix(skin,radii.g+.00045-margin,scalp);
    // A dense underlayer can sit one fibre radius above the rounded-up
    // surface. Remove the generic extra margin only in that underlayer.
    skin=mix(skin,radii.g+.00008-margin,temple*close);
  }
  #endif
  vec3 fitted=fitToScalp(p,r,len,skin+margin);
  if(neck==0.)return fitted;
  float radial=max(0.,(skin+margin)/len-1.);
  float radius=skin*max(${neckCos},horizontal/len)+margin;
  float side=smoothstep(-.135,-.121,r.y)*max(0.,radius/horizontal-1.);
  return fitted+neck*(vec3(r.x,0.,r.z)*side-r*radial);
}
`
