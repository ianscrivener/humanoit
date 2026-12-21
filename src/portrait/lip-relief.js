// Two strips in neutral lip coordinates. The first runs from the upper rim
// to the mouth opening, the second from the opening to the lower rim.
import {lipMapWidth as width,lipMapHeight as height} from '../lips/map.js'
import {bell,random,smooth,TAU} from './surface.js'

const half=height/2

export function makeLipRelief(){
  const rand=random(73459)
  const field=new Float32Array(width*height)
  // Trace a furrow from the seam outwards. The tissue displaced from its
  // centre forms two low shoulders that catch the light on either side.
  function crease(upper,x,begin,end,bend,span,depth){
    const phase=rand()*TAU,rate=4+rand()*6
    const offset=(upper?half-1:half)*width,step=upper?-width:width
    for(let y=Math.ceil(begin);y<end;y++){
      const t=(y-begin)/(end-begin)
      const envelope=smooth(0,.24,t)*smooth(1,.58,t)
      const drift=Math.sin(phase+t*rate)
      const center=x+bend*t+.85*drift+.22*Math.sin(phase+15*t)
      const radius=span*(.71+.29*envelope+.11*drift)
      const strength=envelope*depth*(1+.17*Math.cos(phase+19*t))
      const row=offset+step*y
      for(let i=Math.max(0,Math.ceil(center-5*radius));i<width&&i<=center+5*radius;i++){
        const d=(i-center)/radius
        field[row+i]+=strength*(.5*bell(.5*d)-bell(d))
      }
    }
  }
  for(const upper of [true,false]){
    // Diverging folds below the peaks of the bow, straighter folds on the
    // broad lower lip. Shorter forks break up the reflected highlights.
    for(let x=12;x<width-12;x+=6+rand()*8){
      const side=(x-width/2)/(width/2)
      const start=rand()*18,end=half*(.68+rand()*.32)
      const bend=side*(upper?39:-12)+(rand()-.5)*7
      const depth=(40+rand()*111)*(upper?1.12:1)
      crease(upper,x,start,end,bend,2.1+rand()*2.6,depth)
      if(rand()<.63){
        const split=.18+rand()*.36
        const fork=bend*(1-split)+(rand()<.5?-1:1)*(4+rand()*10)
        crease(upper,x+split*bend,start+(end-start)*split,end,fork,1.4+rand(),depth*.34)
      }
    }
    for(let n=0;n<105;n++){
      const start=rand()*.72*half
      crease(upper,rand()*width,start,Math.min(half,start+15+rand()*49),
        (rand()-.5)*15,1.2+rand()*.9,9+rand()*16)
    }
  }
  // Keep the rim, seam and outer corners neutral through mip filtering.
  const bytes=new Uint8ClampedArray(field.length)
  for(let y=0,k=0;y<height;y++){
    const fade=smooth(0,12,Math.min(y%half,half-1-y%half))
    for(let x=0;x<width;x++,k++)
      bytes[k]=128+field[k]*fade*smooth(0,52,Math.min(x,width-1-x))
  }
  return new Uint8Array(bytes.buffer)
}

// Value noise in the two resting strips, sampled only when creating the
// procedural atlas. Warping the crease paths breaks up parallel reflections
// without swimming across the skin as the lips stretch.
function noiseField(random01,sx,sy){
  const columns=2+Math.ceil(width/sx),rows=2+Math.ceil(height/sy)
  const grid=Float32Array.from({length:columns*rows},()=>2*random01()-1)
  return (x,y)=>{
    const u=x/sx,v=y/sy,i=Math.floor(u),j=Math.floor(v)
    const a=smooth(0,1,u-i),b=smooth(0,1,v-j),k=i+j*columns
    return (1-b)*((1-a)*grid[k]+a*grid[k+1])+b*((1-a)*grid[k+columns]+a*grid[k+columns+1])
  }
}

export function makeLipSurface(relief=makeLipRelief()){
  const rand=random(316048)
  const noise=(x,y)=>noiseField(rand,x,y)
  const flow=noise(18,32),curl=noise(5,11),mottle=noise(32,24),grain=noise(3,4)
  const patches=noise(10,8),drift=noise(7,39),beads=noise(5,3)
  const pixels=new Uint8ClampedArray(width*height*4)
  for(let y=0,k=0;y<height;y++){
    const h=y<half?half-y-.5:y-half+.5
    const edge=smooth(.5,9,h)*smooth(half-.5,half-11,h)
    for(let x=0;x<width;x++,k+=4){
      const fade=edge*smooth(0,35,Math.min(x,width-1-x))
      const wave=flow(x,y),fine=grain(x,y),group=patches(x,y)
      const u=Math.max(0,Math.min(width-1.001,x+3.7*wave+1.1*curl(x,y)+.24*fine))
      const i=Math.floor(u),s=u-i,j=y*width+i
      const roll=((1-s)*relief[j]+s*relief[j+1]-128)/127
      const crack=Math.max(0,-roll)
      const flake=smooth(.47,.94,.48*group+.63*fine+.23*drift(x,y))*smooth(21,60,h)
      const rough=rand()-.5
      // Ridges are slightly pale and dry. Recesses retain deeper colour
      // and collect discontinuous pools of moisture near the mouth opening.
      const surface=roll*1.34+.048*fine+.058*group+.22*flake+.087*rough
      const tint=.14*mottle(x,y)+.12*group+.075*fine-.28*roll+.31*crack-.24*flake
      const sheen=.13*wave+.15*group+.14*fine+.5*flake
      const wet=smooth(3,18,h)*smooth(84,18,h)*(1-.87*flake)
      pixels[k]=128+127*fade*surface
      pixels[k+1]=128+127*fade*tint
      pixels[k+2]=128+127*fade*sheen
      pixels[k+3]=255*fade*wet*(.52+.33*beads(x,y)+.27*wave+.51*crack)
    }
  }
  return new Uint8Array(pixels.buffer)
}
