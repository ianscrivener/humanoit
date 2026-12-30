import {prepareDonor,pruneFinishes} from './face-donor.js'
import {checkSmoothing} from './smoothing.js'
import {checkWrap} from './wrap.js'

// The transactor starts every gesture with the complete current
// state. A blend is noncommutative with a transform or a PCA sculpt. Group
// only adjacent operations that commute. Old documents keep their original
// local order (blend, solved coefficient increments, absolute transforms).
const keys=['blend','blendMode','blendSides','blendModes','creatorBlend','symmetry','strokes','regionEdits']
const rows=v=>(Array.isArray(v)?v:[v]).filter(Boolean)
const has=data=>!!Object.keys(data||{}).length
export const active=v=>rows(v).some(x=>x.weight>0||x.volumeWeight>0)
export const hasLocal=h=>has(h.strokes)||has(h.regionEdits)
export const hasBlend=h=>Object.values(h.blend||{}).some(active)
export const hasOperation=h=>hasLocal(h)||hasBlend(h)
const batch=h=>Object.fromEntries(keys.filter(k=>h[k]!=null).map(k=>[k,h[k]]))
const inactive=(items,mode)=>items.map(({volumeWeight,...x})=>mode==='separate'?{...x,weight:0,volumeWeight:0}:{...x,weight:0})
export function blendSources(h,id){
  const current=h.blend?.[id]
  if(current)return hasLocal(h)?inactive(rows(current),h.blendMode):rows(current)
  for(let i=(h.appliedBlends?.length||0)-1;i>=0;i--){
    const items=h.appliedBlends[i].blend?.[id]
    if(items)return inactive(rows(items),h.blendMode)
  }
  return []
}
export function latestSources(h){
  for(const b of [h,...(h.appliedBlends||[]).slice().reverse()]){
    const last=Object.values(b.blend||{}).at(-1)
    if(last)return inactive(rows(last),h.blendMode)
  }
  return []
}
function seal(h,before){
  if(!hasOperation(before))return
  h.appliedBlends=structuredClone([...(before.appliedBlends||[]),batch(before)])
  h.strokes={};h.regionEdits={};h.blend={};h.blendSides={};h.blendModes={}
}
// A neck reset uses the default state as a 100% donor,
// Both attributes, mirrored, and absolute translation. Preserve its place
// in history so an earlier edit can be removed without baking this reset.
export function alignNeck(h,before){
  seal(h,before)
  h.appliedBlends??=[]
  if(!h.appliedBlends.at(-1)?.resetNeck)h.appliedBlends.push({resetNeck:true})
}
export function commitBlend(h,before){
  if(hasBlend(before))seal(h,before)
}
export function setBlendMode(h,id,mode){
  h.blendMode=mode
  // Do not reinterpret an old blend after sculpting over it.
  if(!hasLocal(h)&&h.blend?.[id]){
    h.blendModes??={}
    h.blendModes[id]=mode
    for(const item of rows(h.blend[id])){
      if(mode==='separate'){item.volumeWeight??=item.weight;continue}
      if(mode==='volume'&&item.volumeWeight!=null)item.weight=item.volumeWeight
      delete item.volumeWeight
    }
  }
}
export function setFaceBlend(h,before,id,items,{restart=false}={}){
  // Restore the begin-drag snapshot on every preview. Neither a long mouse
  // path nor a high refresh rate should accumulate repeated blends.
  for(const key of ['strokes','regionEdits','appliedBlends','creatorBlend','blend','blendModes','blendSides','blendFinishes']){
    if(before[key]===undefined)delete h[key]
    else h[key]=structuredClone(before[key])
  }
  const other=Object.entries(before.blend||{}).some(([k,v])=>k!==id&&active(v))
  if(restart&&!active(items))return
  const next=hasLocal(before)||other||restart&&hasBlend(before)
  if(next)seal(h,before)
  h.creatorBlend=true
  h.blend={...h.blend};h.blendModes={...h.blendModes};h.blendSides={...h.blendSides}
  h.blendSides[id]=before.symmetry!==false
  h.blendModes[id]=before.blendMode||'both'
  if(!items?.length){
    // Empty is distinct from absent when a previous step used this region.
    if(h.appliedBlends?.length)h.blend[id]=[]
    else delete h.blend[id]
  }else h.blend[id]=items.map(item=>{
    const source=prepareDonor(item,h,next||!before.blend?.[id])
    return h.blendModes[id]==='separate'?{...source,volumeWeight:source.volumeWeight??source.weight}:{...source}
  })
  pruneFinishes(h)
}
export function removeBlendStep(h,index){
  const steps=h.appliedBlends
  if(!steps?.[index])return
  steps.splice(index,1)
  if(!steps.length)delete h.appliedBlends
  pruneFinishes(h)
}
// Only the active head, saved finishes and donor recipes carry dense
// fields. A same-named key in another control gets no storage exception.
export function faceWraps(h){
  const wraps=new Set()
  const add=entry=>{if(entry?.wrap!==undefined)wraps.add(entry.wrap)}
  add(h)
  if(Array.isArray(h?.blendFinishes))h.blendFinishes.forEach(add)
  function collect(step){
    for(const op of Object.values(step?.blend??{}))for(const item of rows(op)){
      add(item.settings)
      if(Array.isArray(item.recipe))for(const node of item.recipe){
        add(node)
        add(node?.receiver)
      }
    }
  }
  collect(h)
  if(Array.isArray(h?.appliedBlends))h.appliedBlends.forEach(collect)
  return wraps
}
export function checkFaceSteps(h){
  for(const layer of faceWraps(h))checkWrap(layer)
  const list=h.blendFinishes
  if(list!==undefined){
    if(!Array.isArray(list))throw Error('Invalid face blend snapshots.')
    for(const entry of list){
      if(!entry||typeof entry!=='object'||Array.isArray(entry))throw Error('Invalid face blend snapshot.')
      checkSmoothing(entry.smoothing,entry.localSmoothing)
    }
  }
  function references(step){
    for(const op of Object.values(step.blend||{}))for(const item of rows(op)){
      const index=item.receiver
      if(index!=null&&(!Number.isInteger(index)||!list?.[index]))throw Error('Missing face blend snapshot.')
    }
  }
  references(h)
  if(h.appliedBlends==null)return
  if(!Array.isArray(h.appliedBlends)||h.appliedBlends.length>512)throw Error('Invalid face edit history.')
  for(const step of h.appliedBlends){
    if(step?.resetNeck===true&&Object.keys(step).length===1)continue
    if(!step||Array.isArray(step)||typeof step!=='object'||Object.keys(step).some(k=>k!=='pair'&&!keys.includes(k))||step.pair!=null&&!/^[a-f0-9-]{36}$/.test(step.pair))throw Error('Unrecognized face edit.')
    references(step)
    const regions=Object.entries(step.blend||{})
    if(regions.length>23)throw Error('Too many regions in one face edit.')
    for(const [id,v] of regions){
      const list=rows(v)
      const invalid=x=>!Number.isFinite(x)||x<0||x>1
      if(!/^[A-Za-z0-9_]{1,64}$/.test(id)||list.length>3||list.some(x=>!x||invalid(x.weight)||x.volumeWeight!=null&&invalid(x.volumeWeight)))
        throw Error('Invalid face blend.')
    }
  }
}
