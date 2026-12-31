import {createHash} from 'node:crypto'
import {sectionLabels,orderedSections} from './room-sections.mjs'
import {unzipSync} from 'fflate'
import {readProject} from '../../src/app/storage.js'
import {bindRuntime,engineFor} from '../../src/app/runtime.js'
import {readIdentity} from '../../src/epic/identity-files.js'
import {hasRegions} from '../../src/head/regions.js'
import {neutralState} from '../../src/rig/schema.js'
import {fittingPose} from '../../src/clothing/tailored.js'
import {waistHeight} from '../../src/clothing/pattern-fit.js'

const hash=data=>createHash('sha256').update(data).digest('hex')
const mm=a=>Array.from(a,x=>Number.isFinite(x)?x*1000:NaN)

export async function readWearer(bytes,library){
  // Read project.json without importing even one attachment into editor storage.
  const s=neutralState(await readProject(bytes,library,{faceOnly:true}))
  if(s.engine!=='epic')throw Error('Choose an Epic body project.')
  const wanted=new Set(['face','body'].flatMap(k=>s.attachments[k]?['assets/'+s.attachments[k].id]:[]))
  let size=0
  const assets=wanted.size?unzipSync(bytes,{filter:file=>{
    if(!wanted.has(file.name))return false
    size+=file.originalSize
    if(size>350e6)throw Error('Identity attachments exceed the project budget.')
    return true
  }}):{}
  for(const path of wanted)if(!assets[path]||hash(assets[path])!==path.slice(7))
    throw Error('Missing or damaged identity attachment.')
  return {s,assets}
}

export async function packetFromProject(bytes,loadEngine=engineFor){
  const runtime=await loadEngine('epic'),{root,library}=runtime
  const {s,assets}=await readWearer(bytes,library)
  await root.enableReference()
  const head=await root.enableHead()
  if(s.detail?.muscleDefinition&&!runtime.athletic&&!root.definitionField)throw Error('Restore the Athletic body source.')
  let file=null
  for(const kind of ['face','body']){
    const meta=s.attachments[kind]
    if(!meta)continue
    const source=await readIdentity(root,kind,assets['assets/'+meta.id],meta)
    if(kind==='body')file=source
  }
  if(!file&&s.preset.startsWith('ue:'))file=await library.load(s.preset)
  if(hasRegions(s.head)||s.layers.length||['preset','archive','blend'].includes(file?.kind)||
    s.attachments.body?.format==='creator-body')await head.enableCreator()
  const ctx={runtime,library,s,file,body:root}
  bindRuntime(ctx)
  await ctx.prepareBlend(s)
  return bodyPacket(root,fittingPose(root,ctx.fitIdentity()))
}

// Intersect triangles directly so sections include arms, legs and open edges.
// Half-open intervals avoid duplicating edges at vertices on the slice.
function slices(p,indices){
  const rows=new Map()
  for(let i=0;i<indices.length;i+=3){
    const v=[3*indices[i],3*indices[i+1],3*indices[i+2]]
    const h=v.map(k=>p[k+1])
    for(let y=20*Math.ceil(Math.min(...h)/20);y<Math.max(...h);y+=20){
      const segment=[]
      for(let j=0;j<3;j++){
        const a=v[j],b=v[(j+1)%3]
        if((p[a+1]>y)===(p[b+1]>y))continue
        const t=(y-p[a+1])/(p[b+1]-p[a+1])
        segment.push(p[a]+t*(p[b]-p[a]),p[a+2]+t*(p[b+2]-p[a+2]))
      }
      if(segment[0]===segment[2]&&segment[1]===segment[3])continue
      if(!rows.has(y))rows.set(y,{y,segments:[]})
      rows.get(y).segments.push(...segment)
    }
  }
  return [...rows.values()].sort((a,b)=>a.y-b.y)
}

export function bounds(p){
  const min=[Infinity,Infinity,Infinity],max=min.map(v=>-v)
  for(let i=0;i<p.length;i++){
    min[i%3]=Math.min(min[i%3],p[i])
    max[i%3]=Math.max(max[i%3],p[i])
  }
  return {min,max,size:max.map((v,i)=>v-min[i])}
}

const coordinate=x=>Number.isFinite(x)&&Math.abs(x)<10000
const vector=(a,n)=>Array.isArray(a)&&a.length===n&&a.every(coordinate)

function validateFrame({positions,indices,joints,dimensions}){
  if(!Array.isArray(positions)||positions.length<9||positions.length%3||!positions.every(coordinate))
    throw Error('Invalid wearer surface.')
  if(!Array.isArray(indices)||!indices.length||indices.length%3||
    !indices.every(i=>Number.isInteger(i)&&i>=0&&i<positions.length/3))
    throw Error('Invalid wearer triangle indices.')
  if(!Array.isArray(joints)||!joints.length||joints.some(j=>typeof j?.name!=='string'||!j.name||
    !vector(j.xyz,3)||!vector(j.xyzw,4)||Math.abs(Math.hypot(...j.xyzw)-1)>.001)||
    new Set(joints.map(j=>j.name)).size!==joints.length)
    throw Error('Invalid wearer joint transform.')
  const actual=bounds(positions)
  if(!coordinate(dimensions?.stature)||dimensions.stature<=0||!coordinate(dimensions.waistY)||
    ['min','max','size'].some(k=>!vector(dimensions[k],3)||actual[k].some((x,i)=>x!==dimensions[k][i])))
    throw Error('Invalid wearer dimensions.')
}

export function bodyPacket(body,ref){
  const positions=mm(ref.positions),indices=Array.from(body.triangles)
  const joints=body.jointNames.map((name,i)=>({name,
    xyz:mm(ref.joints.slice(i*3,i*3+3)),xyzw:Array.from(ref.rotations.slice(i*4,i*4+4))}))
  const packet={version:1,units:'mm',pose:'fittingPose',joints,
    dimensions:{...bounds(positions),stature:ref.stature*10,waistY:waistHeight(ref)*1000},
    sections:[],positions,indices}
  validateFrame(packet)
  packet.sections=slices(positions,indices)
  const labels=sectionLabels(body,positions.length/3)
  if(labels)packet.sectionLabels=labels
  return {...packet,id:hash(JSON.stringify(packet))}
}

function validatePacket({id,...packet}){
  if(packet.version!==1||packet.units!=='mm'||packet.pose!=='fittingPose'||hash(JSON.stringify(packet))!==id)
    throw Error('Unsupported or changed body packet. Regenerate it from the project.')
  validateFrame(packet)
}

export function wearerSections(packet){
  validatePacket(packet)
  return orderedSections(packet)
}

export function restore(packet){
  validatePacket(packet)
  const metres=a=>Float32Array.from(a,x=>x*.001)
  const {joints,positions,indices,dimensions}=packet
  return {body:{jointNames:joints.map(j=>j.name),triangles:Uint32Array.from(indices)},
    ref:{positions:metres(positions),joints:metres(joints.flatMap(j=>j.xyz)),
      rotations:Float32Array.from(joints.flatMap(j=>j.xyzw)),stature:dimensions.stature/10}}
}
