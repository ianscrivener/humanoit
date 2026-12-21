import {transferCrowns} from './crown-transfer.js'
// Anatomical crowns and a continuous gingival cuff. Lengths in mm. Front is +Z.
import * as T from 'three'
import {occlusal} from './occlusal.js'
import {gingivalContact} from './gingival-contact.js'
import {fitContacts} from './occlusion.js'
const {sin,cos,abs,pow,exp,sqrt,PI}=Math
const clamp=x=>Math.min(1,Math.max(0,x))
const mix=(a,b,t)=>a+(b-a)*t
const ease=t=>clamp(t)**2*(3-2*clamp(t))
const smooth=(a,b,t)=>ease((t-a)/(b-a))
const bell=x=>exp(-x*x)
const spow=(x,n)=>Math.sign(x)*pow(abs(x),n)
const lerpColor=(a,b,k)=>{k=clamp(k);return [mix(a[0],b[0],k),mix(a[1],b[1],k),mix(a[2],b[2],k)]}
const rgb=c=>new T.Color(c).toArray()
// contact width, exposed height, buccolingual depth, biting plane offset
const maxilla=[[8.42,9.89,6.69,.13],[6.72,8.99,6.24,1.17],[7.16,10.02,6.89,.56],[7.03,7.98,8.48,1.15],[6.80,7.83,8.97,.96],[10.3,7.55,10.75,.62],[9.86,7.2,10.5,.43]]
const mandible=[[5.37,8.83,5.51,0],[5.72,9.03,5.94,.09],[6.89,9.17,6.43,-.19],[6.91,8.21,7.72,.23],[7.27,7.99,8.4,.24],[10.8,7.47,9.82,.39],[10.32,7.12,9.78,.36]]
function curve(points,t){
  let i=1
  while(i<points.length-1&&t>points[i][0])i++
  const [a,va]=points[i-1],[b,vb]=points[i]
  const l=points[Math.max(0,i-2)],r=points[Math.min(points.length-1,i+1)]
  const f=clamp((t-a)/(b-a)),g=1-f
  return mix(va,vb,ease(f))+g*f*(b-a)*(g*(vb-l[1])/(b-l[0])-f*(r[1]-va)/(r[0]-a))
}
function layout(upper,opt){
  const line=upper?maxilla:mandible
  const angles=upper?[[0,0],[8,.38],[16,.806],[23,1.13],[32,1.27],[45,1.36],[70,1.55]]:
    [[0,0],[7,.34],[13,.63],[19,1.0],[27,1.21],[43,1.38],[68,1.56]]
  const table=[]
  let x=0,z=upper?20.82:17.91
  for(let i=0;i<=1600;i++){
    const a=curve(angles,i/20)
    table.push([x,z,a])
    x+=cos(a)/20;z-=sin(a)/20
  }
  function point(s,y,d){
    const side=Math.sign(s),u=abs(s)*20,i=Math.floor(u),r=table[i],v=table[i+1]
    const a=mix(r[2],v[2],u-i)
    // Posterior elevation and narrower mandibular arch.
    const back=smooth(17,51,abs(s))
    const flare=1.26*smooth(7,19,abs(s))*(1-smooth(27,47,abs(s)))
    const x=mix(r[0],v[0],u-i)+d*sin(a)+.44*smooth(21,33,abs(s))+flare
    return [side*(x-(upper?-.17:.74)*back-(upper?0:.88)*smooth(10,21,abs(s))*(1-smooth(25,43,abs(s)))),y+.27+6.79*back,mix(r[1],v[1],u-i)+d*cos(a)+.29*(1-back)+(upper?0:.19)*bell((abs(s)-21)*.148)]
  }
  const row=[]
  const seat=[0,0,0,.04,.28,.74,1.09]
  for(const side of [-1,1]){
    let start=0
    line.forEach(([w,h,d,lift],i)=>{
      const dir=upper?1:-1
      const space=(i===0?(upper?.79:.61):i<3?.39:.15)*Math.max(0,opt.spacing)
      const pitch=w+space+(i<3?.32:.12)*Math.min(0,opt.spacing)
      const center=side*(start+pitch/2)
      const seed=3.6*i+side*2.1+(upper?0:3)
      const rand=opt.character
      const anterior=smooth(30,13,abs(center))
      const incisorDrop=.59*(1-smooth(5,17,abs(center)))*(1-opt.wear)
      const bite=upper?-.621:1.24+anterior*1.70+.32*(1-anterior)-seat[i]-incisorDrop
      const base=bite+dir*(lift+(i>=3?.05+.16*rand*sin(seed*2.2):.23*rand*sin(seed*2.2)))
      const wear=opt.wear*(i<2?1:i===2?.82:i<5?.49:.29)
      const projection=opt.size*(i<3?1:.31)+(upper&&i===0?opt.front*1.82:0)+(i===2?opt.canine*(upper?1.73:1.27):0)
      // Soften only compounded extensions. A single control retains its travel.
      const excess=Math.max(0,projection-(i===2?1.78:1.55))
      const length=projection-excess+.59*Math.tanh(excess/.59)-.90*wear
      const gain=(i<3?1:.32)*(upper?1.15:.65)
      const drift=k=>gain*opt.profile(k+11*i+side*2+(upper?1:5))
      const cant=(i===0&&upper?.39:.59)*drift(1)+.053*sin(seed-.8)+.115*wear*sin(seed)
      const edge=base-dir*length+.31*drift(2)-(upper?.25:.09)*wear
      // Wear shortens the anatomical crown and blunts its cutting edge.
      const height=Math.max(3.44,h+length+wear*(-3.68+.17*sin(seed)))
      const neck=edge+dir*(height+rand*.242*sin(seed*1.33))
      row.push({upper,dir,side,i,w:pitch-space,h:height,wear,d,edge,neck,center,pitch,seed,
        cant,tilt:rand*.22*sin(seed+.3)+.35*drift(3),advance:rand*.31*cos(seed)+.23*drift(4)+(i===0&&upper?.65*opt.front:0)
          +Math.min(0,opt.spacing)*sin(seed*1.74)*.47,
        twist:rand*.34*sin(seed*1.87)+.42*drift(5)+Math.min(0,opt.spacing)*.45*cos(seed),point})
      start+=pitch
    })
  }
  row.sort((a,b)=>a.center-b.center)
  const tissue=gumLine(row,upper,opt)
  for(const t of row)t.margin=tissue.margin
  return {row,point,tissue}
}
// Fixed sizing keeps morphs and skin weights valid across edits. Build the
// connectivity once per tessellation. Each edit owns its vertex buffers.
const frontSegments=48,backSegments=52,rings=36,gumSegments=36,gumSteps=448
const wallCols=64,wallRows=15
const edgeStart=4,depthSteps=8
const innerCount=(frontSegments/2-1)*(depthSteps-1)
const ringSize=(n,m)=>n*(m-1)+2
const incisorCount=innerCount+frontSegments*(rings-edgeStart)+1
const archVertices=6*incisorCount+8*ringSize(backSegments,rings)+ringSize(gumSegments,gumSteps)
const vertices=archVertices*2+(wallCols+1)*(wallRows+1)
const triangles=(archVertices-2*15)*4+wallCols*wallRows*2
const patterns=new Map()
function grid(n,m,flip,blade){
  const key=n+':'+m+':'+flip+':'+blade
  let pattern=patterns.get(key)
  if(pattern)return pattern
  const faces=[],tip=[]
  const size=blade?incisorCount:ringSize(n,m)
  const index=(j,i)=>{
    if(j===m)return size-1
    if(blade)return innerCount+(j-edgeStart)*n+i%n
    return j===0?0:1+(j-1)*n+i%n
  }
  function quad(a,b,c,d){
    if(a!==c&&a!==b)faces.push(...(flip?[a,c,b]:[a,b,c]))
    if(b!==d&&c!==d)faces.push(...(flip?[b,c,d]:[b,d,c]))
  }
  if(blade){
    // Incisal edges are long, thin and curved. Sample them in parallel
    // strips across the thickness. A radial fan would cross a wavy edge.
    const half=n/2
    const point=(u,v)=>{
      if(!u||u===half||v===depthSteps)return index(edgeStart,u)
      if(!v)return index(edgeStart,n-u)
      const k=(u-1)*(depthSteps-1)+v-1
      // Keep vertex zero on the central contact, as on a posterior crown.
      const centre=(innerCount-1)/2
      const id=k===centre?0:k===0?centre:k
      tip[id]=[u*PI/half,2*v/depthSteps-1]
      return id
    }
    for(let u=0;u<half;u++)for(let v=0;v<depthSteps;v++){
      quad(point(u,v),point(u,v+1),point(u+1,v),point(u+1,v+1))
    }
  }
  for(let j=blade?edgeStart+1:1;j<=m;j++)for(let i=0;i<n;i++){
    quad(index(j-1,i),index(j,i),index(j-1,i+1),index(j,i+1))
  }
  pattern={idx:new Uint16Array(faces),angles:Array.from({length:n},(_,i)=>i*2*PI/n),tip,size}
  patterns.set(key,pattern)
  return pattern
}
function lathe(n,m,flip,sample,blade=false){
  const {idx,angles,tip,size}=grid(n,m,flip,blade)
  const positions=new Float64Array(size*3),colors=new Float32Array(size*3),tissue=new Float32Array(size*4)
  let k=0
  function append([p,c,ao,mask]){
    const a=k*3,b=k*4
    positions[a]=p[0];positions[a+1]=p[1];positions[a+2]=p[2]
    colors[a]=c[0]*ao;colors[a+1]=c[1]*ao;colors[a+2]=c[2]*ao
    tissue[b]=mask[0];tissue[b+1]=mask[1];tissue[b+2]=mask[2];tissue[b+3]=mask[3]
    k++
  }
  for(const [angle,side] of tip)append(sample(angle,0,edgeStart,side))
  for(let j=blade?edgeStart:0;j<=m;j++){
    const count=(j===0||j===m)?1:n
    for(let i=0;i<count;i++)append(sample(angles[i],j/m,j))
  }
  return {positions,colors,idx,tissue}
}
// The raised flanks of a cusp must converge into the body more slowly on
// a short crown. Limit the slope of the transition relative to its height.
function shoulder(lift,q,h,span){
  if(lift<=0)return lift*(1-smooth(0,span,q))
  const easeOut=Math.max(span,2.40*lift/h)
  return lift*(1-smooth(0,easeOut,q))
}
function crown(t,opt){
  const {i,side,dir,w,d,h,edge,upper,point,center,advance,twist,tilt,seed,wear}=t
  const back=i>=3,molar=i>=5,fang=i===2
  // Lengthen the canine along the ridge. Let the opposing flanks
  // converge toward the cusp, preserving a broad base at its neck.
  const pointiness=fang?clamp(opt.canine)*(upper?1:.46)*(1-.74*wear):0
  const convex=upper&&i<2?Math.max(0,opt.rounding):0
  const body=lerpColor(rgb(0xd7b991),rgb(0xf1e4ca),opt.white)
  const root=lerpColor(rgb(0xa57958),rgb(0xe4bf90),opt.white)
  const rim=lerpColor(rgb(0xb6b3a4),rgb(0xdfd9c8),opt.white)
  const N=back?backSegments:frontSegments,M=rings
  const cap=back?18:edgeStart
  // Profile curves depend on distance from the biting edge only.
  // Evaluate them once per ring, including when several rings cap a cusp.
  const round=clamp(opt.round+.09*sin(seed*1.67)+.12*(i===1)-.11*wear)
  const profiles=[]
  for(let j=0;j<=M;j++){
    const rho=clamp(j/cap)**(back?.82:1)
    const f=clamp((j-cap)/(M-cap)),q=1.25*f
    const end=sqrt(1-smooth(1.09,1.25,q))
    const exponent=back?(molar?.77:.87):mix(.47,.84,round)+.13*smooth(.53,.98,q)+wear*.074
    let width,depth,dz=0
    if(!back){
      const b=fang?.155:.103
      const taper=upper?(i===0?.015:.097):(fang?.104:.113)
      width=curve([[0,.932-round*.145],[b,.999],[.28,1.004],[.47,.972-taper*.22],[.72,.896-taper*.83],[1,.796-taper],[1.25,.633-taper]],q)
      depth=curve([[0,(upper?.122:.144)+.19*wear],[.08,.286+.135*wear],[.36,.64+.07*wear],[.72,.985],[.87,1],[1.25,.76]],q)
      dz=curve([[0,.655-.068*wear],[.18,.565],[.46,.36],[.8,.058],[1.25,-.05]],q)*d*.5
    }else{
      width=curve([[0,upper?.863:.904],[.14,.985],[.33,.989],[.58,.927],[.85,.826],[1.25,.666]],q)
      depth=curve([[0,.79],[.19,.972],[.42,.99],[.68,.941],[1,.818],[1.25,.65]],q)
    }
    const enamel=lerpColor(lerpColor(body,rim,(1-smooth(.004,.12,q))*(back?.17:.29)),root,smooth(.65,1.10,q)*.64)
    profiles.push({width,depth,dz,rho,f,q,end,exponent,enamel})
  }
  return lathe(N,M,!upper,(a,v,j,across)=>{
    const {f,q,end,exponent,enamel}=profiles[j]
    let {width,depth,dz,rho}=profiles[j]
    // Distribute anterior samples along the cutting edge. Concentrating
    // too many at the corners can leave long slivers across the midline.
    const X=spow(cos(a),back?exponent:.87)
    const Z=back?spow(sin(a),exponent):Math.sign(sin(a))*Math.max(0,1-abs(X)**(2/exponent))**(exponent*.5)
    const xx=X*rho,zz=across==null?Z*rho:Z*across
    if(across!=null)rho=(abs(xx)**(2/exponent)+abs(zz)**(2/exponent))**(exponent*.5)
    let dy,ao=1
    if(!back){
      // The distal line angle sweeps towards the gum. Adjacent crowns
      // separate above their contact instead of sharing a vertical seam.
      width+=.006*side*xx*bell((q-.42)*3)
      if(upper&&i===0)width+=.065*bell((q-.09)*5.2)+.031*bell((q-.44)*6.7)
      if(upper&&i===1)width+=.069*bell((q-.22)*4.6)
      if(!upper)width+=.083*bell((q-.095)*7)+.039*bell((q-.46)*4.1)
      width*=1-(upper?.232:.09)*wear*(1-smooth(.19,1.05,q))
      width*=1-.19*opt.recession*smooth(.51,1.14,q)
      if(!upper)width*=1-.26*wear*smooth(.052,.76,q)
      if(fang){
        width*=1-(upper?.086:.102)*bell((q-.02)*6)-.017*bell((q-.44)*4)
        width*=1-pointiness*0.36*(1-smooth(0,0.5,q))
      }
      const flank=xx*side
      // Slight local asymmetry where repeated wear has flattened the lobes.
      if(upper&&i===0)width-=.082*wear*smooth(.01,-.82,flank)
      width*=1-0.008*convex*bell(q*5.25)
      const rounding=(upper?1:.4)*opt.rounding
      const corner=((upper?.475:.181)+round*(upper?.89:.41)+(i===1?.068:0)+(upper?.282:.073)*flank)*pow(abs(xx),4.6-.46*convex)
        +rounding*(rounding>0?1.2:.38)*xx*xx
      const mamelon=(.067*cos(9*xx+.3*sin(seed))+.022*sin(17*xx+seed))*(1-opt.wear)
      const facet=wear*(.158*sin(3.1*xx+seed)+.064*cos(7*xx+seed*1.5))
      const tip=fang?(1.08+pointiness*(upper?1.9:1.28))*pow(abs(xx+.049*side),1.91-.92*pointiness)+.146*flank:corner
      const full=smooth(3.44,7.4,h)
      const lift=(tip+.061*flank+(mamelon+facet)*bell(q*6)+xx*.082*sin(seed*2.31))*(1-.57*wear)*(.68+.32*full)
      const lingual=!upper&&fang?.48*smooth(.73,-.4,zz)*(1-.65*wear):0
      dy=shoulder(lift+lingual,q,h,.48)+.148*rho**5
      // A shallow lingual fossa and two transition lines on the labial surface.
      dz+=smooth(0,-.7,zz)*(.78*bell((q-.42)*4)*bell(xx*1.68)-.36*bell((q-.77)*8))
      dz+=smooth(.15,.85,zz)*((fang?.37:.15)*bell(xx*3.65)-.054*bell((abs(xx)-.39)*8)+.014*cos(xx*15+q*1.2))*(1-smooth(.7,1,q))
      dz-=(upper?.58:.466)*xx*xx*(1-smooth(.17,1.05,q))
      dz+=smooth(0,.8,zz)*(.016*sin(11*xx+.53*q+seed)+.060*cos(5*xx+q+seed))*(1-smooth(.52,1,q))
      if(!upper){
        dz+=.145*smooth(.08,.69,zz)*bell((q-.35)*3.06)
        dz-=(fang?.64:.53)*(1-q)-.06*smooth(.25,.78,q)
        if(!fang)dy+=.053*abs(xx)**7-.108*rho**4+.14*bell((q-.075)*4)
      }
      else {
        dz+=.225*(1-smooth(.13,.62,q))
        dz+=.46*bell((q-.25)*4.9)*smooth(.4,-.6,zz)
      }
    }else{
      const x=xx*side
      const table=1-smooth(0,.52,q)
      const lobes=molar?bell((x+.085)*6):0
      const distal=upper&&molar?(i===6?.211:.14):.072
      width*=1-distal*smooth(.1,.83,x)*smooth(.10,-.76,zz)
      if(!upper&&i===5)width+=.05*bell((zz-.14)*2.6)*smooth(.2,1,x)
      if(upper&&i===3)width+=.025*bell((zz-.2)*3)*smooth(-.15,-.83,x)
      depth*=1-(molar?.069:.099)*x*x+.022*sin(7*x+seed)*table
      const skew=(upper&&molar?.24:.17)*x
      dz=-.07+skew-.05*cos(zz*5)-(upper?.39:.25)*bell((q-.29)*3.42)
      dz+=.13*sin(x*5.8+seed)*bell(q*2.67)
      dz+=.255*(molar?-lobes:bell(x*4.15))*smooth(.18,.72,zz)*bell(q*3.51)
      if(upper&&molar)dz-=.16*bell((x+.41)*5.6)*smooth(-.2,-.84,zz)*bell((q-.37)*5.3)
      if(i===5&&!upper)dz-=.20*bell((x-.34)*6.2)*smooth(.2,.9,zz)*bell(q*3.8)
      if(q<1.19){
        const [surface,groove]=occlusal(i,upper,x,zz,wear,rho,seed)
        // Tilt cusps toward the occlusal table and leave space for
        // the opposing cheek cusp at the inside of each marginal ridge.
        const ramp=(upper?(molar?.58:.44):.375)*smooth(.156,.94,zz)
        const seat=(upper?(i===3?.72:.31)*smooth(.52,-.19,zz):.17*smooth(.65,.13,zz))*(1-.51*wear)
        const lobule=(upper?(molar?.32:.195):.114)*smooth(.59,.95,zz)*bell((abs(x)-.46)*3.21)
        // Give the opposing buccal cusp room between the marginal ridges
        // instead of forcing the entire premolar down to clear its tip.
        const basin=upper?(molar?.225:.547)*bell((zz-.085)*2.48)*bell((x+.27)*1.69):
          (molar?.109:.26)*smooth(.34,.94,zz)*bell((x-.419)*2.9)
        dy=shoulder(surface+seat+basin-ramp-lobule,q,h,.51)
        // Occlusal shadows and a warm trace at the base of a fissure.
        const pocket=Math.min(.63,.80*groove+.136*(1-rho))
        ao-=pocket*table
      }else dy=0
    }
    const u=xx*width*end*(1-.058*(1-zz)*.5)
    // Keep the two contact faces just inside their arc-length stations.
    const lean=upper?[.335,.91,1.23][i]:[.136,.32,.46][i]
    const midline=i===0?side*(upper?.255:.15)*smooth(-.05,-.90,u*side)*bell((q-.49)*3.15)*(1-wear):0
    const spread=i===0&&upper?(.56+.52*q)*wear*side*(1-smooth(.71,1.26,q)):0
    const offset=spread+w*(.532-.045*Math.min(0,opt.spacing))*u+tilt*(1-f)-midline
      +(!back?side*lean*smooth(.22,.94,q):0)
    const threshold=w*.452
    const delta=Math.max(0,abs(offset)-threshold)
    const limit=w*.048-.0025
    const s=center+Math.sign(offset)*(Math.min(abs(offset),threshold)+limit*Math.tanh(delta/limit))
    const slope=upper?(i===0?.14:i===1?.24:.37):.23
    const rootExtension=(2.50*opt.recession+1.05*wear)*smooth(1,1.21,q)
    const y=edge+dir*rootExtension+t.cant*xx*(1-smooth(.13,1,q))+dir*(h*q+dy*end+(back?0:slope*xx*side*smooth(.34,.97,q)))
    const z=(dz+zz*d*.5*depth*end+advance*(1-f)+twist*u*(1-f))*end
    const micro=.006*sin(23*xx+q*1.3+seed)*smooth(.18,.72,zz)*end
    let pos=point(s,y,z+micro)
    if(opt.irregularity&&i<3){
      // Share Humanoit's continuous, seeded height and depth waves with
      // the native export path. The procedural surface owns its own falloff.
      // Evaluate the seeded wave on the centreline. Using the deformed
      // labial surface feeds each depth offset back into its own phase.
      const x=point(s,0,2)[0],amount=opt.irregularity*(.50+.50*smooth(3.44,7,h))*(1-smooth(.10,.93,q))*smooth(21,12,abs(x))
      const phase=opt.seed*2.39996+(upper?0:1.71),wave=x*(upper?.49:.64)+phase
      const rise=amount*(.57*sin(wave)+.28*sin(.83*x-phase*.63))
      const depthChange=amount*(.63*cos(wave)+.33*sin(.97*x+phase*.87))
      pos=point(s,y+rise,z+micro+depthChange)
    }
    const contact=smooth(.72,1,abs(xx))
    ao*=1-.29*contact-.087*smooth(.71,1.04,q)-.13*smooth(.5,1,-zz)
    ao*=1-.296*smooth(1.62,5.11,i)
    ao*=(upper?.960:.798)*(.967+.024*sin(seed*3))
    ao*=1-.037*bell((q-.18)*12)*(.5+.5*sin(xx*10))-.018*sin(xx*13+seed)*sin(4*q+xx)
    const gap=dir*(t.margin(s)-y)
    const neckShadow=(1-smooth(-.12,1.07,gap))*(.58+.42*contact)
    ao*=1-.097*neckShadow
    // A signed cap coordinate also gives the occlusal table area in
    // the portable texture atlas instead of collapsing it to a line.
    return [pos,enamel,ao,[0,q-.108*(1-rho),xx,gap]]
  },!back)
}
// A scalloped band around the necks. The arc coordinate is shared by the
// crowns and the tissue, so edited spacing and height move the papillae.
function gumLine(row,upper,opt){
  const dir=upper?1:-1
  const edge=row.at(-1).center+row.at(-1).pitch/2
  const steps=gumSteps,scale=steps/(2*(edge+3)),line=[]
  let j=0
  for(let m=0;m<=steps;m++){
    const s=(m/steps*2-1)*(edge+3)
    while(j<row.length-1&&s>row[j].center+row[j].pitch/2)j++
    const own=row[j]
    let neck=0,radius=0,sum=0,height=0
    for(let k=Math.max(j-2,0);k<=Math.min(j+2,row.length-1);k++){
      const r=row[k],weight=bell((s-r.center)/(r.pitch*.55))
      neck+=weight*r.neck
      radius+=weight*r.d/2
      height+=weight*r.h
      sum+=weight
    }
    neck/=sum;radius/=sum;height/=sum
    const front=smooth(26,7,abs(s))
    const lateral=own.i===1,fang=own.i===2
    const offset=upper?(lateral?.095:fang?.13:.094):.055
    const side=own.side
    const u=clamp(abs(s-own.center)*2/own.pitch)
    const flank=(s-own.center)*2/own.pitch*side
    const x=clamp(abs(flank-offset*front*(1-u*u)))
    const crest=1-cos(u*PI*.5)**1.63
    const fan=1-cos(x*PI*.5)**(upper?.855:1.13)
    const papilla=mix(fan,smooth(.34,1,x),upper?.165:.225)
    const scallop=mix(2.32,upper?3.68:3.19,front)*papilla*Math.min(1,height/7.8)*(1+.23*opt.wear)
    const dip=.067*sin(s*.86)+.054*sin(s*.53)
    const shelf=upper?0:1.66*(1-.86*opt.wear)*bell((abs(s)-24.0)*.167)
    const recession=opt.recession*(2.10-.45*crest-(upper?.99:.22)*bell(s*.56))
    const baseline=neck+dir*((upper?.22:.08)+dip+recession+opt.wear*front*(upper?.52:.48)-shelf)
    const rim=baseline-dir*scallop
    line.push({s,rim,baseline,radius,crest,scallop,front})
  }
  const margin=s=>{
    const u=(s+edge+3)*scale,i=Math.floor(u)
    return mix(line[i].rim,line[i+1].rim,u-i)
  }
  return {line,edge,margin,steps}
}

// A rolled labial margin and a broader lingual return. Samples are denser
// around the sulcus, where the surface changes direction within a millimetre.
const cuff=[
  [-.68,0],[-.61,.38],[-.48,.63],[-.29,.78],[-.14,.858],[-.04,.914],
  [.081,.974],[.24,1.024],[.50,1.053],[.94,1.073],[1.58,1.102],[2.44,1.156],
  [3.68,1.207],[4.98,1.19],[6.44,1.13],[7.61,1.00],[8.5,.77],[9.02,.47],[9.2,0]
]
function gingiva(layout,upper,opt){
  const {point,tissue}=layout,dir=upper?1:-1
  const {steps,edge,line}=tissue
  const pale=lerpColor(rgb(0xa95157),rgb(0xeb9394),opt.gum)
  const deep=lerpColor(rgb(0x773840),rgb(0xb85b6d),opt.gum)
  return lathe(gumSegments,steps,!upper,(angle,v,j)=>{
    const {s,baseline,radius,crest,scallop,front}=line[j]
    const u=(Math.round(18*angle/PI)+9)%36
    const taper=sqrt(1-clamp((abs(s)-edge+.9)/3.9)**2)
    const facial=u<=18
    let rise,z
    if(facial){
      rise=cuff[u][0]
      const root=bell((rise-2.51)*.57)
      const depression=(.53*root+.31*bell((rise-.30)*.65))*crest
      z=cuff[u][1]*(radius+.11*front+root*.296-depression)
      z-=.28*opt.recession*bell((rise-.22)*.93)*cuff[u][1]
      // Smile pulls the chin fold back over the lower incisor roots.
      // Taper the buried labial cuff below the sulcus while leaving
      // its rim, the crowns and the posterior bite unchanged.
      if(!upper)z-=.76*front*smooth(1.58,4.98,rise)*cuff[u][1]
      z+=.019*sin(s*2.7+rise*1.8)*cos(s*3.2-rise*1.35)*cuff[u][1]
    }else{
      rise=4.26+4.94*sin(angle)
      z=(radius+.21)*spow(cos(angle),.80)
    }
    const roll=(rise-4.26)/4.94
    const y=baseline+dir*(4.26+taper*(rise-4.26-scallop*(1-smooth(.18,6.2,rise))))
    const rim=bell((rise-.38)*1.62)
    const tint=lerpColor(pale,deep,.22+.64*smooth(-.73,.79,roll)+.08*sin(s*.95+1.5*roll)+.055*sin(s*1.77-3*roll))
    const stipple=.018*sin(s*13+sin(roll*17))*sin(s*6.2+roll*54)
    const shade=(1+stipple-.111*crest+.012*smooth(.48,-.40,rise)+.027*rim)*(1-.2*smooth(24,50,abs(s)))
    return [point(s,y,z*taper),tint,shade*(upper?.735:.607),[1,roll,crest,rim]]
  })
}
// Concave posterior wall. The two side returns close the sightline behind
// the molars without bridging the jaw or interfering with the moving tongue.
function pharynx(){
  const positions=[],idx=[],colors=[],tissue=[]
  const n=wallCols,m=wallRows
  for(let j=0;j<=m;j++)for(let i=0;i<=n;i++){
    const u=PI*(i/n-.5),t=j/m
    // The wall follows the upper jaw. Below the molars the mandible
    // slopes in toward the throat. Keep the deep central curtain for an
    // open mouth, but end its side returns above the underside of the jaw.
    const side=sin(u),base=-35+19*side*side
    const y=mix(base,21,t),taper=1-smooth(-29,-5,y)
    const x=(31.9-9*taper)*side,z=-4.2-35.5*cos(u)+2.2*sin(PI*t)-9*taper*side*side
    positions.push(x,y,z)
    const shade=(.45+.43*sin(PI*t))*(.57+.56*smooth(17,34,abs(x)))
    colors.push(.045*shade,.005*shade,.006*shade)
    tissue.push(3,0,0,0)
    if(i&&j){
      const k=i+j*(n+1)
      idx.push(k-n-2,k-n-1,k,k-n-2,k,k-1)
    }
  }
  return {positions,idx,colors,tissue}
}
// Continuous variations also accept the numbered presets in older projects.
function style(teeth){
  const {variation=0,variant,roundness=0,irregularity=0,seed=0,wear=0}=teeth
  const sample=(n,k)=>n===0?0:sin(n*1.43+k*2.72)
  const step=variation*8,lo=Math.floor(step)
  // Give explicit shape sliders priority over the preset variation.
  const {frontPair=0,canine=0}=teeth
  const value=k=>variant!=null?variation*sample(variant,k):mix(sample(lo,k),sample(lo+1,k),step-lo)
  return {
    front:frontPair+value(1)*.25*(1-.85*abs(frontPair)),spacing:teeth.spacing??0,
    round:clamp(.32+roundness*.23+value(2)*.18),rounding:roundness,seed,
    irregularity,profile:value,
    character:clamp(.41+irregularity*.59+value(3)*.21),
    canine:canine+value(4)*.25*(1-.85*canine),
    size:(teeth.length??0)*1.14+value(5)*.48,
    recession:(teeth.recession??0),white:.46,gum:.4,wear
  }
}

// Batch both arches into one indexed draw. Ranges are stable across edits.
// Each arch is rigid during speech, so only its placement changes per frame.
export function buildDentition(teeth={},cache){
  const length=Math.max(0,teeth.length??0),bite=Math.max(0,teeth.overbite??0)
  const shear=Math.abs((teeth.upperShift??0)-(teeth.lowerShift??0))
  // When a long crown and a deep bite coincide, allow the upper teeth
  // to lean outward. Preserve the user's settings and the posterior roots.
  const worn=teeth.wear??0
  const demand=length*bite+.78*worn*bite+.32*Math.max(0,bite+length+(.82*(teeth.canine??0))-1.22)
  const clearance=length*.42+bite*.57+demand*.38
  const jet=teeth.overjet??0
  // Retain just one local sculpt per viewer. Placement sliders, fitted
  // identities and pose previews never mutate these pristine buffers.
  const local=style(teeth)
  const key=cache&&JSON.stringify([local,teeth.variation,teeth.variant])
  const parts=cache&&cache.key===key?cache.parts:[true,false].map(upper=>{
    const path=layout(upper,local)
    const caps=path.row.map(t=>crown(t,local))
    return {upper,caps,gum:gingiva(path,upper,local),barrier:upper?pharynx():null}
  })
  if(cache){cache.key=key;cache.parts=parts}
  const crowns=[],arches=[]
  const positions=new Float64Array(vertices*3),colors=new Float32Array(vertices*3)
  const tissue=new Float32Array(vertices*4),indices=new Uint32Array(triangles*3)
  let cursor=0,face=0
  for(const {upper,caps,gum,barrier} of parts){
    const start=cursor,sign=upper?1:-1
    const shift=(upper?teeth.upperShift:teeth.lowerShift)??0
    const narrow=1-.09*(teeth.narrow??0)
    const vertical=(upper?1.62:-1.33)*(teeth.overbite??0)*(1-.225*length*bite-.29*worn*bite)
    const allowance=(demand*.58+(upper?0:.31*shear*(.35+length+bite)))
    const depth=sign*((jet<0?.58:1.56)*jet+clearance)
    const incline=1.12*(1+.39*Math.min(0,jet))*(1-.76*bite)*(1-.29*length)*(1-.49*worn)
    function append(part,wall=false){
      const p=part.positions
      colors.set(part.colors,cursor*3)
      tissue.set(part.tissue,cursor*4)
      const idx=part.idx
      for(let i=0;i<idx.length;i++)indices[face++]=cursor+idx[i]
      for(let i=0,k=cursor*3;i<p.length;i+=3,k+=3){
        const x=p[i],y=p[i+1],z=p[i+2]
        const front=smooth(2,17,z),flank=smooth(6,17,abs(x))*(1-smooth(20,27,abs(x)))
        const lateral=upper?shift*1.6:shift*1.6-allowance*.44*flank*Math.sign(x)
        positions[k]=(wall?x:x*narrow+lateral*(.17+.83*front))*.001
        positions[k+1]=1.536+.001*(wall?y:y-vertical*front*(1-.45*flank))
        // Bring the lower front teeth and their attached gingiva forward
        // together. Preserve the posterior bite and free up deep bites.
        const profile=(upper?-.13:.87)*incline*(1-smooth(5,15,abs(x)))*smooth(7,16,z)
        positions[k+2]=.092+.001*(wall?z:z+profile+depth*smooth(0,16,z)+sign*allowance*flank*.27*front)
      }
      cursor+=p.length/3
    }
    for(const tooth of caps){
      const first=face,lo=cursor
      append(tooth)
      crowns.push({start:lo,end:cursor,first,last:face,lower:!upper})
    }
    const gums=cursor
    append(gum)
    const wall=cursor
    if(upper)append(barrier,true)
    arches.push({start,gums,wall,end:cursor})
  }
  if(cursor!==vertices||face!==indices.length)throw Error('Invalid dental tessellation')
  if(teeth.templateCrown)transferCrowns(positions,arches,teeth.templateCrown)
  const relief=fitContacts(positions,indices,crowns,teeth.closedFrame,arches)
  // Keep the lower gum cuff seated when a long crown requires intrusion.
  const lower=arches[1]
  const centres=crowns.slice(14).map(c=>positions.slice(c.start*3,c.start*3+3))
  for(let i=lower.gums*3;i<lower.wall*3;i+=3){
    let displacement=0,total=0
    for(let j=0;j<centres.length;j++){
      const c=centres[j],d=(positions[i]-c[0])**2+(positions[i+2]-c[2])**2
      const w=1/(.000013+d)**2
      displacement+=w*relief[j]
      total+=w
    }
    positions[i+1]-=Math.max(0,displacement/total-.00015)*.86
  }
  gingivalContact(positions,tissue,arches)
  return {positions:new Float32Array(positions),colors,relief,crowns,indices,tissue,arches}
}
