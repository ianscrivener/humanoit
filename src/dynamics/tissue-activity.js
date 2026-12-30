import {clamp} from '../math/mesh.js'

// Three Achilles units, tibialis anterior, then the four accessory fields.
// Muscle fibres shorten more than the whole region between its constraints.
export function tissueActivity(muscle){
  const activation=new Float64Array(8),strain=new Float64Array(8)
  function add(i,f){
    if(!f)return
    f=f.belly??f
    const slack=f.slack?f.slack/(f.slack+f.fibre):0
    strain[i]=clamp(.57*(1-.45*slack)*(1.075-f.ratio)+.22*f.activation,-.16,.32)
    activation[i]=f.activation
  }
  for(let i=0;i<4;i++)add(i,muscle.fibres[i])
  return {strain,activation}
}

export function regionalDrive(nodes,state){
  const strain=new Float64Array(nodes.length),activation=new Float64Array(nodes.length)
  for(let i=0;i<nodes.length;i++){
    const {weights}=nodes[i]
    for(let j=0;j<weights.length;j++){
      strain[i]+=weights[j]*state.strain[j]
      activation[i]+=weights[j]*state.activation[j]
    }
  }
  return {strain,activation}
}
