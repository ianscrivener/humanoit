import {characterProblem} from '../character/support.js'
import {expand,normals} from '../math/mesh.js'
import {createContactStep,patches} from '../dynamics/pad-contact.js'

export function usesFootContact(digits){
  return ['left','right'].some(side=>(digits?.[side]?.padResponse??digits?.padResponse)>0||
    (digits?.[side]?.padCompression??digits?.padCompression)>0)
}

export function footContactSupport(body,engine,{rest,motion,dynamics}={}){
  const problem=characterProblem(body,engine)
  if(problem)return problem
  const {soles}=body
  if(!soles?.left||!soles.right)return {status:'unsupported',reason:'Foot contact needs bound soles on both feet.'}
  if(motion&&!soles.motion)return {status:'unsupported',reason:'This character does not support the foot motion rig.'}
  const incompatible={status:'incompatible',reason:'The foot contact binding belongs to a different character surface.'}
  for(const side of ['left','right']){
    if(!belongs(soles[side],body,side)||dynamics&&!belongs(dynamics[side],body,side))return incompatible
  }
  if(rest?.some(p=>!matches(soles[p.side],p)))return incompatible
  return {status:'available',reason:'The character supplies bound sole samples.'}
}

function belongs(sole,body,side){
  return sole?.side===side&&sole.anchor===body.anchor&&sole.triangles===body.triangles
}

function matches(sole,p){
  if(!sole||sole.revision!==p.revision||p.samples.length!==sole.indices.length*3)return false
  if(sole.indices===p.indices)return true
  // A worker can reopen a pinned topology instead of cloning its binding.
  return sole.topologyRevision&&sole.topologyRevision===p.topologyRevision&&
    sole.indices.length===p.indices.length&&sole.indices.every((k,i)=>k===p.indices[i])
}

export function dynamicSoles(body,skin){
  return body?.solesForSkin?.(body,skin)??body?.soles?.dynamics
}

export function requireFootContact(...args){
  const support=footContactSupport(...args)
  if(support.status!=='available')throw Error(support.reason)
}

function areas({anchor:p,triangles=[]}){
  const result=new Float32Array(p.length/3)
  for(let i=0;i<triangles.length;i+=3){
    const a=3*triangles[i],b=3*triangles[i+1],c=3*triangles[i+2]
    const x=p[b]-p[a],y=p[b+1]-p[a+1],z=p[b+2]-p[a+2]
    const u=p[c]-p[a],v=p[c+1]-p[a+1],w=p[c+2]-p[a+2]
    const share=Math.hypot(y*w-z*v,z*u-x*w,x*v-y*u)/6
    result[a/3]+=share;result[b/3]+=share;result[c/3]+=share
  }
  return result
}

// Convert named patches of welded skin into transferable, sole-local samples.
export function soleSamples({anchor,triangles},side,revision,offsets,mobility){
  const ids=[],regions={}
  for(const name of patches){
    regions[name]=offsets[name].map(k=>{
      const offset=ids.length*3
      ids.push(k/3)
      return offset
    })
  }
  return {anchor,triangles,side,revision,regions,rest:expand(anchor,ids),indices:Uint32Array.from(ids,i=>3*i),
    freedom:Float32Array.from(ids,i=>mobility[i])}
}

export function bindSole(data,side,soles=data.soles){
  const {anchor,triangles,indices,...spec}=soles[side]
  const ids=indices.map(k=>k/3)
  const positions=new Float32Array(spec.rest.length),pressure=new Float32Array(ids.length)
  let restAreas
  const surface={...spec,
    get restAreas(){
      if(!restAreas){
        const area=areas(data)
        restAreas=Float32Array.from(ids,i=>area[i])
      }
      return restAreas
    }}
  function sample(source,skin,overlay){
    if(source.anchor!==anchor||source.triangles!==triangles)
      throw Error('Foot contact samples belong to a different skin.')
    expand(skin,ids,positions)
    return {surface,positions,pressure,
      get normals(){return expand(normals(skin,data.triangles),ids)},
      bind(){
        for(let i=0,k=0;i<ids.length;i++,k+=3){
          const id=ids[i],j=id*3
          skin[j]=positions[k];skin[j+1]=positions[k+1];skin[j+2]=positions[k+2]
          overlay[id]=Math.max(overlay[id],pressure[i])
        }
      }}
  }
  function rest(positions){
    return {side,revision:surface.revision,topologyRevision:surface.topologyRevision,indices,samples:expand(positions,ids)}
  }
  return {surface,sample,rest}
}

export function createFootContact(data){
  requireFootContact(data)
  const pressure=new Float32Array(data.anchor.length/3)
  const soles={left:bindSole(data,'left'),right:bindSole(data,'right')}
  const solve=createContactStep([soles.left.surface,soles.right.surface])
  function apply(positions,options){
    pressure.fill(0)
    solve(side=>soles[side].sample(data,positions,pressure),options)
    return positions
  }
  function rest(positions,pads){
    return Object.values(soles).filter(foot=>pads[foot.surface.side].padResponse).map(foot=>foot.rest(positions))
  }
  return {apply,pressure,rest}
}
