import {BufferGeometry,Float32BufferAttribute,Uint8BufferAttribute} from 'three'
import {clamp,smooth} from '../math/mesh.js'

// Small C1 transition at skin contact. A hard clamp here creates a ridge
// across the enamel and breaks the reflection of a continuous light source.
const lift=x=>x<-.08?0:x>.08?x:(x+.08)**2/.32

// Build a single closed shell. The cuticle is a bank on this same surface,
// with its outside edge below the skin, not an open flap around the plate.
// Work in millimetres until the final conversion to object coordinates.
export function fingerPlate({id,sign},{surface,local,tip,radius,contour},c){
  // Only a negative shared length trims short of the fingertip. Projects
  // saved with a negative adjustment on one finger alone keep their shape.
  // Ease negative offsets in over the first 2 mm of trim. Otherwise an
  // existing -4 mm adjustment jumps into effect at the first -0.1 mm step.
  const shared=c.fingerPlateEdge,adjust=c[id+'NailEdge']
  const length=shared+(shared<0&&adjust<0?adjust*Math.min(1,-shared/2):adjust)
  const trim=shared<0&&length<0
  const taper=clamp((c.fingerPlateTaper+c[id+'NailTaper'])*.01,0,1)
  // Fit the plate on the bed after measuring its growth axis. Narrowing
  // the skin as well would change finger width and rotate oblique beds.
  const widthScale=1+.01*(c[id+'NailShoulder']??0)
  const tilt=sign*Math.tan(c[id+'NailTilt']*Math.PI/180)
  const thick=(id==='thumb'?.54:.45)+c.fingerPlateThickness
  const fold=1+c.fingerPlateFold*.01
  // Move the cuticle along the actual skin without moving the distal tip.
  // Shift the widest section slightly with it to retain rounded shoulders.
  const reach=c[id+'NailRoot']??0
  const fitContour=c.fingerPlateContourFit>0&&contour
  const smoothThumb=fitContour&&id==='thumb'
  const pivot=fitContour?contour.lo+(contour.hi-contour.lo)*.45:tip*.45
  const center=pivot-.23*reach,base=(fitContour?contour.lo-.18:tip*.044)-reach
  // A trimmed edge still leaves a distal half beyond the widest section.
  const edge=trim?Math.max(length,Math.max(.55*tip,center+.2*tip)-tip):Math.max(0,length)
  const end=tip+edge
  // The folds, pale margin and contact fades belong to the distal end of the
  // plate. On a trimmed nail stretch them to finish at its own edge, without
  // moving the root, so the fold cannot wrap over a short free edge.
  const distal=edge<0?t=>t*(1+(tip/end-1)*smooth(.2,.55,t)):t=>t
  // Trimmed nails are cut straighter than the rounded extension.
  const squared=edge<0?Math.min(2,-.6*edge):0
  const N=fitContour?128:64
  const gapField=[],foldField=[],blend=[]
  const coords=[],vertices=[],uv=[],color=[],channels=[],enamel=[],skin=[]
  // Measure a gentle C-section on this bed. Projecting the whole nail
  // onto the skin would imprint the coarse triangles and hook the free tip.
  const cross=(t,half=.62)=>{
    const level=surface(0,tip*t)
    // A wide plate on a narrow finger may extend past one or both walls.
    for(let u=half;u>.05;u*=.65){
      const left=surface(-radius*u,tip*t),right=surface(radius*u,tip*t)
      if(!Number.isFinite(level+left+right))continue
      const rise=clamp((level-.5*(left+right))/(u*u),.10*radius,.48*radius)
      const lean=clamp((right-left)/(2*u),-.09*radius,.09*radius)
      return {level,rise,lean}
    }
    throw Error('No dorsal support for '+id+' fingernail')
  }
  const root=cross(.19),crown=cross(.52),start=surface(0,.24*tip),last=surface(0,.72*tip)
  const slope=clamp((last-start)/(.48*tip),-.09,.09)
  const bow=.0045+c.fingerPlateCurve*.00006
  const enamelClearance=.11+.03*smooth(22,65,c.fingerPlateArch)
  let extraRise=0,extraLean=0
  function sample(a,b){
    const t=b/tip
    const u=a/radius,dy=b-tip*.52
    const raw=surface(a,b)
    // The thumb has a wide, asymmetric pad: individual coarse skin facets
    // must not become raised steps in the reflective enamel.
    let h=raw
    if(smoothThumb&&Number.isFinite(raw)){
      let sum=4*raw,w=4
      for(const [x,y,k] of [[-.32,0,2],[.32,0,2],[0,-.32,2],[0,.32,2],[-.25,-.25,1],[-.25,.25,1],[.25,-.25,1],[.25,.25,1]]){
        const z=surface(a+x,b+y);if(Number.isFinite(z)){sum+=k*z;w+=k}
      }
      h=sum/w
    }
    const blend=smooth(.11,.52,t)
    const station=smooth(.44,.78,t)
    const arch=(root.rise+blend*(crown.rise-root.rise)+station*extraRise)*(1+c.fingerPlateArch*.007)
    // The folds restrain roll until the plate leaves the pad. Tilting
    // raises one shoulder without steering the tip or unseating the root.
    const roll=tilt*radius*(.12+.88*smooth(.64,1.15,distal(t)))
    const lean=root.lean+blend*(crown.lean-root.lean)+station*extraLean+roll
    // Limit longitudinal slope even on a long extension.
    const curve=bow*dy*dy*(dy<0?.55:1/(1+dy/(.48*tip)))
    const roof=crown.level+thick+slope*dy+lean*u-arch*u*u-curve
    return {a,t,u,h,roof}
  }
  // On a narrowing pad both shoulders can lose contact too early. Average
  // them to cancel user roll, then follow the last supported cross section
  // without changing the plate's center line or longitudinal slope.
  const left=sample(-.78*radius,.72*tip),right=sample(.78*radius,.72*tip)
  const residual=.5*(left.roof-left.h+right.roof-right.h)-thick
  if(Number.isFinite(residual)&&residual>.28){
    const distal=cross(.72,.78)
    const amount=smooth(.28,.46,residual)*smooth(65,22,c.fingerPlateArch)
    extraRise=amount*clamp(distal.rise-crown.rise,0,.09*radius)
    extraLean=amount*.55*(distal.lean-crown.lean)
  }
  const profile=[]
  for(let i=0;i<N;i++){
    const a=i*Math.PI*2/N,t=Math.sin(a),q=Math.cos(a)
    const b=center+t*(t<0?center-base:end-center)
    // Independently round the proximal crescent and taper the extension.
    const power=t<0?2.04:4.1-2.4*taper+squared
    const width=Math.sqrt(Math.max(0,1-Math.abs(t)**power))
    const narrow=t>0?1-.67*taper*t*t:1
    let dx=radius*widthScale*Math.sign(q)*width*narrow
    if(fitContour){
      // Sample the measured supported sidewall. Near the distal end preserve
      // the artist's original tip taper and physical free-edge length, and
      // blend away the measured mask rather than pinching at its last point.
      const transition=contour.lo+(contour.hi-contour.lo)*.82
      const at=Math.max(contour.lo+.015,Math.min(transition,b+reach+.10*(1-smooth(contour.lo,contour.lo+.7,b+reach))))
      const cut=contour.section(at)
      if(cut){
        const mid=.5*(cut[0]+cut[1]),half=.5*(cut[1]-cut[0])
        const proximal=smooth(0,.45,at-contour.lo)
        const start=smooth(transition,Math.max(transition+.01,end),b)
        const measured=mid+Math.sign(q)*(half*widthScale+.16*proximal)
        dx=measured+(dx-measured)*start
        // The cuticle converges to a single point at the proximal root.
        if(b<=base+.0001)dx=mid
      }
    }
    // Carry the same attachment through the entire edge bevel. Otherwise
    // a side where support ends within the bevel can crease back on itself.
    const {h,roof}=sample(dx,b)
    const seat=sample(.96*dx,center+.96*(b-center))
    profile.push([dx,b,smooth(2.2,.93,roof-h),seat.h-seat.roof])
  }
  if(smoothThumb){
    // Make the anatomical envelope convex, then round the sampled boundary.
    // This removes mask triangulation notches and prevents a folded sidewall.
    const pts=profile.map(p=>p.slice(0,2)).sort((a,b)=>a[0]-b[0]||a[1]-b[1])
    const turn=(a,b,c)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0])
    function half(points){const out=[];for(const p of points){while(out.length>1&&turn(out.at(-2),out.at(-1),p)<=0)out.pop();out.push(p)}return out}
    const hull=half(pts).slice(0,-1).concat(half([...pts].reverse()).slice(0,-1))
    const envelope=profile.map(([x,y],i)=>{
      const hits=[];for(let k=0;k<hull.length;k++){
        const a=hull[k],b=hull[(k+1)%hull.length],t=(y-a[1])/(b[1]-a[1]);if(t>=0&&t<=1)hits.push(a[0]+t*(b[0]-a[0]))
      }
      const q=Math.cos(i*Math.PI*2/N),edge=hits.length?(q>=0?Math.max(...hits):Math.min(...hits)):x
      return [edge,y]
    })
    for(let i=0;i<N;i++){
      const q=Math.cos(i*Math.PI*2/N),w=[1,4,6,4,1];let x=0
      for(let j=-2;j<=2;j++)x+=w[j+2]*envelope[(i+j+N)%N][0]/16
      const y=envelope[i][1]
      // Extend a steep exposed side down the pad rather than enlarging the
      // entire thumbnail. The measured local surface slope determines the
      // allowance, independent of which hand or character is being fitted.
      const s0=surface(x,y),s1=surface(x-.3*Math.sign(q),y)
      const midY=contour.lo+(contour.hi-contour.lo)*.58,mid=contour.section(midY)
      const mx=mid?.[q<0?0:1],m0=surface(mx,midY),m1=surface(mx-.3*Math.sign(q),midY)
      const midSlope=Number.isFinite(m0+m1)?Math.abs((m0-m1)/.3):0
      const slope=Math.max(Number.isFinite(s0+s1)?Math.abs((s0-s1)/.3):0,.85*midSlope)
      x+=q*(.14+.84*smooth(.20,.80,slope)*smooth(contour.lo,contour.lo+.8,y)*(1-smooth(contour.hi,Math.max(contour.hi+.3,end),y)))
      const {h,roof}=sample(x,y),seat=sample(.96*x,center+.96*(y-center))
      profile[i]=[x,y,smooth(2.2,.93,roof-h),seat.h-seat.roof]
    }
  }
  function point(dx,b,r,drop,lip,tissue,shade,attached=1,seat=-Infinity){
    const {a,t,u,h:pad,roof}=sample(dx,b)
    const h=smoothThumb?pad:r>.96?Math.max(pad,roof+seat):pad
    const [x,y]=local(a,b)
    const d=distal(t)
    // The contact groove follows the actual skin, then fades away where
    // the plate clears it. This leaves a rounded underside visible from below.
    const contact=smooth(.83,.55,d)*smooth(2.65,1.4,roof-h)*(1-smooth(.69,.91,r)*(1-attached))
    // Narrow the lateral folds and lower the ridge before it meets the
    // free edge. Their pigment and the shadow in the groove recede with it.
    const tail=smooth(.38,.74,d)
    const bank=contact*(smoothThumb?smooth(.91+.035*tail,.995,r):smooth(.80+.085*tail,.944+.035*tail,r))
    const top=roof+lift(h+enamelClearance-roof)-(contact?contact*lift(roof-h-thick-.13):0)
    const z=bank?top+(h+(smoothThumb?Math.min(.035,lip):lip)*fold*(1-.85*tail)+.065*Math.max(0,1-fold)-top)*bank:top
    let depth=drop*(thick+(contact?contact*lift(z-h-thick+.04):0))
    // Seat the inner wall only. Fade before the bevel and the free edge
    // so the change cannot turn the tip or crease the reflected highlight.
    if(drop>1&&Number.isFinite(pad)){
      const gap=z-depth-pad
      const seating=smooth(.90,.64,d)*smooth(.985,.92,r)*smooth(1.85,.92,gap)
      depth+=seating*Math.min(.34,lift(gap+.035))
      // The coarser underside can bridge a step where the pad ends between
      // enamel samples. Keep a quarter of the shell below the unlifted roof.
      depth+=lift(z-depth-roof+.24*thick)
    }
    coords.push(a,b)
    vertices.push(.001*x,.001*y,.001*(z-depth))
    uv.push(.5+a/24,.5+b/24)
    color.push(0,0,0)
    // The pale margin starts at loss of contact, and only gradually loses
    // the warm return from the pad. It is independent of total nail length.
    const gap=smooth(.04,1.1,top-thick-h)*smooth(.63,.82,d)
    const free=.46*gap+.54*smooth(.82,1.18,d+.085*u*u)
    const moon=smooth(.31,.14,t+.15*u*u)*smooth(.02,.13,t)
    const support=bank*(1-tail)
    const occlusion=shade*(1-.13*support*(1-tissue))
    const skinWeight=tissue*support*Math.min(1,1.5*fold)*(smoothThumb?smooth(.98,1,r):1)
    channels.push(free,moon,skinWeight,occlusion)
    // Store the tissue fraction and distance across the folded lip as two bytes.
    foldField.push(Math.round(255*skinWeight),Math.round(255*clamp((r-.944)/.056,0,1)))
    // The center of the supported bed reaches farther than each side.
    // A measured lift advances the local edge by a fraction of a millimeter.
    const junction=b-.93*Math.min(tip,end)+.51*radius*u*u+.35*gap
    gapField.push(junction,free,occlusion,t)
    blend.push(.45*support*smooth(.6,.08,drop))
  }
  point(0,center,0,0,0,0,1)
  let prev=-1,clearance=0
  // The pad can rise through the middle of a coarse triangle even when
  // both ends clear the skin. Measure the required lift along the seam.
  const span=t=>smooth(.57,.81,t)*smooth(1.34,.95,t)
  function check(i,j){
    const b=.5*(coords[2*i+1]+coords[2*j+1]),t=distal(b/tip)
    if(t<.68||t>1.02)return
    const h=surface(.5*(coords[2*i]+coords[2*j]),b)
    const z=500*(vertices[3*i+2]+vertices[3*j+2])
    clearance=Math.max(clearance,(h+.128-z)/span(t))
  }
  function face(a,b,c){
    const weight=channels[4*a+2]+channels[4*b+2]+channels[4*c+2]
    const faces=weight>1.25?skin:enamel
    faces.push(a,b,c)
  }
  function ring(r,drop=0,lip=.2,tissue=0,shade=1){
    const first=vertices.length/3
    for(const [x,y,attached,seat] of profile)point(r*x,center+r*(y-center),r,drop,lip,tissue,shade,attached,seat)
    for(let i=0;i<N;i++){
      const j=(i+1)%N
      if(prev>=0&&r<=.96&&drop<.1){
        check(first+i,first+j)
        check(prev+i,first+i)
        check(prev+i,first+j)
      }
      if(prev<0)enamel.push(0,first+i,first+j)
      else {
        face(prev+i,first+i,first+j)
        face(first+j,prev+j,prev+i)
      }
    }
    prev=first
  }
  for(const r of [.14,.28,.42,.55,.65,.73,.79])ring(r)
  const shoulder=vertices.length/3-N
  ring(.84)
  ring(.88)
  ring(.908,0,.14)
  ring(.93,0,.085)
  ring(.943,0,.117,.4)
  ring(.96,0,.255,1)
  ring(.976,.016,.29,1)
  ring(.99,.078,.18,1)
  ring(.998,.21,.0,1)
  ring(1,.48,-.12,1,.96)
  ring(.998,.76,-.21,1,.94)
  ring(.985,.96,-.25,1,.9)
  for(const r of [.95,.86,.7,.5,.25])ring(r,1.07,-.22,0,.82)
  const back=vertices.length/3
  point(0,center,0,1.07,0,0,.82)
  for(let i=0;i<N;i++)enamel.push(back,prev+(i+1)%N,prev+i)
  // A single smooth correction keeps the enamel and its underside parallel.
  if(clearance>0)for(let i=0;i<vertices.length/3;i++)
    vertices[3*i+2]+=.001*clearance*span(distal(coords[2*i+1]/tip))
  const geo=new BufferGeometry()
  geo.setAttribute('position',new Float32BufferAttribute(vertices,3))
  geo.setAttribute('uv',new Float32BufferAttribute(uv,2))
  geo.setAttribute('color',new Float32BufferAttribute(color,3))
  geo.setIndex(enamel.concat(skin))
  geo.setAttribute('nailGap',new Float32BufferAttribute(gapField,4))
  geo.setAttribute('nailFold',new Uint8BufferAttribute(foldField,2,true))
  geo.computeVertexNormals()
  // Share a little of the smooth shoulder direction with the living fold.
  // The slit stays visible, without turning black under an oblique key.
  const normals=geo.attributes.normal.array
  for(let i=shoulder+N;i<blend.length;i++)if(blend[i]){
    const a=3*i,b=3*(shoulder+(i-shoulder)%N)
    for(let j=0;j<3;j++)normals[a+j]+=blend[i]*(normals[b+j]-normals[a+j])
  }
  geo.normalizeNormals()
  geo.addGroup(0,enamel.length,0)
  if(skin.length)geo.addGroup(enamel.length,skin.length,1)
  return {geo,channels,thick}
}
