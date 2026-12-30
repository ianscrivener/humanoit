import {fittedHeadScale} from './scale.js'
import {mirrorVertex} from './symmetry.js'
import {blendPatch,projectRegions} from '../conform/face-projection.js'
import {checkFaceSteps} from './operations.js'
import {Euler,Quaternion,Matrix4} from 'three'
import {nativeIdentity} from './library.js'
import {HEAD} from './archive.js'
import {allPresets,semantics} from './catalog.js'
import {applyTransforms,hasRegions} from './regions.js'
import {applyStrokes} from './strokes.js'
import {createSculpt} from './sculpt.js'
import {donorRecipe,maxDonorLayers} from './face-donor.js'

const clamp=(x,a,b)=>Math.max(a,Math.min(b,x))
const RAD=Math.PI/180
const offset=()=>[0,0,0]
function patchState(p,base){
  return {
    translation:base?Array.from(base.translation):offset(),
    rotation:base?base.rotation.slice():offset(),
    scale:base?.scale??1,
    weights:new Float64Array(base?.weights??p.modes),
    quaternion:new Quaternion(),
    details:base?[{patch:base,amount:1}]:[]
  }
}
function transform(state,t,r,s,weight=1,mirror=false,central=false){
  for(let k=0;k<3;k++){
    const reflected=k===0?-1:1
    if(!central||k!==0)state.translation[k]+=(Number(t?.[k])||0)*weight*(mirror?reflected:1)
    if(!central||k===0)state.rotation[k]+=(Number(r?.[k])||0)*weight*(mirror?-reflected:1)
  }
  state.scale+=weight*s
}
function closeTransform(p,s,limit){
  const bounds=p.limits,r=s.rotation,t=s.translation
  const initial=s.details[0]?.patch
  // Fitted templates can exceed the manual editing envelope. Never trim an
  // untouched pose just because another part of the face was edited.
  const bound=(x,lo,hi,start)=>clamp(x,Math.min(lo,start),Math.max(hi,start))
  for(let k=0;k<3;k++){
    const pos=initial?.translation[k]??0,angle=initial?.rotation[k]??0
    t[k]=limit?bound(t[k],bounds.min[k],bounds.max[k],pos):bound(t[k],-35,35,pos)
    r[k]=limit?bound(r[k],bounds.minRotation[k],bounds.maxRotation[k],angle):bound(r[k],-70,70,angle)
  }
  s.scale=limit?bound(s.scale,bounds.minScale,bounds.maxScale,initial?.scale??1):clamp(s.scale,.5,1.65)
  s.quaternion.setFromEuler(new Euler(r[0]*RAD,r[1]*RAD,r[2]*RAD,'ZYX'))
}
function relations(db){
  const at=Array.from({length:db.mean.length/3},()=>[])
  for(const p of db.patches)for(const v of p.ids)at[v].push(p.index)
  for(const p of db.patches){
    const neighbours=new Set()
    for(const i of p.ids)for(const j of at[i])if(j!==p.index)neighbours.add(j)
    p.neighbours=Array.from(neighbours)
  }
}

// Keep the solved template parameters separate from the high-resolution
// residual. Reconstruct that residual in each region's rotated local frame
// against the runtime basis, including its small packing error.
const fittedCache=new WeakMap()
function fittedPatches(db,template,fit){
  if(!template?.imported||!Array.isArray(fit)||fit.length!==db.patches.length)return template
  const key=JSON.stringify(fit)
  const previous=fittedCache.get(template)
  if(previous?.key===key)return previous.entry
  const patches=[]
  for(const p of db.patches){
    const row=fit[p.index]
    if(!Array.isArray(row)||row.length!==8+p.modes||!row.every(x=>Number.isFinite(x)&&Math.abs(x)<500)||row[0]<.1||row[0]>5)throw Error('Invalid fitted region '+p.id)
    const quaternion=new Quaternion().fromArray(row,4)
    if(Math.abs(quaternion.length()-1)>.001)throw Error('Invalid fitted rotation '+p.id)
    quaternion.normalize()
    const e=new Euler().setFromQuaternion(quaternion,'ZYX')
    patches.push({scale:row[0],translation:row.slice(1,4),rotation:[e.x/RAD,e.y/RAD,e.z/RAD],quaternion,
      weights:row.slice(8),unit:1,details:[]})
  }
  storeResidual(db,patches,template.imported.displacement)
  const entry={...template,patches}
  fittedCache.set(template,{key,entry})
  return entry
}

function storeResidual(db,patches,d,predicted=shapeDelta(db,patches,{})){
  const r=new Matrix4()
  for(const p of db.patches){
    const patch=patches[p.index],offsets=patch.offsets=new Float32Array(3*p.ids.length)
    const m=r.makeRotationFromQuaternion(patch.quaternion).elements
    for(let i=0;i<p.ids.length;i++){
      const j=p.ids[i]*3,x=d[j]-predicted[j],y=d[j+1]-predicted[j+1],z=d[j+2]-predicted[j+2]
      offsets[3*i]=(m[0]*x+m[1]*y+m[2]*z)/patch.scale
      offsets[3*i+1]=(m[4]*x+m[5]*y+m[6]*z)/patch.scale
      offsets[3*i+2]=(m[8]*x+m[9]*y+m[10]*z)/patch.scale
    }
  }
}

// Blend sources need both parameterized proportions and the final sculpt.
// Keep the underlying rotations and weights, then encode only the remaining
// surface difference in each patch's local coordinates.
export function registerPreset(db,id,state,delta,markers){
  const patches=state.map(p=>{
    const e=new Euler().setFromQuaternion(p.quaternion,'ZYX')
    return {...p,rotation:[e.x/RAD,e.y/RAD,e.z/RAD],unit:1,details:[]}
  })
  storeResidual(db,patches,delta)
  db.identities.set(id,{id,patches,markers})
}

export function createIdentity(db,listing,finishDonor=shape=>({shape}),storeLids){
  relations(db)
  const sculpt=createSculpt(db)
  const cachedPresets=new Map()
  function solve(settings){
    const template=fittedPatches(db,nativeIdentity(db,settings.preset),settings.templateFit)
    const state=db.patches.map(p=>patchState(p,template?.patches[p.index]))
    const symmetric=settings.symmetry!==false
    const targets=new Map()
    function move(id,t,r,s,weight=1,both=symmetric){
      const p=db.byName[id]
      if(!p)return
      transform(state[p.index],t,r,s,weight,false,both&&p.mirror===id)
      if(both&&p.mirror!==id)transform(state[db.byName[p.mirror].index],t,r,s,weight,true)
    }
    function change(vertex,t,weight=1,both=symmetric){
      if(!Number.isInteger(vertex)||vertex<0||vertex>=HEAD)return
      const pair=mirrorVertex(db,vertex)
      function add(i,mirror){
        const delta=targets.get(i)||offset()
        for(let k=0;k<3;k++){
          if(k===0&&pair===vertex&&both)continue
          const d=clamp(Number(t[k])||0,-38,38)
          delta[k]+=d*weight*(mirror&&k===0?-1:1)
        }
        targets.set(i,delta)
      }
      add(vertex,false)
      if(both&&pair!==vertex)add(pair,true)
    }
    const values={...allPresets[settings.preset]?.values,...settings.values}
    for(const [group,id,label,...ops] of semantics){
      const x=clamp(+values[id]||0,-100,100)*.01
      if(!x)continue
      for(const [key,a,b,c,s=0,rx=0,ry=0,rz=0] of ops){
        if(typeof key==='string')move(key,[a,b,c],[rx,ry,rz],s,x,true)
        else change(key,[a,b,c],x,true)
      }
    }
    const seen=new Set()
    for(const [id,op] of Object.entries(settings.transforms||{}).reverse()){
      const p=db.byName[id]
      if(!p||seen.has(id)||!op)continue
      move(id,op.translation,op.rotation,Number(op.scale||1)-1)
      if(symmetric)seen.add(p.mirror)
    }
    const markers=listing.markers(settings)
    const byId=new Map(markers.map(x=>[x.id,x.vertex]))
    seen.clear()
    for(const [id,delta] of Object.entries(settings.edits||{}).reverse()){
      const v=byId.get(id)??Number(id)
      if(!Number.isInteger(v)||seen.has(v)||!delta)continue
      change(v,delta)
      if(symmetric)seen.add(mirrorVertex(db,v))
    }
    for(const p of db.patches)closeTransform(p,state[p.index],settings.bounds!==false)
    sculpt(state,markers,targets,settings)
    return state
  }
  // Evaluate personal presets against their own controls, without calling
  // the main fit recursively or displacing the visible head's preview cache.
  const donors=new Map()
  function savedDonor(recipe){
    if(!Array.isArray(recipe)||!recipe.length||recipe.length>maxDonorLayers)throw Error('Invalid face donor.')
    const key=JSON.stringify([!!db.regions,recipe])
    if(donors.has(key))return donors.get(key)
    const prior=[]
    for(const h of recipe){
      if(!Object.hasOwn(allPresets,h.preset)&&!nativeIdentity(db,h.preset))throw Error('Missing donor identity.')
      checkFaceSteps(h)
      const state=solve(h)
      for(const step of h.appliedBlends||[])applyStep(state,step,prior)
      applyStep(state,h,prior)
      const base=shapeDelta(db,state,h)
      const goal=finishDonor(base,h,state)
      let delta=goal.shape,receiver
      if(h.receiver){
        // Undo the receiver's existing anatomical and precision offsets in
        // the source's frame. These same controls run after the patch solve.
        // Most are additive. Tissue directions follow the local surface, so
        // correct their small remaining error on the resulting geometry.
        delta=base.slice()
        for(let pass=0;pass<3;pass++){
          receiver=finishDonor(delta,h.receiver)
          let peak=0
          for(let j=0;j<delta.length;j++){
            const residual=goal.shape[j]-receiver.shape[j]
            delta[j]+=residual
            peak=Math.max(peak,Math.abs(residual))
          }
          if(peak<1e-6)break
        }
      }
      // Capture precision, smoothing and anatomical edits relative to the
      // same projection used for the recipient, in the donor's local axes.
      const patches=state.map(p=>({...p,unit:1,details:[]}))
      const predicted=db.regions?db.regions.geometry(patches):projectRegions(db,patches,1)
      storeResidual(db,patches,delta,predicted)
      storeLids?.(patches,goal,receiver)
      for(const p of db.patches)state[p.index].details=[{patch:patches[p.index],amount:1}]
      prior.push(state)
    }
    if(donors.size>=6)donors.delete(donors.keys().next().value)
    donors.set(key,prior.at(-1))
    return prior.at(-1)
  }
  function source(choice,prior,h){
    if(choice.recipe){
      if(prior)throw Error('Invalid nested face donor.')
      return savedDonor(donorRecipe(choice,h))
    }
    if(choice.sourceIndex!=null){
      if(!Number.isInteger(choice.sourceIndex)||!prior?.[choice.sourceIndex])throw Error('Invalid face donor reference.')
      return prior[choice.sourceIndex]
    }
    if(choice.settings)return solve(choice.settings)
    const native=nativeIdentity(db,choice.preset)
    const id=native?.id||choice.preset
    if(!native&&!Object.hasOwn(allPresets,id))return null
    if(!cachedPresets.has(id))cachedPresets.set(id,solve({preset:id}))
    return cachedPresets.get(id)
  }
  function applyStep(state,settings,prior,h=settings){
    if(settings.resetNeck){
      if(!db.regions)throw Error('Load the Creator solver before aligning the neck.')
      return db.regions.blend(state,'neck',[{src:source({preset:'neutral'}),weight:1}],'both',true,true)
    }
    const blend=settings.blend||{}
    const entries=Object.entries(blend).sort(([a],[b])=>Number(b==='global')-Number(a==='global'))
    const seen=new Set()
    for(const [id,op] of entries){
      if(!op||seen.has(id))continue
      const mode=op.mode||settings.blendModes?.[id]||settings.blendMode||'both'
      const sources=[],volume=[]
      for(const item of (Array.isArray(op)?op:[op]).slice(0,3)){
        if(!item)continue
        const weight=clamp(Number(item.weight)||0,0,1)
        const size=mode==='separate'?clamp(Number(item.volumeWeight??weight)||0,0,1):0
        if(!weight&&!size)continue
        const src=source(item,prior,h)
        if(src&&weight)sources.push({src,weight})
        if(src&&size)volume.push({src,weight:size})
      }
      if(!sources.length&&!volume.length)continue
      if(sources.length)blendPart(sources,mode==='separate'?'placement':mode)
      if(volume.length)blendPart(volume,'volume')
      function blendPart(sources,mode){
        if(db.regions&&settings.creatorBlend&&(id==='global'||db.byName[id])){
          const total=sources.reduce((s,p)=>s+p.weight,0)
          if(total>1)for(const src of sources)src.weight/=total
          const mirror=settings.blendSides?.[id]??settings.symmetry!==false
          db.regions.blend(state,id,sources,mode,mirror)
          if(mirror&&id!=='global')seen.add(db.byName[id].mirror)
          return
        }
        if(id==='global'){
          for(const p of db.patches)if(p.id!=='neck')blendPatch(p,state,sources,mode,false)
        }else{
          const p=db.byName[id]
          if(!p)return
          blendPatch(p,state,sources,mode,true)
          if(settings.symmetry!==false&&id!==p.mirror){
            blendPatch(db.byName[p.mirror],state,sources,mode,true)
            seen.add(p.mirror)
          }
        }
      }
    }
    return applyTransforms(db,applyStrokes(state,settings),settings)
  }
  let savedKey,savedBase
  function evaluate(settings){
    const steps=settings.appliedBlends||[]
    if(!steps.length)return applyStep(solve(settings),settings)
    checkFaceSteps(settings)
    // Reuse the completed prefix while dragging. Writable coefficients
    // and transforms are cloned. Local detail arrays never mutate in place.
    const {blend,blendMode,blendModes,blendSides,creatorBlend,strokes,regionEdits,...fixed}=settings
    const key=JSON.stringify([!!db.regions,fixed])
    if(savedKey!==key){
      let state=solve(settings)
      for(const step of steps)state=applyStep(state,step,undefined,settings)
      savedBase=state;savedKey=key
    }
    const state=savedBase.map(p=>({...p,weights:p.weights.slice(),translation:p.translation.slice(),
      rotation:p.rotation.slice(),quaternion:p.quaternion.clone(),details:p.details.slice()}))
    return applyStep(state,settings)
  }
  return evaluate
}

// Compute differences from the fitted body archetype, keeping the reference
// translation outside the skin pass. Matrix columns match THREE.Matrix4.
export function shapeDelta(db,state,settings){
  const strength=clamp(Number(settings.globalDelta??1),0,2)
  const detailScale=clamp(Number(settings.detailScale??1),0,2)
  const headScale=fittedHeadScale(settings.scale)
  const direct=db.regions&&(hasRegions(settings)||nativeIdentity(db,settings.preset)?.archive)
  const change=direct?db.regions.geometry(state,detailScale):projectRegions(db,state,detailScale,strength)
  if(direct&&strength!==1)for(let i=0;i<change.length;i++)change[i]*=strength
  if(headScale!==1){
    const pivot=84*3
    for(let i=0;i<change.length;i++){
      const delta=db.mean[i]-db.mean[pivot+i%3]
      change[i]=headScale*change[i]+(headScale-1)*delta
    }
  }
  return change
}
