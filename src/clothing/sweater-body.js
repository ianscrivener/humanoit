// Pullover block in millimetres above the fitted waist. The sleeve opening on
// the wearer's left extends over the upper arm in the fitting T pose. The
// turned neckline follows that seam when the arm comes down.
import {CatmullRomCurve3,Quaternion,Vector3} from 'three'
import {waistHeight} from './pattern-fit.js'
import {shoulderHeight} from './jacket-builder.js'

const {PI,sin,cos,abs,sqrt}=Math
const tau=2*PI
const mix=(a,b,t)=>a+(b-a)*t
const clamp=t=>Math.max(0,Math.min(t,1))
const smooth=t=>{t=clamp(t);return t*t*(3-2*t)}
const bell=t=>Math.exp(-t*t)
const wave=t=>Math.tanh(1.35*cos(t*tau))

// y, half width, front, back, side seam depth. Treat the jumper as a
// continuous surface across the chest, with extra room below the bust.
const block=[
  [-60,155,163,-58,46],[0,142,157,-57,44],[47,143,159,-64,42],
  [88,151,161,-68,40],[108,164,168,-73,38],[138,168,177,-79,32],
  [168,169,175,-85,23],[194,174,163,-90,17],[221,177,146,-93,12],
  [247,182,123,-92,6],[271,190,103,-89,4],[298,201,78,-84,2],
  [324,206,64,-74,2],[345,207,57,-62,1]
]
function measure(y,k){
  const i=Math.max(0,Math.min(block.length-2,block.findLastIndex(r=>r[0]<=y)))
  const a=block[i],b=block[i+1],p=block[i-1]||a,q=block[i+2]||b
  const d=b[0]-a[0],t=clamp((y-a[0])/d)
  return mix(a[k],b[k],smooth(t))+d*t*(1-t)*mix((b[k]-p[k])/(b[0]-p[0]),(a[k]-q[k])/(q[0]-a[0]),t)
}

function sweaterCollar(b,item,world,scale,ease,crown,front,loweredPositions=null){
  const fit=item.regions.neckline.fit
  const height=Math.max(.5,Math.min(1.65,fit.height*.01||1))
  const slope=Math.max(-14,Math.min(16,(fit.tilt??12)-12))
  // Paired section lines around the garment, from the covered shoulder over
  // the front to the exposed shoulder. The last edge turns over the sleeve.
  // Each row gives x,y,front z,back z for top and lower edge respectively.
  const lines=[
    [-87,crown+25,  1,  1, -151,crown+17,  1,   1],
    [-78,crown+21, 41,-43, -142,crown+3, 48, -54],
    [-59,325, 64,-68, -108,282, 83, -86],
    [-22,304, 88,-83,  -51,250,130,-100],
    [ 27,285,100,-88,    8,226,153,-106],
    [ 81,275,103,-89,   69,207,158,-106],
    [139,267, 94,-95, 133,191,128,-103],
    [184,265, 73,-81, 187,187, 85, -82],
    [217,269, 66,-74, 241,197, 65, -78],
    [235,300, 52,-55, 288,244, 59, -75],
    [240,317, -3, -3, 304,303,-10, -10]
  ]
  if(loweredPositions)lines.splice(5,6,
    [ 81,275,103,-89,  69,207,158,-106],
    [135,263,101,-92, 124,190,147,-102],
    [184,256, 86,-89, 176,177,109, -95],
    [222,252, 66,-72, 218,170, 79, -86],
    [237,244, 42,-48, 237,165, 44, -53],
    [244,238, -3, -3, 246,163, -5,  -5])
  const profile=(k)=>{
    const point=(p,back)=>new Vector3(p[k],p[k+1],p[k+(back?3:2)])
    return new CatmullRomCurve3([...lines.map(r=>point(r,false)),...lines.slice(1,-1).reverse().map(r=>point(r,true))],true)
  }
  const top=profile(0),low=profile(4)
  // Follow both edges around to the inside facing. The bottom rolls out a
  // little farther where the knit doubles back, casting a narrow shadow.
  const turns=[[.045,-10],[.009,-8],[-.015,-4],[-.008,1],[.03,4.6],[.09,5.2],
    [.16,3.2],[.27,1],[.45,0],[.65,1],[.81,1.8],[.90,3.9],[.96,4],[1,1],
    [1.014,-3],[1,-7],[.958,-10],[.76,-11],[.4,-11],[.045,-10]]
  const count=256
  let prev
  for(let j=0;j<=count;j++){
    const u=j/count
    const a=low.getPoint(u),c=top.getPoint(u)
    const tangent=top.getTangent(u).add(low.getTangent(u))
    const outward=new Vector3().crossVectors(tangent,c.clone().sub(a)).normalize()
    const rib=u*32
    const level=clamp((c.x+80)/280)
    const drop=slope*(.36-level)*2
    const tilt=1-smooth((c.x-147)/75)
    const ring=[]
    for(const [v,r] of turns){
      const p=c.clone().lerp(a,(1-v)*height)
      p.y+=tilt*drop+1.4*sin(9*tau*u+v)+.55*cos(rib*tau)
      // Keep the folded edge outside the front even on a fuller fit.
      // Move both faces together to preserve the thickness of the roll.
      if(p.z>65)p.z=Math.max(p.z,front(p.x,p.y,p.z,20))
      const relaxed=1.8*sin(tau*(11*u+.09*v))+.95*sin(tau*(5*u-.17*v))
      p.addScaledVector(outward,r+ease+relaxed+1.7*wave(rib))
      const xyz=world(p.x,p.y,p.z)
      if(loweredPositions)loweredPositions.push(...xyz)
      else ring.push(b.vertex('neckline',xyz,rib*.032,v*.072*height*scale))
    }
    if(j)for(let k=1;k<ring.length;k++){
      b.quad(prev[k-1],ring[k-1],ring[k],prev[k])
    }
    prev=ring
  }
}

// The exposed shoulder spans the arm and chest. Binding this part to the
// closest skin alone would concertina the fold when the arm comes down.
// Cut a second collar around the lowered arm and blend in chest space.
export function bindSweaterCollar(body,ref,item,cut){
  const first=cut.regions.indexOf('neckline')
  if(first<0)return ()=>{}
  const bone=name=>body.jointNames.indexOf(name)
  const chest=bone('spine_05'),neck=bone('neck_01'),arm=bone('upperarm_l'),elbow=bone('lowerarm_l')
  const origin=new Vector3().fromArray(ref.joints,3*neck)
  const inv=new Quaternion().fromArray(ref.rotations,4*chest).invert()
  // The spread and lowered cuts share the same station indexing.
  const {offset=14,ease=0}=item.regions.whole.fit
  const extra=Math.max(-5,Math.min(40,offset-14+ease*.93))
  const waist=waistHeight(ref),mm=(origin.y-waist)/328
  const crown=shoulderHeight(body,ref,waist,mm),target=[]
  sweaterCollar(null,item,(x,h,z)=>[x*mm,(h-328)*mm,(z-7)*mm],mm*1000,extra,crown,knitFront(ref,origin,waist,mm),target)
  const p=new Vector3(),q=new Vector3(),center=new Vector3(),rotation=new Quaternion()
  return (frame,out)=>{
    rotation.fromArray(frame.rotations,4*chest).multiply(inv)
    center.fromArray(frame.joints,3*neck)
    p.fromArray(frame.joints,3*elbow).sub(q.fromArray(frame.joints,3*arm)).normalize()
    const drop=-p.dot(q.set(0,1,0).applyQuaternion(rotation))
    if(drop<.005)return
    const lower=clamp(drop/.975),adjust=smooth(drop/.34)
    for(let j=0,i=first*3;j<target.length;j+=3,i+=3){
      p.fromArray(cut.positions,i).sub(origin)
      const weight=adjust*smooth((p.x-.064)/.078)
      if(!weight)continue
      // The rolled edge travels on an arc around the upper arm, clearing
      // the sleeve in intermediate poses instead of cutting across it.
      const lift=mm*4*lower*(1-lower)*smooth((p.x-.164)/.084)
      p.lerp(q.fromArray(target,j),lower)
      p.x+=18*lift;p.y+=24*lift
      p.applyQuaternion(rotation).add(center)
      q.fromArray(out,i).lerp(p,weight).toArray(out,i)
    }
  }
}

// Fit a smooth front over the actual torso in block coordinates. The knit
// spans hollows horizontally and hangs farther below a contact than above
// it. Use the envelope before adding the cable relief, so the emergency
// collision projection doesn't flatten the ribs against the skin.
let front
function knitFront(frame,neck,waist,mm){
  const p=frame.positions
  if(front&&front.x===neck.x&&front.z===neck.z&&front.waist===waist&&front.mm===mm&&front.positions===p&&
    front.copy.length===p.length&&front.copy.every((v,i)=>v===p[i]))return front.surface
  const surface=knitEnvelope(p,neck,waist,mm)
  front={x:neck.x,z:neck.z,waist,mm,positions:p,copy:p.slice(),surface}
  return surface
}
function knitEnvelope(p,neck,waist,mm){
  const points=[]
  for(let i=0;i<p.length;i+=3){
    const x=(p[i]-neck.x)/mm,y=(p[i+1]-waist)/mm,z=(p[i+2]-neck.z)/mm+7
    if(abs(x)<160&&y>-80&&y<310&&z>45)points.push([x,y,z])
  }
  // Sample the envelope once per cut. Interpolate between stations to
  // keep adjacent rows and the turned waistband on the same surface.
  const spans=Array.from({length:33},(_,k)=>1-smooth((abs(k*10-160)-30)/95))
  const grid=Array.from({length:33},(_,j)=>{
    const row=new Float32Array(33)
    const y=j*10-50
    const gather=smooth((y-50)/60)
    const width=spans.map(s=>45+(90+280*gather)*s)
    let floor=0
    for(const [px,py,pz] of points){
      const dy=y-py
      const depth=pz-dy*dy/(dy<0?70+65*gather:52)
      if(depth<45||depth<=floor)continue
      for(let k=0;k<row.length;k++){
        if(depth<=row[k])continue
        const x=k*10-160,dx=x-px
        row[k]=Math.max(row[k],depth-dx*dx/width[k])
      }
      floor=row[0]
      for(let k=1;k<row.length;k++)if(row[k]<floor)floor=row[k]
    }
    return row
  })
  return (x,y,z,clearance)=>{
    const weight=(1-smooth((abs(x)-100)/55))*(1-smooth((y-192)/62))
    if(!weight)return z
    const u=16+x*.1,v=Math.max(0,5+y*.1),i=Math.floor(u),j=Math.floor(v)
    const at=row=>mix(row[i],row[i+1],u-i)
    const support=mix(at(grid[j]),at(grid[j+1]),v-j)
    if(!support)return z
    return mix(z,support+clearance,weight)
  }
}

// Convex torso sections in pattern millimetres. Sample tangent planes on
// both sides of the wearer. A vertical falloff bridges the lower fold and
// stops the knit copying every hollow between adjacent rows of skin.
function torsoRings(frame,neck,waist,mm){
  const p=frame.positions
  const axes=Array.from({length:48},(_,i)=>[sin(tau*i/48),cos(tau*i/48)])
  const rows=Array.from({length:28},()=>new Float32Array(axes.length).fill(-Infinity))
  const below=axes.map(([,nz])=>32+83*Math.max(0,nz)**4),above=axes.map(([,nz])=>32+16*Math.max(0,nz)**4)
  for(let i=0;i<p.length;i+=3){
    const x=(p[i]-neck.x)/mm,y=(p[i+1]-waist)/mm,z=(p[i+2]-neck.z)/mm+7
    if(abs(x)>182||y < -95||y>196)continue
    const low=Math.max(0,Math.ceil((y-30)/10)),high=Math.min(rows.length-1,Math.floor((y+100)/10))
    for(let k=0;k<axes.length;k++){
      const [nx,nz]=axes[k],dot=x*nx+z*nz
      for(let j=low;j<=high;j++){
        const row=rows[j]
        if(!(dot>row[k]))continue
        const dy=j*10-50-y
        const h=dot-dy*dy/(dy<0?below[k]:above[k])
        if(h>row[k])row[k]=h
      }
    }
  }
  return (a,y,side,ease)=>{
    const u=Math.max(0,Math.min(rows.length-1.001,5+y/10)),j=Math.floor(u)
    const plane=k=>mix(rows[j][k],rows[j+1][k],u-j)
    const cx=(plane(12)-plane(36))*.5,cz=(plane(0)-plane(24))*.5
    const dx=sin(a),dz=side*cos(a)
    let r=Infinity
    for(let k=0;k<axes.length;k++){
      const [nx,nz]=axes[k],dot=nx*dx+nz*dz
      if(dot>.01)r=Math.min(r,(plane(k)+ease-nx*cx-nz*cz)/dot)
    }
    return [cx+r*dx,cz+r*dz]
  }
}

export function sweaterBody(b,body,frame,item){
  const joint=name=>new Vector3().fromArray(frame.joints,3*body.jointNames.indexOf(name))
  const neck=joint('neck_01'),waist=b.waist,scale=b.scale=(neck.y-waist)/.328,mm=scale*.001
  const world=(x,h,z)=>[neck.x+x*mm,waist+h*mm,neck.z+(z-7)*mm]
  const {ease=0,offset=14,length=100}=item.regions.whole.fit
  const extra=Math.max(-5,Math.min(40,offset-14+ease*.93))
  const crown=shoulderHeight(body,frame,waist,mm)
  const front=knitFront(frame,neck,waist,mm)
  const rings=torsoRings(frame,neck,waist,mm)
  const start=45+Math.max(-93,Math.min(51,(100-length)*2.69))
  const slope=Math.max(-14,Math.min(16,(item.regions.neckline.fit.tilt??12)-12))
  const allowance=Math.max(4,offset*.56+ease*.93)
  const hem=x=>start+3*cos(x*.018)+1.15*sin(x*.042)
  b.hem=x=>waist+hem((x-neck.x)/mm)*mm
  // v=0 at the underarm, v=1 at the shoulder. s spans either half of
  // the circumference from -1 at the high side to +1 at the low side.
  function panel(s,v,back,band=false,turn=0){
    const sign=s<0?-1:1,side=back?-1:1
    const t=band?0:clamp(v),a=s*PI*.5
    const spread=smooth(t)
    const d=abs(s)
    const x0=sin(a)*(169+extra)
    const x1=s*(s>0?235:169)
    const xUpper=mix(x0,x1,spread)
    // Slope the covered side from the collar to the measured sleeve head.
    // Keep the opposite side open until it wraps around the upper arm.
    const cover=crown+9+.35*extra+6*smooth((x1+169)/76)
    const tip=mix(cover,273,smooth((x1+93)/132))-19*smooth((x1-30)/102)+57*smooth((x1-200)/35)
    const high=tip+slope*(.36-clamp((x1+80)/280))*2*(1-smooth((x1-147)/75))
    const hemline=hem(x0)
    const base=hemline+45
    const y=band?mix(hemline,base,v):v<=0?mix(168,base,-v):mix(168,high,t)
    const slack=band?0:bell((y-base-17)/23)
    const taper=smooth((y-base)/24)
    const width=measure(y,1)+extra-10*(1-taper)*smooth((y-55)/40)+slack*3
    let x=v>0&&!band?xUpper:width*sin(a)
    const seam=measure(y,4)
    const depth=(measure(y,back?3:2)-seam)*side+extra
    const power=back?2.55:2.4+1.95*smooth((y-63)/64)*(1-smooth((y-175)/70))
    const r=abs(x)/Math.max(abs(x),width)
    const arc=depth*sqrt(Math.max(0,1-r**power))
    const cap=sqrt(clamp((high-y)/36+smooth((x1+106)/32)*(1-smooth((x1-185)/50))))
    const shoulder=sin(PI*t)**.5*(back?62:sign<0?74:63)
    const reach=smooth((d-.68)/.32)
    // Keep the two faces apart where they pass in front of and behind
    // the exposed deltoid. The opening narrows only as it meets the sleeve.
    const arm=smooth((x-103)/59)*smooth(t*3)*(1-smooth((d-.88)/.12))
    const under=back?69:58
    let z=seam+side*mix(mix(arc*cap,shoulder,band?0:reach*smooth(1+3*v)),under,arm)
    const fitted=1-smooth((y-153)/62)
    if(fitted){
      const clearance=allowance+smooth((y-base)/35)+5*smooth((y-150)/35)
      const [px,pz]=rings(a,y,side,clearance)
      x=mix(x,px,fitted)
      z=mix(z,pz,fitted)
    }
    // Allow the front to settle slightly into the span instead of drawing
    // a perfectly flat chord. Blend back to the same seam on both faces.
    if(!back&&d<.62){
      const bridge=front(x,y,z,allowance+2)
      z=mix(z,bridge,(1-smooth((d-.32)/.3))*smooth((y-55)/60))
    }
    const u=s*3.5
    const irregular=sin(11*a+.004*y)+.75*sin(17*a-.006*y)
    const wrinkles=slack*(2.1*sin(21*a+.01*y)+1.7*irregular)+.95*irregular
    const bump=turn+(band?1.12*wave(2*u):1.65*wave(u))+wrinkles
    const radial=mix(a,a*(1-spread*.78),smooth(t*5))
    const edge=smooth((d-.7)/.3)*smooth(t*2)
    return world(x+bump*sin(radial)*(1-edge),y,z+side*bump*cos(radial)*(1-edge)*(s<0?cap:1))
  }
  b.armhole=(sign,t,back=false)=>panel(sign,t,back)
  const cols=112,edges=[]
  for(const back of [false,true]){
    function build(region,rows){
      let prev
      for(const [v,turn] of rows){
        const row=[]
        for(let j=0;j<=cols;j++){
          const s=j*2/cols-1,band=region==='waistband'
          const p=panel(s,v,back,band,turn)
          const u=.224*s
          const y=band?v*.045*scale:p[1]-b.hem(p[0])-.045*scale
          row.push(b.vertex(region,p,back?-u:u,y))
          if(prev&&j){
            if(back)b.quad(prev[j-1],row[j-1],row[j],prev[j])
            else b.quad(prev[j-1],prev[j],row[j],row[j-1])
          }
        }
        prev=row
      }
      if(region==='bodice')edges.push(prev)
    }
    const rows=[]
    for(let i=0;i<15;i++)rows.push([i/15-1,0])
    for(let i=0;i<=40;i++)rows.push([.5-.5*cos(PI*i/40),0])
    build('bodice',rows)
    build('waistband',[[.93,-3],[.25,-3.5],[.09,-3.5],[.015,-3],[-.013,-1],[0,2],[.05,3.5],
      [.14,3],[.27,1.2],[.51,.8],[.74,1.3],[.88,2.3],[.96,3.4],[1.025,2.5],[1.05,-1],[.98,-3]])
  }
  const first=b.positions.length/3
  sweaterCollar(b,item,world,scale,extra,crown,front)
  sewFacing(b,edges,first,scale)
}

// The two bodice edges meet at the covered shoulder. Map their pattern
// notches to the inside turn of the rib. Use every edge on both sides
// despite their different sampling densities. The facing has its own UVs.
function sewFacing(b,edges,first,scale){
  const notches=[[20,0],[24,8],[32,22],[48,36],[64,53],[80,70],[96,87],[104,97],[108,109],[112,128]]
  const course=i=>{
    const k=notches.findIndex(([x])=>x>=i)
    if(!k)return 0
    const [x,a]=notches[k-1],[y,c]=notches[k]
    return mix(a,c,(i-x)/(y-x))
  }
  for(const [back,edge] of edges.entries()){
    const index=j=>back?256-j:j
    const fold=j=>first+index(j)*20+16
    const seam=i=>{
      const start=edge[i]*3
      return b.vertex('bodice',b.positions.slice(start,start+3),index(course(i))*.004,.054*scale)
    }
    let i=notches[0][0],j=0,inner=seam(i)
    while(i<edge.length-1||j<128){
      const a=fold(j),c=inner
      let next
      if(i<edge.length-1&&(j===128||course(i+1)<=j+1))next=inner=seam(++i)
      else next=fold(++j)
      if(back)b.tri(a,c,next)
      else b.tri(a,next,c)
    }
  }
}
