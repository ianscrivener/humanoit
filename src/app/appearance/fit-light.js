import {createPortraitSampler} from '../auto-align/portrait-sampler.js'
import {motionGuard,protectedPoints,displaced} from '../../precision/solve/parameters.js'
import {moods,defaultKeyElevation} from '../../studio/rig-light.js'
import {projection} from './projection.js'
import {lightTarget,searchLight} from './photometry.js'

export async function fitLight(ctx,state,pair,data,progress,lightingOnly=false){
  if(state.look.shade!=='studio')throw Error('Choose Studio shading to fit light and curvature.')
  const item=pair.item()
  if(Math.abs(item.camera?.yaw||0)>14)throw Error('Use a front portrait with both cheeks visible.')
  const base=ctx.fitIdentity(false,state)
  const {toPixel}=projection(ctx,pair,data,base)
  const [a,b,chin]=[33,263,152].map(i=>toPixel(data.points[i]))
  const target=lightTarget(data.photo,...(a[0]>b[0]?[b,a]:[a,b]),chin)
  if(!target)throw Error('Use a larger, unobstructed front portrait.')
  const rig=ctx.body.head,pins=protectedPoints(rig,state.head),anchor=base.head.anchor.slice()
  const safe=!lightingOnly&&motionGuard(rig,ctx.body,state.head,true)
  const valid=head=>{
    const p=ctx.fitIdentity(false,{...state,head}).head.anchor
    return !pins.some(id=>displaced(anchor,p,id))&&safe(head)
  }
  const sampler=await createPortraitSampler(ctx,state,data)
  try{
    const read=async s=>target.score(await sampler.render(s,{hideHair:true}))
    const rigs=lightingOnly?Object.entries(moods).filter(([light])=>light!=='none').map(([light,mood])=>({
      light,lightAngle:0,keyElevation:mood.elevation??defaultKeyElevation,
      keyPower:100,ambientPower:100,fillPower:100,edgePower:100,keyShadow:76
    })):[]
    return await searchLight(state,read,valid,progress,moods[state.look.light]?.elevation??defaultKeyElevation,lightingOnly,rigs)
  }finally{sampler.dispose()}
}
