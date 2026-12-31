import {armPanel,sleeveLayout} from './pattern-sleeve.js'
import {trouserLayout} from './trousers.js'
import {shirtLayout} from './dress-shirt.js'
import {followLap,constrainLap} from './seated-pleats.js'
import {Matrix4,Vector3} from 'three'
import {bodyColliders} from './cloth-contact.js'

const clamp=(n,a,b)=>Math.min(b,Math.max(a,n))
const mix=(a,b,t)=>a+(b-a)*t
const smooth=v=>{const t=clamp(v,0,1);return t*t*(3-2*t)}
const size=frame=>clamp((frame?.stature||170)/170,.65,1.45)
export function waistHeight(frame,positions=frame?.positions){
  if(!frame)return 170*.00615
  const samples=frame.tapes?.waist?.samples
  if(!samples?.length)throw Error('This garment needs a waist tape.')
  return samples.reduce((v,[i,k,l,a,b,c])=>v+a*positions[3*i+1]+b*positions[3*k+1]+c*positions[3*l+1],0)/samples.length
}

// Horizontal sections of the posed body. Walk each convex half-outline at
// constant arc speed, so the two side seams meet even on asymmetric bodies.
const lanes=40,step=.018,lower=37,upper=30
function section(points,extra){
  if(points.length<4)return
  points.sort((a,b)=>a.x-b.x||a.z-b.z)
  const left=points[0],right=points.at(-1)
  const x=(left.x+right.x)/2
  // A single extreme-X vertex can jump between the front and back of the
  // upper arm. Tie the cut to the mid-depth plane for a stable side seam.
  let near=-Infinity,far=Infinity
  for(const p of points){near=Math.max(near,p.z);far=Math.min(far,p.z)}
  const z=(near+far)*.5
  points.unshift({x:left.x-.0001,z})
  points.push({x:right.x+.0001,z})
  if(right.x-left.x<.08)return
  const arc=[]
  for(const sign of [1,-1]){
    const path=[]
    for(const p of points){
      while(path.length>1){
        const a=path.at(-2),b=path.at(-1)
        if(sign*((b.x-a.x)*(p.z-b.z)-(b.z-a.z)*(p.x-b.x))<0)break
        path.pop()
      }
      path.push(p)
    }
    let len=0
    const lengths=path.map((v,i)=>i===0?0:len+=Math.hypot(v.x-path[i-1].x,v.z-path[i-1].z))
    let k=1
    const line=[]
    for(let i=0;i<=lanes;i++){
      const d=i*len/lanes
      while(k<path.length-1&&lengths[k]<d)k++
      const t=(d-lengths[k-1])/(lengths[k]-lengths[k-1]||1)
      const a=path[k-1],b=path[k]
      const dx=mix(a.x,b.x,t)-x,dz=mix(a.z,b.z,t)-z
      const scale=1+extra/Math.max(.035,Math.hypot(dx,dz))
      line.push({x:x+dx*scale,z:z+dz*scale})
    }
    arc.push(line)
  }
  return {x,z,arc}
}

export function sections(body,frame,waist,extra){
  const rows=Array.from({length:lower+upper+1},()=>[])
  const p=frame?.positions,anchor=body?.anchor,r=body?.regions
  const scale=size(frame)
  let high=waist+.375*scale
  if(p&&anchor){
    high=waist
    for(let i=0;i<anchor.length/3;i++){
      const x=Math.abs(anchor[3*i]),y=anchor[3*i+1]
      if(x>.225||y>1.53||y<.19||(r?.bicep?.[i]||0)+(r?.forearm?.[i]||0)+(r?.hand?.[i]||0)+(r?.arms?.[i]||0)>.35)continue
      const py=p[3*i+1]
      if(x>.086&&x<.146&&y>1.28&&y<1.51)high=Math.max(high,py)
      const row=lower+(py-waist)/step
      const a={x:p[3*i],z:p[3*i+2]}
      for(let k=Math.max(0,Math.ceil(row-1.3));k<=Math.min(rows.length-1,row+1.3);k++)rows[k].push(a)
    }
    high=clamp(high,waist+.275*scale,waist+.445*scale)
  }
  const slices=rows.map(row=>section(row,extra))
  const fallback=section(Array.from({length:80},(_,i)=>({x:Math.sin(i*Math.PI/40)*.146*scale,z:Math.cos(i*Math.PI/40)*.101*scale})),extra)
  function read(index,u,side){
    const s=slices[index]||fallback,t=clamp(u*lanes,0,lanes),i=Math.min(lanes-1,Math.floor(t)),line=s.arc[side]
    return {x:mix(line[i].x,line[i+1].x,t-i),z:mix(line[i].z,line[i+1].z,t-i),cx:s.x,cz:s.z}
  }
  function at(y,u,side){
    const k=clamp(lower+(y-waist)/step,0,rows.length-1.001),i=Math.floor(k)
    const a=read(i,u,side),b=read(i+1,u,side)
    return {x:mix(a.x,b.x,k-i),z:mix(a.z,b.z,k-i),cx:mix(a.cx,b.cx,k-i),cz:mix(a.cz,b.cz,k-i)}
  }
  return {at,high:high+extra}
}

export function arrangement(pattern,{body,frame,item,layer=0}={}){
  const waist=waistHeight(frame),scale=size(frame)
  const fit=item?.regions?.whole?.fit||{}
  const autoSize=fit.autoSize??pattern.kind!=='custom'
  const ease=clamp(1+(fit.ease||0)*.01,.25,2.5),length=clamp((fit.length??100)*.01,.1,3)
  const extra=.001*((fit.offset??3)+Math.max(0,layer)*2.5+2)
  const {at,high}=sections(body,frame,waist,extra)
  const skirt=pattern.kind==='skirt',custom=pattern.kind==='custom'
  // Scale the underlying cut with the avatar's waist and stature. Ease is
  // retained in rest lengths so the solver can redistribute fullness.
  const cm=frame?.tapes?.waist?.cm
  if(frame&&autoSize&&!(cm>0))throw Error('This garment needs a waist measurement.')
  const sx=autoSize?clamp(cm>35?cm/70:scale,.58,1.6):1
  const sy=(autoSize?(skirt?scale:(high-waist)/.363):1)*length
  const top=skirt?waist:high
  const neck=body?.jointNames?.indexOf('neck_01')
  const centerZ=neck>=0&&frame?.joints?frame.joints[neck*3+2]:at(high-.095,.5,0).cz
  // This is the wrap frame of the original block, independent from the
  // edited cut. Altering a panel's width must change its fit in the scene.
  function nominalWidth(dy){
    if(custom)return 225
    const lerp=(a,b,start,end)=>mix(a,b,clamp((dy-start)/(end-start),0,1))
    // Invert a monotone quadratic in the vertical coordinate.
    function curve(a,b,c,y0,y1,y2){
      const d=y1-y0,v=clamp(dy-y0,0,y2-y0)
      const t=v/(d+Math.sqrt(Math.max(0,d*d+(y2-2*y1+y0)*v)))
      return mix(mix(a,b,t),mix(b,c,t),t)
    }
    if(skirt&&pattern.block==='knife')return dy<=180?curve(180,238,250,0,72,180):lerp(250,366,180,342)
    if(skirt)return dy<=195?curve(180,243,250,0,74,195):lerp(250,331,195,488)
    if(dy<198)return 225
    if(dy<363)return curve(225,215,184,198,275,363)
    if(pattern.kind==='shirt')return curve(184,235,235,363,430,519)
    return dy<=555?curve(184,235,254,363,430,555):lerp(254,342,555,905)
  }
  const trousers=custom&&pattern.trousers&&frame?.joints&&body?trouserLayout(pattern,body,frame,fit):null
  const shirt=custom&&pattern.shirt&&frame?.joints&&body?shirtLayout(pattern,body,frame,fit,sections):null
  function panelLayout(panel){
    const wrap=trousers?.(panel)??shirt?.(panel)
    const points=panel.points
    const center=panel.layout?.x??(Math.min(...points.map(p=>p.x))+Math.max(...points.map(p=>p.x)))*.5
    const origin=panel.layout?.y??Math.min(...points.map(p=>p.y))
    const sleeve=armPanel(panel)?sleeveLayout(pattern,panel,body,frame,center,origin,sx*ease*.001,sy*.001,extra):null
    const side=Number(panel.placement==='back'),sign=side?-1:1
    const rotation=(panel.rotation||0)*Math.PI/180,c=Math.cos(rotation),s=Math.sin(rotation)
    const grain=(panel.grain||0)*Math.PI/180,cg=Math.cos(grain),sg=Math.sin(grain)
    return p=>{
      const dx=p.x-center,dy=p.y-origin,localX=dx*sx*.001*ease,localY=dy*sy*.001
      if(sleeve){
        const {x,y,z}=sleeve(dx,dy)
        return {x:x+(panel.offsetX||0)*.001,y:y+(panel.offsetY||0)*.001,z:z+(panel.offsetZ||0)*.001,
          u:cg*localX+sg*localY,v:sg*localX-cg*localY}
      }
      const vertical=top-localY,below=waist-vertical
      const lowerPart=smooth((below/scale-.155)/.35)
      const width=nominalWidth(dy)
      const u=.5+dx/(2*width)
      const pos=at(Math.min(high-.08,Math.max(waist-.205*scale,vertical)),u,side)
      let x=pos.x,z=pos.z,y=vertical,restY=localY
      if(wrap){
        const point=wrap(dx,dy)
        x=point.x;y=point.y;z=point.z
      }else if(custom){
        x=localX
        z=at(vertical,.5,side).z+sign*.016
      }else{
        const spread=(Math.max(.9,ease)-1)*.14*scale
        const angle=(clamp(u,0,1)-.5)*Math.PI
        const flute=.008*Math.sin(10*angle)*Math.sin(Math.PI*clamp(u,0,1))
        const flare=(lowerPart*(.045+flute)+Math.max(0,below/scale-.5)*.08)*scale
        // A cut wider than the standard half-circumference opens at the
        // sides. Avoid folding every excess vertex onto one seam point.
        const excess=(u-clamp(u,0,1))*width*.002*sx
        x+=(spread+flare)*Math.sin(angle)+excess
        z+=sign*(spread+flare)*Math.cos(angle)
        if(!skirt){
          // Shoulder seams bridge the front and back over the clavicles.
          const topEdge=clamp((Math.abs(dx)-79)/63,0,1)*18
          const h=clamp((dy-topEdge)/100,0,1)
          x=mix(dx*scale*.001,x,smooth(h))
          z=mix(centerZ,z,1-(1-h)**2)
          y+=scale*(.024*Math.sin(Math.PI*h)+.003*(1-h))
          if(autoSize)restY+=scale*.055*Math.min(1,dy/110)
        }
      }
      return {x:c*x+s*z+(panel.offsetX||0)*.001,y:y+(panel.offsetY||0)*.001,
        z:c*z-s*x+(panel.offsetZ||0)*.001,
        u:cg*localX+sg*restY,v:sg*localX-cg*restY}
    }
  }
  return panelLayout
}

// A pressed garment keeps a compliant rest frame attached to the pelvis.
// Save this frame once per fitting. Repose it rigidly first, then replace
// the actual pin positions with the more precise skin attachment solve.
function pelvisBasis(body,frame){
  if(!body?.jointNames||!frame?.joints)return null
  const ids=['pelvis','thigh_l','thigh_r','spine_03'].map(name=>body.jointNames.indexOf(name))
  if(ids.some(i=>i<0))return null
  const [o,l,r,spine]=ids.map(i=>new Vector3().fromArray(frame.joints,3*i))
  const x=l.sub(r).normalize(),z=x.clone().cross(spine.sub(o)).normalize()
  if(!x.lengthSq()||!z.lengthSq())return null
  return new Matrix4().makeBasis(x,z.clone().cross(x),z).setPosition(o)
}

// Bind each authored pin to the nearest skin triangle. Keep its offset in
// triangle coordinates so animated joints rotate the offset along with skin.
function axes(p,a,b,c){
  const o=new Vector3().fromArray(p,3*a)
  const u=new Vector3().fromArray(p,3*b).sub(o).normalize()
  const n=new Vector3().fromArray(p,3*c).sub(o).cross(u).normalize()
  return [u,n,new Vector3().crossVectors(n,u)]
}
// Use a separate cache key because the animation collider can include local
// refinement vertices that aren't stable across frames. Bind to base skin.
const surfaces=new WeakMap()
export function attachAnchors(mesh,body,frame){
  if(!frame?.positions||!body?.triangles?.length)return []
  let surface=surfaces.get(body)
  if(!surface||surface.triangles!==body.triangles){
    surface={triangles:body.triangles}
    surfaces.set(body,surface)
  }
  const p=frame.positions,t=body.triangles,x=mesh.positions
  const tree=bodyColliders(surface,{positions:p})[0].tree
  const anchors=[]
  if(mesh.pleats)mesh.bindPelvis=pelvisBasis(body,frame)?.invert()
  // The horizontal wrap misses some concave armhole and shoulder features.
  // Resolve those before pinning so a contact projection cannot stretch the
  // entire panel against an anchor buried underneath the surface.
  for(let k=0;k<x.length;k+=3){
    for(let pass=0;pass<6;pass++){
      if(!tree.closest(x[k],x[k+1],x[k+2],.075,null))break
      const gap=tree.dx*tree.nx+tree.dy*tree.ny+tree.dz*tree.nz
      if(gap>=.00395)break
      const d=.004-gap
      x[k]+=d*tree.nx;x[k+1]+=d*tree.ny;x[k+2]+=d*tree.nz
    }
  }
  if(mesh.lap)constrainLap(mesh,tree)
  for(const id of mesh.pins){
    const k=3*id
    if(!tree.closest(x[k],x[k+1],x[k+2],Infinity,null))continue
    const j=tree.face,a=t[j],b=t[j+1],c=t[j+2]
    const w=[1-tree.u-tree.v,tree.u,tree.v]
    const delta=new Vector3(tree.dx,tree.dy,tree.dz)
    anchors.push({id,a,b,c,w,d:axes(p,a,b,c).map(axis=>axis.dot(delta))})
  }
  return anchors
}

export function updateAnchors(mesh,body,frame,out=mesh.positions){
  const p=frame?.positions
  if(mesh.pleats&&out!==mesh.positions){
    const delta=mesh.bindPelvis&&pelvisBasis(body,frame)?.multiply(mesh.bindPelvis)
    if(delta){
      const v=new Vector3()
      for(let i=0;i<mesh.positions.length;i+=3)v.fromArray(mesh.positions,i).applyMatrix4(delta).toArray(out,i)
    }else out.set(mesh.positions)
    if(mesh.lap&&frame.seated)followLap(mesh,frame,out)
  }
  if(!p||!mesh.anchors?.length){
    for(const id of mesh.pins)for(let k=3*id;k<3*id+3;k++)out[k]=mesh.positions[k]
    return out
  }
  const q=new Vector3()
  for(const {id,a,b,c,w,d} of mesh.anchors){
    const basis=axes(p,a,b,c)
    q.fromArray(p,3*a).multiplyScalar(w[0])
    q.addScaledVector(new Vector3().fromArray(p,3*b),w[1]).addScaledVector(new Vector3().fromArray(p,3*c),w[2])
    for(let k=0;k<3;k++)q.addScaledVector(basis[k],d[k])
    q.toArray(out,3*id)
  }
  return out
}
