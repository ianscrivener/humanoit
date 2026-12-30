import {epicExportNotice} from '../epic/export-terms.js'
import {assembly} from '../dna/archive.js'
import {faceLayout} from '../dna/face.js'
import {Reader} from '../dna/format.js'
import {zipSync,strToU8} from 'fflate'
import {Vector3} from 'three'
import {nativeTemplates} from '../character/components.js'
import {nativeChart,surfaceTemplate} from './surface-template.js'

export const slots={combined:'Full character',body:'Body',head:'Head',teeth:'Teeth',eyeLeft:'Left eye',eyeRight:'Right eye'}
const cache=new Map(),charts=new Map()
async function component(id){
  const {readComponent}=await import('../character/direct.js')
  return readComponent(id)
}
// Concurrent head, body and combined template requests share one mesh
// reconstruction. A failed read must still allow a later import to retry.
function profileChart(version){
  if(!charts.has(version))charts.set(version,component('body').then(body=>nativeChart(body,version))
    .catch(error=>{charts.delete(version);throw error}))
  return charts.get(version)
}
function indexList(r,count){
  const len=r.u32()
  if(count!==undefined&&len!==count)throw Error('Template layout size mismatch')
  return Uint32Array.from({length:len},()=>r.u32())
}
async function topology(slot){
  if(import.meta.env?.HUMANOIT_PROFILE_ONLY){
    if(slot==='teeth'||slot==='eyeLeft'||slot==='eyeRight'){
      const face=await component('face')
      if(slot==='teeth'&&face.proceduralMouth)return dentalTemplate(face)
      if(slot!=='teeth'&&face.eyeRings)return eyeTemplate(face,slot)
    }else if(nativeTemplates)return surfaceTemplate(await profileChart(),slot)
    const {converted}=await import('../character/compatibility.js')
    return converted('layout-'+slot)
  }
  let meta,ids
  if(slot==='combined'||slot==='body'){
    const a=await assembly(),k=slot+'0'
    ids=slot==='body'?a.bodyIndex0:null
    meta={name:slot+'_lod0_mesh',count:ids?.length||a.counts[0],layout:a[k+'Topology'],uv:a[k+'UV']}
  }else meta=await faceLayout(slot)
  return decodeLayout(slot,meta,ids)
}

const columns=32,rings=24,equator=rings/2,eyeTriangleCount=2*columns*rings

// Keep the fitted XYZ slots welded and in their original order. Unwrap the
// two hemispheres onto separate discs so the seam stays away from the iris.
// Unequal V centres also disambiguate flipped charts on import.
export function eyeTemplate(face,slot){
  const order=face.eyeRings[slot==='eyeLeft'?0:1],triangles=face[slot+'Faces']
  const count=columns*rings+2
  if(order?.length!==count||new Set(order).size!==count||
     order.some(i=>!Number.isInteger(i)||i<0||i>=count)||triangles?.length!==3*eyeTriangleCount)
    throw Error('Invalid eye template layout')
  const vertex=Uint32Array.from({length:count+columns},(_,i)=>i)
  const uv=new Float32Array(2*vertex.length),row=new Uint8Array(count)
  const seam=new Uint16Array(count)
  for(const [i,id] of order.entries()){
    const r=i?1+Math.floor((i-1)/columns):0
    const angle=2*Math.PI*((i-1)%columns)/columns
    row[id]=r
    function project(k,back){
      const radius=.23*(back?(rings+1-r)/(rings+1-equator):r/equator)
      uv[2*k]=(back?.75:.25)+(back?-1:1)*radius*Math.cos(angle)
      uv[2*k+1]=(back?.55:.45)+radius*Math.sin(angle)
    }
    project(id,r>equator)
    if(r===equator){
      const k=count+(i-1)%columns
      vertex[k]=id
      seam[id]=k
      project(k,true)
    }
  }
  const faces=new Int32Array(4*eyeTriangleCount).fill(-1)
  for(let i=0,k=0;i<triangles.length;i+=3,k+=4){
    const a=row[triangles[i]],b=row[triangles[i+1]],c=row[triangles[i+2]]
    const max=Math.max(a,b,c)
    if(max-Math.min(a,b,c)!==1)throw Error('Invalid eye template face')
    for(let j=0;j<3;j++){
      const id=triangles[i+j]
      faces[k+j]=max>equator&&row[id]===equator?seam[id]:id
    }
  }
  const tex=Uint32Array.from(vertex.keys())
  return {slot,name:slot+'_lod0_mesh',count,uv,vertex,tex,faces,triangleCount:eyeTriangleCount,proceduralEye:true}
}

// Both revisions have the same point and triangle counts. Only a failed
// current match can request the previous polygon and UV correspondence.
async function legacyLayout(t){
  const {inventory,converted}=await import('../character/compatibility.js')
  const key='layout-'+t.slot
  if(!Object.hasOwn(await inventory({legacy:true}),key))return
  const old=await converted(key)
  if(!old.proceduralEye&&!old.nativeSurface&&old.slot===t.slot&&old.count===t.count&&old.triangleCount===t.triangleCount)return old
}

// The portrait stores a tissue mask in V. It is many-to-one, so untextured
// templates give each generated point a unique correspondence in that band.
// Preserve the coordinates on the editable crowns and gingiva.
export function dentalTemplate({toothUV,teethFaces,attachments}){
  const uv=toothUV.slice(),count=uv.length/2
  const vertex=Uint32Array.from({length:count},(_,i)=>i)
  const soft=i=>toothUV[2*i+1]<.6
  const lining=vertex.filter(soft),width=Math.ceil(Math.sqrt(lining.length))
  for(const [j,i] of lining.entries()){
    uv[2*i]=(j%width+.5)/width
    uv[2*i+1]=.05+.5*(Math.floor(j/width)+.5)/width
  }
  const faces=[],seen=new Set(teethFaces),rim=new Map()
  for(let k=0;k<teethFaces.length;k+=3){
    const tri=teethFaces.subarray(k,k+3)
    if(tri.length!==3||tri.some(i=>i>=count||soft(i)!==soft(tri[0])))throw Error('Invalid dental template face')
    faces.push(...tri,-1)
    if(soft(tri[0]))continue
    for(let j=0;j<3;j++){
      const a=tri[j],b=tri[(j+1)%3],key=Math.min(a,b)*count+Math.max(a,b)
      if(!rim.delete(key))rim.set(key,[a,b,tri[(j+2)%3]])
    }
  }
  // Detaching the lining can isolate a few rigid gum points. Keep those
  // addressable in a DCC by extending the nearest outward-facing edge on
  // the same arch. This never changes the renderer's jaw pins or geometry.
  const point=i=>new Vector3().fromArray(attachments,3*i)
  const upper=i=>toothUV[2*i+1]>.801
  for(const i of vertex)if(!seen.has(i)){
    let best=Infinity,edge
    if(!soft(i))for(const [key,[a,b,c]] of rim){
      if(upper(i)!==upper(a)||upper(i)!==upper(b))continue
      const p=point(i),x=point(a),y=point(b)
      const d=p.distanceToSquared(x)+p.distanceToSquared(y)
      if(d>=best)continue
      const axis=y.sub(x)
      if(axis.clone().cross(point(c).sub(x)).dot(p.sub(x).cross(axis))<=0)continue
      best=d;edge=key
    }
    if(edge===undefined)throw Error('Unconnected dental template point')
    const [a,b]=rim.get(edge)
    faces.push(b,a,i,-1)
    rim.delete(edge)
  }
  return {slot:'teeth',name:'teeth_lod0_mesh',count,uv,vertex,tex:vertex,faces:Int32Array.from(faces),
    triangleCount:faces.length/4,proceduralMouth:true}
}
export function decodeLayout(slot,meta,ids){
  const uvReader=new Reader(meta.uv),n=uvReader.u32()
  const uv=new Float32Array(n*2)
  for(let i=0;i<n;i++)uv[i*2]=uvReader.float()
  uvReader.expect(n)
  for(let i=0;i<n;i++)uv[2*i+1]=uvReader.float()
  uvReader.done()
  const reader=new Reader(meta.layout)
  const vertex=indexList(reader),tex=indexList(reader,vertex.length)
  indexList(reader,vertex.length)
  const faces=new Int32Array(4*reader.u32()).fill(-1)
  let triangleCount=0
  for(let i=0;i<faces.length;i+=4){
    const size=reader.u32()
    triangleCount+=size-2
    if(size!==3&&size!==4)throw Error('Unexpected template polygon')
    for(let j=i;j<i+size;j++)faces[j]=reader.u32()
  }
  return {slot,count:meta.count,name:meta.name,ids,uv,vertex,tex,faces,triangleCount}
}
export function layout(slot,triangleCount,{legacyEye=false,legacySurface=false,subdivision=false,previousFlow=false}={}){
  if(!Object.hasOwn(slots,slot))throw Error('Choose a template slot')
  if(!cache.has(slot))cache.set(slot,topology(slot).catch(e=>{cache.delete(slot);throw e}))
  const current=cache.get(slot)
  // Native OBJ revisions share point order and UVs, but their polygon
  // boundaries differ. Rebuild v1 only on an unmatched v2 import. The
  // original subdivision is already available without reading any archive.
  if(previousFlow||subdivision)return current.then(async t=>{
    if(!t.nativeSurface||triangleCount!==t.triangleCount)return
    const chart=await profileChart()
    if(!chart.chartSource)return
    if(subdivision)return surfaceTemplate({...chart,...chart.chartSource},slot)
    if(chart.surfaceFlow===2)return surfaceTemplate(await profileChart(1),slot)
  })
  if(legacyEye||legacySurface)return current.then(t=>
    (legacyEye&&t.proceduralEye||legacySurface&&t.nativeSurface)&&triangleCount===t.triangleCount?legacyLayout(t):undefined)
  if(slot!=='teeth'||triangleCount===undefined)return current
  // Only consult the local conversion record when importing an older mesh.
  // The caller still validates the complete polygon and UV correspondence.
  return current.then(async t=>{
    if(!t.proceduralMouth||triangleCount===t.triangleCount)return t
    // The intermediate preview already had a procedural tongue. Its
    // dental template used a different rim and fewer triangles.
    const key=triangleCount===8050?'layout-teeth-8050':triangleCount===8350?'layout-teeth':null
    if(!key)return t
    const {converted,inventory}=await import('../character/compatibility.js')
    if(!Object.hasOwn(await inventory({legacy:true}),key))return t
    const old=await converted(key)
    if(old.slot!==slot||old.count!==t.count||old.triangleCount!==triangleCount)return t
    return {...old,legacyDental:true}
  })
}

export function templateOBJ(t,p){
  if(p.length!==3*t.count)throw Error('Template geometry changed vertex count')
  const lines=['# Humanoit · Creator template, neutral space, Y up, centimetres','# Preserve point order or UV correspondence.','o '+t.name]
  for(let i=0;i<p.length;i+=3)lines.push('v '+p[i]+' '+p[i+1]+' '+p[i+2])
  for(let i=0;i<t.uv.length;i+=2)lines.push('vt '+t.uv[i]+' '+t.uv[i+1])
  for(let i=0;i<t.faces.length;i+=4){
    let s='f'
    for(let j=i;j<i+4;j++){
      const id=t.faces[j]
      if(id>=0)s+=' '+(t.vertex[id]+1)+'/'+(t.tex[id]+1)
    }
    lines.push(s)
  }
  return lines.join('\n')+'\n'
}
export async function templatePositions(slot,rest,neutral){
  if(slot==='combined')return Float32Array.from(rest,x=>x*100)
  if(slot==='body'){
    const {ids}=await layout('body')
    return Float32Array.from({length:ids.length*3},(_,i)=>rest[ids[(i/3)|0]*3+i%3]*100)
  }
  return neutral[slot].slice()
}
export async function templatePackage(rest,neutral,covered=true){
  const files={}
  for(const slot of Object.keys(slots)){
    const t=await layout(slot)
    const p=await templatePositions(slot,rest,neutral)
    files[slot+'.obj']=strToU8(templateOBJ(t,p))
  }
  files['README.txt']=strToU8([
    'Humanoit · Creator template parts','',
    'These untextured neutral meshes use centimetres and the Y axis points up.',
    'combined.obj has the welded body and head in body space.',
    'body.obj uses the separate body order. The four face parts use the facial rig’s neutral coordinates.',
    'In a DCC, edit the neutral shape, keeping each part’s vertex order or original UVs.',
    'Keep the four face parts together when applying a transform.',
    'Choose Conform mesh to reopen individual OBJ files. Use the full mesh or separate parts.',
    'For editable poses and materials, keep your .humanoit project.',
    ...(covered?epicExportNotice:[])
  ].join('\n'))
  return zipSync(files,{level:3})
}
