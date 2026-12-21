import {Quaternion,Euler} from 'three'
import {hasBlend} from './operations.js'

export function nativeIdentity(db,id){
  return db.identities.get(id)||db.identities.get('ue:'+id)
}

// Read-only patch templates. Each evaluation owns its mutable state, so
// sculpting or blending one copy cannot alter the library or cached sources.
export function readLibrary(db){
  const catalog={}
  const identities=new Map()
  let a=0,b=0
  const {libraryValues:values,libraryDeltas:deltas}=db
  for(const [id,{name,markers}] of Object.entries(db.library||{})){
    const patches=db.patches.map(p=>{
      const scale=values[a++]
      const translation=values.subarray(a,a+3)
      a+=3
      const quaternion=new Quaternion().fromArray(values,a).normalize()
      a+=4
      const euler=new Euler().setFromQuaternion(quaternion,'ZYX')
      const rotation=[euler.x,euler.y,euler.z].map(x=>x*180/Math.PI)
      const weights=values.subarray(a,a+p.modes)
      a+=p.modes
      const unit=values[a++]
      const offsets=deltas.subarray(b,b+3*p.ids.length)
      b+=offsets.length
      return {translation,rotation,scale,weights,unit,offsets}
    })
    identities.set(id,{id,name,patches,markers})
    catalog[id]={id,name,label:name,faceId:name}
  }
  if(a!==(values?.length||0)||b!==(deltas?.length||0))throw Error('Mismatched face library tables')
  db.identities=identities
  return catalog
}

// Imported SKM_Face-compatible geometry is expressed in the local coordinates
// of every overlapping patch. Its original detail therefore rotates with a
// gizmo and participates in the same regional blend as a template.
export function registerNeutral(db,id,snapshot){
  if(typeof id!=='string'||!/^dna:[A-Za-z0-9_-]{1,128}$/.test(id))throw Error('Expected a dna: identity ID')
  if(db.identities.has(id))return db.identities.get(id)
  const input=(name,length)=>{
    const data=snapshot?.[name]
    if(!data||data.length!==length||!data.every(x=>Number.isFinite(x)&&Math.abs(x)<1e4))throw Error('Invalid neutral '+name)
    return Float32Array.from(data)
  }
  const joints=input('joints',db.bindOrigin.length)
  const mesh=new Float32Array(db.native.length)
  let offset=0
  for(const [name,count] of [['head',24049],['teeth',4246],['eyeLeft',770],['eyeRight',770]]){
    mesh.set(input(name,count*3),offset)
    offset+=count*3
  }
  const eyelashes=snapshot.eyelashes?input('eyelashes',mesh.length-offset):null
  const displacement=new Float32Array(db.mean.length)
  for(let i=0;i<joints.length;i++)displacement[i]=joints[i]-db.bindOrigin[i]
  for(let i=0;i<offset;i++)displacement[joints.length+i]=mesh[i]-db.native[i]
  const patches=db.patches.map(p=>{
    const offsets=new Float32Array(p.ids.length*3)
    for(let i=0;i<p.ids.length;i++){
      const v=p.ids[i]*3
      offsets[i*3]=displacement[v];offsets[i*3+1]=displacement[v+1];offsets[i*3+2]=displacement[v+2]
    }
    return {translation:[0,0,0],rotation:[0,0,0],scale:1,weights:new Float32Array(p.modes),offsets,unit:1}
  })
  const markers=Object.entries(db.markers).filter(([k])=>k.startsWith('landmark_')).map(([,v])=>v)
  const entry={id,patches,markers,imported:{joints,mesh,displacement,eyelashes}}
  db.identities.set(id,entry)
  return entry
}

export function importedNeutral(db,shape){
  const imported=db.identities.get(shape.preset)?.imported
  if(!imported)return
  const clean=+((shape.scale)??1)===1&&+(shape.globalDelta??1)===1&&+(shape.detailScale??1)===1
    &&!Object.values(shape.values??{}).some(Number)
    &&!Object.keys(shape.transforms??{}).length&&!Object.keys(shape.edits??{}).length&&!Object.keys(shape.strokes??{}).length&&!Object.keys(shape.regionEdits??{}).length
    &&!hasBlend(shape)&&!shape.appliedBlends?.length
  return {...imported,clean}
}
