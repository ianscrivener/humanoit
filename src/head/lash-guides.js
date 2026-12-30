import {seededLashRows} from '../character/lash-layout.js'

// Refine the two edges of each existing lash guide together. Work in
// native centimetres. Use one fixed curve per ribbon, including at import,
// so a blink or style change can never resample the variation.
export function fitLashGuides(layout,points){
  const {strips,stripCounts,stripTop}=layout
  if(points?.length!==3*strips.length||!points.every(Number.isFinite)||
     stripCounts.length!==stripTop.length||!stripCounts.length)
    throw Error('Invalid lash guides')
  const out=Float32Array.from(points),seen=new Uint8Array(strips.length)
  for(const [i,{cursor,steps:count,top}] of seededLashRows(layout).entries()){
    if(!Number.isInteger(count)||count<2||cursor+2*count>strips.length||
       (top!==0&&top!==1))throw Error('Invalid lash ribbon')
    // A little more lift on longer upper ribbons. Leave X unchanged for
    // lid binding. Limit the forward shift at the root to 0.0002 mm and
    // ease the extra curl towards the tip without widening either edge.
    const lift=(top?.000055:-.000035)*(.9+.1*Math.cos(i*2.399963))
    for(let j=0;j<count;j++){
      const t=j/(count-1),turn=t*t*(3-2*t)
      const y=lift*turn,z=.00002+.000045*turn
      for(let edge=0;edge<2;edge++){
        const id=strips[cursor+j*2+edge]
        if(!Number.isInteger(id)||id<0||id>=seen.length||seen[id])throw Error('Invalid lash guide index')
        seen[id]=1
        out[3*id+1]+=y
        out[3*id+2]+=z
      }
    }
  }
  if(seen.includes(0)||!out.every(Number.isFinite))throw Error('Incomplete lash guides')
  return out
}
