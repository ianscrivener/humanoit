import {footBinding,footsieData} from '../platform/footsie.js'
import {footCageMap} from './foot-anatomy-map.js'
import {coverSamples} from './foot-anatomy-cover.js'
import {importFootCover} from './foot-contacts.js'
import {seatCortex,padStops} from './foot-anatomy-spacing.js'
import {rigidPart} from './foot-anatomy-rigid.js'

const unit=t=>Math.min(1,Math.max(0,t))

// Some isolated reverse-face pairs in the atlas enclose no volume.
// Ignore those pairs without changing vertex order or the embedding.
function faces({pts,faces},sign){
  const degree=new Uint32Array(pts.length/3)
  for(const v of faces)degree[v]++
  const result=[]
  for(let i=0;i<faces.length;i+=3){
    const a=faces[i],b=faces[i+1],c=faces[i+2]
    if(degree[a]===2&&degree[b]===2&&degree[c]===2)continue
    result.push(a,sign>0?b:c,sign>0?c:b)
  }
  return Uint32Array.from(result)
}

// The fitted tissue stores material coordinates on the skin cage. Evaluate
// them against the same native vertices after all posing and contact so no
// second animation or skeleton ever has to be synchronized to the editor.
function embedding(link,map,stencil){
  const {index,weight,gap}=link
  if(index.length!==weight.length||index.length!==stencil*gap.length)throw Error('Invalid tissue stencil.')
  const native=Uint32Array.from(index,i=>map[i])
  const samples=new Float32Array(gap.length*3)
  function sample(skin,out=samples){
    for(let i=0,j=0;i<out.length;i+=3){
      let x=0,y=0,z=0
      for(let k=0;k<stencil;k++,j++){
        const v=3*native[j],w=weight[j]
        x+=w*skin[v]
        y+=w*skin[v+1]
        z+=w*skin[v+2]
      }
      out[i]=x
      out[i+1]=y
      out[i+2]=z
    }
    return out
  }
  function load(field){
    if(!field)return 0
    let peak=0
    for(let i=0,j=0;i<gap.length;i++){
      let total=0
      for(let k=0;k<stencil;k++,j++)total+=weight[j]*field[native[j]]
      peak=Math.max(peak,total)
    }
    return unit(peak)
  }
  return {sample,load}
}

// The labelled muscle paths change length under ankle rotation and toe
// bends. Use relative shortening (tension for tendons) as an animation
// cue, not a measured force. Average the two end bands to suppress noise.
function excursion(points){
  const low=[Infinity,Infinity,Infinity],high=[-Infinity,-Infinity,-Infinity]
  for(let i=0;i<points.length;i++){
    low[i%3]=Math.min(low[i%3],points[i])
    high[i%3]=Math.max(high[i%3],points[i])
  }
  const span=high.map((v,i)=>v-low[i]),length=Math.max(...span),axis=span.indexOf(length)
  const start=[],end=[]
  for(let k=0;k<points.length;k+=3){
    const f=(points[k+axis]-low[axis])/length
    if(f<.12)start.push(k)
    if(f>.88)end.push(k)
  }
  function average(p,group,d){
    let x=0
    for(const k of group)x+=p[k+d]
    return x/group.length
  }
  return p=>{
    const delta=d=>average(p,start,d)-average(p,end,d)
    return Math.hypot(delta(0),delta(1),delta(2))
  }
}

// Near the cut at the knee some fibres extend beyond the fitted boundary.
// Transport their offset along the tibia. The inside samples follow skin
// directly, including compression, lateral spread and pad rebound.
function softPart(source,link,bind,sign){
  const {kind,pts,expand,mode}=source
  if(link.gap.length*3!==pts.length)throw Error('Incompatible Footsie tissue fit.')
  const pad=kind==='pad',measure=pad?null:excursion(pts)
  let neutral=0
  function calibrate(rest){
    if(measure)neutral=measure(bind.sample(rest))
  }
  const offsets=[],expansion=new Float32Array(link.gap.length)
  for(let j=0,k=0;k<pts.length;k+=3,j++){
    const h=link.offset
    if(h[k]*h[k]+h[k+1]*h[k+1]+h[k+2]*h[k+2]>.01)offsets.push(k)
    expansion[j]=unit((link.gap[j]-.6)/3)*Math.hypot(expand[k],expand[k+1],expand[k+2])*.001
  }
  function update(part,frame,digits,tibia){
    const p=bind.sample(frame.positions,part.positions)
    const tension=kind==='tendon'
    part.pressure=pad?bind.load(frame.footPressure??frame.dynamics?.pressure):0
    part.activation=pad?part.pressure:unit((tension?1:-1)*(measure(p)/Math.max(.001,neutral)-1)*6)
    const fill=mode==='heel'?digits.heelPadding:mode==='ball'?digits.ballPadding:digits.toesPulp
    const gain=pad?.004*((digits.footFat??0)+(fill??0)):part.activation*(tension?.08:.32)
    const h=link.offset
    for(const k of offsets){
      const m=tibia.elements,x=h[k]*sign*.001,y=h[k+1]*.001,z=h[k+2]*.001
      p[k]+=m[0]*x+m[3]*y+m[6]*z
      p[k+1]+=m[1]*x+m[4]*y+m[7]*z
      p[k+2]+=m[2]*x+m[5]*y+m[8]*z
    }
    if(!gain)return
    // Expand along the local radial direction of the transported part.
    // Per-vertex gains taper before reaching its enclosing skin.
    let cx=0,cy=0,cz=0
    for(let i=0;i<p.length;i+=3){cx+=p[i];cy+=p[i+1];cz+=p[i+2]}
    cx*=3/p.length;cy*=3/p.length;cz*=3/p.length
    for(let i=0,k=0;k<p.length;i++,k+=3){
      const x=p[k]-cx,y=p[k+1]-cy,z=p[k+2]-cz
      const scale=gain*expansion[i]/Math.max(.002,Math.sqrt(x*x+y*y+z*z))
      p[k]+=scale*x
      p[k+1]+=scale*y
      p[k+2]+=scale*z
    }
  }
  return {calibrate,update}
}

export function bindFootAnatomy(body,side,fit,atlas,links,importedCover){
  if(links.anatomy!==atlas.sha256)throw Error('Anatomy and tissue data are from different fits.')
  const map=footCageMap(body,fit,side),sign=side==='left'?1:-1
  const cover=coverSamples(fit,map,sign,body,importedCover),parts=[],solvers=[]
  const seated=seatCortex(atlas.parts)
  let tibia
  for(const source of atlas.parts){
    const {id,name,kind,pts}=source
    const label=side==='left'?name:name.replace(/\b[Ll]eft\b/g,s=>s==='Left'?'Right':'right')
    const part={id,label,kind,positions:new Float32Array(pts.length),indices:faces(source,sign),
      pressure:0,activation:0,ground:0,thickness:0}
    const link=links.parts[id],bind=embedding(link,map,links.stencil)
    const measure=cover.collect(source,link)
    if(kind==='bone'){
      const rigid=rigidPart(seated.get(id),link.point,sign)
      if(source.joint===0&&!tibia)tibia=rigid.rotation
      solvers.push({part,measure,calibrate:rest=>rigid.calibrate(bind.sample(rest)),
        update:(_,frame)=>rigid.pose(bind.sample(frame.positions),part.positions)})
    }else solvers.push({part,measure,...softPart(source,link,bind,sign)})
    parts.push(part)
  }
  cover.dispose()
  const settle=padStops(atlas.parts,parts)
  // Body edits can reuse a buffer in place. Compare just this side's
  // rest coordinates, then reuse each rigid fit through the entire take.
  const last=new Float64Array(map.length*3).fill(NaN)
  function update(frame,digits={}){
    const rest=frame.restPositions??frame.rest?.positions??body.anchor
    const controls={...digits,...digits[side]}
    let changed=false
    for(let i=0,k=0;i<map.length;i++){
      for(let j=3*map[i],end=j+3;j<end;j++,k++){
        if(rest[j]!==last[k]){changed=true;last[k]=rest[j]}
      }
    }
    for(const item of solvers){
      const {part}=item
      if(changed)item.calibrate(rest)
      item.update(part,frame,controls,tibia)
    }
    settle()
    for(const item of solvers){
      const {part}=item
      item.measure(part,frame.positions)
      let y=Infinity
      for(let i=1;i<part.positions.length;i+=3)y=Math.min(y,part.positions[i])
      part.ground=1000*y
    }
  }
  return {map,parts,update}
}

export async function createFootAnatomy(body,side='left'){
  const [fit,atlas,links]=await Promise.all([footBinding(),footsieData('anatomy'),footsieData('coupling')])
  const cover=await importFootCover(body,fit,side)
  return bindFootAnatomy(body,side,fit,atlas,links,cover)
}
