import {smooth} from '../math/mesh.js'
import {toes} from '../extremities/controls.js'
import {soleSamples} from '../extremities/foot-contact.js'

export function attachSoles(data,display){
  const {left,right}=fittedSoles(data)
  if(!left||!right)return
  data.soles={left,right,motion:true}
  // The first fitted profile has a different display mesh with the same skin order.
  if(display){
    const triangles=display.triangles
    display.soles={left:{...left,triangles},right:{...right,triangles},motion:true}
  }
}

export function fittedSoles(data,skin){
  const map=soleMap(data,skin)
  for(const sole of [map.left,map.right]){
    const regions=sole?.regions
    if(!regions?.heel.length||!regions.ball.length||!toes.some(toe=>regions[toe].length))return {}
  }
  return map
}

// Fitted weights can move the dominant influence across a toe seam.
export function soleMap(data,skin=data){
  return {left:plantarBinding(data,skin,'left'),right:plantarBinding(data,skin,'right')}
}

function plantarBinding(data,{jointIds,offsets},side){
  const {anchor,jointNames}=data
  const sign=side==='right'?-1:1,groups=Array.from({length:8},()=>[])
  for(let i=0,k=0;k<anchor.length;i++,k+=3){
    if(anchor[k]*sign<=0||anchor[k+1]>.117)continue
    const joint=jointNames[jointIds[offsets[i]]]
    if(!joint)return
    const d=toes.indexOf(joint.split('_')[0])
    const g=d<0?(anchor[k+2]<.019?5:anchor[k+2]<.074?6:7):d
    groups[g].push(k)
  }
  // Protect the interdigital seams. On a tightly fitted foot there may
  // be less than a tenth of a millimetre of clearance at the inner edge.
  const freedom=new Float32Array(anchor.length/3)
  for(let d=0;d<5;d++)for(const k of groups[d]){
    let nearest=.006**2
    for(const j of [d-1,d+1]){
      if(j<0||j>=5)continue
      for(const m of groups[j]){
        const x=anchor[k]-anchor[m],y=anchor[k+1]-anchor[m+1],z=anchor[k+2]-anchor[m+2]
        nearest=Math.min(nearest,x*x+y*y+z*z)
      }
    }
    freedom[k/3]=smooth(.003,.006,Math.sqrt(nearest))
  }
  const regions=Object.fromEntries([...toes,'heel','arch','ball'].map((name,i)=>[name,groups[i]]))
  const sole=soleSamples(data,side,'humanoit-sole-1',regions,freedom)
  sole.heelWeight=Float64Array.from(sole.freedom,(_,i)=>smooth(.093,.019,sole.rest[3*i+2]))
  return sole
}
