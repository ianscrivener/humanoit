import {clamp,smooth} from '../math/mesh.js'
import {createPlantarField,padStrength} from './plantar.js'

export const patches=['bigtoe','indextoe','middletoe','ringtoe','littletoe','heel','arch','ball']

export function createContactStep(soles){
  const feet=soles.map(surface=>({side:surface.side,solve:createPadContact(surface)}))
  return (sample,{floor=0,load=1,left=load,right=load,digits,previousLoad,compression,manual}={})=>{
    for(const foot of feet){
      const {side}=foot
      const share=clamp(side==='left'?left:right,0,1)
      const settings=digits?.[side],previous=previousLoad?.[side]
      // Retain the previous strain through unloading, never its pressure.
      if(!share&&!(previous>0&&padStrength(settings)))continue
      // A stored gesture blends against its original, even at equal support.
      const classic=share&&manual?(manual[side]?.padCompression??manual.padCompression??0)*.01:share
      foot.solve(sample(side),settings,{floor,share,classic,previous,heel:compression?.[side]})
    }
  }
}

// Offsets address packed XYZ samples on one sole, never the render mesh.
export function createPadContact(surface){
  const {rest,regions,freedom}=surface
  const groups=patches.map(name=>regions[name])
  let field
  return (frame,settings,{share,classic=share,floor=0,...step})=>{
    if(frame.surface!==surface)throw Error('Foot contact binding belongs to a different surface.')
    const {positions,pressure}=frame
    pressure.fill(0)
    const response=padStrength(settings)
    let chambers
    if(response){
      field??=createPlantarField(rest,groups,freedom,surface.heelWeight)
      chambers=field(positions,pressure,settings,{floor,share,...step})
    }
    const amount=clamp(classic,0,1)*(1-response)
    if(amount)spread(positions,pressure,groups,freedom,floor,amount)
    frame.bind()
    return chambers
  }
}

function spread(p,pressure,groups,freedom,floor,amount){
  for(const [id,group] of groups.entries()){
    const pad=id===5?.019:id>=6?.013:id===0?.010:.0075
    let sx=0,sz=0,n=0
    for(const k of group){
      const w=smooth(pad,0,p[k+1]-floor)
      sx+=w*p[k];sz+=w*p[k+2];n+=w
    }
    if(n<1e-6)continue
    sx/=n;sz/=n
    for(const k of group){
      const y=p[k+1]-floor
      if(y>=pad*1.3)continue
      const weight=amount*smooth(pad,0,y)
      pressure[k/3]+=weight
      // Compress the soft bottom band and distribute the lost height
      // laterally around the local centre of the loaded patch.
      const expansion=amount*smooth(0,pad*.42,y)*smooth(pad*1.3,pad*.45,y)
      const dx=p[k]-sx,dz=p[k+2]-sz
      const bulge=expansion*(id<5?freedom[k/3]:1)*Math.min(.069,pad*.052/Math.max(.001,Math.hypot(dx,dz)))
      p[k]+=dx*bulge;p[k+2]+=dz*bulge
      p[k+1]=floor+Math.max(0,y)*(1-.55*weight)
    }
  }
}
