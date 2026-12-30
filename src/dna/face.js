import {faceTranslations} from './face-bind.js'
import {migrateFaceParts} from '../head/eye-migration.js'
import {readRuntime} from '../epic/package-reader.js'
// Local face DNA 2.5. Export neutral identity plus the complete
// native control rig. No pose, expression or body alignment is baked in.
import {gunzipSync} from 'fflate'
import {Euler,Quaternion,Vector3} from 'three'
import {Reader,Writer,assemble,descriptor,directory,equalBytes,fileBytes,requireDNA,writeDescriptor} from './format.js'
import {polygonNormals,transfer} from './geometry.js'
import {displayName,validHeadSettings,hash,withinBudget,descriptorLimit} from './state.js'
import {fitEyes} from './face-eyes.js'
import {checkSmoothing} from '../head/smoothing.js'

const key='forma.face.v1',bones=870
const active=['head','teeth',null,'eyeLeft','eyeRight',null,'eyelashes']
const snapshotFields=['head','teeth','eyeLeft','eyeRight','eyelashes','joints']
// External neutrals may contain edited LODs, normals or tear lines.
// Keep validated native layers until a change actually alters the fit.
const originals=new WeakMap(),aliases=new WeakMap()
const sourceKey='forma.face.neutral.v1'
const counts=[24049,4246,770,770,2144,bones]
const sourceSize=counts.reduce((n,k)=>n+12+12*k,0)
function originalLayers(rig,id,fit){
  const source=originals.get(rig)?.get(id)
  if(!source?.layers)return null
  for(const key of snapshotFields){
    const a=source.snapshot[key],b=fit[key]
    for(let i=0;i<a.length;i++)if(a[i]!==b[i])return null
  }
  return source.layers
}
function remember(rig,id,snapshot,layers,t){
  let items=originals.get(rig)
  if(!items)originals.set(rig,items=new Map())
  if(items.has(id))return
  const copy=Object.fromEntries(snapshotFields.map(k=>[k,snapshot[k].slice()]))
  let validated=null
  if(layers){
    validated=Object.fromEntries(['geom','defn','jbmd'].map(k=>[k,Uint8Array.from(layers.get(k).payload)]))
    if(t.desc&&equalBytes(layers.get('desc').payload,t.desc))validated.desc=t.desc
  }
  items.set(id,{snapshot:copy,layers:validated})
}
function encodeSource(snapshot){
  const w=new Writer(sourceSize)
  for(const k of snapshotFields)w.xyz(snapshot[k])
  requireDNA(w.p===sourceSize,'Invalid source face size.')
  return w.result()
}
function base64(bytes){
  let s=''
  for(let i=0;i<bytes.length;i+=16384)s+=String.fromCharCode(...bytes.subarray(i,i+16384))
  return btoa(s)
}
// A calibrated foreign face is its own sculpting base. Saving only today's
// neutral would apply the sculpt a second time on an independent machine.
// Embed a bounded copy of the original six neutral arrays only when needed.
// The content address is derived locally from geometry, never a filename.
async function portableState(rig,state,retained,meta){
  const record=originals.get(rig)?.get(state.preset)
  if(!record)return state
  const bytes=encodeSource(record.snapshot),digest=await hash(bytes)
  if(!digest)return state
  const id='dna:'+digest
  let index=aliases.get(rig)
  if(!index)aliases.set(rig,index=new Map())
  index.set(id,state.preset)
  if(!retained)meta.set(sourceKey,base64(bytes))
  return {...state,preset:id}
}
async function resolveState(rig,head,desc,snapshot,layers,t){
  const expected=head.preset
  if(!expected?.startsWith('dna:'))return head
  const id=aliases.get(rig)?.get(expected)??expected
  if(rig.hasIdentity?.(id))return {...head,preset:id}
  if(!rig.registerNeutral||!/^dna:[0-9a-f]{64}$/.test(expected))return null
  const encoded=desc.meta.get(sourceKey)
  let bytes
  if(encoded!==undefined){
    if(encoded.length!==Math.ceil(sourceSize/3)*4)return null
    bytes=Uint8Array.from(atob(encoded),ch=>ch.charCodeAt(0))
  }else bytes=encodeSource(snapshot)
  if(bytes.length!==sourceSize||'dna:'+await hash(bytes)!==expected)return null
  const r=new Reader(bytes)
  const base=Object.fromEntries(snapshotFields.map((key,i)=>[key,r.xyz(counts[i],1000)]))
  r.done()
  rig.registerNeutral(expected,await migrateFaceParts(rig,base))
  remember(rig,expected,base,encoded===undefined?layers:null,t)
  return head
}
let loaded
export async function readArchive(){
  return unpackFaceArchive(await readRuntime('dna/face-v1.bin'))
}
export function unpackFaceArchive(bytes){
  const raw=gunzipSync(bytes)
  const view=new DataView(raw.buffer,raw.byteOffset,raw.byteLength)
  const size=view.getUint32(4,true),start=8+((size+3)&~3)
  requireDNA(view.getUint32(0)===0x46464131&&start<raw.byteLength,'Invalid face archive.')
  const t=JSON.parse(new TextDecoder().decode(raw.subarray(8,8+size)))
  requireDNA(t.version===1&&t.meshes?.length===50&&t.meshes[0].count===24049,'Wrong face revision.')
  const types={u1:Uint8Array,u2:Uint16Array,f4:Float32Array}
  for(const [name,[type,offset,count]] of Object.entries(t.arrays)){
    t[name]=new types[type](raw.buffer,raw.byteOffset+start+offset,count)
  }
  t.faces=t.meshes.map((mesh,i)=>{
    const reader=new Reader(t['topology'+i])
    const ids=new Uint32Array(reader.u32())
    for(let j=0;j<ids.length;j++)ids[j]=reader.u32()
    reader.expect(ids.length);reader.take(4*ids.length)
    reader.expect(ids.length)
    for(const id of ids)requireDNA(reader.u32()===id&&id<mesh.count,'Invalid face vertex layout.')
    const faces=new Int32Array(reader.u32()*4)
    for(let j=0;j<faces.length;j+=4){
      const n=reader.u32()
      requireDNA(n===3||n===4,'Invalid face polygon.')
      for(let k=0;k<4;k++)faces[j+k]=k<n?ids[reader.u32()]:-1
    }
    return faces
  })
  return t
}
function assembly(){
  return loaded??=readArchive().catch(error=>{loaded=null;throw error})
}
function checkFit(p,n,label){
  requireDNA(p?.length===3*n,label+' has the wrong vertex count.')
  for(let i=0;i<p.length;i++)requireDNA(Math.abs(p[i])<1000,label+' is outside the supported coordinate range.')
}
function positions(t,fit){
  const p=[]
  for(let i=0;i<9;i++){
    const f=t.meshes[i]
    p[i]=active[i]?fit[active[i]]:transfer(t,i,fit[active[f.driver]])
    checkFit(p[i],f.count,f.name)
  }
  fitEyes(t,p)
  for(let i=9;i<t.meshes.length;i++)p[i]=transfer(t,i,p[t.meshes[i].driver])
  // Match the engine's order. All LODs derive from unsnapped LOD 0.
  // Only then lock cartilage and the eye shell to the matching surface.
  for(let i=0;i<t.meshes.length;i++){
    const f=t.meshes[i]
    if(f.snap===undefined)continue
    const pair=t['pair'+i],src=p[f.snap],dst=p[i]
    for(let k=0;k<pair.length;k+=2){
      const j=pair[k]*3,d=pair[k+1]*3
      dst[d]=src[j];dst[d+1]=src[j+1];dst[d+2]=src[j+2]
    }
  }
  return p
}
function geometry(t,fit){
  const p=positions(t,fit)
  const w=new Writer(4+t.meshes.reduce((n,m)=>n+4+m.bytes,0))
  w.u32(p.length)
  for(let i=0;i<p.length;i++){
    const f=t.meshes[i]
    const start=w.p
    w.u32(f.bytes);w.xyz(p[i]);w.raw(t['uv'+i])
    w.xyz(polygonNormals(p[i],t.faces[i]))
    w.raw(t['topology'+i])
    requireDNA(w.p===start+4+f.bytes,'Unexpected '+f.name+' size.')
  }
  return w.result()
}
function definition(t,fit){
  const p=faceTranslations(t,fit)
  checkFit(p,bones,'Face joint translation')
  const w=new Writer(t.definition.length+6*(bones*4+4))
  w.raw(t.definition);w.xyz(p);w.xyz(t.rotation)
  return w.result()
}
async function model(b,options){
  requireDNA(b?.engine==='epic'&&b.enableHead,'Open the MetaHuman head editor to use face DNA.')
  if(!b.head)await b.enableHead(options)
  requireDNA(b.head?.neutral,'Missing face calibration model.')
  return b.head
}
function readMesh(t,data){
  const r=new Reader(data)
  r.expect(t.meshes.length,'facial mesh')
  const meshes=t.meshes.map(({name,lod,count,bytes},i)=>{
    r.expect(bytes,name+' record size')
    const positions=r.xyz(count,1000)
    requireDNA(equalBytes(r.take(t['uv'+i].length),t['uv'+i]),'The '+name+' texture layout is incompatible.')
    const normals=r.xyz(count,1.001)
    for(let j=0;j<normals.length;j+=3){
      const d=normals[j]**2+normals[j+1]**2+normals[j+2]**2
      requireDNA(Math.abs(d-1)<.01,'The '+name+' normal table is invalid.')
    }
    requireDNA(equalBytes(r.take(t['topology'+i].length),t['topology'+i]),'The '+name+' topology or skin weights are incompatible.')
    return {name,lod,positions,normals}
  })
  r.done()
  return meshes
}
function readSkeleton(t,data){
  const prefix=data.length===t.definition.length+6*(bones*4+4)?t.definition:t.originalPrefix
  const r=new Reader(data)
  requireDNA(equalBytes(r.take(prefix.length),prefix),'Expected the matching 870-joint MetaHuman facial rig.')
  const translations=r.xyz(bones,1000),rotation=r.xyz(bones,720)
  r.done()
  const joints=new Float64Array(translations.length)
  const rotations=[],q=new Quaternion(),v=new Vector3(),e=new Euler(),rad=Math.PI/180
  for(let i=0;i<bones;i++){
    const j=i*3
    for(let k=0;k<3;k++)requireDNA(Math.abs(rotation[j+k]-t.rotation[j+k])<.0001,'Custom face joint rotations are unsupported.')
    q.setFromEuler(e.set(rotation[j]*rad,rotation[j+1]*rad,rotation[j+2]*rad,'ZYX'))
    v.fromArray(translations,j)
    if(i){
      const a=t.parents[i],parent=rotations[a]
      q.premultiply(parent).normalize()
      v.applyQuaternion(parent)
      v.x+=joints[a*3];v.y+=joints[a*3+1];v.z+=joints[a*3+2]
    }
    rotations.push(q.clone())
    v.toArray(joints,j)
  }
  checkFit(joints,bones,'Face joint')
  return {joints:Float32Array.from(joints),translations,rotation}
}
function valid(value){
  if(!value||typeof value!=='object'||Array.isArray(value)||!validHeadSettings(value))return false
  try{checkSmoothing(value.smoothing,value.localSmoothing)}catch{return false}
  return true
}
export async function faceMetadata(rig,state,source,layers){
  const metadata=new Map()
  if(!valid(state))return metadata
  const hashes=await Promise.all(['geom','defn'].map(k=>hash(layers[k])))
  const head=await portableState(rig,state,source,metadata)
  const record={head,hashes},text=JSON.stringify(record)
  if(withinBudget(record,text,true))metadata.set(key,text)
  else metadata.clear()
  return metadata
}
function fits(fit,snapshot,rig){
  for(const key of snapshotFields){
    // Older files embed the previous template. Verify its two moving
    // jaw frames after conversion, allowing 0.05 mm for the refit.
    if(key==='teeth'&&rig.migrateDental){
      const placed=snapshot.teeth
      for(const id of rig.dentalPins)for(let i=3*id;i<3*id+3;i++)
        if(!(Math.abs(fit.teeth[i]-placed[i])<.005))return false
      continue
    }
    const x=fit[key],y=snapshot[key],limit=key==='joints'?.002:.00004
    if(x?.length!==y.length)return false
    for(let i=0;i<x.length;i++)if(!(Math.abs(x[i]-y[i])<limit))return false
  }
  return true
}
export async function restoreFaceMetadata(desc,layers,rig,snapshot,t){
  const text=desc.meta.get(key)
  if(!text||text.length>descriptorLimit)return null
  try{
    const record=JSON.parse(text),{head,hashes}=record
    if(!valid(head)||!withinBudget(record,text,true))return null
    const actual=await Promise.all(['geom','defn'].map(k=>hash(layers.get(k).payload)))
    if(!actual.every((h,i)=>h===hashes?.[i]))return null
    const resolved=await resolveState(rig,head,desc,snapshot,layers,t)
    return resolved&&fits(rig.neutral(resolved),await migrateFaceParts(rig,snapshot),rig)?resolved:null
  }catch{return null}
}
async function faceTask(task){
  try{return await task()}catch(error){
    if(/^Body DNA · /.test(error.message))throw Error(error.message.replace(/^Body DNA · /,'Face DNA · ').replace(/body DNA/g,'face DNA'))
    throw error
  }
}
export async function exportFaceDNA(b,{head={},name='MetaHuman Face',includeMetadata=true,headOptions}={}){
  return faceTask(async()=>{
    const state=structuredClone(head)
    const [t,rig]=await Promise.all([assembly(),model(b,headOptions)])
    if(state.preset?.startsWith('dna:'))requireDNA(rig.hasIdentity?.(state.preset),'The source face needs to be reopened first.')
    const fit=rig.neutral(state)
    const source=originalLayers(rig,state.preset,fit)
    const layers={...t,...(source??{defn:definition(t,fit),geom:geometry(t,fit)})}
    const metadata=includeMetadata?await faceMetadata(rig,state,source,layers):new Map()
    const display=displayName(name)
    layers.desc=source?.desc&&!metadata.size&&display===descriptor(source.desc,8).name?
      source.desc:writeDescriptor(t.desc,display,metadata,8)
    return assemble(t.parts,layers)
  })
}
export async function importFaceDNA(b,file,{headOptions,inspect=false}={}){
  return faceTask(async()=>{
    const bytes=await fileBytes(file)
    const {version,layers}=directory(bytes)
    const desc=descriptor(layers.get('desc').payload,8)
    const t=import.meta.env?.HUMANOIT_PROFILE_ONLY
      ?await (await import('./import-layout.js')).faceImportLayout(layers):await assembly()
    for(const k of ['bhvr','mlbh','rbfb','rbfe','jbmd','twsw']){
      const layer=layers.get(k)
      requireDNA(layer?.revision===t.parts[k]&&(equalBytes(layer.payload,t[k])||k==='jbmd'&&equalBytes(layer.payload,t.shortJbmd)),
        'This file needs a different MetaHuman face behavior model.')
    }
    const skeleton=readSkeleton(t,layers.get('defn').payload)
    const meshes=readMesh(t,layers.get('geom').payload)
    const snapshot={joints:skeleton.joints}
    active.forEach((key,i)=>{if(key)snapshot[key]=meshes[i].positions})
    const name=displayName(desc.name||file?.name?.replace(/\.dna$/i,'')||'MetaHuman Face')
    let head=null,identity=null,hasState=false
    if(!inspect){
      const rig=await model(b,headOptions)
      head=await restoreFaceMetadata(desc,layers,rig,snapshot,t)
      hasState=!!head
      if(head?.preset?.startsWith('dna:'))identity=head.preset
      if(!head&&rig.registerNeutral){
        const digest=await hash(bytes)
        requireDNA(digest,'Open Humanoit on localhost or HTTPS to register an imported face.')
        const fit=await migrateFaceParts(rig,snapshot)
        identity=rig.registerNeutral('dna:'+digest,fit)
        remember(rig,identity,snapshot,layers,t)
        head={preset:identity}
      }
    }
    const info={version,variant:'face',mesh:meshes[0].name,vertices:24049,joints:bones,lods:8,meshes:meshes.length,
      counts:meshes.map(m=>m.positions.length/3),rawControls:263,guiControls:174,groups:122,
      hasState,identity,database:desc.database}
    return {name,info,head,meshes,...skeleton}
  })
}

// Immutable LOD 0 layout data for the template importer. This exposes
// neither the stored rig's behavior nor any mutable imported face.
export async function faceLayout(key){
  const t=await assembly(),id=active.indexOf(key)
  if(id<0||!key)throw Error('Unsupported face part')
  return {name:t.meshes[id].name,count:t.meshes[id].count,uv:t['uv'+id],layout:t['topology'+id]}
}

// The two thin eye surfaces share the same lid anchors and tear-duct
// constraints as the DNA writer. Prepare them lazily for material previews.
export async function eyeAccessoryFit(){
  if(import.meta.env?.HUMANOIT_PROFILE_ONLY){
    const {readScanProfile}=await import('../character/direct.js')
    const {lidSurface}=await import('../portrait/lid-surface.js')
    return lidSurface((await readScanProfile()).customFaceCurves)
  }
  const t=await assembly()
  function part(i){
    const r=new Reader(t['uv'+i]),layout=new Reader(t['topology'+i]),n=r.u32()
    const coord=new Float32Array(n*2)
    for(let j=0;j<n;j++)coord[2*j]=r.float()
    r.expect(n)
    for(let j=0;j<n;j++)coord[2*j+1]=1-r.float()
    r.done()
    const ids=new Uint16Array(n),uv=new Float32Array(2*n),triangles=[]
    layout.expect(n)
    for(let j=0;j<n;j++)ids[j]=layout.u32()
    layout.expect(n)
    for(let j=0;j<n;j++){
      const tex=layout.u32()
      requireDNA(tex<n&&ids[j]<t.meshes[i].count,'Invalid eye surface layout.')
      uv[2*j]=coord[2*tex];uv[2*j+1]=coord[2*tex+1]
    }
    layout.expect(n);layout.take(4*n)
    const total=layout.u32()
    for(let j=0;j<total;j++){
      const count=layout.u32(),a=layout.u32(),b=layout.u32(),c=layout.u32()
      triangles.push(a,b,c)
      if(count===4)triangles.push(a,c,layout.u32())
    }
    return {ids,uv,triangles:Uint16Array.from(triangles)}
  }
  return eyeFitter(t,part(5),part(7))
}
function eyeFitter(t,shell,tear){
  function fit(anchor,left,right){
    const p=[]
    p[0]=anchor;p[3]=left;p[4]=right
    p[5]=transfer(t,5,anchor);p[7]=transfer(t,7,anchor)
    fitEyes(t,p)
    const pairs=t.pair5
    for(let j=0;j<pairs.length;j+=2){
      const d=pairs[j+1]*3,k=pairs[j]*3
      p[5][d]=anchor[k];p[5][d+1]=anchor[k+1];p[5][d+2]=anchor[k+2]
    }
    return {shell:p[5],tear:p[7]}
  }
  return {shell,tear,fit}
}
