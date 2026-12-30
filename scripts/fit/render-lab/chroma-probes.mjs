import {parityStats} from './confidence.mjs'

// Measure camera-specific response through the actual scattering, specular
// and colour pipeline. None of these trials touch the saved pigment.
export function measureChromaProbes(draw,settings,size,step=.08){
  if(!Number.isFinite(step)||step<.025||step>.17)throw Error('Choose a bounded chroma step')
  const base=draw(settings,size)
  const channel=k=>[-step,step].map(d=>draw(settings,size,{chromaProbe:k?[0,d]:[d,0]}))
  const red=channel(0),blue=channel(1)
  const restored=draw(settings,size)
  const parity=base.map((p,k)=>parityStats(restored[k],p))
  if(parity.length!==2||parity.some(v=>v.meanByte>.35||v.changedFraction>.005))
    throw Error('The native chroma probe did not restore the original pigment')
  return {red,blue,step,parity}
}
