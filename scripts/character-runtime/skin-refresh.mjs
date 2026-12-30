// Local conversion of a private fitted rig. The original binding is the
// prior, including its joint assignments. Diffuse only over Petite quad
// edges, so two surfaces touching in space cannot exchange influences.
import {lidRims,lids} from '../../src/portrait/cornea.js'
import {lipRims} from '../../src/head/lip-shape.js'
import {lipSeam} from '../../src/lips/seam.js'
import {repack} from './procedural-mouth.mjs'

function graph(positions,quads,n,contacts){
  if(positions.length%3||positions.length<3*n||!positions.every(Number.isFinite)||
     quads.length%4||!quads.length)throw Error('Invalid skin surface')
  const edges=Array.from({length:n},()=>new Map()),fixed=new Set(contacts)
  for(let i=0;i<quads.length;i+=4)for(let k=0;k<4;k++){
    const a=quads[i+k],b=quads[i+(k+1)%4]
    if(!Number.isInteger(a)||a<0||a>=positions.length/3||a===b)throw Error('Invalid skin edge')
    if(a>=n||b>=n){
      if(a<n)fixed.add(a)
      if(b<n)fixed.add(b)
      continue
    }
    const d=Math.hypot(...[0,1,2].map(c=>positions[3*a+c]-positions[3*b+c]))
    if(!d)throw Error('Collapsed skin edge')
    edges[a].set(b,1/d)
    edges[b].set(a,1/d)
  }
  // Preserve one ring on each side of the neck seam and contact curves.
  for(const id of [...fixed])for(const neighbor of edges[id].keys())fixed.add(neighbor)
  return {edges,fixed}
}

// Move at most 0.004% of a row, preserving the existing order (including
// ties) so the four-joint export never selects a different contributor.
// Transfers in multiples of a float32 step below 1 conserve the *exact*
// input sum. This avoids introducing a translation at the neck or brow.
const budget=.00004,step=2**-24
function smoothRow(row,active,neighborhood,out){
  const total=active.reduce((a,[,w])=>a+w,0)
  const local=active.map(([joint])=>neighborhood.get(joint)??0)
  const sum=local.reduce((a,b)=>a+b,0)
  if(!sum)return 0
  const delta=active.map(([,w],k)=>total*local[k]/sum-w)
  let sink=0,rate=.0004
  for(const [k,[,w]] of active.entries()){
    if(w>active[sink][1])sink=k
    if(delta[k])rate=Math.min(rate,.002*w/Math.abs(delta[k]))
  }
  const mass=delta.reduce((s,x)=>s+Math.max(0,x),0)
  if(!mass)return 0
  // Leave room for the common rounding correction on the largest weight.
  rate=Math.min(rate,(budget-active.length*step)/mass)
  const shifts=delta.map(x=>Math.round(rate*x/step))
  shifts[sink]-=shifts.reduce((a,b)=>a+b,0)
  const moved=shifts.reduce((s,x)=>s+Math.max(0,x),0)*step
  if(!moved)return 0
  const change=new Map(active.map(([joint],k)=>[joint,step*shifts[k]]))
  let previous
  for(const [joint,w] of row){
    const next=w+(change.get(joint)??0)
    if(next<=0||next>1||Math.fround(next)!==next||
       previous&&Math.sign(previous.next-next)!==Math.sign(previous.w-w))return 0
    previous={next,w}
  }
  for(const [joint,w,i] of active)out[i]=w+change.get(joint)
  return moved
}

export function refreshWeights(head,body,contacts){
  const {skinOffsets:starts,skinIds:ids,skinWeights:weights,mask,jointNames,parents}=head
  const n=mask.length
  if(!n||starts.length<=n||starts[0]!==0||starts.at(-1)!==ids.length||
     !(weights instanceof Float32Array)||weights.length!==ids.length)throw Error('Invalid skin dimensions')
  const {edges,fixed}=graph(body.originMesh,body.quads,n,contacts)
  const rows=Array.from({length:n},(_,i)=>{
    const row=[],seen=new Set()
    let sum=0
    for(let j=starts[i];j<starts[i+1];j++){
      const id=ids[j],w=weights[j]
      if(!jointNames[id]||seen.has(id)||!(w>0&&w<=1))throw Error('Invalid skin contributor')
      row.push([id,w,j]);seen.add(id);sum+=w
    }
    if(Math.abs(sum-1)>1e-6)throw Error('Invalid skin total')
    return row.sort((a,b)=>b[1]-a[1])
  })

  // Only exchange between joints attached to the same shared skull parent.
  // Reserve the channels and descendants used for resting brow adjustments.
  const brow=new Set(),skull=new Set()
  for(const [i,name] of head.raw.entries())if(/^brow(RaiseIn|RaiseOuter|Down|Lateral)[LR]$/.test(name)){
    for(let k=head.jointControlOffsets[i];k<head.jointControlOffsets[i+1];k++)
      brow.add(Math.floor(head.jointChannels[k]/9))
  }
  for(const [j,name] of jointNames.entries()){
    if(name==='head'||name.startsWith('FACIAL_')&&skull.has(parents[j]))skull.add(j)
    if(brow.has(parents[j]))brow.add(j)
  }
  skull.delete(jointNames.indexOf('head'))
  const result=weights.slice()
  let changed=0,peak=0
  for(const [i,row] of rows.entries()){
    if(mask[i]!==1||row.length<2||fixed.has(i))continue
    const active=row.filter(([j])=>skull.has(j)&&!brow.has(j))
    if(active.length<2)continue
    const neighborhood=new Map()
    for(const [v,gain] of edges[i]){
      if(mask[v]!==1)continue
      for(const [joint,w] of rows[v])neighborhood.set(joint,(neighborhood.get(joint)??0)+gain*w)
    }
    const moved=smoothRow(row,active,neighborhood,result)
    if(moved)changed++
    peak=Math.max(peak,moved)
  }
  return {weights:result,summary:{rows:n,changed,unchanged:n-changed,peak}}
}

export function surfaceWeights(head,body){
  const contacts=new Set([...lids.flat(2),...lidRims.flat(),...lipRims.upper,...lipRims.lower,...lipSeam.flat(),...head.rootIds])
  for(const id of [...contacts])contacts.add(head.mirror[id])
  return refreshWeights(head,body,contacts)
}

export function installSkin({head,body,assets}){
  const spec=JSON.parse(assets.get('model.json'))
  const {face}=spec
  if(!face.petiteFrame||face.skinRefresh||spec.body.headCount!==head.mask.length)
    throw Error('Expected a Petite profile without facial weight regularization')
  const {weights,summary}=surfaceWeights(head,body)
  if(!summary.changed)throw Error('No adjustable facial influences')
  const source=assets.get('face.student')
  const packed=repack(face,source,source.subarray(0,face.layerBytes),{skinWeights:weights})
  face.skinRefresh={version:1,source:'fitted-rig',budget}
  assets.set('face.student',packed)
  assets.set('model.json',Buffer.from(JSON.stringify(spec)))
  return summary
}
