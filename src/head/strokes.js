import {mirrorVertex} from './symmetry.js'
import {createSculpt} from './sculpt.js'

// Every drag starts from its own immutable BeginDragState. Store its actual
// solved coefficient changes, not a list of displacements to re-fit whenever
// someone changes tools, toggles symmetry or removes a landmark. Accumulate
// within each point so long sessions remain bounded by the point count.
function includes(record,id){return record.id===id||record.mirror===id}
export function readStroke(h,id){
  const out=[...(h.edits?.[id]||[0,0,0])]
  for(const r of Object.values(h.strokes||{}))if(includes(r,id)){
    for(let k=0;k<3;k++)out[k]+=r.vector[k]*(k===0&&r.id!==id?-1:1)
  }
  return out
}
export function resetStroke(h,mark){
  for(const [key,r] of Object.entries(h.strokes||{}))if(includes(r,mark.id)||(h.symmetry&&includes(r,mark.mirror)))delete h.strokes[key]
  delete h.edits[mark.id]
  if(h.symmetry)delete h.edits[mark.mirror]
}
export function applyStrokes(state,settings){
  const records=Object.values(settings.strokes||{})
  if(records.length>1536)throw Error('Too many facial edits.')
  for(const r of records){
    if(!r||!Array.isArray(r.vector)||r.vector.length!==3||!r.vector.every(Number.isFinite)||!Array.isArray(r.regions)||r.regions.length>22)throw Error('Invalid sculpt state.')
    for(const entry of r.regions){
      const patch=state[entry?.[0]],n=patch?.weights?.length
      if(!n||!Array.isArray(entry)||entry.length!==n+1)throw Error('Invalid facial region.')
      for(let k=0;k<n;k++){
        const v=entry[k+1]
        if(!Number.isFinite(v)||Math.abs(v)>1000)throw Error('Invalid landmark edit.')
        patch.weights[k]+=v
      }
    }
  }
  return state
}
export function makeStrokeTool(db,listing,identity){
  const pinnedSolve=createSculpt(db)
  let begin,cache
  function apply(h,before,mark,value){
    const markers=listing.markers(before)
    const i=markers.findIndex(m=>m.id===mark.id)
    if(i<0)throw Error('Choose a landmark first.')
    const sym=before.symmetry!==false,mirror=sym?mark.mirror:null
    const key=mark.id+(sym?'_pair':'_solo')
    const start=readStroke(before,mark.id)
    const d=value.map((x,k)=>x-start[k])
    if(sym&&mirror===mark.id)d[0]=0
    h.strokes={...before.strokes}
    if(!d.some(x=>Math.abs(x)>1e-8))return
    if(begin!==before){cache=identity(before);begin=before}
    const state=cache.map(p=>({...p,weights:p.weights.slice()}))
    if(before.pins?.length){
      // The high-weight neighbouring pins are a Humanoit extension.
      // Never reinterpret an earlier stroke using this algorithm.
      const targets=new Map([[mark.vertex,d]])
      if(sym&&mirror!==mark.id)targets.set(mirrorVertex(db,mark.vertex),[-d[0],d[1],d[2]])
      pinnedSolve(state,markers,targets,before)
    }else{
      if(!db.dmt)throw Error('Wait for the Creator solver to finish loading.')
      db.dmt.forward(state,markers,new Float32Array([i,...d,sym?1:0]),before)
    }
    const entry=before.strokes?.[key]
    const vector=d.map((x,k)=>x+(entry?.vector[k]||0))
    const regions=[]
    for(let j=0;j<state.length;j++){
      const a=cache[j].weights,b=state[j].weights
      const old=entry?.regions.find(r=>r[0]===j)
      // Inactive patches undergo no changes during a stroke. Skip roundoff
      // caused by packing the optional double-precision custom layers.
      if(!old&&a.every((x,k)=>x===b[k]||Math.fround(x)===b[k]))continue
      const row=[j]
      for(let k=0;k<a.length;k++)row.push((old?.[k+1]??0)+(b[k]-a[k]))
      regions.push(row)
    }
    h.strokes[key]={id:mark.id,mirror,vector,regions}
  }
  return apply
}
