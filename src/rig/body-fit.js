import {createPoser} from '../posing/index.js'
import {createRetargeter} from '../motion/retarget.js'
import {loadClip} from '../motion/clip.js'
import {digitAngles} from '../extremities/angles.js'
import {digitPresets} from '../extremities/controls.js'
import {HEAD} from '../head/archive.js'
import {bestFour,compactRows} from './reduce.js'

const gestures={stride:'fist',squat:'hold',contrapposto:'pinch',reach:'point',relaxed:'fan',t:'open'}
const idleSamples=5
const fingerJoint=name=>/^(thumb|index|middle|ring|pinky)_/.test(name)

// The native pose sweeps barely bend the fingers. Reuse their even samples
// for extension and the final sample for a different gesture on each sweep.
// Keep wrists, arms and toes on their original trajectories.
export function fitFingerAngles(id,step){
  if(step%2)return
  const key=step===8?gestures[id]:'open'
  const angles=digitAngles(digitPresets[key].values,undefined,id,step/8)
  return Object.fromEntries(Object.entries(angles).filter(([name])=>fingerJoint(name)))
}

// Body motions distinguish two nearby bind joints that appear identical in
// expression space. Use original retargeting and corrective palettes.
export async function bodyMotionBasis(b,m,state,progress,load=loadClip){
  const idle=await load('Idle')
  const basis=[]
  const pose=createPoser({...b,...m.skin,poseSkin:null})
  const options={clearance:false,correctives:true,detail:state.custom?state.detail:null}
  // Exercise shoulders, legs and spine across six native poses and retain
  // subtle motion from Idle. Copy the palette before the next evaluation.
  const poses=Object.keys(gestures)
  const count=poses.length*8+idleSamples
  for(const id of poses){
    for(let step=1;step<=8;step++){
      const angles=fitFingerAngles(id,step)
      basis.push(pose(m.rest,id,{...options,amount:step/8,angles}).skinMatrices.slice())
    }
    await progress?.(basis.length/count)
  }
  const convert=createRetargeter(b,m.rest),sample=idle.sampler({rig:b})
  const channels=new Float64Array(9*b.jointNames.length)
  for(let i=0;i<idleSamples;i++){
    const keys=sample(idle.length*(i+.23)/idleSamples)
    channels.fill(0)
    convert(keys.rotations,keys.translations,channels)
    basis.push(pose(m.rest,'a',{...options,channels}).skinMatrices.slice())
  }
  await progress?.(1)
  return basis
}

const cap=24
export function motionMetric(rig,m,basis){
  const column=basis.length*3,width=basis.length*12
  const fingers=rig.bones.map(b=>fingerJoint(b.name))
  const a=new Float64Array(width*rig.count),s=m.skin
  for(let k=0;k<rig.count;k++){
    for(let t=0;t<basis.length;t++)for(let j=0;j<12;j++)
      a[k*width+12*t+j]=basis[t][12*k+j]*1000
  }
  // Facial joints inherit body movement from their first shared ancestor.
  const parent=new Int32Array(rig.bones.length)
  const map=new Map(rig.bones.map((b,i)=>[b,i]))
  for(const [i,bone] of rig.bones.entries())parent[i]=i<rig.count?i:parent[map.get(bone.parent)]
  const diff=new Float64Array(column*cap),target=new Float64Array(column)
  const packed=new Float64Array(column*cap),used=new Uint8Array(column),index=new Int32Array(column)
  const G=new Float64Array(cap*cap),w=new Float64Array(cap)
  function add(idx,row,n,matrix,factor=1){
    if(n>cap)throw Error('Too many independent skin influences.')
    const x=m.positions[idx*3],y=m.positions[idx*3+1],z=m.positions[idx*3+2]
    const start=s.offsets[idx],end=s.offsets[idx+1]
    if(end-start===1&&row.every(r=>parent[r[0]]===s.jointIds[start]))return false
    target.fill(0)
    for(let j=start;j<end;j++){
      const weight=s.weights[j]
      for(let k=0,o=width*s.jointIds[j];k<column;k++,o+=4)target[k]+=weight*(x*a[o]+y*a[o+1]+z*a[o+2]+a[o+3])
    }
    for(let i=0;i<n;i++){
      for(let k=0,o=width*parent[row[i][0]],v=i*column;k<column;k++,v++,o+=4)
        diff[v]=x*a[o]+y*a[o+1]+z*a[o+2]+a[o+3]-target[k]
    }
    // Balance the large finger excursions against everyday motion. Four
    // times the squared error gives the five trailing Idle frames weight
    // comparable to the 24 gesture samples. Skin rows are strongest first.
    if(idx>=HEAD&&basis.length>=idleSamples&&fingers[row[0][0]]){
      for(let end=column;end<=n*column;end+=column)
        for(let k=end-idleSamples*3;k<end;k++)diff[k]*=2
    }
    const moving=compactRows(diff,n,column,used,index,packed)
    for(let i=0;i<n;i++)for(let j=0;j<=i;j++){
      let dot=0
      for(let k=0,p=i*moving,q=j*moving;k<moving;k++)dot+=packed[p+k]*packed[q+k]
      matrix[i*n+j]=matrix[j*n+i]=matrix[i*n+j]+factor*dot
    }
    return true
  }
  function mix(idx,full){
    if(idx>=HEAD)return full
    const start=s.offsets[idx],end=s.offsets[idx+1]
    if(end-start===1&&full.every(r=>parent[r[0]]===s.jointIds[start]))return full
    const result=full.slice()
    for(let t=start;t<end;t++)if(!result.some(r=>r[0]===s.jointIds[t]))result.push([s.jointIds[t],0])
    return result
  }
  const rows=rig.bodyRows
  function fit(idx){
    const start=s.offsets[idx],end=s.offsets[idx+1]
    const n=end-start
    if(n<=4)return null
    const row=[]
    for(let j=start;j<end;j++)row.push([s.jointIds[j],s.weights[j]])
    for(let i=0;i<n;i++)for(let j=0;j<=i;j++)G[i*n+j]=G[j*n+i]=(i===j?1:0)-row[i][1]-row[j][1]
    add(idx,row,n,G)
    bestFour(G,n,w)
    const out=[]
    for(let j=0;j<n;j++)if(w[j]>0)out.push([row[j][0],w[j]])
    if(out.length<1||out.length>4)throw Error('Could not reduce this body vertex.')
    return out.sort((a,b)=>b[1]-a[1])
  }
  async function body(progress){
    let changed=0
    for(let id=HEAD,n=s.offsets.length-1;id<n;id++){
      if(progress&&id%4096===0)await progress((id-HEAD)/(n-HEAD))
      if(s.offsets[id+1]-s.offsets[id]>4){rows[id]=fit(id);changed++}
    }
    return changed
  }
  return {body,mix,add,rows}
}
