import {seededLashRows} from '../character/lash-layout.js'
import {random,smooth} from './surface.js'

// Each style has a stable seed and two profiles (upper, lower).
// Density per 40 pixels of card width, diameter at the root, effective
// length, spread in lengths, lateral bend and opacity. Upper and lower
// lids grow different bundles even when the selected style is the same.
const styles={
  ShortSparse:   [831,[1.65,3.2,.87,.16,.18,.86],[1.66,2.9,.81,.13,.15,.84]],
  ShortFine:     [1386,[2.35,2.5,.88,.17,.17,.74],[2.18,2.3,.91,.14,.16,.82]],
  ShortThin:     [1941,[3.20,2.1,.65,.20,.18,.78],[3.19,1.8,.79,.20,.18,.72]],
  LongSlightCurl:[2496,[3.08,2.8,.89,.16,.17,.78],[2.5,2.15,.91,.13,.17,.81]],
  LongCurl:      [3051,[2.7,2.5,.94,.08,.21,.77],[3.35,2.05,.82,.15,.24,.8]],
  LongThickCurl: [3606,[1.83,3.55,.98,.08,.23,.88],[2.15,2.6,.95,.12,.22,.85]]
}

export const lashSize=2048

function bundle(pixels,rand,profile,left,right,base,tip){
  const [density,diameter,length,variation,bend,opacity]=profile
  const span=right-left
  const count=Math.max(1,Math.floor(span*density/40+rand()))
  const sweep=(rand()-.5)*bend
  for(let i=0;i<count;i++){
    const root=(i+.2+.6*rand())/count
    const drift=(rand()-.5)*.42
    const arch=(rand()-.5)*bend*2
    const height=(tip-base)*Math.min(1,length+variation*(2*rand()-1))
    const width=diameter*(.78+.44*rand())
    const alpha=Math.min(1,opacity*(.84+.3*rand()))
    const last=Math.round(base+height)
    for(let y=Math.round(base);y<last;y++){
      const t=(y+.5-base)/height
      const u=root+t*(sweep+drift)+arch*4*t*(1-t)
      // Ease the outer hairs back into their own card without clipping tips.
      const x=left+span*(.5+.46*Math.sin((u-.5)*2.62))
      const radius=width*.5*(1-.83*t*t)
      const strength=alpha*(.38+.62*smooth(0,.09,t))*smooth(1,.82,t)
      for(let j=Math.max(Math.round(left),Math.floor(x-radius));j<Math.min(right-.5,x+radius);j++){
        // Integrate the fibre width over the pixel for subpixel taper.
        const amount=strength*(Math.min(j+1,x+radius)-Math.max(j,x-radius))
        const k=4*(y*lashSize+j)
        pixels[k]=pixels[k+1]=pixels[k+2]=255
        pixels[k+3]+=amount*(255-pixels[k+3])
      }
    }
  }
}

// Each two-column strip follows the articulated lid from root to tip.
// Paint directly in that strip's UV rectangle to preserve the head's
// native seams, triangle indices, skinning and exported texture layout.
export function lashCoverage(id,layout){
  const {lashAtlas,strips}=layout
  if(!Object.hasOwn(styles,id))throw Error('Unknown eyelash coverage.')
  const {uv,vertex}=lashAtlas
  const atlas=new Uint16Array(vertex.length)
  for(let i=0,n=lashAtlas.fans?.count??vertex.length;i<n;i++)atlas[vertex[i]]=2*i
  const pixels=new Uint8ClampedArray(lashSize*lashSize*4)
  const [seed,upper,lower]=styles[id]
  const rand=random(seed)
  for(const {cursor:offset,steps,top} of seededLashRows(layout)){
    const root=atlas[strips[offset]]
    // The interior of a fitted strip keeps the full paint width. Its
    // endpoints taper slightly and still set the longitudinal bounds.
    const row=lashAtlas.fans?offset+2*(steps-2):offset
    const left=atlas[strips[row]],right=atlas[strips[row+1]]
    const end=atlas[strips[offset+2*steps-2]]
    bundle(pixels,rand,top?upper:lower,
      uv[left]*lashSize,uv[right]*lashSize,(1-uv[root+1])*lashSize,(1-uv[end+1])*lashSize)
  }
  return pixels
}
