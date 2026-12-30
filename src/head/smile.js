import {cheekSites} from './symmetry.js'
import {HEAD} from './archive.js'

// Corrective in the welded template's millimetre frame. Cache the weights
// on rest skin so the fold travels with each cheek as the rig moves.
export function smileCorrective(db,anchor){
  const pulls=['mouthCornerPullL','mouthCornerPullR'].map(id=>db.raw.indexOf(id))
  const sides=[[],[]]
  const bell=x=>Math.exp(-x*x)
  for(let i=0;i<3*HEAD;i+=3){
    const X=1000*anchor[i],x=Math.abs(X),y=1000*anchor[i+1]-1600,z=1000*anchor[i+2]
    if(x<12||x>61||y< -82||y> -14||z<80||db.mask[i/3]<.99)continue
    // Curve from the alar base to the outside of the commissure.
    // Stop short of the lip seal, roll the compressed tissue up and out.
    const t=Math.max(0,Math.min(1,(-y-34)/33))
    const d=x-(18.5+19*t-5*t*t)
    const skin=bell((z-116+6*t)/13)
    const fold=skin*bell(d/(3.1+1.2*t))*bell((y+53)/14)
    const pad=skin*bell((d-7)/8)*bell((y+45)/16)
    if(fold+pad<.001)continue
    sides[X>0?0:1].push(i,Math.sign(X)*.32*pad,.93*pad,.98*pad-1.27*fold)
  }
  return (p,raw,amount)=>{
    const strength=Math.max(0,Math.min(100,Number(amount)||0))*.00001
    if(strength)for(let side=0;side<2;side++){
      const w=strength*raw[pulls[side]]
      if(!w)continue
      const a=sides[side]
      for(let j=0;j<a.length;j+=4){
        const i=a[j]
        p[i]+=w*a[j+1];p[i+1]+=w*a[j+2];p[i+2]+=w*a[j+3]
      }
    }
    return p
  }
}

// Bind the crease and cheek pad to each side of the fitted neutral face.
// Their positions move with wide/narrow mouths and shifted cheekbones.
// The cheek slides up and out over the fold, which deepens as the two
// actions coincide. Leave the commissure itself to the lip contact solve.
export function cheekCorrective(rest,mirror){
  const bell=x=>Math.exp(-x*x)
  const smooth=x=>{
    const t=Math.min(1,Math.max(0,x))
    return t*t*(3-2*t)
  }
  const patches=[]
  for(const sign of [1,-1]){
    const point=id=>3*(sign>0?id:mirror?.[id])
    const [nose,corner,cheek]=cheekSites.map(point)
    const x0=sign*rest[nose],x1=sign*rest[corner]
    const y0=rest[nose+1],y1=rest[corner+1],height=y0-y1
    if(!(height>.008&&height<.07&&x1>.008&&x1<.06&&x0>0))continue
    const width=Math.max(.8,Math.min(1.3,x1/.025))
    const points=[]
    for(let i=0;i<Math.min(3*HEAD,rest.length);i+=3){
      const x=sign*rest[i],y=rest[i+1],z=rest[i+2]
      if(x<x0-.007||x>x1+.04||y<y1-.01||y>rest[cheek+1])continue
      const t=(y0-y)/height,u=Math.min(1,Math.max(0,t))
      const depth=rest[nose+2]+(rest[corner+2]-rest[nose+2])*u
      if(Math.abs(z-depth)>.04)continue
      const d=(x-(x0+(x1-x0)*u+.005*width*(1+u)))/width
      const surface=bell((z-depth+.007)/.014)*smooth((rest[cheek+1]-y)/.012)*
        smooth((y-y1+.01)/.012)*smooth((x-x1-.001)/.009+(.85-t))*smooth((x-x0)/.006)
      const fold=surface*bell(d/.004)*bell((t-.47)/.41)
      const pad=surface*bell((d-.008)/.011)*bell((t-.2)/.55)
      if(fold+pad>.0001)points.push(i,pad,fold)
    }
    patches.push({sign,points,side:sign>0?'L':'R'})
  }
  return (p,actions)=>{
    for(const {sign,points,side} of patches){
      const smile=actions['smile'+side],lift=actions['cheek'+side]
      const squeeze=actions['squeeze'+side]
      const rise=.52*smile+.4*lift+.2*smile*lift+.1*lift*squeeze
      if(!rise)continue
      const foldDepth=smile*(.21+.29*smile+.25*lift)*(1-.3*actions.jawOpen)
      for(let j=0;j<points.length;j+=3){
        const i=points[j],pad=rise*points[j+1]
        p[i]+=sign*.00029*pad
        p[i+1]+=.00086*pad
        p[i+2]+=.00078*pad-.001*foldDepth*points[j+2]
      }
    }
    return p
  }
}
