import {Euler} from 'three'
import {principalQuaternion,addRotation} from '../conform/alignment.js'
import {blendPatch,projectRegions} from '../conform/face-projection.js'
import {hasBlend,hasLocal} from './operations.js'

const rad=180/Math.PI
const modes=['proportions','features','both','placement','volume']
export const hasRegions=h=>!!(h&&(h.appliedBlends?.length||hasLocal(h)||h.creatorBlend&&hasBlend(h)))
const named=(db,id)=>{
  const index=db.byName[id]?.index
  if(!Number.isInteger(index))throw Error('Unrecognized facial region.')
  return index
}

function angles(q){
  const e=new Euler().setFromQuaternion(q,'ZYX')
  return [e.x*rad,e.y*rad,e.z*rad]
}
function orientation(sources,index){
  if(sources.length===1)return sources[0].src[index].quaternion
  const moment=new Float64Array(16)
  for(const {src,weight} of sources)addRotation(moment,src[index].quaternion,weight)
  return principalQuaternion(moment)
}
function limit(x,lo,hi,soft){
  const edge=Math.min(hi,Math.max(lo,x))
  return soft?edge+10*Math.tanh((x-edge)/50):edge
}

export function createRegions(model,db){
  if(model.patches.length!==22||model.mean.length!==92115)throw Error('The face editor requires the latest fitting data.')
  const origins=Float32Array.from(model.patches.flatMap(p=>Array.from(p.origin)))
  const size=model.patches.reduce((sum,p)=>sum+3*p.ids.length,0)
  function details(state,buffer,scale=1){
    buffer.fill(0)
    let k=0
    for(const p of model.patches){
      const n=3*p.ids.length
      for(const {patch,amount} of state[p.index].details){
        const w=amount*patch.unit*scale
        if(w)for(let i=0;i<n;i++)buffer[k+i]+=w*patch.offsets[i]
      }
      k+=n
    }
  }
  // The numeric ranges use the central 60% of the measured translation
  // span. A pose already outside this envelope must remain editable.
  function bounds(state,id){
    const i=named(db,id),p=db.patches[i],t=state[i],l=p.limits
    const origin=Array.from(model.patches[i].origin)
    const translation=Array.from(t.translation),rotation=angles(t.quaternion)
    const edge=(a,b,k)=>10*(Math.fround(p.origin[k]+.1*(.8*a+.2*b))-origin[k])
    return {origin,translation,rotation,scale:t.scale,
      min:l.min.map((x,k)=>Math.min(translation[k],edge(x,l.max[k],k))),
      max:l.max.map((x,k)=>Math.max(translation[k],edge(x,l.min[k],k))),
      minRotation:l.minRotation.map((x,k)=>Math.min(rotation[k],x)),
      maxRotation:l.maxRotation.map((x,k)=>Math.max(rotation[k],x)),
      minScale:Math.min(t.scale,l.minScale),maxScale:Math.max(t.scale,l.maxScale)}
  }
  function transform(state,id,kind,value,{symmetry=true,bounds:bounded=true}={}){
    const i=named(db,id),p=db.patches[i],t=state[i],b=bounds(state,id)
    if(![1,2,3,4].includes(kind)||(kind===4?!(value>0&&Number.isFinite(value)):value?.length!==3||!value.every(Number.isFinite)))throw Error('Invalid facial transform.')
    const clamp=(v,lo,hi)=>bounded?limit(v,lo,hi,kind===1):v
    const translation=b.translation,rotation=b.rotation
    if(kind===4)t.scale=clamp(value,b.minScale,b.maxScale)
    else for(let k=0;k<3;k++){
      if(kind===3)rotation[k]=clamp(value[k],b.minRotation[k],b.maxRotation[k])
      else translation[k]=clamp(value[k]+(kind===1?translation[k]:0),b.min[k],b.max[k])
    }
    const midline=symmetry&&p.mirror===id
    if(midline){
      translation[0]=-10*b.origin[0]
      rotation[1]=rotation[2]=0
    }
    t.translation=translation
    t.rotation=rotation
    if(kind===3||midline)t.quaternion.setFromEuler(new Euler(rotation[0]/rad,rotation[1]/rad,rotation[2]/rad,'ZYX'))
    if(symmetry&&!midline){
      // Reflect the absolute centre. Opposite neutral patches can have
      // slightly different origins, even on a symmetric edit.
      const j=named(db,p.mirror),opposite=state[j],other=model.patches[j].origin
      opposite.translation=translation.map((x,k)=>(k?1:-1)*(x+10*b.origin[k])-10*other[k])
      opposite.rotation=[rotation[0],-rotation[1],-rotation[2]]
      const q=t.quaternion
      opposite.quaternion.set(q.x,-q.y,-q.z,q.w)
      opposite.scale=t.scale
    }
    return state
  }
  function blend(state,id,sources,mode='both',symmetry=true,absolute=false){
    if(!modes.includes(mode)||!sources.length||sources.length>3||sources.some(s=>!Number.isFinite(s.weight)||s.weight<0))throw Error('Invalid face blend.')
    const global=id==='global'
    const selected=global?db.patches.filter(p=>p.id!=='neck'):[db.patches[named(db,id)]]
    if(!global&&symmetry&&selected[0].mirror!==id)selected.push(db.patches[named(db,selected[0].mirror)])
    // Opposite patches may overlap. Both use the neighbours' original
    // centres so blending the left side first cannot bias the right.
    const reference=selected.length===2?state.map(t=>({translation:t.translation.slice()})):state
    for(const p of selected){
      const q=mode==='features'||mode==='volume'?undefined:orientation(sources,p.index)
      blendPatch(p,state,sources,mode,!global&&!absolute,q,reference)
      if(q)state[p.index].rotation=angles(state[p.index].quaternion)
    }
    return state
  }
  function geometry(state,detailScale=1){
    const result=projectRegions(model,state,detailScale)
    if(!result.every(Number.isFinite))throw Error('Invalid face projection.')
    return result
  }
  return {size,bounds,transform,blend,geometry,origins,details}
}

export function applyTransforms(db,state,h){
  for(const [id,row] of Object.entries(h.regionEdits||{})){
    const p=state[named(db,id)]
    if(!Array.isArray(row)||row.length!==8||!row.every(x=>Number.isFinite(x)&&Math.abs(x)<1000)||row[0]<.01||row[0]>10)throw Error('Invalid saved facial transform.')
    p.scale=row[0];p.translation=row.slice(1,4);p.quaternion.fromArray(row,4)
    if(Math.abs(p.quaternion.length()-1)>.0001)throw Error('Invalid facial rotation.')
    const e=new Euler().setFromQuaternion(p.quaternion,'ZYX')
    p.rotation=[e.x*rad,e.y*rad,e.z*rad]
  }
  return state
}
export function applyTransformEdit(db,identity,h,before,mark,field,value,soft=false){
  const state=identity(before)
  const kind=field==='scale'?4:field==='rotation'?3:soft===true?1:2
  if(kind===1){
    const t=state[named(db,mark.id)].translation
    value=value.map((v,k)=>v-t[k])
  }
  // The handle supplied an absolute, already bounded value. Applying the
  // model's hard clamp here as well would erase the gizmo's soft boundary.
  const bounded=soft==='handle'||soft&&kind===3
  db.regions.transform(state,mark.id,kind,value,bounded?{...before,bounds:false}:before)
  h.regionEdits={...before.regionEdits}
  for(const name of before.symmetry?[mark.id,mark.mirror]:[mark.id]){
    const p=state[named(db,name)]
    h.regionEdits[name]=[p.scale,...p.translation,...p.quaternion.toArray()]
  }
}
