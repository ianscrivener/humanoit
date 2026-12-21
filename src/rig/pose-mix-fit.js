import {jointMix} from './pose-mix.js'
import {poseRaw} from './pose-review.js'

export function mixChannels(entries,mix,strength=1){
  const channels={}
  for(const {name,channels:source} of entries){
    const w=mix[name]*strength
    if(!(w>0))continue
    for(const [id,value] of Object.entries(source)){
      const amount=w*value
      if(amount>0)channels[id]=Math.min(1,(channels[id]??0)+amount)
    }
  }
  return channels
}
export const mixRaw=(head,entries,mix,strength=1)=>poseRaw(head.rawControls,mixChannels(entries,mix,strength))

// Calibration samples only the local transforms produced by this fitted
// character's animation. No source tables or control maps are serialized.
export async function fitPoseMix(reference,bones,solve,progress){
  const inputs=Object.keys(reference).sort()
  const model={version:1,step:1e-7,reference:{...reference},bones,axes:[],pairs:[],path:[]}
  const sample=(weights,subtract=false)=>{
    const src=solve(weights)
    const prior=subtract?jointMix(model,weights):null
    const data=[]
    for(let i=0;i<src.length;i++){
      const d=src[i]-(prior?.[i]??0)
      if(!Number.isFinite(d))throw Error('Unstable expression calibration.')
      const q=Math.round(d/model.step)
      if(q)data.push(i,q)
    }
    return data
  }
  for(const name of inputs){
    model.axes.push([name,sample({[name]:.5}),sample({[name]:1})])
    await progress?.('Fitting expression controls · '+model.axes.length+' / '+inputs.length)
  }
  // Bound calibration to 28 interactions even for a 51-channel mix.
  // The whole-expression path below still evaluates all active controls.
  const priority=inputs.slice().sort((a,b)=>reference[b]-reference[a]).slice(0,8)
  for(const [i,a] of priority.entries())for(const b of priority.slice(i+1)){
    const end=sample({[a]:1,[b]:1},true)
    const pair=[a,b,end]
    // Spend three extra response samples only for a measurable coupled
    // motion. Positions use metres, rotation and scale are unitless.
    if(end.some((n,j)=>j%2&&Math.abs(n)*model.step>(end[j-1]%10<3 ? .00012 : .001))){
      pair.push(sample({[a]:.5,[b]:.5},true),sample({[a]:.5,[b]:1},true),sample({[a]:1,[b]:.5},true))
    }
    model.pairs.push(pair)
    await progress?.('Fitting joint interactions…')
  }
  const path=[]
  for(let k=1;k<=8;k++){
    const weights=Object.fromEntries(inputs.map(name=>[name,reference[name]*k/8]))
    path.push(sample(weights,true))
    await progress?.('Fitting the mixed pose · '+k+' / 8')
  }
  model.path=path
  return model
}

// Keep local rotations in the same quaternion hemisphere as the bind.
// A body track remains independent because only facial joints are stored.
export function jointSampler(rig){
  const bones=rig.bones.slice(rig.count)
  const delta=new Float64Array(bones.length*10)
  return ()=>{
    for(const [i,bone] of bones.entries()){
      const rest=rig.bind[i+rig.count],j=10*i
      const p=bone.position,q=bone.quaternion,s=bone.scale
      const sign=q.dot(rest.quaternion)<0?-1:1
      delta[j]=p.x-rest.position.x
      delta[j+1]=p.y-rest.position.y
      delta[j+2]=p.z-rest.position.z
      delta[j+3]=sign*q.x-rest.quaternion.x
      delta[j+4]=sign*q.y-rest.quaternion.y
      delta[j+5]=sign*q.z-rest.quaternion.z
      delta[j+6]=sign*q.w-rest.quaternion.w
      delta[j+7]=s.x-rest.scale.x
      delta[j+8]=s.y-rest.scale.y
      delta[j+9]=s.z-rest.scale.z
    }
    return delta
  }
}

// Game profiles discard every facial bone. Preserve the original shape
// indices and sample the whole fitted expression with exact attachments.
export function sampleMixShapes(head,settings,entries,reference,saved){
  const pose=head.previewPose(settings),neutral=pose(new Float32Array(263))
  const shapes=saved.slice(),samples=[]
  for(let i=1;i<=8;i++){
    const name='Humanoit_mix_'+i
    const delta=pose(mixRaw(head,entries,reference,i/8))
    for(let j=0;j<delta.length;j++){
      const d=delta[j]-neutral[j]
      if(!Number.isFinite(d)||Math.abs(d)>=.4)throw Error('Unstable fitted game expression.')
      delta[j]=Math.abs(d)<1e-6?0:d
    }
    shapes.push({name,delta})
    samples.push(name)
  }
  return {shapes,model:{version:1,reference:{...reference},samples}}
}
