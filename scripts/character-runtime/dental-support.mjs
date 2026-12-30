// Offline only. The dense portrait geometry stays in buildDentition.
// Fit a compact pair of control surfaces and discard the previous support mesh.
import {Matrix4,Vector3} from 'three'
import {dentalFrames,jawMatrix} from '../../src/head/dental-frame.js'
import {HEAD,JOINTS,TEETH} from '../../src/head/archive.js'
import {readArray} from '../../src/character/arrays.js'
import {dentalTemplate} from '../../src/conform/topology.js'
import {dentalMap} from './dental-map.mjs'
import {generateDental} from './dental-shape.mjs'
import {repack,replaceSkin} from './procedural-mouth.mjs'

function anchorSpace(fit){
  return new Matrix4().makeScale(.01,.01,.01).multiply(new Matrix4().set(...fit,0,0,0,1))
}

// Keep the old slot numbers for the six drivers, so previously saved
// regional edits still address the appropriate side of each jaw.
function addresses(mask,mesh,jaws){
  const slots=Array.from(mask.keys()).filter(i=>mask[i])
  if(slots.length!==mesh.positions.length/3)throw Error('Unexpected dental slot count')
  for(const [row,{ids}] of jaws.entries())for(const [i,id] of ids.entries()){
    const a=mesh.pins[row][i],b=slots.indexOf(id)
    if(b<0)throw Error('Dental pin outside support surface')
    slots[b]=slots[a];slots[a]=id
  }
  return slots
}

// Convert a regional response to a pair of moving coordinate systems.
// Evaluate its derivative on our samples, using opposite perturbations
// small enough for the local linear model. No source surface rows are kept.
export function fitDentalResponse({data,rows,rank},patch,slots,mesh,jaws,neutral,frame){
  const inverse=frame.clone().invert(),point=new Vector3(),other=new Vector3()
  const index=new Map()
  for(const [i,id] of patch.ids.entries())index.set(id-HEAD-JOINTS,i)
  const pins=jaws.flatMap(j=>j.ids)
  const dest=slots.map((slot,i)=>({i,k:index.get(slot),jaw:mesh.uv[2*i+1]>.801?0:1}))
    .filter(({k})=>k!==undefined)
  if(!dest.length)return
  if(rows!==3*patch.ids.length||data.length!==rows*rank)throw Error('Unexpected dental predictor dimensions')
  const scale=data instanceof Int16Array?1e-7:1e-3
  const shifted=neutral.slice()
  function sample(base,sign){
    for(const id of pins){
      const k=index.get(id)
      if(k===undefined)continue
      point.fromArray(neutral,3*id).applyMatrix4(inverse)
        .addScaledVector(other.fromArray(data,base+3*k),sign*scale)
        .applyMatrix4(frame).toArray(shifted,3*id)
    }
    return jaws.map(j=>inverse.clone().multiply(jawMatrix(j,shifted)))
  }
  for(let j=0;j<rank;j++){
    const base=j*rows,plus=sample(base,1),minus=sample(base,-1)
    for(const {i,k,jaw} of dest){
      point.fromArray(mesh.positions,3*i)
      other.copy(point).applyMatrix4(minus[jaw])
      point.applyMatrix4(plus[jaw]).sub(other).multiplyScalar(.5/scale)
      if(data instanceof Int16Array)point.round().clampScalar(-32768,32767)
      point.toArray(data,base+3*k)
    }
  }
}

export function installDental({head,assets}){
  const spec=JSON.parse(assets.get('model.json'))
  const {face,portrait:{layout}}=spec
  if(!head.proceduralMouth||!face.petiteFrame||layout.dentalPins||!head.teethMask)
    throw Error('Expected the Petite preview with generated tongue and lining only.')
  const frame=anchorSpace(head.fit),inverse=frame.clone().invert(),point=new Vector3()
  const neutral=new Float64Array(3*TEETH)
  for(let i=0;i<neutral.length;i+=3)point.fromArray(head.attachments,i).applyMatrix4(frame).toArray(neutral,i)
  const jaws=dentalFrames(head,neutral)
  const mesh=generateDental(),slots=addresses(head.teethMask,mesh,jaws)
  const bones=['Upper','Lower'].map(arch=>head.jointNames.indexOf('FACIAL_C_Teeth'+arch))
  const attachments=head.attachments.slice(),fitAttachments=head.fitAttachments.slice(),rows=new Map()
  const oldTemplate=dentalTemplate(head)
  const keep=[]
  for(let i=0;i<layout.teeth.length;i+=3){
    const tri=layout.teeth.slice(i,i+3)
    if(tri.every(id=>!head.teethMask[id]))keep.push(...tri)
    else if(tri.some(id=>!head.teethMask[id]))throw Error('Mixed oral surface')
  }
  const removed=(layout.teeth.length-keep.length)/3
  for(const [i,id] of slots.entries()){
    const v=mesh.uv[2*i+1]
    layout.toothUV[2*id]=mesh.uv[2*i]
    layout.toothUV[2*id+1]=v
    point.fromArray(mesh.positions,3*i).applyMatrix4(inverse)
    point.toArray(attachments,3*id)
    point.toArray(fitAttachments,3*id)
    rows.set(HEAD+id,[[bones[v>.801?0:1],1]])
  }
  for(const i of mesh.triangles)keep.push(slots[i])
  layout.teeth=keep
  layout.dentalPins=mesh.pins.map(ids=>ids.map(i=>slots[i]))
  // Sample the slider calibration on a 0.05 mm grid independently of
  // the generated topology. These sites never enter the template.
  layout.jawSites=jaws.flatMap(({ids})=>ids.flatMap(i=>
    Array.from(neutral.subarray(3*i,3*i+3),v=>Math.round(v*20000)/20000)))
  const skin=replaceSkin(head,rows,true)
  const source=assets.get('face.student')
  const layers=Buffer.from(source.subarray(0,face.layerBytes))
  for(const [i,patch] of head.patches.entries()){
    if(!patch.ids.some(id=>rows.has(id-JOINTS)))continue
    if(!['nose','mouth'].includes(patch.id))throw Error('Unexpected dental region')
    if(patch.id==='nose'){
      // A few upper attachments overlap the nose. Preserve the saved
      // handle centres in both precision conventions, as for the mouth.
      layout.nosePivot=Array.from(patch.origin)
      const center=new Float32Array(3)
      for(const id of patch.ids)for(let k=0;k<3;k++)center[k]+=head.mean[3*id+k]
      layout.noseFitPivot=Array.from(center,x=>Math.fround(x/patch.ids.length))
    }
    const {offset,rank,cols,rows:count,wide,float}=face.student[i]
    const data=readArray(layers,[float?'f4':'i2',offset+rank*cols*(wide?8:4),rank*count])
    fitDentalResponse({data,rows:count,rank},patch,slots,mesh,jaws,neutral,frame)
  }
  assets.set('face.student',repack(face,source,layers,{attachments,fitAttachments,...skin}))
  assets.set('model.json',Buffer.from(JSON.stringify(spec)))
  return {summary:{points:slots.length,triangles:mesh.triangles.length/3,removed},
    migration:{'layout-teeth-8050':oldTemplate,'dental-frames':jaws,
      'dental-edits':dentalMap(head,slots,attachments,layout.toothUV)}}
}
