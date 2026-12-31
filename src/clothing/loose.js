import {buttonFaces,buttonRegion} from './pattern-buttons.js'
import {armPanel,sleeveJoints} from './pattern-sleeve.js'
import {clearLap} from './seated-pleats.js'
import {armClearance} from './dress-shirt.js'
import {shoeClearance} from './trousers.js'
import {restFit,samePose} from './rest-fit.js'
import {BufferAttribute,BufferGeometry,DynamicDrawUsage,Group,LineBasicMaterial,LineSegments,Mesh,Vector3} from 'three'
import {displayMesh} from './loose-surface.js'
import {normals} from '../math/mesh.js'
import {bodyParts} from './body-parts.js'
import {bodyColliders} from './cloth-contact.js'
import {cutKey,drapeKey,fitKey,readDrape} from './drape.js'
import {garmentInput} from './nedo.js'
import {createWaistContact} from './contact.js'
import {meshPattern} from './pattern-mesh.js'
import {normalizePattern,updateAnchors} from './pattern.js'
import {createGarmentMaterial,updateGarmentMaterial} from './shader.js'

// The pose and dynamics engines overwrite the same position buffers. A frame
// object or position-array identity is not a reliable signal for BVH refits.
// Share one snapshot and collider across all garments on the same body.
const poses=new WeakMap()
function collisionPose(body,frame){
  if(body.dynamicPreview)return {version:0}
  const {positions,triangles=body.triangles}=frame.refinement??frame
  let pose=poses.get(body)
  if(!pose||pose.triangles!==triangles||pose.positions.length!==positions.length){
    pose={positions:positions.slice(),triangles,version:0}
    poses.set(body,pose)
  }else{
    let i=0
    while(i<positions.length&&positions[i]===pose.positions[i])i++
    if(i===positions.length)return pose
    pose.positions.set(positions)
    pose.version++
  }
  return pose
}

// The editor holds a surface and constraints. All pattern physics runs in NeDO.
export function patternSurface(layout,item){
  const n=layout.positions.length/3
  const pinned=new Uint8Array(n)
  for(const i of layout.pins)pinned[i]=1
  return {positions:layout.positions.slice(),indices:layout.indices,pinned,outward:true,waistband:item.type==='skirt'||!!item.pattern.trousers,
    thickness:item.regions.whole.physical.thickness*.001,
    strain:new Float32Array(n),damage:new Float32Array(n),contact:new Float32Array(n)}
}

// Measure the displayed solution. Never integrate an alternate trajectory.
export function measurePattern(cloth,rest,tree){
  const {positions:p,indices:t,strain,contact}=cloth
  strain.fill(0)
  const length=(a,i,j)=>Math.hypot(a[i]-a[j],a[i+1]-a[j+1],a[i+2]-a[j+2])
  for(let k=0;k<t.length;k+=3)for(let h=0;h<3;h++){
    const a=t[k+h],b=t[k+(h+1)%3],d=length(rest,3*a,3*b)
    if(d<1e-6)continue
    const value=length(p,3*a,3*b)/d-1
    if(Math.abs(value)>Math.abs(strain[a]))strain[a]=value
    if(Math.abs(value)>Math.abs(strain[b]))strain[b]=value
  }
  if(tree)for(let i=0;i<contact.length;i++){
    contact[i]=tree.closest(p[3*i],p[3*i+1],p[3*i+2],.01)
      ?Math.min(1,Math.max(0,(.01-Math.hypot(tree.dx,tree.dy,tree.dz))/.005)):0
  }
}

// Draw only the selected panel's open edges. The line belongs to the editor
// and must not intercept a pick or alter the garment's exported material.
function panelTrim(mesh,group,topology){
  const {position,normal}=mesh.geometry.attributes
  const border=new Map()
  for(let i=group.start;i<group.start+group.count;i+=3){
    for(let j=0;j<3;j++){
      const a=topology[i+j],b=topology[i+(j+1)%3]
      const key=Math.min(a,b)*position.count+Math.max(a,b)
      if(!border.delete(key))border.set(key,[a,b])
    }
  }
  const vertices=Array.from(border.values()).flat()
  const points=new BufferAttribute(new Float32Array(vertices.length*3),3).setUsage(DynamicDrawUsage)
  const geometry=new BufferGeometry().setAttribute('position',points)
  const material=new LineBasicMaterial({color:0xffbd75,transparent:true,opacity:.85,depthWrite:false,toneMapped:false})
  const line=new LineSegments(geometry,material)
  line.raycast=()=>{}
  line.frustumCulled=false
  line.renderOrder=5
  mesh.add(line)
  function sync(){
    for(let i=0;i<vertices.length;i++){
      const k=3*vertices[i]
      for(let j=0;j<3;j++)points.array[i*3+j]=position.array[k+j]+.0006*normal.array[k+j]
    }
    points.needsUpdate=true
  }
  return {sync,dispose(){
    line.removeFromParent()
    geometry.dispose()
    material.dispose()
  }}
}

function surface(pattern,cloth,item,refresh){
  const geo=new BufferGeometry()
  const display=displayMesh(cloth,pattern)
  const {indices,uv,attrs:attributes}=display
  geo.setIndex(new BufferAttribute(indices,1))
  geo.setAttribute('uv',new BufferAttribute(uv,2))
  if(display.grain)geo.setAttribute('pleatGrain',new BufferAttribute(display.grain,3))
  for(const [key,values] of Object.entries(attributes)){
    const size=key==='position'||key==='normal'?3:1
    geo.setAttribute(key,new BufferAttribute(values,size).setUsage(DynamicDrawUsage))
  }
  const panels=pattern.groups
  const materials=panels.map(({id,start,count,topstitch},i)=>{
    geo.addGroup(4*start,4*count,i)
    return createGarmentMaterial((item.regions[id]??item.regions.whole).material,{region:id,type:item.type,refresh,topstitch,pleated:!!display.grain})
  })
  const mesh=new Mesh(geo,materials)
  mesh.castShadow=mesh.receiveShadow=true
  mesh.name=item.name
  let trim,selected
  function dress(item,diagnostic,highlight){
    mesh.name=item.name
    if(selected!==highlight){
      selected=highlight
      trim?.dispose()
      const group=geo.groups[panels.findIndex(p=>p.id===selected)]
      trim=group?panelTrim(mesh,group,display.topology):null
      trim?.sync()
    }
    for(let i=0;i<panels.length;i++){
      const region=panels[i].id,entry=item.regions[region]??item.regions.whole
      updateGarmentMaterial(materials[i],entry.material,{region,type:item.type,diagnostic})
    }
  }
  function sync(tree,layers,trunk){
    display.sync(tree,layers,trunk)
    normals(attributes.position,indices,attributes.normal)
    trim?.sync()
    for(const key of Object.keys(attributes))geo.attributes[key].needsUpdate=true
    geo.computeBoundingBox()
    geo.computeBoundingSphere()
  }
  function dispose(){
    trim?.dispose()
    mesh.removeFromParent()
    geo.dispose()
    for(const mat of materials)mat.dispose()
  }
  return {mesh,sync,dress,dispose}
}

export function createLoose(body,item,frame,{refresh,layer=0,identity}={}){
  const group=new Group()
  const waist=createWaistContact(body)
  const pins=new Map()
  let pattern,cloth,draw,anchors,rest,cut,physical,pose,version,disposed=false
  let cutId,design,bands,applied,delta,awake=0,held=null,dirty=false,lastLayers=[],under=[],overlay='',highlight=null
  const posedCut=()=>item.pattern.trousers||item.pattern.panels.some(armPanel)
  const shapeKey=()=>JSON.stringify([item.pattern,item.regions.whole.fit,layer,!!frame.seated,
    body.dynamicPreview?null:item.pattern.trousers||item.pattern.shirt?Array.from(frame.joints):
      item.pattern.panels.some(armPanel)?sleeveJoints(body,frame):null])
  function wake(){
    awake=.9
    dirty=true
  }
  function build(key,fit=fitKey(frame.restPositions,body,item)){
    const layout=meshPattern(item.pattern,{body,frame:body.dynamicPreview?identity():frame,item,layer})
    const next=patternSurface(layout,item)
    const view=surface(layout,next,item,refresh)
    draw?.dispose()
    pattern=layout;cloth=next;draw=view
    group.name=item.name
    group.visible=item.visible!==false
    group.add(draw.mesh)
    anchors=layout.positions.slice()
    rest=frame.restPositions
    cut=key
    // Saved garments normalize key order and fill defaults. Hash that same
    // representation once per cut so reloading keeps a valid drape.
    design=normalizePattern(item.pattern,item.type,true)
    cutId=cutKey(frame.restPositions,layout,layout.pleats?'pleated':undefined,fit)
    applied=delta=null
    pins.clear()
    held=null
    wake()
  }

  function update(nextFrame,nextItem,dt,diagnostic='',layers=lastLayers,selection=null,contacts=bands){
    if(disposed)return
    frame=nextFrame;item=nextItem
    group.name=item.name
    group.visible=item.visible!==false
    if(!group.visible)return
    bands=contacts
    lastLayers=layers
    layer=layers.length
    // Another piece can take the place of one underneath.
    if(layers.some((cloth,i)=>cloth!==under[i])){under=layers.slice();dirty=true}
    const key=shapeKey()
    const nextPose=collisionPose(body,frame)
    const posed=pose!==nextPose||version!==nextPose.version
    const fit=frame.restPositions===rest?cutId.slice(0,8):fitKey(frame.restPositions,body,item)
    const recut=key!==cut||fit!==cutId.slice(0,8)
    if(recut)build(key,fit)
    else rest=frame.restPositions
    if(posed||recut){
      pose=nextPose;version=pose.version
      updateAnchors(pattern,body,frame,anchors)
      // A settling waistband moves its own skin collider. Refresh the
      // anchors, but do not extend its lifetime on each feedback step.
      if(!dt)wake()
    }
    const settings=body.dynamicPreview?null:drapeKey(cutId,item,design,bands)
    let record=body.dynamicPreview?null:still.choose(item.drape,settings,frame.rotations,anchors.length,rest)
    if(posedCut()&&record&&(record.key!==settings||!samePose(record.rotations,frame.rotations)))record=null
    if(record!==applied){
      applied=record
      delta=record?readDrape(record):null
      wake()
    }
    if(physical!==settings){
      physical=settings
      wake()
    }
    overlay=diagnostic
    highlight=selection
    draw.dress(item,overlay,highlight)
    if(posed||dirty||dt>0){
      cloth.thickness=item.regions.whole.physical.thickness*.001
      cloth.positions.set(anchors)
      if(delta)for(let i=0;i<anchors.length;i++)cloth.positions[i]+=delta[i]
      for(const [i,target] of pins)cloth.positions.set(target,3*i)
      if(held)cloth.positions.set(held.xyz,3*held.index)
      waist.update(pattern,cloth,frame)
      if(body.dynamicPreview){
        // Section workers only supply physical particle positions for the
        // attachments. Subdivide and shade once, after the NeDO bake.
        draw.mesh.geometry.attributes.position.array.set(cloth.positions)
      }else{
        const tree=bodyColliders(body,{refinement:pose})[0]?.tree
        if(pattern.lap&&tree)clearLap(cloth.positions,tree,cloth.pinned)
        measurePattern(cloth,pattern.lap?.neutral??pattern.positions,tree)
        draw.sync(tree,layers,pattern.shirt?bodyParts(body,pose):null)
      }
      dirty=false
      awake=Math.max(0,awake-dt)
    }
  }

  const still=restFit({pattern:true})
  function bakeInput(){
    const key=drapeKey(cutId,item,design,bands),record=item.drape,base=anchors.slice()
    const rotations=frame.rotations.slice(),extra=[...pins.keys()]
    const positions=base.slice()
    for(const [i,target] of pins)positions.set(target,3*i)
    const shoe=item.pattern.trousers?.shoe
    const collision=shoe?shoeClearance(body,frame,shoe):
      item.pattern.shirt?armClearance(body,frame):frame.positions
    return {key,base,rotations,
      valid:()=>!disposed&&key===drapeKey(cutId,item,design,bands)&&record===item.drape&&!held&&
        extra.length===pins.size&&extra.every(i=>pins.has(i))&&
        rotations.every((v,i)=>Math.abs(v-frame.rotations[i])<1e-5),
      input:garmentInput(body,[collision],[{pattern,item,poses:[positions],extra}])}
  }

  function pick(hit){
    if(!draw||hit?.object!==draw.mesh||!hit.face)return null
    const {materialIndex}=hit.face
    const button=pattern.buttons?.[Math.floor((hit.faceIndex-4*cloth.indices.length/3)/buttonFaces)]
    if(button)return {index:button.index,region:buttonRegion,panel:pattern.groups[pattern.panelIds[button.index]].id,
      side:cloth.positions[3*button.index]>0?'left':'right'}
    // Four display faces for each physical triangle. Pick a real particle.
    const start=Math.floor(hit.faceIndex/4)*3
    const a=cloth.indices[start],b=cloth.indices[start+1],c=cloth.indices[start+2]
    const local=draw.mesh.worldToLocal(hit.point.clone())
    const v=new Vector3()
    let distance=Infinity,index=a
    for(const id of [a,b,c]){
      const d=v.fromArray(cloth.positions,3*id).distanceToSquared(local)
      if(d<distance){index=id;distance=d}
    }
    const id=pattern.groups[materialIndex]?.id
    return {index,region:Object.hasOwn(item.regions,id)?id:'whole',panel:id,side:local.x>0?'left':'right'}
  }
  function pull(hit,xyz){
    const index=typeof hit==='number'?hit:pick(hit)?.index
    if(!Number.isInteger(index)||index<0||index>=cloth.positions.length/3)return
    held={index,xyz}
    cloth.positions.set(xyz,3*index)
    wake()
  }
  function release(){
    if(!held)return
    held=null;wake()
  }
  function pin(index,enabled=true){
    if(!Number.isInteger(index)||index<0||index>=cloth.pinned.length)return
    cloth.pinned[index]=Number(enabled||pattern.pins.includes(index))
    if(enabled)pins.set(index,cloth.positions.slice(3*index,3*index+3))
    else pins.delete(index)
    wake()
  }
  function repair(){
    cloth.damage.fill(0)
    wake()
  }
  function reset(){
    // The original arrangement may be far from today's animated pose.
    cut=undefined
    update(frame,item,0,overlay,lastLayers,highlight)
  }
  function diagnostics(){
    let strain=0,damage=0,contact=0
    if(cloth)for(let i=0;i<cloth.strain.length;i++){
      strain=Math.max(strain,cloth.strain[i])
      damage=Math.max(damage,cloth.damage[i])
      contact=Math.max(contact,cloth.contact[i])
    }
    return {strain,damage,contact}
  }
  function dispose(){
    disposed=true
    pins.clear()
    draw?.dispose()
    group.removeFromParent()
    held=null;awake=0
  }
  // The containing scene supplies inner layers on the first update. Construct
  // a ready-to-draw mesh immediately even when a caller only requests a still.
  build(shapeKey())
  draw.sync()
  return {group,update,pick,pull,pin,bakeInput,rest:still,get baked(){return !!applied&&applied===item.drape&&applied.key===physical},pinIndices:()=>Array.from(pins.keys()),release,repair,reset,dispose,diagnostics,
    contact:waist.contact,elasticEdges:waist.elasticEdges,
    get active(){return group.visible&&(!!held||awake>0)},get cloth(){return cloth}}
}
