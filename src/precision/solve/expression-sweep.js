import {expressions} from '../../head/catalog.js'
import {Vector3} from 'three'
import {MeshBVH,ExtendedTriangle} from 'three-mesh-bvh'
import {camera,render} from './head-orbit.js'
import {interior,meshOf} from './head-parts.js'
import {point} from './surface.js'

// Match the projected area guard in src/precision/solve/step.js. A large
// rotation alone can reduce this ratio, so inspect flags before editing.
const threshold=.07
// Slivers below 0.005 mm² in the control pose turn over in ordinary faces and
// have no direction worth comparing. They count again once the candidate opens
// one to 0.04 mm², a pixel of the finest map the verification draws. Both are
// the squared length of an edge product in metres.
const sliver=1e-16,visible=6.4e-15
export function projectedAreas(triangles,control,candidate){
  if(control.length!==candidate.length||control.length%3||triangles.length%3||
    !control.every(Number.isFinite)||!candidate.every(Number.isFinite))throw Error('Invalid head geometry')
  const a=new Vector3(),b=new Vector3(),c=new Vector3(),p=new Vector3(),q=new Vector3()
  function cross(out,v,i,j,k){
    a.fromArray(v,i)
    return out.crossVectors(b.fromArray(v,j).sub(a),c.fromArray(v,k).sub(a))
  }
  let min=Infinity,vertices,measured=0,degenerate=0,low=0,reversed=0
  for(let i=0;i<triangles.length;i+=3){
    const u=triangles[i]*3,v=triangles[i+1]*3,w=triangles[i+2]*3
    // The rig's shared topology also contains neck seams and body triangles.
    if(Math.max(u,v,w)>=control.length)continue
    const area=cross(p,control,u,v,w).lengthSq()
    cross(q,candidate,u,v,w)
    if(!area||area<=sliver&&!(q.lengthSq()>=visible)){degenerate++;continue}
    const ratio=p.dot(q)/area
    if(!Number.isFinite(ratio))throw Error('Invalid triangle')
    measured++
    if(ratio<min){min=ratio;vertices=[u/3,v/3,w/3]}
    if(ratio<threshold)low++
    if(ratio<0)reversed++
  }
  if(!measured)throw Error('No usable head triangles')
  return {measured,degenerate,low,reversed,min,vertices}
}

const extraPoses=['smile','laugh','teeth','surprise','concern','browQuery','browFurrow',
  {blinkL:1},{blinkR:1},{squint:.7,smile:.5},{smile:.8,blink:1,jawOpen:.4},
  {lookX:-.75},{lookX:.75},{lookY:-.75},{lookY:.75},{jawOpen:.65}]
export function sweep(triangles,evaluate,baseline,candidate,channel='blink'){
  const control=expressions.find(c=>c.id===channel)
  if(!control)throw Error('Unknown expression channel '+channel)
  const poses=[]
  for(let i=control.min*100;i<=control.max*100;i++)poses.push({[channel]:i/100})
  const steps=poses.length
  poses.push(...extraPoses)
  const run=(head,expression)=>evaluate({...head,expression,rawExpression:{}})
  const references=poses.map(expr=>run(baseline,expr).slice())
  const flags=[]
  let worst,flaggedSteps=0
  for(const [i,expression] of poses.entries()){
    const row={expression,...projectedAreas(triangles,references[i],run(candidate,expression))}
    if(!worst||row.min<worst.min)worst=row
    if(row.low){
      if(i<steps)flaggedSteps++
      flags.push(row)
    }
  }
  return {channel,threshold,steps,flaggedSteps,extraPoses:poses.slice(steps),worst,flags}
}

// Triangle areas on the skin cannot reveal a gum or a globe passing through
// it. Look at each pose from the front, the sides and below. An inner part is
// through the skin when a camera meets it just before outer skin facing the
// same camera, and runs along that skin. Teeth seen between open lips have no
// such skin behind them, or only the edge of a lip that faces another way.
export const contactPoses=[{},...[.2,.4,.6,.8,1].map(blink=>({blink})),...extraPoses,{jawOpen:.35},{jawOpen:1},{smile:1}]
export const contactViews=[[0,0],[35,0],[-35,0],[75,0],[-75,0],[0,-40],[45,-35],[-45,-35],[0,30]]
const pitch=.4,extent=370,reach=6
const closeUp=(yaw,tilt)=>camera(yaw,tilt,{size:extent,mm:pitch,center:[0,-42,20],floorY:-Infinity,drop:0,ids:true})

// Skin and inner parts of one posed head, ready for any number of cameras.
export function layers(head,parts){
  const skin=millimetres(head.anchor),solid=[],index=[],owner=[]
  for(const {name,positions,index:t} of interior(head,parts)){
    const start=solid.length/3,p=positions===head.anchor?skin:millimetres(positions)
    for(const v of p)solid.push(v)
    for(let i=0;i<t.length;i+=3){index.push(start+t[i],start+t[i+1],start+t[i+2]);owner.push(name)}
  }
  const shell=meshOf(skin,parts.outer),inner=meshOf(new Float32Array(solid),index)
  return {shell,inner,owner,shellNormal:normals(shell),innerNormal:normals(inner),
    q:new Float32Array(Math.max(solid.length,skin.length))}
}

// Per pixel, the height in mm of an inner part above the skin it came through.
// Zero means hidden or in contact, Infinity means seen through an opening.
export function pierced({shell,inner,shellNormal,innerNormal,q},cam){
  const front=facing(shell,cam),a=render(front,q,cam),b=render({geometry:inner},q,cam)
  const height=new Float32Array(a.depth.length)
  for(let i=0;i<height.length;i++){
    if(b.faces[i]<0)continue
    const gap=b.depth[i]-a.depth[i]
    // No outer skin in front or behind. The part shows through an opening.
    if(a.faces[i]<0||gap>reach){height[i]=Infinity;continue}
    if(gap<=.05)continue
    const u=3*front.source[a.faces[i]],w=3*b.faces[i]
    if(shellNormal[u]*innerNormal[w]+shellNormal[u+1]*innerNormal[w+1]+shellNormal[u+2]*innerNormal[w+2]>=.5)height[i]=gap
  }
  return {height,depth:b.depth,faces:b.faces,skin:i=>front.source[a.faces[i]]}
}

export function throughSkin(head,parts,views=contactViews){
  const scene=layers(head,parts),rows={},visible={},area=n=>n*pitch*pitch
  for(const [yaw,tilt] of views){
    const cam=closeUp(yaw,tilt),{height,depth,faces,skin}=pierced(scene,cam),seen={},open={}
    for(let i=0;i<height.length;i++){
      const gap=height[i]
      if(!gap)continue
      const name=scene.owner[faces[i]]
      if(gap===Infinity){open[name]=(open[name]??0)+1;continue}
      const row=seen[name]??={count:0,heightMm:0}
      row.count++
      if(gap>row.heightMm){
        row.heightMm=gap
        row.at=cam.world(i%extent,Math.floor(i/extent),depth[i]).toArray()
        row.vertex=parts.outer[3*skin(i)]
      }
    }
    for(const [name,{count,...row}] of Object.entries(seen)){
      if(!rows[name]||area(count)>rows[name].areaMm2)rows[name]={areaMm2:area(count),...row,view:[yaw,tilt]}
    }
    if(!yaw&&!tilt)for(const [name,n] of Object.entries(open))visible[name]=area(n)
  }
  return {through:rows,visible}
}

function normals({attributes,index}){
  const p=attributes.position.array,t=index.array,out=new Float32Array(t.length)
  const a=new Vector3(),b=new Vector3(),c=new Vector3()
  for(let i=0;i<t.length;i+=3){
    a.fromArray(p,3*t[i]);b.fromArray(p,3*t[i+1]).sub(a);c.fromArray(p,3*t[i+2]).sub(a)
    b.cross(c).normalize().toArray(out,i)
  }
  return out
}

function millimetres(p){
  const out=new Float32Array(p.length)
  for(let i=0;i<p.length/3;i++)point(p,i).toArray(out,3*i)
  return out
}
function facing({attributes,index},{s,c,u,v}){
  const p=attributes.position.array,t=index.array,keep=[],source=[]
  const x=s*v,y=u,z=c*v
  for(let i=0;i<t.length;i+=3){
    const a=3*t[i],b=3*t[i+1],d=3*t[i+2]
    const e=p[b]-p[a],f=p[b+1]-p[a+1],g=p[b+2]-p[a+2],h=p[d]-p[a],j=p[d+1]-p[a+1],k=p[d+2]-p[a+2]
    if((f*k-g*j)*x+(g*h-e*k)*y+(e*j-f*h)*z<=0)continue
    keep.push(t[i],t[i+1],t[i+2]);source.push(i/3)
  }
  return {geometry:meshOf(p,keep),source}
}

// Pairs of skin triangles that pass through each other. Neighbours share a
// vertex and always touch, so leave them out.
export function selfContacts(positions,triangles){
  const g=meshOf(millimetres(positions),triangles),bvh=new MeshBVH(g,{indirect:true})
  const t=g.index.array,p=g.attributes.position.array,box=new Set()
  const a=new ExtendedTriangle(),line={start:new Vector3(),end:new Vector3()}
  const fill=(tri,i)=>{
    tri.a.fromArray(p,3*t[3*i]);tri.b.fromArray(p,3*t[3*i+1]);tri.c.fromArray(p,3*t[3*i+2])
    tri.needsUpdate=true
  }
  const pairs=[]
  const lo=new Vector3(),hi=new Vector3()
  for(let i=0;i<t.length/3;i++){
    fill(a,i)
    lo.copy(a.a).min(a.b).min(a.c);hi.copy(a.a).max(a.b).max(a.c)
    bvh.shapecast({
      intersectsBounds:b=>b.min.x<=hi.x&&b.max.x>=lo.x&&b.min.y<=hi.y&&b.max.y>=lo.y&&b.min.z<=hi.z&&b.max.z>=lo.z,
      intersectsTriangle(tri,j){
        if(j<=i||[0,1,2].some(m=>[0,1,2].some(n=>t[3*i+m]===t[3*j+n])))return false
        if(a.intersectsTriangle(tri,line,true)&&line.start.distanceTo(line.end)>.02){
          box.add(i);box.add(j);pairs.push([i,j])
        }
        return false
      }
    })
  }
  return {pairs,triangles:[...box]}
}

// Pairs already in contact on the unfitted head in the same pose do not count
// against the fit. Two rings of tolerance absorb a contact that only slid.
export function newContacts(parts,before,after){
  const known=new Set()
  for(const f of selfContacts(before,parts.outer).triangles)for(let k=0;k<3;k++)known.add(parts.outer[3*f+k])
  for(let ring=0;ring<2;ring++)for(const i of [...known])for(const j of parts.links[i])known.add(j)
  const rows={}
  for(const f of selfContacts(after,parts.outer).triangles){
    if([0,1,2].some(k=>known.has(parts.outer[3*f+k])))continue
    const name=parts.regions[f]
    if(name!=='Neck')rows[name]=(rows[name]??0)+1
  }
  return rows
}

const folding=['smile','laugh',{jawOpen:.65},{blink:1}]
const mouth=['upper teeth','lower teeth','upper gum','lower gum','tongue','throat wall']
export function contactSweep({data,rig,parts,baseline,head,limits,poses=contactPoses,views,folds=folding,
  evaluate=h=>rig.apply({positions:data.anchor},h).head}){
  const run=(h,expression)=>evaluate({...h,expression,rawExpression:{}})
  const rows={},closure=[],contacts=[]
  for(const expression of poses){
    const {through,visible}=throughSkin(run(head,expression),parts,views)
    // The reference is only needed where the candidate shows anything at all.
    let reference
    const base=()=>reference??=throughSkin(run(baseline,expression),parts,views)
    for(const [part,row] of Object.entries(through)){
      if(row.areaMm2<=limits.through.area||row.heightMm<=limits.through.height)continue
      const baselineMm2=base().through[part]?.areaMm2??0
      if(row.areaMm2-baselineMm2<=limits.through.area)continue
      const entry=rows[part]??={part,poses:0,worst:null}
      entry.poses++
      if(!entry.worst||row.areaMm2>entry.worst.areaMm2)entry.worst={expression,...row,baselineMm2}
    }
    if(expression.blink===1||expression.blinkL===1||expression.blinkR===1)for(const [side,part] of [['L','left eyeball'],['R','right eyeball']]){
      if(expression['blink'+(side==='L'?'R':'L')]===1)continue
      const value=visible[part]??0
      if(value>limits.lidGap&&value>limits.lidGap+(base().visible[part]??0))
        closure.push({region:part,value,limit:limits.lidGap,expression,reason:'the lids stay open'})
    }
    if(typeof expression==='object'&&!Object.keys(expression).length){
      const gap=v=>mouth.reduce((sum,part)=>sum+(v[part]??0),0),value=gap(visible)
      if(value>limits.lipGap&&value>limits.lipGap+gap(base().visible))
        closure.push({region:'Lips',value,limit:limits.lipGap,expression,reason:'the lips do not seal'})
    }
  }
  for(const expression of folds){
    const found=newContacts(parts,run(baseline,expression).anchor.slice(),run(head,expression).anchor)
    if(Object.keys(found).length)contacts.push({expression,regions:found})
  }
  return {poses:poses.length,through:Object.values(rows).sort((a,b)=>b.worst.areaMm2-a.worst.areaMm2),closure,contacts}
}
