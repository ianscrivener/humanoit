import {gridWeights} from './pose-grid.js'

export function poseRaw(rawControls,channels,amount=1){
  const raw=new Float32Array(263)
  for(const [key,v] of Object.entries(channels)){
    const index=rawControls.indexOf(key)
    if(index<0)throw Error('Missing mapped control '+key)
    raw[index]=Math.min(1,Math.max(0,amount*v))
  }
  return raw
}
// Compare positions in the same fitted local coordinate frame, before
// body alignment, mesh reduction or skin weight truncation.
export function shapeDifference(neutral,posed,delta,weight){
  if(!neutral.length||neutral.length%3||posed.length!==neutral.length||delta.length!==neutral.length)
    throw Error('The saved shape and preview use different layouts.')
  let sum=0,peak=0,vertex=0
  for(let i=0;i<neutral.length;i+=3){
    const x=posed[i]-neutral[i]-weight*delta[i]
    const y=posed[i+1]-neutral[i+1]-weight*delta[i+1]
    const z=posed[i+2]-neutral[i+2]-weight*delta[i+2]
    const d=x*x+y*y+z*z
    if(d>peak){peak=d;vertex=i/3}
    sum+=d
  }
  if(!Number.isFinite(sum))throw Error('Unstable expression comparison.')
  return {peakMm:1000*Math.sqrt(peak),rmsMm:1000*Math.sqrt(sum/(neutral.length/3)),vertex}
}

// A pair shares one strength. Saturate overlapping channels before
// scaling so the half pose is exactly half of the same combined input.
export function combinedChannels(entries){
  const channels={}
  for(const entry of entries)for(const [name,w] of Object.entries(entry.channels)){
    channels[name]=Math.min(1,(channels[name]??0)+w)
  }
  return channels
}

// Append at most six absolute samples to a transient copy. Converting
// these poses through the ordinary shape path also evaluates nonlinear
// attachment transforms and welded normals at each knot.
export function buildPoseGrid(head,settings,entries,saved){
  const inputs=entries.map(p=>p?.name)
  if(!inputs.length||inputs.length>2||new Set(inputs).size!==inputs.length||
    inputs.some(name=>!name||!saved.some(shape=>shape.name===name)))throw Error('Choose one or two fitted expressions.')
  const grid={version:1,inputs,interpolation:'bilinear',targets:[]}
  const pose=head.previewPose(settings)
  const neutral=pose(poseRaw(head.rawControls,{}),undefined,0)
  const shapes=saved.slice()
  const both=combinedChannels(entries)
  const knots=[0,.5,1]
  for(const u of knots)for(const v of inputs.length===2?knots:[0]){
    if(!u&&!v)continue
    const endpoint=u===1&&!v?inputs[0]:!u&&v===1?inputs[1]:null
    const name=endpoint??'Humanoit_'+inputs[0]+'_'+100*u+(inputs.length===2?'_'+inputs[1]+'_'+100*v:'')
    grid.targets.push({name,u,v})
    if(endpoint)continue
    // Combined movement consumes the shared part of both inputs. Scale
    // the remaining movement along just the stronger action's own axis.
    const channels={}
    const shared=Math.min(u,v)
    for(const [key,amount] of Object.entries(both)){
      channels[key]=shared*amount+(u-shared)*(entries[0].channels[key]??0)+(v-shared)*(entries[1]?.channels[key]??0)
    }
    const delta=pose(poseRaw(head.rawControls,channels),undefined,0)
    for(let i=0;i<delta.length;i++){
      const d=delta[i]-neutral[i]
      if(!Number.isFinite(d)||Math.abs(d)>=.4)throw Error('Unstable fitted expression '+name)
      delta[i]=Math.abs(d)<1e-6?0:d
    }
    shapes.push({name,delta})
  }
  return {grid,shapes}
}

export function compareRigPoses(head,settings,entries,saved,samples,strengths=[.5,1]){
  const channels=combinedChannels(entries)
  const pose=head.previewPose(settings),joints=head.previewJoints(settings)
  const neutral=pose(poseRaw(head.rawControls,{}),undefined,0)
  const delta=new Float32Array(neutral.length)
  if(saved)for(const {name} of entries){
    const shape=saved.find(row=>row.name===name)
    if(shape?.delta.length!==delta.length)throw Error('Missing fitted shape '+name)
    for(let i=0;i<delta.length;i++)delta[i]+=shape.delta[i]
  }
  return strengths.map(weight=>{
    const raw=poseRaw(head.rawControls,channels,weight)
    const live=pose(raw,undefined,0)
    const result={weight,joints:shapeDifference(joints(raw),live,delta,0)}
    if(saved)result.shapes=shapeDifference(neutral,live,delta,weight)
    if(samples){
      const weights=gridWeights(samples.grid,weight,weight)
      const sampled=new Float32Array(neutral.length)
      for(const {name,delta} of samples.shapes){
        if(!weights[name])continue
        for(let i=0;i<sampled.length;i++)sampled[i]+=weights[name]*delta[i]
      }
      result.sampled=shapeDifference(neutral,live,sampled,1)
    }
    return result
  })
}
