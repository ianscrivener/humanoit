import {DoubleSide,Ray,Vector3} from 'three'
import {MeshBVH} from 'three-mesh-bvh'
import {meshOf} from '../../../../src/precision/solve/head-parts.js'
import {fiberState} from '../../../../src/portrait/fiber-light.js'
import {plantFacialRoots} from '../../../../src/portrait/facial-roots.js'
import {browFollicles} from '../../../../src/portrait/brow-fibers.js'
import {browStyle} from '../../../../src/portrait/brows.js'
import {projector as binder} from '../../../../src/portrait/attachment.js'
import {bodyFrameScore} from '../../../../src/character/body-controls.js'
import {upperLipLoop,lowerLipLoop,lashTop} from '../../../../src/portrait/pigment.js'
import {HEAD} from '../../../../src/head/archive.js'
import {measure,projector,sourcePixel} from './project.mjs'

const unit={width:2,height:2,density:[255,255,255,255],confidence:[255,255,255,255]}
const round=n=>Math.round(n*1e4)/1e4
export function diagnostics({ctx,frame},figure,lab,fields,sizes,previous={}){
  const {body}=ctx,mesh={positions:frame.positions,index:body.triangles}
  const geometry=meshOf(mesh.positions,mesh.index),tree=new MeshBVH(geometry,{indirect:true})
  const ray=new Ray(),piercing={}
  function reentry(path){
    // The first station belongs on skin. Discard only a small root
    // tolerance, then test every shaft segment against the posed surface.
    let arc=0
    for(let k=1;k<path.length;k++){
      ray.origin.copy(path[k-1])
      ray.direction.subVectors(path[k],path[k-1])
      const d=ray.direction.length(),near=Math.max(0,.00002-arc)
      if(d>near&&tree.raycastFirst(ray.set(ray.origin,ray.direction.normalize()),DoubleSide,near,d))return true
      arc+=d
    }
    return false
  }
  const views=[lab.front,lab.left].map((view,k)=>{
    const align=lab.report.alignment[k]
    const visible=align.accepted?projector(mesh,view,align):()=>undefined
    const pixel=point=>{
      const {x,y}=point.clone().project(view.camera)
      return sourcePixel((x+1)/2,(1-y)/2,align.referenceRect,...sizes[k]).map(round)
    }
    return {pixel,visible:r=>!!visible(r,unit),read:visible}
  })
  const pos=(src,j)=>new Vector3().fromArray(src,j)
  const edges=indices=>indices.map(id=>{
    const target=pos(body.anchor,id*3)
    target.x=-target.x
    let best=Infinity,other
    const p=new Vector3()
    for(let j=0;j<3*HEAD;j+=3){
      const d=p.fromArray(body.anchor,j).distanceToSquared(target)
      if(d<best){best=d;other=j}
    }
    return [id*3,other].map(j=>views[0].pixel(pos(frame.positions,j)))
  })
  const ordered=points=>points.sort((a,b)=>a[0]-b[0])
  const edge=ordered(edges(upperLipLoop).flat()),lash=edges(lashTop)
  const lower=ordered(edges(lowerLipLoop).flat())
  const lids=[0,1].map(side=>ordered(lash.map(pair=>pair[side])))
  const crosses=([x,y],edge,sign=1)=>{
    const i=edge.findIndex(v=>v[0]>x)
    if(i<1)return false
    const [a,b]=edge[i-1],[c,d]=edge[i]
    return sign*(y-b-(d-b)*(x-a)/(c-a))>0
  }
  const layers=fields.beard?plantFacialRoots(body,false,true):{}
  if(fields.brow){
    const m=Math.max(0,Math.min(1,.5+.5*bodyFrameScore(body,frame)))
    const style=browStyle(ctx.s.look,m,(frame.head??frame.rest.head)?.brows)
    layers.brow=browFollicles(style,body.anchor,binder(body,false,true).sample).map(c=>c.root)
  }
  const result={},lip={roots:0,tips:0,ids:[]},lid={roots:0,tips:0,ids:[]}
  const lowerLip={roots:0,tips:0,ids:[]}
  figure.group.updateMatrixWorld(true)
  for(const [key,name] of Object.entries({brow:'Fitted brow fibers',beard:'Beard',mustache:'Mustache'})){
    const field=fields[key==='brow'?'brow':'beard']
    if(!field)continue
    piercing[key]=[]
    const mesh=figure.group.getObjectByName(name)
    fiberState(mesh)?.pose?.sync()
    const {roots,points,segments}=mesh.userData.faceFibers
    const active=new Map(roots.map((r,i)=>[r.id,i]))
    result[key]=layers[key].map(r=>{
      const {id,j,k,l,u,v}=r
      const i=active.get(id),a=frame.positions
      const p=pos(a,j).multiplyScalar(1-u-v).addScaledVector(pos(a,k),u).addScaledVector(pos(a,l),v)
      const shaft=n=>pos(points,3*(i*(segments+1)+n)).applyMatrix4(mesh.matrixWorld)
      const forward=views[0],side=views[1],position=forward.pixel(p),left=side.pixel(p)
      const frontVisible=forward.visible(r),leftVisible=side.visible(r)
      const read=frontVisible&&forward.read(r,field)
      const row={id,position,left,active:i!=null,frontVisible,leftVisible,
        sample:read?read.amount:null,confidence:read?measure(field,read.x,read.y).confidence:0,
        observedConfidence:read?.confidence??0}
      if(previous[key]){
        row.previousActive=previous[key].has(id)
        row.previousLengthMm=previous[key].get(id)??null
      }
      if(i!=null){
        const path=Array.from({length:segments+1},(_,n)=>shaft(n))
        const tip=path[segments],center=path[Math.round(segments/2)]
        row.lengthMm=path.slice(1).reduce((d,q,n)=>d+1000*q.distanceTo(path[n]),0)
        if(!Number.isFinite(row.lengthMm))throw Error('Invalid measured strand length.')
        if(reentry(path))piercing[key].push(id)
        row.tip=forward.pixel(tip);row.leftTip=side.pixel(tip)
        row.center=forward.pixel(center);row.leftCenter=side.pixel(center)
        if(key==='mustache'){
          if(crosses(position,edge))lip.roots++
          if(crosses(row.tip,edge))lip.tips++
          if(path.some(p=>crosses(forward.pixel(p),edge)))lip.ids.push(id)
        }
        if(key==='beard'){
          const touches=point=>crosses(point,lower,-1)&&crosses(point,edge)
          if(touches(position))lowerLip.roots++
          if(touches(row.tip))lowerLip.tips++
          if(path.some(p=>touches(forward.pixel(p))))lowerLip.ids.push(id)
        }
        if(key==='brow'){
          const touches=point=>lids.some(lid=>crosses(point,lid))
          if(touches(position))lid.roots++
          if(touches(row.tip))lid.tips++
          if(path.some(p=>touches(forward.pixel(p))))lid.ids.push(id)
        }
      }
      return row
    })
  }
  geometry.dispose()
  return {result,lip,lid,lowerLip,piercing}
}
